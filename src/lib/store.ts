import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { get, set, del } from "idb-keyval";
import { computeReport, type Report, type Bet } from "./core";

export interface StoredReport {
  id: string;
  providerName: string;
  currency: string;
  savedAt: string;
  report: Report;
  bets?: Bet[];
}

interface AppState {
  reports: StoredReport[];
  activeId: string | null;
  
  /** Needs bets (report is computed from them) or, for legacy payloads, a report. */
  setPayload: (payload: { report?: Report; bets?: Bet[]; providerName?: string; currency?: string; savedAt?: string }) => void;
  setActiveId: (id: string) => void;
  deleteReport: (id: string) => void;
  clear: () => void;
}

const idbStorage = {
  getItem: async (name: string): Promise<string | null> => {
    return (await get(name)) || null;
  },
  setItem: async (name: string, value: string): Promise<void> => {
    await set(name, value);
  },
  removeItem: async (name: string): Promise<void> => {
    await del(name);
  },
};

// Rebuild a report from its raw bets with the current analysis code, so
// reports saved by an older version (or an older bookmarklet build) pick up
// metric fixes. Reports saved without bets are kept as-is.
function refreshReport(r: StoredReport): StoredReport {
  if (!r.bets || r.bets.length === 0) return r;
  try {
    return { ...r, report: computeReport(r.bets, r.currency) };
  } catch {
    return r;
  }
}

export const useAppStore = create<AppState>()(
  persist(
    (setStore) => ({
      reports: [],
      activeId: null,

      setPayload: (payload) =>
        setStore((state) => {
          const currency = payload.currency || "NGN";
          const hasBets = Array.isArray(payload.bets) && payload.bets.length > 0;
          if (!hasBets && !payload.report) return state;
          const newReport: StoredReport = {
            id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
            report: hasBets
              ? computeReport(payload.bets as Bet[], currency)
              : (payload.report as Report),
            bets: payload.bets,
            providerName: payload.providerName || "Auto",
            currency,
            savedAt: payload.savedAt || new Date().toISOString(),
          };
          // One report per provider. The bookmarklet reads the account's full
          // bet history on every run, so a fresh import from a site is a
          // superset of any earlier report from it — replace the old one
          // instead of stacking, which would double-count net profit in the
          // global stats.
          const key = newReport.providerName.toLowerCase();
          const others = state.reports.filter(
            (r) => r.providerName.toLowerCase() !== key,
          );
          return {
            reports: [newReport, ...others].slice(0, 50), // keep last 50
            activeId: newReport.id,
          };
        }),

      setActiveId: (id) => setStore({ activeId: id }),
      
      deleteReport: (id) => setStore((state) => {
        const newReports = state.reports.filter((r) => r.id !== id);
        return {
          reports: newReports,
          activeId: state.activeId === id ? (newReports[0]?.id || null) : state.activeId
        };
      }),

      clear: () => setStore({ reports: [], activeId: null }),
    }),
    {
      name: "bet-analyzer-storage",
      storage: createJSONStorage(() => idbStorage),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        return {
          ...current,
          ...p,
          reports: (p.reports ?? []).map(refreshReport),
        };
      },
    }
  )
);
