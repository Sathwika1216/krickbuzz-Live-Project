'use client';

import React from 'react';
import { PredictionsPanel } from '@/components/PredictionsPanel';
import { ScoreboardHero } from '@/components/ScoreboardHero';
import { useMatchSocket } from '@/hooks/useMatchSocket';

export default function PredictionsPage() {
  const {
    scoreboard,
    balls,
    commentaryBySeq,
    connectionState,
    lastSeq,
    lastUpdatedAt,
    isLoading,
    refreshLeaderboard,
  } = useMatchSocket('demo');
  const latestCommentary = balls[0] ? commentaryBySeq[balls[0].seq] ?? null : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 pt-5 pb-24 sm:px-6 md:pb-10">
      <ScoreboardHero
        scoreboard={scoreboard}
        recentBalls={balls}
        latestCommentary={latestCommentary}
        connectionState={connectionState}
        lastSeq={lastSeq}
        lastUpdatedAt={lastUpdatedAt}
        isLoading={isLoading}
        simulation
      />
      <PredictionsPanel
        matchId="demo"
        scoreboard={scoreboard}
        onSubmitted={() => void refreshLeaderboard()}
      />
    </div>
  );
}
