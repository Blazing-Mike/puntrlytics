import { expect, test, type Page } from "@playwright/test";
import LZString from "lz-string";
import { bets } from "../fixtures";

// Opens the dashboard the way the bookmarklet does: the bets travel,
// compressed, in the part of the address after the #.
const openWith = (page: Page, payload: unknown) =>
  page.goto("/dashboard#" + LZString.compressToEncodedURIComponent(JSON.stringify(payload)));

const payload = { providerName: "SportyBet", currency: "NGN", savedAt: "2026-12-15T10:00:00.000Z", bets };

// Matched on the card's own title, because tables also have a column called "ROI".
const card = (page: Page, title: string) =>
  page.locator('[data-slot="card"]').filter({
    has: page.locator('[data-slot="card-title"]').filter({ hasText: new RegExp(`^${title}$`) }),
  });

test("shows the right figures for imported bets, and keeps them after a reload", async ({ page }) => {
  await openWith(page, payload);
  await expect(card(page, "Net Profit")).toContainText("-₦1,000");
  await expect(card(page, "ROI")).toContainText("-33.3%");
  await expect(card(page, "Win Rate")).toContainText("33.3%");
  await expect(page).toHaveURL(/\/dashboard$/); // betting data is cleared from the address

  await page.reload();
  await expect(card(page, "Net Profit")).toContainText("-₦1,000");
});

test("recalculates when filtered by sport", async ({ page }) => {
  await openWith(page, payload);
  await page.getByRole("combobox").selectOption("Football");
  await expect(card(page, "Net Profit")).toContainText("+₦500");
  await expect(card(page, "Win Rate")).toContainText("50.0%");
});

test("shows a cash-out at a loss as a loss, for the amount lost", async ({ page }) => {
  const cashOut = { ...bets[0], betId: "cash-out", stake: 1000, payout: 400 };
  await openWith(page, { ...payload, bets: [cashOut] });
  await expect(card(page, "Win Rate")).toContainText("0.0%");
  await expect(card(page, "Biggest Loss")).toContainText("₦600");
  await expect(card(page, "Biggest Win")).toHaveCount(0);
});

test("the ROI chart is cumulative", async ({ page }) => {
  await openWith(page, payload);
  const chart = card(page, "Cumulative ROI Trend");
  // Hover the last day: it must show the overall ROI, not that day's -100%.
  await chart.locator(".recharts-line-dot").last().hover({ force: true });
  await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("-33.33%");
});

test("shows the empty state when the link is damaged", async ({ page }) => {
  await page.goto("/dashboard#not-a-real-payload");
  await expect(page.getByRole("heading", { name: "No saved reports yet" })).toBeVisible();
});

test("shows a report on the demo page", async ({ page }) => {
  await page.goto("/demo");
  await expect(card(page, "Total Bets")).toContainText("150");
});
