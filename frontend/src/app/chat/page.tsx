'use client';

import React from 'react';
import { FanChatPanel } from '@/components/FanChatPanel';
import { LiveBadge } from '@/components/LiveBadge';
import { useMatchSocket } from '@/hooks/useMatchSocket';

export default function ChatPage() {
  const { chatMessages, connectionState, appendChatMessage, scoreboard } = useMatchSocket('demo');

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 pt-6 pb-24 sm:px-6 md:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-white">Live Fan Chat</h1>
          <p className="mt-1 text-sm text-slate-400">
            {scoreboard
              ? `${scoreboard.homeTeam} vs ${scoreboard.awayTeam} · AI moderated · 5 msgs / 10s`
              : 'AI moderated real-time chat'}
          </p>
        </div>
        <LiveBadge state={connectionState} simulation />
      </div>
      <FanChatPanel
        matchId="demo"
        messages={chatMessages}
        connectionState={connectionState}
        onMessageSent={appendChatMessage}
        maxHeightClass="h-[520px]"
      />
    </div>
  );
}
