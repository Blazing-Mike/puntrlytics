import { afterEach, describe, expect, it, vi } from "vitest";
import { detectProvider } from "../../bookmarklet/src/providers/detect";
import { fetchAllRealBetList, normalizeOrder } from "../../bookmarklet/src/providers/realbetlist";

afterEach(() => vi.restoreAllMocks());

describe("normalizeOrder", () => {
  it("turns a sportsbook order into a bet", () => {
    const b = normalizeOrder({
      orderNo: "A1", stakeAmount: "1,000.00", returnAmount: "3,000.00", winningStatus: 20,
      createTime: "2026-12-11 20:00:00",
      selections: [
        { odds: "1.5", categoryName: "Football", tournamentName: "La Liga" },
        { odds: "2.0", categoryName: "Football", tournamentName: "Premier League" },
      ],
    });
    expect(b).toEqual({
      betId: "A1", date: "2026-12-11 20:00:00", stake: 1000, payout: 3000,
      odds: 3, // 1.5 × 2.0
      status: "Won", betType: "Multiple", sport: "Football", tournament: "Mixed",
    });
  });

  it.each([[20, "Won"], [30, "Lost"], [10, "Void"], [40, "Open"], [99, "Unknown"]])(
    "reads status code %d as %s",
    (winningStatus, expected) => expect(normalizeOrder({ winningStatus }).status).toBe(expected),
  );

  it("works out missing odds from the potential return", () => {
    expect(normalizeOrder({ stake: 100, toReturn: 250 }).odds).toBe(2.5);
  });
});

describe("fetchAllRealBetList", () => {
  const order = (n: number) => ({ orderNo: `B${n}`, stakeAmount: 100, winningStatus: 30 });
  // Stands in for the sportsbook: returns one page of orders per request.
  const server = (pages: object[][], totalNum: number) =>
    vi.fn(async (url: string) => ({
      data: { totalNum, entityList: pages[Number(new URL(url).searchParams.get("pageNo")) - 1] ?? [] },
    }));
  const opts = { apiBase: "https://www.sportybet.com/api/ng/orders" };

  it("reads every page, then stops", async () => {
    const get = server([[order(1), order(2)], [order(3)]], 3);
    const result = await fetchAllRealBetList(opts, get);
    expect(result.map((b) => b.betId)).toEqual(["B1", "B2", "B3"]);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("counts a bet once when it appears on two pages", async () => {
    const result = await fetchAllRealBetList(opts, server([[order(1), order(2)], [order(2), order(3)]], 3));
    expect(result).toHaveLength(3);
  });

  it("stops and warns when the site keeps sending the same page", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const get = server([[order(1)], [order(1)], [order(1)]], 10);
    expect(await fetchAllRealBetList(opts, get)).toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("keeps bets that have no ID", async () => {
    const result = await fetchAllRealBetList(opts, server([[{ stakeAmount: 100 }, { stakeAmount: 200 }]], 2));
    expect(result.map((b) => b.stake)).toEqual([100, 200]);
  });
});

describe("detectProvider", () => {
  it.each([["www.sportybet.com", "sportybet"], ["STAKE.com", "stake"], ["www.msport.com", "msport"], ["football.com", "football"]])(
    "recognises %s", (host, id) => expect(detectProvider(host)?.id).toBe(id),
  );

  it("doesn't match lookalike or unknown sites", () => {
    expect(detectProvider("notstake.com")).toBeNull();
    expect(detectProvider("stake.com.evil.example")).toBeNull();
  });
});
