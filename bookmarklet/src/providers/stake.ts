import { type Provider, type Bet, currenciesOf, fetchJson, parseDate } from "../../../src/lib/core";

const STAKE_GRAPHQL_URL = "https://stake.com/_api/graphql";

// Mirrors the site's own SportSportList request (operation name, user(name:),
// status filter) so our call is indistinguishable from the web app's.
const BET_HISTORY_QUERY = `
query SportSportList($limit: Int!, $offset: Int!, $name: String, $status: [SportBetStatusEnum!]) {
  user(name: $name) {
    id
    name
    sportBetList(limit: $limit, offset: $offset, status: $status) {
      id
      iid
      bet {
        ... on SportBet {
          id
          amount
          currency
          status
          payout
          payoutMultiplier
          potentialMultiplier
          createdAt
          updatedAt
          outcomes {
            odds
            status
            outcome {
              name
              payout
            }
            fixture {
              name
              tournament {
                name
                category {
                  sport {
                    name
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

// --- Stake session token ---------------------------------------------
// Stake's x-access-token is short-lived and only valid once the app has
// bootstrapped an authenticated session (e.g. on /my-bets/sports or settings).
// Running the bookmarklet on an idle page therefore usually gets a stale or
// absent token -> "You are not allowed to do that." So we try, in order:
//   1. known storage keys (incl. the manual override puntrlytics_stake_token)
//   2. a scan of every storage value for JWT-shaped / long opaque strings
//   3. sniffing the current page's OWN GraphQL traffic for a live token
//   4. opening a same-origin popup on /my-bets/sports — the route where a
//      fresh token is minted — and capturing it from the app's requests in
//      that window (a real top-level context: Stake's SPA disables its data
//      layer inside iframes, but treats a popup as a normal page).
// A wrong token fails fast with a permission error, so each candidate is
// tried against the real query until one works.

function readStoredTokens(): string[] {
  const keys = [
    "puntrlytics_stake_token",
    // Legacy key — keep reading it so overrides set under the old name still work.
    "betlytics_stake_token",
    "token",
    "access_token",
    "accessToken",
    "session",
  ];
  const out: string[] = [];
  for (const key of keys) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        const raw = store.getItem(key);
        if (!raw) continue;
        let value = raw;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            if (typeof parsed.token === "string" && parsed.token)
              value = parsed.token;
            else if (
              typeof parsed.accessToken === "string" &&
              parsed.accessToken
            )
              value = parsed.accessToken;
            else continue; // JSON object without a token field — not it
          } else if (typeof parsed === "string") {
            value = parsed;
          }
        } catch {
          // Not JSON — use the raw string
        }
        // Real x-access-tokens are long; short values are garbage like "null".
        if (value && value.length > 8) out.push(value);
      } catch {
        // ignore
      }
    }
  }
  return [...new Set(out)];
}

// The app may keep the token under an unpredictable key — scan every storage
// value for JWT-shaped strings, or long opaque values under a key that hints
// at a credential (avoids trying random user data like bet IDs).
function scanStorageForTokens(): string[] {
  const KEY_HINT = /token|session|auth|jwt|credential/i;
  const out: string[] = [];
  const collect = (store: Storage | null): void => {
    if (!store) return;
    for (let i = 0; i < store.length; i++) {
      try {
        const k = store.key(i);
        if (!k) continue;
        const v = store.getItem(k);
        if (!v || v.length > 4096) continue;
        const isJwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
        const isOpaque = /^[A-Za-z0-9_-]+$/.test(v) && v.length >= 24;
        if (isJwt || (isOpaque && KEY_HINT.test(k))) out.push(v);
      } catch {
        // ignore
      }
    }
  };
  collect(localStorage);
  collect(sessionStorage);
  return [...new Set(out)];
}

// Tokens in cookies. Stake's x-access-token has lived in a readable `session`
// cookie; storage alone misses it. (An HttpOnly cookie isn't visible here —
// the traffic / refresh-window capture below covers that case.)
function readCookieTokens(): string[] {
  const NAME_HINT = /^(session|token|access_?token|x-access-token)$/i;
  const out: string[] = [];
  try {
    for (const part of document.cookie.split(";")) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      const name = part.slice(0, eq).trim();
      let value = part.slice(eq + 1).trim();
      try {
        value = decodeURIComponent(value);
      } catch {
        // keep raw
      }
      if (NAME_HINT.test(name) && /^[A-Za-z0-9_.\-]{24,}$/.test(value)) {
        out.push(value);
      }
    }
  } catch {
    // ignore
  }
  return [...new Set(out)];
}

// Every token we can read without network sniffing: cookies first (where
// Stake keeps it today), then known storage keys, then a storage scan.
function readAllTokens(): string[] {
  return [
    ...new Set([
      ...readCookieTokens(),
      ...readStoredTokens(),
      ...scanStorageForTokens(),
    ]),
  ];
}

// Pull an x-access-token out of any shape of fetch headers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tokenFromHeaders(h: any): string {
  if (!h) return "";
  try {
    if (typeof h.get === "function") return h.get("x-access-token") || "";
    if (Array.isArray(h)) {
      const pair = h.find(
        (p: unknown) =>
          Array.isArray(p) && String(p[0]).toLowerCase() === "x-access-token",
      );
      return pair ? String(pair[1]) : "";
    }
    if (typeof h === "object") {
      for (const k of Object.keys(h)) {
        if (k.toLowerCase() === "x-access-token") return String(h[k] || "");
      }
    }
  } catch {
    // ignore
  }
  return "";
}

// graphql-ws / subscriptions-transport-ws send the token in the
// connection_init payload rather than as an HTTP header.
function tokenFromWsMessage(data: unknown): string {
  if (typeof data !== "string" || data.indexOf("connection_init") < 0) return "";
  try {
    const msg = JSON.parse(data);
    const p = (msg && msg.payload) || {};
    return String(
      p.accessToken ||
        p["x-access-token"] ||
        p.token ||
        (p.headers && tokenFromHeaders(p.headers)) ||
        "",
    );
  } catch {
    return "";
  }
}

// Patch a window's fetch, XHR and WebSocket so the site's own GraphQL calls
// report their x-access-token. Returns a function that restores the originals.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function installTokenSniffer(win: any, onToken: (t: string) => void): () => void {
  const restore: Array<() => void> = [];
  const report = (t: string): void => {
    if (t && t.length > 8) onToken(t);
  };

  try {
    const origFetch = win.fetch;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    win.fetch = function (this: unknown, input: any, init?: any, ...rest: unknown[]) {
      try {
        const url =
          typeof input === "string"
            ? input
            : input && typeof input.url === "string"
              ? input.url
              : String(input || "");
        if (url.indexOf("/_api/graphql") >= 0) {
          report(
            tokenFromHeaders(init && init.headers) ||
              tokenFromHeaders(input && input.headers),
          );
        }
      } catch {
        // ignore
      }
      return origFetch.call(this, input, init, ...rest);
    };
    restore.push(() => {
      win.fetch = origFetch;
    });
  } catch {
    // ignore
  }

  try {
    const proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
    if (proto) {
      const origOpen = proto.open;
      const origSet = proto.setRequestHeader;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      proto.open = function (this: any, method: string, url: string) {
        this.__baUrl = String(url);
        // eslint-disable-next-line prefer-rest-params
        return origOpen.apply(this, arguments);
      };
      // XHR has no getRequestHeader — capture the header as it's set.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      proto.setRequestHeader = function (this: any, name: string, value: string) {
        try {
          if (
            String(name).toLowerCase() === "x-access-token" &&
            String(this.__baUrl || "").indexOf("/_api/graphql") >= 0
          ) {
            report(String(value));
          }
        } catch {
          // ignore
        }
        // eslint-disable-next-line prefer-rest-params
        return origSet.apply(this, arguments);
      };
      restore.push(() => {
        proto.open = origOpen;
        proto.setRequestHeader = origSet;
      });
    }
  } catch {
    // ignore
  }

  try {
    const wsProto = win.WebSocket && win.WebSocket.prototype;
    if (wsProto) {
      const origSend = wsProto.send;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      wsProto.send = function (this: any, data: unknown) {
        report(tokenFromWsMessage(data));
        // eslint-disable-next-line prefer-rest-params
        return origSend.apply(this, arguments);
      };
      restore.push(() => {
        wsProto.send = origSend;
      });
    }
  } catch {
    // ignore
  }

  return () => restore.forEach((fn) => fn());
}

// Watch the current page's own GraphQL traffic (the app polls balance/odds on
// active pages). Returns "" if nothing shows up within timeoutMs.
function captureTokenFromTraffic(timeoutMs = 4000): Promise<string> {
  return new Promise<string>((resolve) => {
    let done = false;
    let uninstall: () => void = () => {};
    const finish = (token: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      uninstall();
      resolve(token);
    };
    const timer = setTimeout(() => finish(""), timeoutMs);
    uninstall = installTokenSniffer(window, finish);
  });
}

// Opens a same-origin window on /my-bets/sports — the route where Stake mints
// a fresh token — and captures it. Patching right after window.open doesn't
// work: that patches the initial about:blank page, and the real page gets a
// brand-new window global when it loads. So we poll until the real document
// exists, patch THAT, and meanwhile keep re-reading cookies/storage (shared
// with this page, since it's the same origin) in case the app writes the
// token there while booting. Returns "" on timeout / if blocked.
function captureTokenFromPopup(
  known: string[],
  timeoutMs = 20000,
): Promise<string> {
  return new Promise<string>((resolve) => {
    let done = false;
    let popup: Window | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let patchedDoc: any = null;
    let uninstall: () => void = () => {};

    const finish = (token: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      try {
        uninstall();
      } catch {
        // ignore
      }
      try {
        popup?.close();
      } catch {
        // ignore
      }
      try {
        window.focus();
      } catch {
        // ignore
      }
      resolve(token);
    };

    const timer = setTimeout(() => {
      console.warn(
        "[Puntrlytics] Refresh window: no x-access-token seen within " +
          timeoutMs / 1000 +
          "s.",
      );
      finish("");
    }, timeoutMs);

    const poll = setInterval(() => {
      if (!popup || popup.closed) {
        finish("");
        return;
      }
      // A token the app just wrote to cookies/storage?
      const fresh = readAllTokens().filter((t) => known.indexOf(t) < 0)[0];
      if (fresh) {
        finish(fresh);
        return;
      }
      try {
        const doc = popup.document;
        if (
          doc &&
          doc !== patchedDoc &&
          popup.location.href !== "about:blank"
        ) {
          patchedDoc = doc;
          uninstall();
          uninstall = installTokenSniffer(popup, finish);
          console.log("[Puntrlytics] Watching refresh window: " + popup.location.href);
        }
      } catch {
        // cross-origin mid-redirect — try again next tick
      }
    }, 50);

    try {
      popup = window.open(
        window.location.origin + "/my-bets/sports",
        "puntrlytics_refresh",
        "width=480,height=640,left=-2000,top=0",
      );
    } catch {
      // ignore
    }
    if (!popup) {
      console.warn("[Puntrlytics] Could not open the refresh window (popup blocked?).");
      finish("");
      return;
    }
    try {
      popup.blur();
      window.focus();
    } catch {
      // ignore
    }
  });
}

export const stakeProvider: Provider = {
  id: "stake",
  name: "Stake",
  currency: "", // Will be extracted from the first bet

  async fetchBets(progress?: (msg: string) => void): Promise<Bet[]> {
    const limit = 40;

    const isPermissionError = (err: unknown): boolean =>
      err instanceof Error && /not allowed|permission/i.test(err.message);

    // Paginated read for a given token.
    const fetchAll = async (token: string): Promise<Bet[]> => {
      const allBets: Bet[] = [];
      let offset = 0;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "application/json",
      };
      if (token) headers["x-access-token"] = token;

      while (true) {
        if (progress) progress(`Fetching bets... (${allBets.length} loaded)`);

        const payload = {
          operationName: "SportSportList",
          query: BET_HISTORY_QUERY,
          variables: {
            limit,
            offset,
            name: null,
            status: [
              "settled",
              "settledManual",
              "settledPending",
              "cancelPending",
              "cancelled",
              "cashout",
              "cashoutPending",
            ],
          },
        };

        const res = (await fetchJson(STAKE_GRAPHQL_URL, undefined, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        })) as any;

        // GraphQL returns HTTP 200 even on auth failures — surface the errors.
        if (res?.errors && res.errors.length > 0) {
          const msg = res.errors
            .map((e: any) => e.message || JSON.stringify(e))
            .join("; ");
          throw new Error(
            `Stake API error: ${msg}${token ? " (token rejected)" : " (no token)"}`,
          );
        }

        const sportBetList = res?.data?.user?.sportBetList;
        if (
          !sportBetList ||
          !Array.isArray(sportBetList) ||
          sportBetList.length === 0
        ) {
          break; // No more bets
        }

        for (const item of sportBetList) {
          const b = item.bet;
          if (!b) continue;

          // Each bet carries its own currency (API sends lowercase, e.g.
          // "usdc"). One account can bet in several, so it's kept per bet and
          // the report only ever sums one currency at a time.
          const betCurrency = String(b.currency || "").toUpperCase();

          const stake = Number(b.amount) || 0;
          let payout = Number(b.payout);
          if (isNaN(payout) && b.payoutMultiplier !== undefined) {
            payout = stake * Number(b.payoutMultiplier);
          }
          if (!Number.isFinite(payout)) payout = 0;

          // Outcomes
          const outcomes = b.outcomes || [];
          const totalOdds =
            Number(b.potentialMultiplier) ||
            (stake > 0 ? payout / stake : 1.0) ||
            1.0;

          // Map the API's status vocabulary onto the report's: settled*/cashout
          // are final, cancelled* are voids, and pending statuses are skipped
          // so they don't skew win-rate/ROI. Compared lower-cased, so the
          // camelCase API values must be lower-cased here too.
          const st = String(b.status || "").toLowerCase();
          // Payout equal to the stake is a refund (all legs void, or cashed
          // out at stake) — neither a win nor a loss.
          const refunded = stake > 0 && Math.abs(payout - stake) < 1e-9;
          let status: string;
          if (st === "settled" || st === "settledmanual" || st === "cashout") {
            status = refunded ? "Void" : payout > 0 ? "Won" : "Lost";
          } else if (st === "cancelled" || st === "cancelpending") {
            status = "Void";
          } else {
            continue; // pending / not final
          }

          // Derive sport / tournament from the selections (unique values,
          // "Mixed" when a bet spans several — same convention as the
          // realbetlist providers).
          const uniq = (arr: string[]): string[] => Array.from(new Set(arr));
          const sports = outcomes
            .map((o: any) => o?.fixture?.tournament?.category?.sport?.name || "")
            .filter(Boolean);
          const tournaments = outcomes
            .map((o: any) => o?.fixture?.tournament?.name || "")
            .filter(Boolean);
          const uSports = uniq(sports);
          const uTournaments = uniq(tournaments);

          const bet: Bet = {
            betId: String(b.id || item.id),
            stake,
            payout,
            odds: totalOdds,
            date: parseDate(
              b.createdAt || b.updatedAt || new Date().toISOString(),
            ),
            status,
            currency: betCurrency || undefined,
            betType: outcomes.length > 1 ? "Multiple" : "Single",
            sport:
              uSports.length === 0
                ? ""
                : uSports.length === 1
                  ? uSports[0]
                  : "Mixed",
            tournament:
              uTournaments.length === 0
                ? ""
                : uTournaments.length === 1
                  ? uTournaments[0]
                  : "Mixed",
          };

          allBets.push(bet);
        }

        if (sportBetList.length < limit) {
          break;
        }
        offset += limit;
      }

      // The report's default currency is the one most bets were placed in;
      // the dashboard lets you switch to the others.
      this.currency = currenciesOf(allBets)[0] || this.currency;

      if (progress) progress(`Loaded all ${allBets.length} settled bets!`);
      return allBets;
    };

    // 1) Fast path: try known/plausible tokens. A wrong token fails fast with
    //    a permission error, so move to the next candidate.
    const candidates = readAllTokens();
    console.log(
      `[Puntrlytics] ${candidates.length} stored Stake token candidate(s) found.`,
    );
    let lastError: unknown = null;
    for (const token of candidates) {
      try {
        console.log(
          `[Puntrlytics] Trying Stake token: ${token.slice(0, 8)}… (${token.length} chars)`,
        );
        return await fetchAll(token);
      } catch (err) {
        lastError = err;
        if (!isPermissionError(err)) throw err;
        console.warn(`[Puntrlytics] Token ${token.slice(0, 8)}… rejected.`);
      }
    }

    // 2) None worked — make the app mint a fresh token, exactly like visiting
    //    /my-bets/sports does: sniff the page's own traffic, then open the app
    //    in a same-origin popup on that route and capture its token.
    if (progress) progress("Refreshing session token from the site…");
    let fresh = await captureTokenFromTraffic(4000);
    if (!fresh) {
      if (progress) progress("Opening My Bets to refresh your session…");
      fresh = await captureTokenFromPopup(candidates);
    }
    // The app may have written a fresh token to cookies/storage while booting.
    if (!fresh) {
      fresh = readAllTokens().filter((t) => !candidates.includes(t))[0] || "";
    }
    if (fresh) {
      console.log(
        `[Puntrlytics] Fresh Stake token: ${fresh.slice(0, 8)}… (${fresh.length} chars)`,
      );
      try {
        return await fetchAll(fresh);
      } catch (err) {
        lastError = err;
        if (!isPermissionError(err)) throw err;
      }
    }

    console.warn(
      "[Puntrlytics] Could not obtain a valid Stake x-access-token. Open " +
        'DevTools → Network → filter "graphql" → _api/graphql → request ' +
        "headers, copy the x-access-token value, then run:\n" +
        '  localStorage.setItem("puntrlytics_stake_token", "<token>")\n' +
        "and re-run the bookmarklet.",
    );
    throw lastError instanceof Error
      ? lastError
      : new Error(
          "Stake: couldn't find your login session. Make sure you're logged " +
            "in and popups are allowed for Stake, open My Bets, then run the " +
            "bookmarklet again.",
        );
  }
};
