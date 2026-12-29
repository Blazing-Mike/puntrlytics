"use client";

import { useMemo, useRef, useState, useCallback } from "react";
import { fmtMoney, type BreakdownBucket, type DaySummary, computeReport, cumulativeRoi, toDateKey, weekdayOf, isWeekendDay, currenciesOf, betsInCurrency } from "@/lib/core";
import { Money } from "@/components/Money";
import type { StoredReport } from "@/lib/store";
import dayjs from "dayjs";
import { ProviderLogo } from "@/components/ProviderLogo";
import { toPng } from "html-to-image";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

const profitChartConfig = {
  profit: {
    label: "Net Profit",
  }
};

const roiChartConfig = {
  cumulativeRoi: {
    label: "ROI",
    color: "var(--color-gold)",
  }
};
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LineChart,
  Line
} from "recharts";

export function ReportView({ reportData, showShare = true, onToggleSidebar }: { reportData: StoredReport; showShare?: boolean; onToggleSidebar?: () => void }) {
  const { providerName, currency: storedCurrency, savedAt, bets: allBets } = reportData;

  const [filterSport, setFilterSport] = useState<string>("All");

  // Stake accounts can bet in several currencies. Amounts can't be mixed, so
  // the report shows one currency at a time (the saved default first).
  const currencyList = useMemo(() => currenciesOf(allBets), [allBets]);
  const [selectedCurrency, setSelectedCurrency] = useState("");
  const currency = currencyList.includes(selectedCurrency) ? selectedCurrency : storedCurrency;
  const bets = useMemo(
    () => (allBets ? betsInCurrency(allBets, currency) : undefined),
    [allBets, currency],
  );

  const sportsList = useMemo(() => {
    if (!bets) return [];
    const sports = new Set(bets.map((b) => b.sport).filter(Boolean));
    return ["All", ...Array.from(sports)];
  }, [bets]);

  const report = useMemo(() => {
    if (!bets) return reportData.report;
    if (filterSport === "All") return computeReport(bets, currency);
    return computeReport(bets.filter((b) => b.sport === filterSport), currency);
  }, [reportData.report, bets, filterSport, currency]);

  const isPos = report.netProfit >= 0;
  const isRoiPos = report.roi >= 0;

  // Transform timeline for chart
  const chartData = useMemo(() => {
    const roiTrend = cumulativeRoi(report.timeline);
    return report.timeline.map((day: DaySummary, i: number) => ({
      ...day,
      cumulativeRoi: roiTrend[i],
      displayDate: day.date === "Unknown Date" ? "?" : dayjs(day.date).format("MMM D"), // mm-dd
    }));
  }, [report.timeline]);

  const currentWeekendBets = useMemo(() => {
    if (!bets || bets.length === 0) return [];
    
    // Find the most recent day key that falls on a Friday (5), Saturday (6),
    // or Sunday (0). Day keys are "YYYY-MM-DD", so string order is date order.
    let maxWeekendKey = "";
    for (const bet of bets) {
      const key = toDateKey(bet.date);
      if (key && isWeekendDay(weekdayOf(key)) && key > maxWeekendKey) {
        maxWeekendKey = key;
      }
    }

    if (!maxWeekendKey) return [];

    // Determine the start (Friday) and end (Sunday) of that weekend.
    const dayOfMax = weekdayOf(maxWeekendKey);
    const maxWeekendDate = dayjs(maxWeekendKey);
    let weekendEnd = maxWeekendDate;
    if (dayOfMax === 5) weekendEnd = maxWeekendDate.add(2, 'day');
    else if (dayOfMax === 6) weekendEnd = maxWeekendDate.add(1, 'day');

    const weekendStart = weekendEnd.subtract(2, 'day');

    const startStr = weekendStart.format("YYYY-MM-DD");
    const endStr = weekendEnd.format("YYYY-MM-DD");

    return bets.filter(bet => {
      const key = toDateKey(bet.date);
      return key !== "" && key >= startStr && key <= endStr;
    });
  }, [bets]);

  const currentWeekendReport = useMemo(() => {
    if (currentWeekendBets.length === 0) return null;
    return computeReport(currentWeekendBets, currency);
  }, [currentWeekendBets, currency]);

  const shareRef = useRef<HTMLDivElement>(null);
  const weekendShareRef = useRef<HTMLDivElement>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [isSharingWeekend, setIsSharingWeekend] = useState(false);

  const handleShare = useCallback(async () => {
    if (!shareRef.current) return;
    try {
      setIsSharing(true);
      // Fill the canvas with the app's dark grid background (a transparent PNG
      // would show white in most viewers); the card keeps its rounded corners
      // on top of that background.
      const dataUrl = await toPng(shareRef.current, {
        cacheBust: true,
        backgroundColor: "#0a0d12",
        style: { transform: "scale(1)" }
      });

      const fileName = `Puntrlytics-Report-${providerName}-${dayjs().format("YYYY-MM-DD")}.png`;
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const file = new File([blob], fileName, { type: "image/png" });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: "Puntrlytics Report",
          text: `Check out my ${providerName} betting performance on Puntrlytics!`,
          files: [file]
        });
      } else {
        // Fallback to traditional download if the browser doesn't support file sharing
        const link = document.createElement("a");
        link.download = fileName;
        link.href = dataUrl;
        link.click();
      }
    } catch (err) {
      console.error("Failed to share report:", err);
      // Ignore abort errors from the user canceling the share dialog
      if (err instanceof Error && err.name !== "AbortError") {
        alert("Failed to generate or share the report image.");
      }
    } finally {
      setIsSharing(false);
    }
  }, [providerName]);

  const handleShareWeekend = useCallback(async () => {
    if (!weekendShareRef.current) return;
    try {
      setIsSharingWeekend(true);
      const dataUrl = await toPng(weekendShareRef.current, {
        cacheBust: true,
        backgroundColor: "#0a0d12",
        style: { transform: "scale(1)" }
      });

      const fileName = `Puntrlytics-Weekend-${providerName}-${dayjs().format("YYYY-MM-DD")}.png`;
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const file = new File([blob], fileName, { type: "image/png" });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: "Puntrlytics Weekend Report",
          text: `Check out my ${providerName} weekend betting performance on Puntrlytics!`,
          files: [file]
        });
      } else {
        const link = document.createElement("a");
        link.download = fileName;
        link.href = dataUrl;
        link.click();
      }
    } catch (err) {
      console.error("Failed to share weekend report:", err);
      if (err instanceof Error && err.name !== "AbortError") {
        alert("Failed to generate or share the weekend image.");
      }
    } finally {
      setIsSharingWeekend(false);
    }
  }, [providerName]);

  return (
    <div className="flex h-full flex-col font-sans text-ink relative">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-rule bg-background/80 px-4 py-3 md:px-8 md:py-5 backdrop-blur-md sticky top-0 z-10">
        <div className="flex items-center gap-3 md:gap-4">
          {onToggleSidebar && (
            <button
              onClick={onToggleSidebar}
              className="md:hidden flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-faint hover:bg-ticket2 hover:text-ink focus-visible:outline  focus-visible:outline-cyan"
              aria-label="Toggle sidebar"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" x2="21" y1="12" y2="12" /><line x1="3" x2="21" y1="6" y2="6" /><line x1="3" x2="21" y1="18" y2="18" /></svg>
            </button>
          )}
          <div className="hidden sm:block">
            <ProviderLogo providerName={providerName} size={48} />
          </div>
          <div className="flex flex-col gap-0.5 md:gap-1">
            <h1 className="text-lg md:text-2xl font-black uppercase text-gold leading-none">Performance</h1>
            <p className="font-utility text-[10px] md:text-xs tracking-wider text-ink/80 truncate max-w-35 md:max-w-none">
              {providerName} • Generated: {dayjs(savedAt).format("MMM D")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-4">
          <div className="hidden md:flex flex-col items-end text-right">
            <span className="font-utility text-xs tracking-wider text-faint uppercase">
              Period
            </span>
            <span className="font-mono text-sm">
              {report.period.first ? dayjs(report.period.first).format("MMM D, YYYY") : "?"} — {report.period.last ? dayjs(report.period.last).format("MMM D, YYYY") : "?"}
            </span>
          </div>
          {showShare && (
            <div className="flex gap-1.5 md:gap-2">
              {currentWeekendReport && (
                <button
                  onClick={handleShareWeekend}
                  disabled={isSharingWeekend}
                  className="rounded bg-gold/20 px-2.5 py-1.5 sm:px-3 md:px-4 md:py-2 font-bold text-gold text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wide md:tracking-wider hover:bg-gold/30 transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-gold whitespace-nowrap"
                >
                  {isSharingWeekend ? (
                    "Gen..."
                  ) : (
                    <>
                      <span className="sm:hidden">Weekend</span>
                      <span className="hidden sm:inline">Share Weekend</span>
                    </>
                  )}
                </button>
              )}
              <button
                onClick={handleShare}
                disabled={isSharing}
                className="rounded bg-cyan/20 px-3 py-1.5 md:px-4 md:py-2 font-bold text-cyan text-[10px] md:text-xs uppercase tracking-wider hover:bg-cyan/30 transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-cyan whitespace-nowrap"
              >
                {isSharing ? "Gen..." : "Share"}
              </button>
            </div>
          )}
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="p-4 md:p-8 space-y-6 md:space-y-8 min-h-full">
          {/* Filters */}
          {currencyList.length > 1 && (
            <div className="flex items-center gap-3 bg-background p-3 rounded-lg border border-rule shadow-sm">
              <span className="font-utility text-[10px] tracking-wider text-faint uppercase">
                Currency
              </span>
              <select
                className="bg-transparent text-sm font-mono text-ink focus:outline-none cursor-pointer"
                value={currency}
                onChange={(e) => {
                  setSelectedCurrency(e.target.value);
                  setFilterSport("All");
                }}
              >
                {currencyList.map((c) => (
                  <option key={c} value={c} className="bg-ticket2">
                    {c}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-faint">
                Bets in other currencies are shown separately.
              </span>
            </div>
          )}
          {sportsList.length > 1 && (
            <div className="flex items-center gap-3 bg-background p-3 rounded-lg border border-rule shadow-sm">
              <span className="font-utility text-[10px] tracking-wider text-faint uppercase">
                Sport
              </span>
              <select
                className="bg-transparent text-sm font-mono text-ink focus:outline-none cursor-pointer"
                value={filterSport}
                onChange={(e) => setFilterSport(e.target.value)}
              >
                {sportsList.map((sport) => (
                  <option key={sport} value={sport} className="bg-ticket2">
                    {sport}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Mobile Period Display */}
          <div className="md:hidden flex items-center justify-between rounded-lg border border-rule bg-background p-3 shadow-sm">
            <span className="font-utility text-[10px] tracking-wider text-faint uppercase">
              Period
            </span>
            <span className="font-mono text-[11px] text-ink">
              {report.period.first ? dayjs(report.period.first).format("MMM D, YYYY") : "?"} — {report.period.last ? dayjs(report.period.last).format("MMM D, YYYY") : "?"}
            </span>
          </div>

          {/* Top KPIs */}
          <section className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-6">
            <div className="col-span-2 md:col-span-1 lg:col-span-2">
              <StatCard title="Net Profit" value={<Money value={report.netProfit} currency={currency} signed />} colorClass={isPos ? "text-lime" : "text-rose"} />
            </div>
            <div className="col-span-2 md:col-span-1 lg:col-span-1">
              <StatCard title="ROI" value={`${isRoiPos ? "+" : ""}${report.roi.toFixed(1)}%`} colorClass={isRoiPos ? "text-lime" : "text-rose"} />
            </div>
            <StatCard title="Win Rate" value={`${report.winRate.toFixed(1)}%`} />
            <StatCard title="Total Bets" value={report.totalBets.toLocaleString()} />

            {report.weekendStats && (
              <div className="col-span-2 md:col-span-4 lg:col-span-1">
                <StatCard
                  title="Weekend P/L"
                  value={<Money value={report.weekendStats.profit} currency={currency} signed />}
                  colorClass={report.weekendStats.profit >= 0 ? "text-lime" : "text-rose"}
                  subtitle={`${report.weekendStats.total} bets • ${report.weekendStats.winPct.toFixed(1)}% Win`}
                />
              </div>
            )}
          </section>

          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <StatCard title="Total Stakes" value={<Money value={report.totalStakes} currency={currency} />} />
            <StatCard title="Total Payouts" value={<Money value={report.totalPayouts} currency={currency} />} />
          </section>

          {/* Extremes */}
          {(report.biggestWin || report.biggestLoss) && (
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {report.biggestWin && report.biggestWin.payout > 0 && (
                <StatCard
                  title="Biggest Win"
                  value={<Money value={report.biggestWin.payout} currency={currency} />}
                  colorClass="text-lime"
                  subtitle={`Stake: ${fmtMoney(report.biggestWin.stake, currency)} • ${dayjs(report.biggestWin.date).format("MMM D, YYYY")}`}
                />
              )}
              {report.biggestLoss && report.biggestLoss.stake > 0 && (
                <StatCard
                  title="Biggest Loss"
                  value={<Money value={report.biggestLoss.stake - report.biggestLoss.payout} currency={currency} />}
                  colorClass="text-rose"
                  subtitle={`Stake: ${fmtMoney(report.biggestLoss.stake, currency)} • ${dayjs(report.biggestLoss.date).format("MMM D, YYYY")}`}
                />
              )}
            </section>
          )}

          {/* Charts Section */}
          <section className="grid grid-cols-1 gap-8 lg:grid-cols-2 items-start">
            <ChartCard title="Daily Net Profit">
              <ChartContainer config={profitChartConfig} className="h-62.5 w-full">
                <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <XAxis dataKey="displayDate" tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={(val: number | string) => fmtMoney(Number(val), currency)} tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <ChartTooltip
                    cursor={{ fill: "var(--color-rule)", opacity: 0.2 }}
                    content={
                      <ChartTooltipContent
                        formatter={(val: any) => fmtMoney(Number(val) || 0, currency, true)}
                      />
                    }
                  />
                  <Bar dataKey="profit" radius={[4, 4, 0, 0]}>
                    {chartData.map((entry: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={entry.profit >= 0 ? "var(--color-lime)" : "var(--color-rose)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </ChartCard>

            <ChartCard title="Cumulative ROI Trend">
              <ChartContainer config={roiChartConfig} className="h-62.5 w-full">
                <LineChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <XAxis dataKey="displayDate" tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={(val: number | string) => `${val}%`} tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(val: any) => `${val > 0 ? "+" : ""}${Number(val).toFixed(2)}%`}
                      />
                    }
                  />
                  <Line type="monotone" dataKey="cumulativeRoi" stroke="var(--color-gold)" strokeWidth={3} dot={{ r: 3, fill: "var(--color-gold)" }} />
                </LineChart>
              </ChartContainer>
            </ChartCard>

            {/* New Charts for Odds and Leagues */}
            <ChartCard title="Odds Performance (Win Rate)">
              <ChartContainer config={{}} className="h-62.5 w-full">
                <BarChart data={report.odds} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={(val: number | string) => `${val}%`} tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <ChartTooltip
                    cursor={{ fill: "var(--color-rule)", opacity: 0.2 }}
                    content={<ChartTooltipContent formatter={(val: any) => `${Number(val).toFixed(1)}%`} />}
                  />
                  <Bar dataKey="winPct" radius={[4, 4, 0, 0]}>
                    {report.odds.map((entry: any, index: number) => (
                      <Cell key={`cell-${index}`} fill="var(--color-cyan)" />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </ChartCard>

            <ChartCard title="Top Tournaments (Profit)">
              <ChartContainer 
                config={{}} 
                className="w-full" 
                style={{ height: `${Math.max(250, report.byTournament.length * 40 + 40)}px` }}
              >
                <BarChart data={report.byTournament} layout="vertical" margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <XAxis type="number" tickFormatter={(val: number | string) => fmtMoney(Number(val), currency)} tick={{ fontSize: 11, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="label" tick={{ fontSize: 10, fill: "var(--color-faint)" }} tickLine={false} axisLine={false} width={120} />
                  <ChartTooltip
                    cursor={{ fill: "var(--color-rule)", opacity: 0.2 }}
                    content={<ChartTooltipContent formatter={(val: any) => fmtMoney(Number(val) || 0, currency, true)} />}
                  />
                  <Bar dataKey="profit" radius={[0, 4, 4, 0]}>
                    {report.byTournament.map((entry: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={entry.profit >= 0 ? "var(--color-lime)" : "var(--color-rose)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </ChartCard>
          </section>

          {/* Breakdowns */}
          <section className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <BreakdownTable title="Performance by Odds Range" data={report.odds} currency={currency} />
            <BreakdownTable title="Performance by Stake Size" data={report.stakeBuckets} currency={currency} />
            <BreakdownTable title="Performance by Bet Type" data={report.betTypes} currency={currency} />          <BreakdownTable title="Top Sports" data={report.bySport} currency={currency} />
          </section>
        </div>
      </ScrollArea>

      {/* Share summary card — parked off-screen in a wrapper. html-to-image only
          clones the inner node (whose own styles are clean), so it renders at
          0,0 in the capture instead of inheriting the off-screen offset. */}
      <div aria-hidden="true" className="pointer-events-none" style={{ position: "fixed", left: -10000, top: 0 }}>
        <div
          ref={shareRef}
          style={{
            width: 720,
            padding: 32,
            position: "relative",
            backgroundColor: "#0a0d12",
            backgroundImage:
              "radial-gradient(circle at 12% 0, #1d293d 0 20%, transparent 42%), linear-gradient(135deg, #0a0d12, #171922 55%, #0e1219)",
          }}
        >
          {/* Same subtle grid overlay as the app background (body::before) */}
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              opacity: 0.18,
              pointerEvents: "none",
              backgroundImage:
                "repeating-linear-gradient(90deg, transparent 0 22px, rgba(255,255,255,0.06) 22px 23px), repeating-linear-gradient(0deg, transparent 0 17px, rgba(255,255,255,0.04) 17px 18px)",
            }}
          />
          <div
            className="relative flex flex-col rounded-2xl border border-rule p-8"
            style={{ backgroundColor: "#0f1218" }}
          >
            <div className="flex items-center justify-between">
              <span className="font-display text-2xl font-black uppercase tracking-wider text-gold">
                Puntrlytics
              </span>
              <span className="rounded-full border border-rule bg-ticket px-3 py-1 font-utility text-xs font-bold uppercase tracking-wider text-faint">
                {providerName}
              </span>
            </div>
            <span className="mt-2 font-utility text-xs uppercase tracking-wider text-faint">
              Performance Report • {dayjs(savedAt).format("MMM D, YYYY")}
            </span>

            <div className={`mt-10 font-mono text-[56px] font-black leading-none ${isPos ? "text-lime" : "text-rose"}`}>
              <Money value={report.netProfit} currency={currency} signed />
            </div>
            <div className="mt-2 font-utility text-sm font-black uppercase tracking-[2px] text-ink">
              {isPos ? "Net Profit" : "Net Loss"}
            </div>

            <div className="mt-10 grid grid-cols-3 gap-4">
              <div className="rounded-xl border border-rule bg-ticket p-5">
                <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">ROI</span>
                <span className={`mt-1.5 block font-mono text-2xl font-black ${isRoiPos ? "text-lime" : "text-rose"}`}>
                  {isRoiPos ? "+" : ""}{report.roi.toFixed(1)}%
                </span>
              </div>
              <div className="rounded-xl border border-rule bg-ticket p-5">
                <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">Total Stakes</span>
                <span className="mt-1.5 block font-mono text-2xl font-black text-ink"><Money value={report.totalStakes} currency={currency} /></span>
              </div>
              <div className="rounded-xl border border-rule bg-ticket p-5">
                <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">Total Payouts</span>
                <span className="mt-1.5 block font-mono text-2xl font-black text-ink"><Money value={report.totalPayouts} currency={currency} /></span>
              </div>
            </div>

            <div className="mt-10 flex items-center justify-between border-t border-rule/60 pt-4">
              <span className="font-mono text-[11px] text-faint">
                {report.period.first || report.period.last
                  ? `${report.period.first ? dayjs(report.period.first).format("MMM D, YYYY") : "?"} — ${report.period.last ? dayjs(report.period.last).format("MMM D, YYYY") : "?"}`
                  : ""}
              </span>
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-gold">
                100% in-browser • Puntrlytics
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Weekend Share summary card */}
      {currentWeekendReport && (
        <div aria-hidden="true" className="pointer-events-none" style={{ position: "fixed", left: -10000, top: 0 }}>
          <div
            ref={weekendShareRef}
            style={{
              width: 720,
              padding: 32,
              position: "relative",
              backgroundColor: "#0a0d12",
              backgroundImage:
                "radial-gradient(circle at 12% 0, #1d293d 0 20%, transparent 42%), linear-gradient(135deg, #0a0d12, #171922 55%, #0e1219)",
            }}
          >
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                inset: 0,
                opacity: 0.18,
                pointerEvents: "none",
                backgroundImage:
                  "repeating-linear-gradient(90deg, transparent 0 22px, rgba(255,255,255,0.06) 22px 23px), repeating-linear-gradient(0deg, transparent 0 17px, rgba(255,255,255,0.04) 17px 18px)",
              }}
            />
            <div
              className="relative flex flex-col rounded-2xl border border-rule p-8"
              style={{ backgroundColor: "#0f1218" }}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-2xl font-black uppercase tracking-wider text-gold">
                  Puntrlytics
                </span>
                <span className="rounded-full border border-rule bg-ticket px-3 py-1 font-utility text-xs font-bold uppercase tracking-wider text-faint">
                  {providerName}
                </span>
              </div>
              <span className="mt-2 font-utility text-xs uppercase tracking-wider text-faint">
                Weekend Performance • {dayjs(savedAt).format("MMM D, YYYY")}
              </span>

              <div className={`mt-10 font-mono text-[56px] font-black leading-none ${currentWeekendReport.netProfit >= 0 ? "text-lime" : "text-rose"}`}>
                <Money value={currentWeekendReport.netProfit} currency={currency} signed />
              </div>
              <div className="mt-2 font-utility text-sm font-black uppercase tracking-[2px] text-ink">
                {currentWeekendReport.netProfit >= 0 ? "Net Profit" : "Net Loss"}
              </div>

              <div className="mt-10 grid grid-cols-3 gap-4">
                <div className="rounded-xl border border-rule bg-ticket p-5">
                  <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">ROI</span>
                  <span className={`mt-1.5 block font-mono text-2xl font-black ${currentWeekendReport.roi >= 0 ? "text-lime" : "text-rose"}`}>
                    {currentWeekendReport.roi >= 0 ? "+" : ""}{currentWeekendReport.roi.toFixed(1)}%
                  </span>
                </div>
                <div className="rounded-xl border border-rule bg-ticket p-5">
                  <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">Total Stakes</span>
                  <span className="mt-1.5 block font-mono text-2xl font-black text-ink"><Money value={currentWeekendReport.totalStakes} currency={currency} /></span>
                </div>
                <div className="rounded-xl border border-rule bg-ticket p-5">
                  <span className="block font-utility text-[11px] font-bold uppercase tracking-[1.5px] text-ink">Total Payouts</span>
                  <span className="mt-1.5 block font-mono text-2xl font-black text-ink"><Money value={currentWeekendReport.totalPayouts} currency={currency} /></span>
                </div>
              </div>

              <div className="mt-10 flex items-center justify-between border-t border-rule/60 pt-4">
                <span className="font-mono text-[11px] text-faint">
                  {currentWeekendReport.period.first || currentWeekendReport.period.last
                    ? `${currentWeekendReport.period.first ? dayjs(currentWeekendReport.period.first).format("MMM D, YYYY") : "?"} — ${currentWeekendReport.period.last ? dayjs(currentWeekendReport.period.last).format("MMM D, YYYY") : "?"}`
                    : ""}
                </span>
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-gold">
                  100% in-browser • Puntrlytics
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Subcomponents

function StatCard({ title, value, subtitle, colorClass = "text-ink" }: { title: string; value: React.ReactNode; subtitle?: string; colorClass?: string }) {
  return (
    <Card className="group transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(247,185,85,0.08)] hover:border-gold/40 border-rule p-0">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="font-utility text-xs font-medium uppercase tracking-[1.5px] text-ink">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 pt-0">
        <span className={`font-mono text-2xl font-black ${colorClass}`}>{value}</span>
        {subtitle && <span className="mt-2 block text-xs text-faint">{subtitle}</span>}
      </CardContent>
    </Card>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="border-rule shadow-lg p-0">
      <CardHeader className="p-5 pb-4">
        <CardTitle className="font-utility text-sm font-bold uppercase tracking-[1px] text-faint">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-5 pt-0">
        {children}
      </CardContent>
    </Card>
  );
}

function BreakdownTable({ title, data, currency }: { title: string; data: BreakdownBucket[]; currency: string }) {
  if (!data || data.length === 0) return null;

  return (
    <Card className="overflow-hidden border-rule shadow-lg p-0">
      <CardHeader className="border-b border-rule bg-background px-5 py-4">
        <CardTitle className="font-utility text-sm font-bold uppercase tracking-[1px] text-ink">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table className="font-mono text-xs text-faint">
            <TableHeader>
              <TableRow className="border-b border-rule/50 hover:bg-transparent">
                <TableHead className="uppercase tracking-wider text-ink px-4 py-3 h-auto">Category</TableHead>
                <TableHead className="uppercase tracking-wider text-ink px-4 py-3 text-right h-auto">Bets</TableHead>
                <TableHead className="uppercase tracking-wider text-ink px-4 py-3 text-right h-auto">Stake</TableHead>
                <TableHead className="uppercase tracking-wider text-ink px-4 py-3 text-right h-auto">Profit/Loss</TableHead>
                <TableHead className="uppercase tracking-wider text-ink px-4 py-3 text-right h-auto">ROI</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row, i) => {
                const isPos = row.profit >= 0;
                return (
                  <TableRow key={i} className="border-b border-rule/20 last:border-0 hover:bg-ticket2/30 transition-colors">
                    <TableCell className="text-ink px-4 py-3">{row.label}</TableCell>
                    <TableCell className="text-right px-4 py-3">{row.total}</TableCell>
                    <TableCell className="text-right px-4 py-3">
                      <Money value={row.stake} currency={currency} symbolClassName="text-[8px] opacity-70 mr-0.5" />
                    </TableCell>
                    <TableCell className={`text-right font-bold px-4 py-3 ${isPos ? "text-lime" : "text-rose"}`}>
                      <Money value={row.profit} currency={currency} signed symbolClassName="text-[8px] opacity-70 mr-0.5" />
                    </TableCell>
                    <TableCell className={`text-right font-bold px-4 py-3 ${isPos ? "text-lime" : "text-rose"}`}>
                      {isPos ? "+" : ""}{row.roi.toFixed(1)}%
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
