'use client';

import React, { useState } from 'react';
import { Sparkles, Send, Database } from 'lucide-react';
import { api, ApiError } from '@/lib/api';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many boundaries have been hit?',
  'What happened in the last over?',
];

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  source?: string;
}

export function AskMatchPanel({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [entries, setEntries] = useState<QaEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function ask(q: string) {
    const trimmed = q.trim();
    if (trimmed.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setEntries((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: trimmed,
          answer: res.answer,
          source: res.source,
        },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reach Ask the Match assistant.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="surface-card space-y-4 p-4 sm:p-5" aria-label="Ask the Match AI assistant">
      <div className="flex items-center gap-2">
        <Sparkles className="h-4.5 w-4.5 text-emerald-400" aria-hidden="true" />
        <h3 className="text-sm font-bold uppercase tracking-wider text-white">Ask the Match</h3>
      </div>

      <p className="text-xs text-slate-400">
        Answers are strictly grounded in live stored match statistics.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((sq) => (
          <button
            key={sq}
            type="button"
            disabled={loading}
            onClick={() => void ask(sq)}
            className="focus-ring rounded-full border border-slate-700/80 bg-slate-900/70 px-3 py-1 text-xs font-medium text-slate-200 transition hover:border-emerald-400/50 hover:text-emerald-300 disabled:opacity-50"
          >
            {sq}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
        className="flex gap-2"
      >
        <label htmlFor={`ask-input-${matchId}`} className="sr-only">
          Ask a question about the match
        </label>
        <input
          id={`ask-input-${matchId}`}
          type="text"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, wickets, run rate..."
          className="focus-ring min-w-0 flex-1 rounded-xl border border-slate-700/80 bg-slate-900/80 px-3.5 py-2 text-sm text-white placeholder-slate-500"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          aria-label="Ask the Match"
          className="focus-ring inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {error && (
        <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      <div
        className="feed-scroll max-h-[320px] space-y-2.5 overflow-y-auto pr-1"
        role="log"
        aria-label="Ask the Match answers"
        aria-live="polite"
        aria-relevant="additions"
        aria-busy={loading}
        tabIndex={0}
      >
        {loading && (
          <div className="animate-pulse rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-300">
            Checking stored match data...
          </div>
        )}
        {entries.length === 0 && !loading ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
            Pick a suggested question above or ask anything about the match.
          </div>
        ) : (
          entries.map((entry) => (
            <article
              key={entry.id}
              className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 text-xs sm:text-sm"
            >
              <p className="font-semibold text-emerald-300">{entry.question}</p>
              <p className="mt-1.5 leading-relaxed text-slate-100">{entry.answer}</p>
              {entry.source && (
                <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  {entry.source === 'sql' ? (
                    <Database className="h-2.5 w-2.5 text-emerald-400" />
                  ) : (
                    <Sparkles className="h-2.5 w-2.5 text-sky-400" />
                  )}
                  {entry.source === 'sql' ? 'Verified Stats' : entry.source === 'ai' ? 'AI Grounded' : 'Unavailable'}
                </div>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
