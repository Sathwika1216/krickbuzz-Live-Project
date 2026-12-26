'use client';

import React from 'react';
import { Award, Trophy } from 'lucide-react';
import { LeaderboardEntry } from '@/lib/types';

function getPodiumStyle(rank: number): string {
  if (rank === 1) return 'border-amber-400/50 bg-amber-500/10 text-amber-200';
  if (rank === 2) return 'border-slate-300/40 bg-slate-400/10 text-slate-100';
  if (rank === 3) return 'border-orange-500/40 bg-orange-500/10 text-orange-200';
  return 'border-slate-800/80 bg-slate-950/40 text-slate-300';
}

export function LeaderboardPanel({
  entries,
  isLoading = false,
}: {
  entries: LeaderboardEntry[];
  isLoading?: boolean;
}) {
  return (
    <section
      className="surface-card p-4 sm:p-5"
      aria-label="Prediction leaderboard"
      aria-busy={isLoading}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4.5 w-4.5 text-amber-400" aria-hidden="true" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-white">
            Prediction Leaderboard
          </h3>
        </div>
        <span className="text-xs text-slate-400 tabular-nums">{entries.length} fans</span>
      </div>

      {isLoading ? (
        <p role="status" aria-live="polite" className="py-8 text-center text-xs text-slate-400">
          Loading leaderboard...
        </p>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
          Scores appear automatically once fans predict and an over finishes.
        </div>
      ) : (
        <ul className="space-y-2">
          {entries.map((entry) => {
            const isTopThree = entry.rank <= 3;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${getPodiumStyle(entry.rank)}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums ${
                      entry.rank === 1
                        ? 'bg-amber-400 text-slate-950'
                        : entry.rank === 2
                          ? 'bg-slate-200 text-slate-950'
                          : entry.rank === 3
                            ? 'bg-orange-400 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 truncate text-sm font-semibold text-white">
                      <span className="truncate">{entry.name}</span>
                      {isTopThree && (
                        <Award className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {entry.correctPredictions} exact · {entry.totalPredictions} scored
                    </div>
                  </div>
                </div>

                <div className="text-right tabular-nums">
                  <div className="text-base font-black text-emerald-300">{entry.totalPoints}</div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">pts</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
