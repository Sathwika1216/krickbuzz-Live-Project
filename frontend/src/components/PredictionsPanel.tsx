'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Lock, Target, AlertCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { api, ApiError } from '@/lib/api';
import { MatchScoreboard, PredictionBucket, PredictionItem } from '@/lib/types';

const BUCKETS: Array<{ value: PredictionBucket; title: string; subtitle: string }> = [
  { value: '0-5', title: '0–5', subtitle: 'Tight over' },
  { value: '6-10', title: '6–10', subtitle: 'Steady scoring' },
  { value: '11+', title: '11+', subtitle: 'Big over' },
];

export function PredictionsPanel({
  matchId,
  scoreboard,
  onSubmitted,
}: {
  matchId: string;
  scoreboard: MatchScoreboard | null;
  onSubmitted?: () => void;
}) {
  const { user, token } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [history, setHistory] = useState<PredictionItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadMyPredictions = useCallback(async () => {
    if (!token) {
      setHistory([]);
      setHistoryError(null);
      setHistoryLoading(false);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await api.getMyPredictions(matchId, token);
      setHistory(res.predictions);
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'Unable to load your predictions.');
    } finally {
      setHistoryLoading(false);
    }
  }, [matchId, token]);

  useEffect(() => {
    void loadMyPredictions();
  }, [loadMyPredictions, scoreboard?.currentOver, scoreboard?.currentInnings]);

  const startsNextInnings = scoreboard?.status === 'innings_break';
  const targetInnings = scoreboard
    ? startsNextInnings
      ? scoreboard.currentInnings + 1
      : scoreboard.currentInnings
    : 1;
  const maxOvers = scoreboard?.oversPerInnings ?? 20;
  const lastStartedOver = scoreboard?.recentDeliveries.at(-1)?.overNumber ?? 0;
  const targetOver = scoreboard
    ? startsNextInnings
      ? 1
      : Math.min(maxOvers, lastStartedOver + 1)
    : 1;
  const overOutOfRange = scoreboard
    ? scoreboard.status === 'completed' ||
      (!startsNextInnings && lastStartedOver >= maxOvers)
    : false;

  const existingForNextOver = history.find(
    (p) =>
      p.innings === targetInnings &&
      p.overNumber === targetOver &&
      (!scoreboard || p.cycleNumber === scoreboard.cycleNumber)
  );

  const isLocked = overOutOfRange || Boolean(existingForNextOver);

  async function handleSubmit() {
    if (!token || !scoreboard) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(
        matchId,
        {
          innings: targetInnings,
          over: targetOver,
          bucket: selectedBucket,
        },
        token
      );
      setFeedback({
        type: 'success',
        text: `Prediction locked in: ${selectedBucket} runs for Innings ${targetInnings}, Over ${targetOver}.`,
      });
      await loadMyPredictions();
      onSubmitted?.();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'Unable to submit prediction. Please try again.';
      setFeedback({ type: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="surface-card space-y-4 p-4 sm:p-5" aria-label="Next over predictions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Target className="h-4.5 w-4.5 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-white">
            Next-Over Prediction
          </h3>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            isLocked
              ? 'border border-amber-400/30 bg-amber-500/15 text-amber-200'
              : 'border border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
          }`}
        >
          {isLocked ? <Lock className="h-3 w-3" /> : null}
          {overOutOfRange
            ? 'Innings closing'
            : `Inn ${targetInnings} · Over ${targetOver} ${existingForNextOver ? 'Submitted' : 'Open'}`}
        </span>
      </div>

      <p className="text-xs text-slate-400">
        Predict total runs in Over {targetOver}. Exact bucket: <strong className="text-emerald-300">10 pts</strong> · Adjacent: <strong className="text-sky-300">3 pts</strong> · Miss: <strong className="text-slate-300">0 pts</strong>.
      </p>

      {!user ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-center">
          <p className="text-sm text-slate-300">Log in to make predictions and climb the leaderboard.</p>
          <div className="mt-3 flex justify-center gap-2">
            <Link
              href="/login"
              className="focus-ring rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="focus-ring rounded-lg border border-slate-700 px-4 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
            >
              Create account
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Run bucket">
            {BUCKETS.map((b, index) => {
              const chosen = (existingForNextOver?.bucket ?? selectedBucket) === b.value;
              return (
                <button
                  key={b.value}
                  id={`prediction-bucket-${b.value}`}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  tabIndex={chosen ? 0 : -1}
                  disabled={isLocked || submitting}
                  onClick={() => setSelectedBucket(b.value)}
                  onKeyDown={(event) => {
                    const delta =
                      event.key === 'ArrowRight' || event.key === 'ArrowDown'
                        ? 1
                        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                          ? -1
                          : 0;
                    if (delta === 0) return;
                    event.preventDefault();
                    const next = (index + delta + BUCKETS.length) % BUCKETS.length;
                    setSelectedBucket(BUCKETS[next].value);
                    document.getElementById(`prediction-bucket-${BUCKETS[next].value}`)?.focus();
                  }}
                  className={`focus-ring flex flex-col items-center rounded-xl border px-3 py-3 text-center transition ${
                    chosen
                      ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-inner shadow-emerald-950/40'
                      : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:border-emerald-500/50 hover:text-white'
                  } disabled:cursor-not-allowed disabled:opacity-65`}
                >
                  <span className="text-lg font-black tabular-nums">{b.title}</span>
                  <span className="mt-0.5 text-[11px] text-slate-400">{b.subtitle}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isLocked || submitting || !scoreboard}
            onClick={handleSubmit}
            className="focus-ring w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-400"
          >
            {existingForNextOver
              ? `Locked: ${existingForNextOver.bucket} runs for Over ${targetOver}`
              : overOutOfRange
                ? 'Waiting for next innings'
                : submitting
                  ? 'Submitting...'
                  : `Submit ${selectedBucket} for Over ${targetOver}`}
          </button>

          {feedback && (
            <div
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                feedback.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Previous predictions */}
          <div className="border-t border-slate-800/80 pt-3">
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Your Recent Predictions
            </h4>
            {historyError && (
              <p role="alert" className="mb-2 text-xs text-rose-300">
                {historyError}
              </p>
            )}
            {historyLoading ? (
              <p role="status" aria-live="polite" className="text-xs text-slate-400">
                Loading your predictions...
              </p>
            ) : history.length === 0 ? (
              <p className="text-xs text-slate-500">No predictions submitted yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {history.slice(0, 6).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2 text-xs"
                  >
                    <span className="text-slate-300 tabular-nums">
                      Inn {item.innings} · Over {item.overNumber} —{' '}
                      <strong className="text-white">{item.bucket}</strong>
                      {item.actualRuns !== null && (
                        <span className="text-slate-400"> (actual: {item.actualRuns})</span>
                      )}
                    </span>
                    <span
                      className={`font-bold tabular-nums ${
                        item.points === null
                          ? 'text-amber-300'
                          : item.points === 10
                            ? 'text-emerald-400'
                            : item.points === 3
                              ? 'text-sky-300'
                              : 'text-slate-500'
                      }`}
                    >
                      {item.points === null ? 'Pending' : `+${item.points} pts`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
