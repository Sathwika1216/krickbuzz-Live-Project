'use client';

import React from 'react';
import { Sparkles } from 'lucide-react';
import { formatBallOver } from '@/lib/scoring';
import { BallData, CommentaryItem } from '@/lib/types';
import { DeliveryBadge } from './DeliveryBadge';

interface BallFeedProps {
  balls: BallData[];
  commentaryBySeq: Record<number, CommentaryItem>;
  maxHeightClass?: string;
}

export function BallFeed({
  balls,
  commentaryBySeq,
  maxHeightClass = 'max-h-[480px]',
}: BallFeedProps) {
  return (
    <section
      className="surface-card flex flex-col overflow-hidden p-4 sm:p-5"
      aria-label="Ball by ball commentary"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold uppercase tracking-wider text-white">
          Ball-by-Ball Commentary
        </h3>
        <span className="text-xs text-slate-400 tabular-nums">{balls.length} recent</span>
      </div>

      <div
        className={`feed-scroll space-y-2.5 overflow-y-auto pr-1 ${maxHeightClass}`}
        role="log"
        aria-label="Recent deliveries"
        aria-live="polite"
        aria-relevant="additions text"
        tabIndex={0}
      >
        {balls.length === 0 ? (
          <div
            role="status"
            className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500"
          >
            Waiting for the next delivery...
          </div>
        ) : (
          balls.map((ball) => {
            const commentary = commentaryBySeq[ball.seq];
            return (
              <article
                key={ball.seq}
                className={`rounded-xl border p-3 transition-colors ${
                  ball.isWicket
                    ? 'border-rose-500/35 bg-rose-500/10'
                    : ball.batsmanRuns === 6
                      ? 'border-emerald-500/30 bg-emerald-500/10'
                      : ball.batsmanRuns === 4
                        ? 'border-sky-500/30 bg-sky-500/10'
                        : 'border-slate-800/80 bg-slate-950/40'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                    <span className="text-xs font-bold text-slate-300 tabular-nums">
                      {formatBallOver(ball)}
                    </span>
                    <DeliveryBadge ball={ball} size="sm" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white">
                        {ball.bowler} to {ball.batter}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        #{ball.seq} · Inn {ball.innings}
                      </span>
                    </div>

                    <p className="mt-1 text-xs leading-relaxed text-slate-300 sm:text-sm">
                      {commentary ? (
                        <span className="inline-flex items-start gap-1.5">
                          {commentary.source === 'ai' && (
                            <Sparkles
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                              aria-label="AI commentary"
                            />
                          )}
                          <span>{commentary.text}</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">
                          {ball.isWicket
                            ? `OUT! ${ball.wicketType?.replace(/_/g, ' ') ?? 'wicket'}`
                            : ball.extraType
                              ? `${ball.extraType.replace(/_/g, ' ')} (+${ball.extras} extra)`
                              : `${ball.runs} run${ball.runs === 1 ? '' : 's'} scored`}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
