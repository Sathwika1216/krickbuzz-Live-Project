'use client';

import React from 'react';
import { Sparkles, Clock } from 'lucide-react';
import { ConnectionState } from '@/hooks/useMatchSocket';
import { formatClock, getTeamCode, getTeamColor } from '@/lib/scoring';
import { BallData, CommentaryItem, MatchScoreboard } from '@/lib/types';
import { DeliveryBadge } from './DeliveryBadge';
import { LiveBadge } from './LiveBadge';

interface ScoreboardHeroProps {
  scoreboard: MatchScoreboard | null;
  recentBalls: BallData[];
  latestCommentary: CommentaryItem | null;
  connectionState: ConnectionState;
  lastSeq: number;
  lastUpdatedAt: string | null;
  isLoading: boolean;
  simulation?: boolean;
  fromCache?: boolean;
}

export function ScoreboardHero({
  scoreboard,
  recentBalls,
  latestCommentary,
  connectionState,
  lastSeq,
  lastUpdatedAt,
  isLoading,
  simulation = false,
}: ScoreboardHeroProps) {
  if (isLoading && !scoreboard) {
    return (
      <section
        className="surface-card animate-pulse p-6"
        aria-label="Loading live scoreboard"
        aria-busy="true"
      >
        <div className="h-5 w-40 rounded bg-slate-800" />
        <div className="mt-6 h-14 w-64 rounded bg-slate-800" />
        <div className="mt-4 h-4 w-full max-w-md rounded bg-slate-800" />
      </section>
    );
  }

  if (!scoreboard) {
    return (
      <section className="surface-card p-6 text-center" role="status" aria-live="polite">
        <p className="text-sm font-medium text-slate-300">
          Waiting for live match data from the backend server...
        </p>
        <div className="mt-3 flex justify-center">
          <LiveBadge state={connectionState} simulation={simulation} />
        </div>
      </section>
    );
  }

  const battingCode = getTeamCode(scoreboard.battingTeam);
  const bowlingCode = getTeamCode(scoreboard.bowlingTeam);
  const activeBatters = scoreboard.batsmen.filter((b) => !b.isOut).slice(-2);
  const displayBatters =
    activeBatters.length > 0 ? activeBatters : scoreboard.batsmen.slice(-2);
  const activeBowler =
    scoreboard.bowlers.find((b) => b.name === scoreboard.currentBowler) ??
    scoreboard.bowlers[scoreboard.bowlers.length - 1] ??
    null;

  const lastSix = recentBalls.slice(0, 6).reverse();

  return (
    <section
      className="surface-card relative overflow-hidden p-5 sm:p-6"
      aria-label="Live match scoreboard"
    >
      {/* Top gradient accent bar */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-sky-500"
        aria-hidden="true"
      />

      {/* Match Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <LiveBadge state={connectionState} simulation={simulation} />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {scoreboard.name}
          </span>
          <span className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            Innings {scoreboard.currentInnings} · Over {scoreboard.currentOver}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
          <span>seq #{lastSeq}</span>
          {lastUpdatedAt && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {formatClock(lastUpdatedAt)}
            </span>
          )}
        </div>
      </div>

      {/* Main Scoreline */}
      <div className="mt-5 grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-center">
        <div>
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-sm font-black tracking-wider text-white shadow-lg ${getTeamColor(scoreboard.battingTeam)}`}
              aria-hidden="true"
            >
              {battingCode}
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-300">
                {scoreboard.battingTeam}{' '}
                <span className="text-slate-500">vs {scoreboard.bowlingTeam}</span>
              </p>
              <div className="flex items-baseline gap-3" aria-live="polite">
                <span className="text-4xl font-black tracking-tight text-white tabular-nums sm:text-5xl">
                  {scoreboard.totalRuns}/{scoreboard.wickets}
                </span>
                <span className="text-lg font-semibold text-emerald-400 tabular-nums sm:text-xl">
                  ({scoreboard.overs} ov)
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm">
            <span className="text-slate-300 tabular-nums">
              <strong className="font-semibold text-slate-400">CRR </strong>
              <span className="font-bold text-white">{scoreboard.runRate.toFixed(2)}</span>
            </span>
            <span className="text-slate-300 tabular-nums">
              <strong className="font-semibold text-slate-400">Extras </strong>
              <span className="font-bold text-white">{scoreboard.extras.total}</span>
            </span>
            {scoreboard.target !== null && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-300 tabular-nums">
                Target {scoreboard.target}
                {scoreboard.requiredRuns !== null && scoreboard.requiredRuns > 0
                  ? ` · Need ${scoreboard.requiredRuns}`
                  : ''}
              </span>
            )}
            {scoreboard.result && (
              <span className="rounded-md border border-sky-400/30 bg-sky-500/10 px-2.5 py-0.5 font-semibold text-sky-200">
                {scoreboard.result}
              </span>
            )}
            {scoreboard.status === 'innings_break' && (
              <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 font-semibold text-amber-200">
                Innings Break
              </span>
            )}
          </div>
        </div>

        {/* Crease summary */}
        <div className="grid gap-2.5 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5 text-sm">
          <div className="flex items-center justify-between border-b border-slate-800/70 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <span>At the Crease</span>
            <span>R (B)</span>
          </div>
          {displayBatters.length > 0 ? (
            displayBatters.map((batter) => {
              const isStriker = batter.name === scoreboard.currentBatter;
              return (
                <div key={batter.name} className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-slate-100">
                    {batter.name}
                    {isStriker && (
                      <span className="ml-1 text-emerald-400" title="On strike">
                        *
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-semibold text-white tabular-nums">
                    {batter.runs}{' '}
                    <span className="font-normal text-slate-400">({batter.ballsFaced})</span>
                  </span>
                </div>
              );
            })
          ) : (
            <p className="text-xs text-slate-500">Waiting for first delivery...</p>
          )}

          {activeBowler && (
            <div className="mt-1 flex items-center justify-between border-t border-slate-800/70 pt-2 text-xs">
              <span className="inline-flex items-center gap-1.5 truncate text-slate-300">
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded bg-gradient-to-br text-[9px] font-bold text-white ${getTeamColor(scoreboard.bowlingTeam)}`}
                >
                  {bowlingCode.slice(0, 2)}
                </span>
                {activeBowler.name}
              </span>
              <span className="font-semibold text-emerald-300 tabular-nums">
                {activeBowler.wickets}/{activeBowler.runsConceded} ({activeBowler.overs})
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Last 6 Deliveries + Latest AI Commentary */}
      <div className="mt-5 flex flex-col gap-3 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
          <span className="mr-1 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Last 6
          </span>
          {lastSix.length > 0 ? (
            lastSix.map((ball) => <DeliveryBadge key={ball.seq} ball={ball} size="sm" />)
          ) : (
            <span className="text-xs text-slate-500">No deliveries yet</span>
          )}
        </div>

        {latestCommentary && (
          <div className="flex max-w-xl items-start gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-slate-200">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="leading-snug">{latestCommentary.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
