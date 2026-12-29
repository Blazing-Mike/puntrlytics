import { describe, expect, it } from "vitest";
import { computeReport, cumulativeRoi, currenciesOf, type Bet } from "@/lib/core";
import { bets } from "../fixtures";

const bet = (over: Partial<Bet>): Bet => ({
  betId: "x", date: "2026-12-14 12:00:00", stake: 100, payout: 0, odds: 2, status: "Lost", ...over,
});

describe("computeReport: headline figures", () => {
  const r = computeReport(bets, "NGN");

  it("counts only won and lost bets in net profit, ROI and win rate", () => {
    expect(r.netProfit).toBe(-1000);
    expect(r.roi).toBeCloseTo(-33.33, 2);
    expect(r.winRate).toBeCloseTo(33.33, 2);
    expect(r.settledTotal).toBe(3);
  });

  it("still includes open and void bets in the totals", () => {
    expect(r.totalBets).toBe(5);
    expect(r.totalStakes).toBe(4000);
    expect(r.totalPayouts).toBe(2300);
    expect(r.counts).toMatchObject({ Won: 1, Lost: 2, Open: 1, Void: 1 });
  });

  it("finds the biggest win, the biggest loss and the period covered", () => {
    expect(r.biggestWin.betId).toBe("won");
    expect(r.biggestLoss.betId).toBe("lost-big");
    expect(r.period).toEqual({ first: "2026-12-11", last: "2026-12-14" });
  });
});

describe("computeReport: edge cases", () => {
  it("returns zeros, not NaN, when there are no bets", () => {
    const r = computeReport([], "NGN");
    expect([r.netProfit, r.roi, r.winRate, r.totalBets]).toEqual([0, 0, 0, 0]);
  });

  it("treats a win that only pays back the stake as a refund", () => {
    const r = computeReport([bet({ status: "Won", stake: 100, payout: 100 })], "NGN");
    expect(r.counts).toMatchObject({ Won: 0, Void: 1 });
    expect(r.winRate).toBe(0);
  });

  it("counts a cash-out below the stake as a loss, for the amount actually lost", () => {
    const cashOut = bet({ betId: "cash-out", status: "Won", stake: 100, payout: 40 });
    const r = computeReport([cashOut, bet({ betId: "small", stake: 50 })], "NGN");
    expect(r.counts).toMatchObject({ Won: 0, Lost: 2 });
    expect(r.winRate).toBe(0);
    expect(r.netProfit).toBe(-110); // -60 on the cash-out, -50 on the other bet
    expect(r.biggestWin.payout).toBe(0);
    expect(r.biggestLoss).toMatchObject({ betId: "cash-out", stake: 100, payout: 40 });
  });

  it("ranks the biggest loss by money lost, not by stake", () => {
    const cashOut = bet({ betId: "cash-out", status: "Won", stake: 100, payout: 90 });
    const r = computeReport([cashOut, bet({ betId: "full", stake: 50 })], "NGN");
    expect(r.biggestLoss.betId).toBe("full");
  });

  it("never adds up different currencies", () => {
    const mixed = [
      bet({ currency: "USDC", stake: 10 }),
      bet({ currency: "usdc", stake: 5 }),
      bet({ currency: "BTC", stake: 1 }),
    ];
    expect(computeReport(mixed, "USDC").totalStakes).toBe(15);
    expect(computeReport(mixed, "BTC").totalStakes).toBe(1);
    expect(currenciesOf(mixed)).toEqual(["USDC", "BTC"]); // most used first
  });
});

describe("computeReport: breakdowns", () => {
  const r = computeReport(bets, "NGN");

  it("doesn't show an open bet as a loss in the odds groups or on its day", () => {
    expect(r.odds.find((o) => o.key === "high")).toMatchObject({ total: 1, settled: 0, profit: 0 });
    expect(r.timeline.find((d) => d.date === "2026-12-14")?.profit).toBe(-1500);
  });

  it("counts Friday to Sunday as the weekend", () => {
    expect(r.weekendStats).toMatchObject({ total: 2, profit: 500, winPct: 50 });
  });

  it.each([
    [1.49, "low"], [1.5, "med"], [2.5, "med"], [2.51, "high"], [5, "high"], [5.01, "exotic"],
  ])("puts odds of %s in the %s group", (odds, key) => {
    const hit = computeReport([bet({ odds })], "NGN").odds.find((o) => o.total === 1);
    expect(hit?.key).toBe(key);
  });

  it("puts a stake on the edge in the lower group, and a fraction above in the next", () => {
    const labels = (stake: number) =>
      computeReport([bet({ stake })], "NGN").stakeBuckets.map((b) => b.label);
    expect(labels(500)).toEqual(["≤ ₦500"]);
    expect(labels(500.5)).toEqual(["₦500 – ₦1,000"]);
    expect(labels(50001)).toEqual(["₦50,000+"]);
  });

  it("groups different date formats by day, oldest first, unreadable dates last", () => {
    const r2 = computeReport(
      [bet({ date: "" }), bet({ date: "14/12/2026" }), bet({ date: "2026-12-14 08:00" }), bet({ date: "2026-12-01" })],
      "NGN",
    );
    expect(r2.timeline.map((d) => [d.date, d.total])).toEqual([
      ["2026-12-01", 1], ["2026-12-14", 2], ["Unknown Date", 1],
    ]);
  });
});

describe("cumulativeRoi", () => {
  it("adds up day by day and ends on the overall ROI", () => {
    const r = computeReport(
      [
        bet({ date: "2026-12-01", status: "Won", payout: 200 }),
        bet({ date: "2026-12-02" }),
        bet({ date: "2026-12-03" }),
      ],
      "NGN",
    );
    const trend = cumulativeRoi(r.timeline);
    expect(trend[0]).toBe(100); // +100 on 100
    expect(trend[1]).toBe(0); // back to even on 200
    expect(trend[2]).toBeCloseTo(-33.33, 2); // -100 on 300
    expect(trend[2]).toBeCloseTo(r.roi, 10);
  });

  it("stays at zero until a bet has settled", () => {
    const r = computeReport([bet({ status: "Open" })], "NGN");
    expect(cumulativeRoi(r.timeline)).toEqual([0]);
  });
});
