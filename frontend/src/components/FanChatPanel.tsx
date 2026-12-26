'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MessageSquare, Send, ShieldAlert, Clock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ConnectionState } from '@/hooks/useMatchSocket';
import { api, ApiError } from '@/lib/api';
import { formatTimeShort } from '@/lib/scoring';
import { ChatMessage } from '@/lib/types';

export function FanChatPanel({
  matchId,
  messages,
  connectionState,
  onMessageSent,
  maxHeightClass = 'h-[360px]',
}: {
  matchId: string;
  messages: ChatMessage[];
  connectionState: ConnectionState;
  onMessageSent: (msg: ChatMessage) => void;
  maxHeightClass?: string;
}) {
  const { user, token } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [alert, setAlert] = useState<{ kind: 'moderation' | 'rate' | 'error'; message: string } | null>(
    null
  );
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !token) return;

    setSending(true);
    setAlert(null);
    try {
      const res = await api.postChat(matchId, trimmed, token);
      onMessageSent(res.message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setAlert({
            kind: 'moderation',
            message: `Blocked by moderation: ${err.message}`,
          });
        } else if (err.status === 429) {
          const wait = err.retryAfterSeconds ? `${err.retryAfterSeconds}s` : 'a few seconds';
          setAlert({
            kind: 'rate',
            message: `Slow down! Rate limit reached (5 msgs / 10s). Try again in ${wait}.`,
          });
        } else {
          setAlert({ kind: 'error', message: err.message });
        }
      } else {
        setAlert({ kind: 'error', message: 'Could not send message. Check your connection.' });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="surface-card flex flex-col p-4 sm:p-5" aria-label="Live fan chat">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4.5 w-4.5 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-white">Fan Chat</h3>
        </div>
        <span
          className={`text-[11px] font-semibold ${
            connectionState === 'connected' ? 'text-emerald-400' : 'text-amber-300'
          }`}
        >
          {connectionState === 'connected'
            ? 'Realtime'
            : connectionState === 'offline'
              ? 'Offline'
              : 'Reconnecting'}
        </span>
      </div>

      <div
        className={`feed-scroll flex-1 space-y-2 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 ${maxHeightClass}`}
        role="log"
        aria-label="Live fan chat messages"
        aria-live="polite"
        aria-relevant="additions"
        tabIndex={0}
      >
        {messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500">
            No messages yet. Start cheering for your team!
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={`rounded-lg px-3 py-2 text-xs sm:text-sm ${
                  isMine
                    ? 'ml-6 border border-emerald-500/30 bg-emerald-500/15'
                    : 'mr-6 border border-slate-800/80 bg-slate-900/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={`font-semibold ${isMine ? 'text-emerald-300' : 'text-sky-300'}`}>
                    {msg.userName}
                  </span>
                  <span className="text-slate-500 tabular-nums">
                    {formatTimeShort(msg.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-slate-100">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {alert && (
        <div
          role="alert"
          className={`mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            alert.kind === 'rate'
              ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          {alert.kind === 'rate' ? (
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{alert.message}</span>
        </div>
      )}

      {user ? (
        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <label htmlFor={`chat-input-${matchId}`} className="sr-only">
            Chat message
          </label>
          <input
            id={`chat-input-${matchId}`}
            type="text"
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share your reaction..."
            className="focus-ring min-w-0 flex-1 rounded-xl border border-slate-700/80 bg-slate-900/80 px-3.5 py-2 text-sm text-white placeholder-slate-500"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="Send chat message"
            className="focus-ring inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      ) : (
        <p className="mt-3 text-center text-xs text-slate-400">
          <Link href="/login" className="font-semibold text-emerald-400 hover:underline">
            Log in
          </Link>{' '}
          to join the live fan chat.
        </p>
      )}
    </section>
  );
}
