import { describe, expect, it } from 'vitest';
import { createWebSocketUrl } from './realtimeUrl';
import { formatBallOver, getDeliveryLabel } from './scoring';
import { BallData } from './types';

function ball(overrides: Partial<BallData>): BallData {
  return {
    id: 'ball-1',
    matchId: 'demo',
    seq: 1,
    cycleNumber: 1,
    innings: 1,
    overNumber: 1,
    ballNumber: 1,
    overDisplay: '',
    batter: 'Batter',
    bowler: 'Bowler',
    runs: 0,
    batsmanRuns: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('scorecard display helpers', () => {
  it('formats a 1-indexed over as cricket notation', () => {
    expect(formatBallOver(ball({ overNumber: 5, ballNumber: 3 }))).toBe('4.3');
    expect(formatBallOver(ball({ overDisplay: '12.6' }))).toBe('12.6');
  });

  it('labels wickets and extras without treating them as plain runs', () => {
    expect(getDeliveryLabel(ball({ isWicket: true, runs: 0 }))).toBe('W');
    expect(getDeliveryLabel(ball({ extraType: 'wide', extras: 1, isLegal: false }))).toBe('Wd');
    expect(getDeliveryLabel(ball({ extraType: 'wide', extras: 2, isLegal: false }))).toBe('2Wd');
    expect(getDeliveryLabel(ball({ extraType: 'no_ball', extras: 1, batsmanRuns: 4, runs: 5 }))).toBe(
      'Nb+4'
    );
    expect(getDeliveryLabel(ball({ extraType: 'bye', extras: 1, runs: 1 }))).toBe('1B');
    expect(getDeliveryLabel(ball({ extraType: 'leg_bye', extras: 2, runs: 2 }))).toBe('2Lb');
    expect(getDeliveryLabel(ball({ runs: 4, batsmanRuns: 4 }))).toBe('4');
  });
});

describe('native websocket resume url', () => {
  it('uses ws or wss and resumes from the last contiguous sequence', () => {
    expect(createWebSocketUrl('http://localhost:4000', 'demo', 41)).toBe(
      'ws://localhost:4000/ws?matchId=demo&since=41'
    );
    expect(createWebSocketUrl('https://api.example.com/', 'demo', 0)).toBe(
      'wss://api.example.com/ws?matchId=demo&since=0'
    );
  });
});
