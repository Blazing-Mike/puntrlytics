"use client";

import { useEffect, useState } from "react";
import { useAppStore } from "@/lib/store";
import {
  HANDOFF_PAYLOAD,
  HANDOFF_READY,
  HANDOFF_RECEIVED,
} from "@/lib/core";
import * as LZString from "lz-string";

type Status = "idle" | "receiving" | "error";

// Decode a payload from the bookmarklet: LZ-compressed JSON, or the legacy
// uncompressed form older bookmarklets put in the hash.
function decodePayload(raw: string): unknown {
  const decompressed = LZString.decompressFromEncodedURIComponent(raw);
  if (decompressed) return JSON.parse(decompressed);
  return JSON.parse(decodeURIComponent(raw));
}

function isPayload(p: unknown): p is Parameters<ReturnType<typeof useAppStore.getState>["setPayload"]>[0] {
  if (!p || typeof p !== "object") return false;
  const o = p as { report?: unknown; bets?: unknown };
  return Array.isArray(o.bets) || (!!o.report && typeof o.report === "object");
}

// The store loads saved reports from IndexedDB asynchronously; applying a
// payload before that finishes would get overwritten by the loaded state.
function whenHydrated(fn: () => void): void {
  if (useAppStore.persist.hasHydrated()) {
    fn();
    return;
  }
  const unsub = useAppStore.persist.onFinishHydration(() => {
    unsub();
    fn();
  });
}

function clearHash(): void {
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

export function PayloadHandler() {
  const setPayload = useAppStore((state) => state.setPayload);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    const raw = window.location.hash.slice(1);
    if (!raw) return;

    // Large history: the bookmarklet opened us with a nonce and will
    // postMessage the data once we say we're ready.
    const handoff = raw.match(/^handoff=([A-Za-z0-9_-]{8,64})$/);
    if (handoff) {
      const nonce = handoff[1];
      const opener = window.opener as Window | null;
      if (!opener) {
        clearHash();
        setError("Couldn't connect to the betting site tab. Run the bookmarklet again and keep that tab open.");
        setStatus("error");
        return;
      }

      setStatus("receiving");
      let finished = false;
      const stop = (): void => {
        window.removeEventListener("message", onMessage);
        window.clearInterval(ping);
        window.clearTimeout(timeout);
      };
      const onMessage = (e: MessageEvent): void => {
        // Only the tab that opened us, with this handoff's nonce.
        if (e.source !== opener) return;
        const d = e.data as { type?: string; nonce?: string; data?: unknown } | null;
        if (!d || d.type !== HANDOFF_PAYLOAD || d.nonce !== nonce || typeof d.data !== "string") return;
        finished = true;
        stop();
        clearHash();
        try {
          const payload = decodePayload(d.data);
          if (!isPayload(payload)) throw new Error("Unexpected payload shape");
          whenHydrated(() => setPayload(payload));
          opener.postMessage({ type: HANDOFF_RECEIVED, nonce }, e.origin);
          setStatus("idle");
        } catch (err) {
          console.error("[Puntrlytics] Failed to read handed-off payload:", err);
          setError("Received your bets but couldn't read them. Please run the bookmarklet again.");
          setStatus("error");
        }
      };
      window.addEventListener("message", onMessage);
      // The opener is on the sportsbook's origin, which we don't know; the
      // ready ping carries nothing but the nonce, so "*" is safe here.
      const sendReady = (): void => opener.postMessage({ type: HANDOFF_READY, nonce }, "*");
      sendReady();
      const ping = window.setInterval(sendReady, 500);
      const timeout = window.setTimeout(() => {
        stop();
        clearHash();
        setError("Timed out waiting for your bets. Run the bookmarklet again and keep the betting site tab open.");
        setStatus("error");
      }, 30000);

      return () => {
        // React dev mode re-runs effects; leave the hash in place so the
        // re-run picks the handoff up again.
        if (!finished) stop();
      };
    }

    // Small history: the payload is in the hash itself.
    try {
      const payload = decodePayload(raw);
      if (isPayload(payload)) whenHydrated(() => setPayload(payload));
    } catch (err) {
      console.error("[Puntrlytics] Failed to parse payload from URL hash:", err);
    }
    clearHash();
  }, [setPayload]);

  if (status === "receiving") {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-background">
        <span className="h-10 w-10 animate-spin rounded-full border-2 border-rule border-t-gold" />
        <span className="font-utility text-xs font-bold uppercase tracking-[2px] text-faint">
          Receiving your bets…
        </span>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div role="alert" className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-start gap-3 rounded-xl border border-rose/40 bg-background p-4 shadow-2xl">
        <p className="flex-1 text-sm text-ink">{error}</p>
        <button
          onClick={() => setStatus("idle")}
          className="font-utility text-xs font-bold uppercase tracking-wider text-faint hover:text-ink"
        >
          Dismiss
        </button>
      </div>
    );
  }

  return null;
}
