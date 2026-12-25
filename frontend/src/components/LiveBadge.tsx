import React from 'react';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { ConnectionState } from '@/hooks/useMatchSocket';

export function LiveBadge({ state }: { state: ConnectionState }) {
  if (state === 'connected') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-emerald-300"
        role="status"
        aria-live="polite"
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
        LIVE
      </span>
    );
  }

  if (state === 'offline') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-rose-300"
        role="status"
        aria-live="polite"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        OFFLINE
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-amber-200"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      {state === 'reconnecting' ? 'RECONNECTING' : 'CONNECTING'}
    </span>
  );
}
