'use client';

import React, { useState } from 'react';
import { WifiOff, AlertTriangle } from 'lucide-react';
import { useMatchSocket } from '@/hooks/useMatchSocket';
import { AskMatchPanel } from './AskMatchPanel';
import { BallFeed } from './BallFeed';
import { FanChatPanel } from './FanChatPanel';
import { LeaderboardPanel } from './LeaderboardPanel';
import { PredictionsPanel } from './PredictionsPanel';
import { ScoreboardHero } from './ScoreboardHero';
import { ScorecardTables } from './ScorecardTables';

type SideTab = 'chat' | 'predict' | 'leaderboard' | 'ask';

const SIDE_TABS: Array<{ id: SideTab; label: string }> = [
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'leaderboard', label: 'Ranks' },
  { id: 'ask', label: 'Ask AI' },
];

export function MatchCentre({
  matchId = 'demo',
  initialFocus,
}: {
  matchId?: string;
  initialFocus?: SideTab;
}) {
  const {
    scoreboard,
    balls,
    commentaryBySeq,
    chatMessages,
    leaderboard,
    connectionState,
    lastSeq,
    lastUpdatedAt,
    isLoading,
    error,
    scoreboardFromCache,
    refreshLeaderboard,
    appendChatMessage,
  } = useMatchSocket(matchId);

  const [activeTab, setActiveTab] = useState<SideTab>(initialFocus ?? 'predict');

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % SIDE_TABS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + SIDE_TABS.length) % SIDE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SIDE_TABS.length - 1;
    }
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = SIDE_TABS[nextIndex];
    setActiveTab(nextTab.id);
    document.getElementById(`match-centre-tab-${nextTab.id}`)?.focus();
  }

  const latestBall = balls[0];
  const latestCommentary = latestBall ? commentaryBySeq[latestBall.seq] ?? null : null;

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 pt-5 pb-24 sm:px-6 md:pb-10">
      <h1 className="sr-only">Live cricket match centre</h1>

      {/* Offline / Reconnecting Banner */}
      {(connectionState === 'offline' || connectionState === 'reconnecting') && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium sm:text-sm ${
            connectionState === 'offline'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {connectionState === 'offline'
              ? 'You appear to be offline. Showing the last received score and waiting to reconnect.'
              : `Connection interrupted. Reconnecting and replaying any missed deliveries after seq #${lastSeq}...`}
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 sm:text-sm"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Broadcast Scoreboard Hero */}
      <ScoreboardHero
        scoreboard={scoreboard}
        recentBalls={balls}
        latestCommentary={latestCommentary}
        connectionState={connectionState}
        lastSeq={lastSeq}
        lastUpdatedAt={lastUpdatedAt}
        isLoading={isLoading}
        simulation={matchId === 'demo'}
      />

      {/* Main Split Layout */}
      <div className="grid gap-5 xl:grid-cols-[1.35fr_0.95fr]">
        <div className="space-y-5">
          <BallFeed balls={balls} commentaryBySeq={commentaryBySeq} />
          <ScorecardTables scoreboard={scoreboard} />
        </div>

        {/* Interactive Side Hub */}
        <aside className="space-y-4">
          <div
            className="grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
            role="tablist"
            aria-label="Match centre panels"
          >
            {SIDE_TABS.map((tab, index) => (
              <button
                key={tab.id}
                id={`match-centre-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls="match-centre-panel"
                tabIndex={activeTab === tab.id ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={`focus-ring rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  activeTab === tab.id
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            id="match-centre-panel"
            className="focus-ring rounded-xl"
            role="tabpanel"
            aria-labelledby={`match-centre-tab-${activeTab}`}
            tabIndex={0}
          >
            {activeTab === 'predict' && (
              <PredictionsPanel
                matchId={matchId}
                scoreboard={scoreboard}
                onSubmitted={() => void refreshLeaderboard()}
              />
            )}
            {activeTab === 'chat' && (
              <FanChatPanel
                matchId={matchId}
                messages={chatMessages}
                connectionState={connectionState}
                onMessageSent={appendChatMessage}
              />
            )}
            {activeTab === 'leaderboard' && (
              <LeaderboardPanel entries={leaderboard} isLoading={isLoading} />
            )}
            {activeTab === 'ask' && <AskMatchPanel matchId={matchId} />}
          </div>
        </aside>
      </div>
    </div>
  );
}
