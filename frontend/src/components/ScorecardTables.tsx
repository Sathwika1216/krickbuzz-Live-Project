'use client';

import React from 'react';
import { MatchScoreboard } from '@/lib/types';

export function ScorecardTables({ scoreboard }: { scoreboard: MatchScoreboard | null }) {
  if (!scoreboard) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Batting Card */}
      <section className="surface-card overflow-hidden p-4 sm:p-5" aria-label="Batting statistics">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider text-white">
            Batting · {scoreboard.battingTeam}
          </h3>
          <span className="text-xs text-slate-400 tabular-nums">
            {scoreboard.totalRuns}/{scoreboard.wickets} ({scoreboard.overs})
          </span>
        </div>

        <div className="overflow-x-auto" tabIndex={0} aria-label="Scrollable batting scorecard">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-2 font-semibold">Batter</th>
                <th className="px-2 py-2 text-right font-semibold">R</th>
                <th className="px-2 py-2 text-right font-semibold">B</th>
                <th className="px-2 py-2 text-right font-semibold">4s</th>
                <th className="px-2 py-2 text-right font-semibold">6s</th>
                <th className="py-2 pl-2 text-right font-semibold">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {scoreboard.batsmen.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                    No batting statistics yet
                  </td>
                </tr>
              ) : (
                scoreboard.batsmen.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-2">
                      <div className="font-medium text-slate-100">
                        {b.name}
                        {!b.isOut && b.name === scoreboard.currentBatter && (
                          <span className="ml-1 text-emerald-400">*</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.isOut ? `out (${b.dismissal?.replace(/_/g, ' ') ?? 'out'})` : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-bold text-white tabular-nums">{b.runs}</td>
                    <td className="px-2 py-2 text-right text-slate-300 tabular-nums">{b.ballsFaced}</td>
                    <td className="px-2 py-2 text-right text-slate-300 tabular-nums">{b.fours}</td>
                    <td className="px-2 py-2 text-right text-slate-300 tabular-nums">{b.sixes}</td>
                    <td className="py-2 pl-2 text-right text-emerald-300 tabular-nums">
                      {b.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bowling Card */}
      <section className="surface-card overflow-hidden p-4 sm:p-5" aria-label="Bowling statistics">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider text-white">
            Bowling · {scoreboard.bowlingTeam}
          </h3>
          <span className="text-xs text-slate-400 tabular-nums">
            Extras: {scoreboard.extras.total} (W {scoreboard.extras.wides}, NB {scoreboard.extras.noBalls}, B{' '}
            {scoreboard.extras.byes}, LB {scoreboard.extras.legByes})
          </span>
        </div>

        <div className="overflow-x-auto" tabIndex={0} aria-label="Scrollable bowling scorecard">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-2 font-semibold">Bowler</th>
                <th className="px-2 py-2 text-right font-semibold">O</th>
                <th className="px-2 py-2 text-right font-semibold">R</th>
                <th className="px-2 py-2 text-right font-semibold">W</th>
                <th className="py-2 pl-2 text-right font-semibold">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {scoreboard.bowlers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                    No bowling statistics yet
                  </td>
                </tr>
              ) : (
                scoreboard.bowlers.map((bw) => (
                  <tr key={bw.name} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-2 font-medium text-slate-100">
                      {bw.name}
                      {bw.name === scoreboard.currentBowler && (
                        <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      )}
                    </td>
                    <td className="px-2 py-2 text-right text-slate-300 tabular-nums">{bw.overs}</td>
                    <td className="px-2 py-2 text-right text-slate-300 tabular-nums">{bw.runsConceded}</td>
                    <td className="px-2 py-2 text-right font-bold text-white tabular-nums">{bw.wickets}</td>
                    <td className="py-2 pl-2 text-right text-sky-300 tabular-nums">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
