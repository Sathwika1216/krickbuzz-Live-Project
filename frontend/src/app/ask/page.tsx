'use client';

import React from 'react';
import { AskMatchPanel } from '@/components/AskMatchPanel';
import { LiveBadge } from '@/components/LiveBadge';
import { useMatchSocket } from '@/hooks/useMatchSocket';

export default function AskPage() {
  const { connectionState, scoreboard } = useMatchSocket('demo');

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 pt-6 pb-24 sm:px-6 md:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-white">Ask the Match</h1>
          <p className="mt-1 text-sm text-slate-400">
            {scoreboard
              ? `${scoreboard.homeTeam} vs ${scoreboard.awayTeam} · ${scoreboard.totalRuns}/${scoreboard.wickets} (${scoreboard.overs})`
              : 'Grounded AI assistant backed by live match statistics'}
          </p>
        </div>
        <LiveBadge state={connectionState} simulation />
      </div>
      <AskMatchPanel matchId="demo" />
    </div>
  );
}
