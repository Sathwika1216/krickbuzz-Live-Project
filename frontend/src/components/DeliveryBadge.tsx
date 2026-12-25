import React from 'react';
import { getDeliveryLabel } from '@/lib/scoring';
import { BallData } from '@/lib/types';

function getBadgeStyle(ball: BallData): string {
  if (ball.isWicket) {
    return 'bg-rose-600 text-white border-rose-400/70 shadow-rose-950/60';
  }
  if (ball.extraType === 'wide' || ball.extraType === 'no_ball') {
    return 'bg-amber-500/20 text-amber-300 border-amber-400/40';
  }
  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    return 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40';
  }
  if (ball.batsmanRuns === 6) {
    return 'bg-emerald-500 text-slate-950 border-emerald-300/80 shadow-emerald-900/60';
  }
  if (ball.batsmanRuns === 4) {
    return 'bg-sky-500 text-slate-950 border-sky-300/80 shadow-sky-900/60';
  }
  if (ball.runs === 0) {
    return 'bg-slate-800/90 text-slate-300 border-slate-600/60';
  }
  if (ball.runs === 3) {
    return 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50';
  }
  if (ball.runs === 2) {
    return 'bg-teal-500/20 text-teal-200 border-teal-400/40';
  }
  return 'bg-slate-700/80 text-white border-slate-500/60';
}

export function DeliveryBadge({
  ball,
  size = 'md',
}: {
  ball: BallData;
  size?: 'sm' | 'md' | 'lg';
}) {
  const label = getDeliveryLabel(ball);
  const sizeClass =
    size === 'sm'
      ? 'h-7 min-w-7 px-1.5 text-[11px]'
      : size === 'lg'
        ? 'h-10 min-w-10 px-2.5 text-sm'
        : 'h-8 min-w-8 px-2 text-xs';

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-bold tracking-tight tabular-nums shadow-sm transition-transform ${sizeClass} ${getBadgeStyle(ball)}`}
      title={
        ball.isWicket
          ? `Wicket (${ball.wicketType ?? 'out'})`
          : ball.extraType
            ? `${ball.extraType.replace('_', ' ')} (+${ball.extras})`
            : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`
      }
      aria-label={
        ball.isWicket
          ? `Wicket`
          : ball.extraType
            ? `${ball.extraType.replace('_', ' ')}, ${ball.runs} runs`
            : `${ball.runs} runs`
      }
    >
      {label}
    </span>
  );
}
