import type { Bet } from "../src/lib/core";

// Five bets small enough to check by hand:
//   won 1,000 at 2.0 → +1,000 · lost 500 · lost 1,500 → net profit -1,000
//   settled stake = 1,000 + 500 + 1,500 = 3,000 → ROI -33.3%
//   1 win out of 3 settled bets → win rate 33.3%
// The open and void bets must not affect any of those figures.
export const bets: Bet[] = [
  { betId: "won", date: "2026-12-11 20:00:00", stake: 1000, payout: 2000, odds: 2, status: "Won", betType: "Single", sport: "Football", tournament: "Premier League" }, // Friday
  { betId: "lost", date: "2026-12-12 15:00:00", stake: 500, payout: 0, odds: 1.4, status: "Lost", betType: "Single", sport: "Football", tournament: "La Liga" }, // Saturday
  { betId: "lost-big", date: "2026-12-14 09:00:00", stake: 1500, payout: 0, odds: 6, status: "Lost", betType: "Multiple", sport: "Tennis", tournament: "ATP Tour" }, // Monday
  { betId: "open", date: "2026-12-14 10:00:00", stake: 700, payout: 0, odds: 3, status: "Open", betType: "Single", sport: "Tennis", tournament: "ATP Tour" },
  { betId: "void", date: "2026-12-14 11:00:00", stake: 300, payout: 300, odds: 2, status: "Void", betType: "Single", sport: "Tennis", tournament: "ATP Tour" },
];
