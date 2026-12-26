'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Award,
  MessageSquare,
  Radio,
  Sparkles,
  Target,
  User,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

const NAV_ITEMS = [
  { href: '/', label: 'Live', icon: Radio },
  { href: '/predictions', label: 'Predict', icon: Target },
  { href: '/leaderboard', label: 'Ranks', icon: Award },
  { href: '/chat', label: 'Chat', icon: MessageSquare },
  { href: '/ask', label: 'Ask AI', icon: Sparkles },
];

export function Navbar() {
  const pathname = usePathname();
  const { user } = useAuth();

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#060c17]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="focus-ring flex items-center gap-2.5 rounded-lg py-1"
            aria-label="Krikbuzz Live home"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-slate-950 shadow-lg shadow-emerald-950/50">
              <Activity className="h-5 w-5 stroke-[2.5]" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <div className="text-base font-extrabold tracking-tight text-white">
                KRIK<span className="text-emerald-400">BUZZ</span>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                Live Centre
              </div>
            </div>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === '/'
                  ? pathname === '/' || pathname.startsWith('/matches/')
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`focus-ring inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {user ? (
              <Link
                href="/profile"
                aria-current={pathname === '/profile' ? 'page' : undefined}
                className="focus-ring inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-sm font-medium text-slate-100 transition hover:border-emerald-400/50 hover:text-emerald-300"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden max-w-[120px] truncate sm:inline">{user.name}</span>
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="focus-ring rounded-lg px-3 py-1.5 text-sm font-medium text-slate-300 transition hover:text-white"
                >
                  Log in
                </Link>
                <Link
                  href="/signup"
                  className="focus-ring rounded-lg bg-emerald-500 px-3.5 py-1.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
                >
                  Sign up
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav
        className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-slate-800/90 bg-[#060c17]/95 px-2 py-2 backdrop-blur-md md:hidden"
        aria-label="Mobile navigation"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === '/'
              ? pathname === '/' || pathname.startsWith('/matches/')
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={`focus-ring flex flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isActive ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <Link
          href={user ? '/profile' : '/login'}
          aria-current={
            pathname === '/profile' || pathname === '/login' || pathname === '/signup'
              ? 'page'
              : undefined
          }
          className={`focus-ring flex flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
            pathname === '/profile' || pathname === '/login' || pathname === '/signup'
              ? 'text-emerald-400'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <User className="h-4.5 w-4.5" aria-hidden="true" />
          <span>{user ? 'Profile' : 'Sign in'}</span>
        </Link>
      </nav>
    </>
  );
}
