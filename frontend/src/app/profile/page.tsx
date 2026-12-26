'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogOut, Shield, Trophy, User } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/api';
import { PredictionItem } from '@/lib/types';

export default function ProfilePage() {
  const router = useRouter();
  const { user, token, isLoading, logout } = useAuth();
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);

  useEffect(() => {
    if (!token) return;
    api
      .getMyPredictions('demo', token)
      .then((res) => setPredictions(res.predictions))
      .catch(() => setPredictions([]));
  }, [token]);

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-2xl px-4 py-12 text-center text-sm text-slate-400"
      >
        Loading profile...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-14">
        <section className="surface-card p-6 text-center">
          <User className="mx-auto h-10 w-10 text-slate-500" />
          <h1 className="mt-3 text-lg font-bold text-white">Not signed in</h1>
          <p className="mt-1 text-sm text-slate-400">Log in to view your profile and prediction points.</p>
          <div className="mt-5 flex justify-center gap-2">
            <Link
              href="/login"
              className="focus-ring rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="focus-ring rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:border-slate-500"
            >
              Sign up
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const totalPoints = predictions.reduce((sum, p) => sum + (p.points ?? 0), 0);
  const exactCount = predictions.filter((p) => p.points === 10).length;

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 pt-6 pb-24 sm:px-6 md:pb-10">
      <section className="surface-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-2xl font-black text-slate-950">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
            <div>
              <h1 className="text-xl font-black text-white">{user.name}</h1>
              <p className="text-sm text-slate-400">{user.email}</p>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                <Shield className="h-3 w-3" aria-hidden="true" />
                {user.role}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              logout();
              router.push('/');
            }}
            className="focus-ring inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:border-rose-400/50 hover:text-rose-200"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Log out
          </button>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="text-xl font-black text-emerald-400 tabular-nums">{totalPoints}</div>
            <div className="text-[11px] text-slate-400">Points</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="text-xl font-black text-white tabular-nums">{exactCount}</div>
            <div className="text-[11px] text-slate-400">Exact Picks</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="text-xl font-black text-sky-300 tabular-nums">{predictions.length}</div>
            <div className="text-[11px] text-slate-400">Total Picks</div>
          </div>
        </div>
      </section>

      <section className="surface-card p-6">
        <div className="mb-3 flex items-center gap-2">
          <Trophy className="h-4.5 w-4.5 text-amber-400" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Prediction History (Demo Match)
          </h2>
        </div>

        {predictions.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No predictions yet. Head to{' '}
            <Link href="/predictions" className="text-emerald-400 hover:underline">
              Predictions
            </Link>{' '}
            to make your first pick!
          </p>
        ) : (
          <ul className="space-y-2">
            {predictions.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/40 px-4 py-2.5 text-xs sm:text-sm"
              >
                <span className="text-slate-300 tabular-nums">
                  Innings {p.innings}, Over {p.overNumber} · Picked{' '}
                  <strong className="text-white">{p.bucket}</strong>
                  {p.actualRuns !== null && (
                    <span className="text-slate-500"> (actual {p.actualRuns})</span>
                  )}
                </span>
                <span
                  className={`font-bold tabular-nums ${
                    p.points === null
                      ? 'text-amber-300'
                      : p.points === 10
                        ? 'text-emerald-400'
                        : p.points === 3
                          ? 'text-sky-300'
                          : 'text-slate-500'
                  }`}
                >
                  {p.points === null ? 'Pending' : `+${p.points} pts`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
