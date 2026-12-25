import { BallData } from './types';

export function formatBallOver(ball: Pick<BallData, 'overNumber' | 'ballNumber' | 'overDisplay'>): string {
  if (ball.overDisplay) return ball.overDisplay;
  return `${Math.max(0, ball.overNumber - 1)}.${Math.max(0, ball.ballNumber)}`;
}

export function getDeliveryLabel(ball: BallData): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.extras > 1 ? `${ball.extras}Wd` : 'Wd';
  if (ball.extraType === 'no_ball') return ball.batsmanRuns > 0 ? `Nb+${ball.batsmanRuns}` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.extras}B`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}Lb`;
  return String(ball.runs);
}

export function getTeamCode(teamName: string): string {
  const map: Record<string, string> = {
    India: 'IND',
    Australia: 'AUS',
    England: 'ENG',
    Pakistan: 'PAK',
    'New Zealand': 'NZ',
    'South Africa': 'SA',
    'Sri Lanka': 'SL',
    'West Indies': 'WI',
    Bangladesh: 'BAN',
    Afghanistan: 'AFG',
  };
  return map[teamName] ?? teamName.slice(0, 3).toUpperCase();
}

export function getTeamColor(teamName: string): string {
  const map: Record<string, string> = {
    India: 'from-sky-500 to-blue-700',
    Australia: 'from-amber-400 to-yellow-600',
    England: 'from-rose-500 to-red-700',
    Pakistan: 'from-emerald-500 to-green-700',
    'New Zealand': 'from-slate-500 to-slate-800',
    'South Africa': 'from-emerald-400 to-teal-700',
  };
  return map[teamName] ?? 'from-emerald-500 to-teal-700';
}

export function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}
