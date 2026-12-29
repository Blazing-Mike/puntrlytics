import { describe, expect, it } from "vitest";
import { fmtMoney, normalizeApiUrl, parseDate, toDateKey, toNum, weekdayOf } from "@/lib/core";

describe("toNum", () => {
  it.each([["1,234.50", 1234.5], ["₦300.00", 300], [42, 42], ["", 0], [null, 0], ["abc", 0]])(
    "reads %j as %d", (input, expected) => expect(toNum(input)).toBe(expected),
  );
});

describe("dates", () => {
  // Built from local parts, so this passes in any timezone.
  const local = new Date(2026, 11, 8, 19, 19, 33).getTime();

  it("reads timestamps in milliseconds or seconds as local time", () => {
    expect(parseDate(local)).toBe("2026-12-08 19:19:33");
    expect(parseDate(local / 1000)).toBe("2026-12-08 19:19:33");
    expect(parseDate(String(local))).toBe("2026-12-08 19:19:33");
  });

  it("reads the date format Stake sends", () => {
    expect(parseDate(new Date(local).toUTCString())).toBe("2026-12-08 19:19:33");
  });

  it("turns any supported format into one day key", () => {
    expect(toDateKey("2026-12-08T19:19")).toBe("2026-12-08");
    expect(toDateKey("08/12/2026")).toBe("2026-12-08"); // day first
    expect(toDateKey("nonsense")).toBe("");
  });

  it("gets the weekday from the key itself", () => {
    expect(weekdayOf("2026-12-11")).toBe(5); // Friday
  });
});

describe("fmtMoney", () => {
  it("puts the sign before the symbol", () => {
    expect(fmtMoney(-1234, "NGN")).toBe("-₦1,234");
    expect(fmtMoney(1234.5, "USD", true)).toBe("+$1,234.5");
  });

  it("keeps small crypto amounts readable instead of rounding to 0", () => {
    expect(fmtMoney(0.0003, "BTC")).toBe("BTC 0.0003");
  });
});

describe("normalizeApiUrl", () => {
  const origin = "https://www.sportybet.com";

  it("repairs an address that contains the site name twice", () => {
    expect(normalizeApiUrl(`${origin}/api/ng//www.sportybet.com/api/ng/orders?x=1`, origin))
      .toBe(`${origin}/api/ng/orders?x=1`);
  });

  it("always sends the request to the site the user is on", () => {
    expect(normalizeApiUrl("https://elsewhere.example/api/orders", origin)).toBe(`${origin}/api/orders`);
  });
});
