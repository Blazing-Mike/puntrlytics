import {
  BA_VERSION,
  HANDOFF_HASH_LIMIT,
  HANDOFF_PAYLOAD,
  HANDOFF_READY,
  HANDOFF_RECEIVED,
  type HandoffPayload,
  type Provider,
} from "../../src/lib/core";
import * as LZString from "lz-string";

// Public host (injected at build time). When set, the bookmarklet opens the
// hosted /dashboard page with the report in the URL fragment, so the data is
// persisted on our own domain and survives closing the bookmaker's page.
declare const __BET_ANALYZER_HOST__: string;



export function runBookmarklet(provider: Provider): void {
  // Version marker — check the console: if this line is missing (or shows an
  // older version), the browser is running a stale bookmarklet.
  console.log(
    "[Puntrlytics] v" + BA_VERSION + " — " + provider.name + " (auto-detect)",
  );

  // Floating progress toast on the site we're running against.
  const overlay = document.createElement("div");
  overlay.setAttribute(
    "style",
    [
      "position:fixed",
      "top:16px",
      "right:16px",
      "z-index:2147483647",
      "background:#202938",
      "color:#f2eee4",
      "font:13px/1.5 system-ui,sans-serif",
      "padding:14px 18px",
      "border-radius:10px",
      "box-shadow:0 8px 30px rgba(0,0,0,.35)",
      "max-width:320px",
      "border:1px solid #374153",
    ].join(";"),
  );
  // Provider label right in the toast so you always know which site's data
  // is being read (SportyBet vs football.com) — useful with the auto-detect
  // bookmarklet that runs on both sites.
  const esc = (s: string): string =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  overlay.innerHTML =
    '<div style="font-weight:700;margin-bottom:4px;color:#41d484">⚡ Puntrlytics — ' +
    esc(provider.name) +
    ' <span style="font-weight:400;opacity:.7">v' +
    BA_VERSION +
    "</span></div>" +
    '<div id="ba-msg" style="opacity:.85">Starting…</div>';
  document.body.appendChild(overlay);

  const msg = (t: string): void => {
    const m = document.getElementById("ba-msg");
    if (m) m.textContent = t;
  };
  const cleanup = (): void => {
    overlay.remove();
  };
  const fail = (err: unknown): void => {
    console.error("[Puntrlytics]", err);
    const e = err instanceof Error ? err : new Error(String(err));
    msg("❌ " + e.message);
    window.setTimeout(cleanup, 12000);
  };

  msg("Reading " + provider.name + " bet history…");
  provider
    .fetchBets(msg)
    .then((bets) => {
      if (!bets || bets.length === 0) {
        throw new Error(
          "No bets found on " +
            provider.name +
            " — are you logged in and on the Bet History page?",
        );
      }
      if (!__BET_ANALYZER_HOST__) {
        fail(new Error("No host configured for bookmarklet."));
        return;
      }

      // Hosted dashboard: hand the bets to /dashboard on our own domain (same
      // browser), which computes the report and persists it to ITS storage.
      // That makes the data available at https://<host>/dashboard even after
      // closing this page — cross-origin storage can't be shared directly.
      // Only raw bets are sent; the dashboard computes the report itself.
      const payload: HandoffPayload = {
        providerName: provider.name,
        currency: provider.currency,
        savedAt: new Date().toISOString(),
        bets,
      };
      const compressed = LZString.compressToEncodedURIComponent(
        JSON.stringify(payload),
      );

      if (compressed.length <= HANDOFF_HASH_LIMIT) {
        const w = window.open(
          __BET_ANALYZER_HOST__ + "/dashboard#" + compressed,
          "_blank",
        );
        if (!w) throw popupBlocked();
        cleanup();
        return;
      }

      msg("Sending " + bets.length + " bets to the dashboard…");
      sendByMessage(compressed);
    })
    .catch((err: unknown) => fail(err));

  function popupBlocked(): Error {
    return new Error(
      "Popup blocked — please allow popups for this site and try again.",
    );
  }

  // Large history: open the dashboard with just a nonce, wait for it to say
  // it's ready, then postMessage the data to exactly that window and origin.
  function sendByMessage(compressed: string): void {
    const hostOrigin = new URL(__BET_ANALYZER_HOST__).origin;
    const nonce =
      Math.random().toString(36).slice(2) + Date.now().toString(36);
    let w: Window | null = null;
    let sent = false;

    const stop = (): void => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
    const onMessage = (e: MessageEvent): void => {
      if (e.origin !== hostOrigin || !w || e.source !== w) return;
      const d = e.data as { type?: string; nonce?: string } | null;
      if (!d || d.nonce !== nonce) return;
      if (d.type === HANDOFF_READY && !sent) {
        sent = true;
        w.postMessage(
          { type: HANDOFF_PAYLOAD, nonce, data: compressed },
          hostOrigin,
        );
      } else if (d.type === HANDOFF_RECEIVED) {
        stop();
        cleanup();
      }
    };
    const timer = window.setTimeout(() => {
      stop();
      fail(
        new Error(
          "The dashboard didn't respond. Keep this tab open, allow popups, " +
            "and try again.",
        ),
      );
    }, 30000);

    window.addEventListener("message", onMessage);
    w = window.open(
      __BET_ANALYZER_HOST__ + "/dashboard#handoff=" + nonce,
      "_blank",
    );
    if (!w) {
      stop();
      fail(popupBlocked());
    }
  }
}
