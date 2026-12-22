import { logger } from '../../config/logger';
import { MatchService } from '../matches/matches.service';
import { PersistedBallResult } from '../matches/matches.types';
import { generateOutcome, SimulatedOutcome } from './outcomes';

interface SimulatorHandle {
  matchId: string;
  intervalMs: number;
  timer: NodeJS.Timeout | null;
  stopped: boolean;
  inFlight: boolean;
  startedAt: Date;
  ballsEmitted: number;
}

export interface SimulatorStatus {
  matchId: string;
  running: boolean;
  intervalMs: number;
  startedAt: string | null;
  ballsEmitted: number;
}

export interface SimulatorOptions {
  defaultIntervalMs?: number;
  rng?: () => number;
  outcomeGenerator?: (rng?: () => number) => SimulatedOutcome;
}

export class SimulatorService {
  private readonly handles = new Map<string, SimulatorHandle>();
  private readonly defaultIntervalMs: number;
  private readonly rng: () => number;
  private readonly outcomeGenerator: (rng?: () => number) => SimulatedOutcome;

  constructor(
    private readonly matchService: MatchService,
    options: SimulatorOptions = {}
  ) {
    this.defaultIntervalMs = options.defaultIntervalMs ?? 2500;
    this.rng = options.rng ?? Math.random;
    this.outcomeGenerator = options.outcomeGenerator ?? generateOutcome;
  }

  isRunning(matchId: string): boolean {
    const handle = this.handles.get(matchId);
    return Boolean(handle && !handle.stopped);
  }

  getStatus(matchId: string): SimulatorStatus {
    const handle = this.handles.get(matchId);
    if (!handle || handle.stopped) {
      return {
        matchId,
        running: false,
        intervalMs: this.defaultIntervalMs,
        startedAt: null,
        ballsEmitted: handle?.ballsEmitted ?? 0,
      };
    }

    return {
      matchId,
      running: true,
      intervalMs: handle.intervalMs,
      startedAt: handle.startedAt.toISOString(),
      ballsEmitted: handle.ballsEmitted,
    };
  }

  /**
   * Starts a single non-overlapping simulation loop for matchId.
   * Safe to call multiple times: never creates duplicate loops.
   */
  start(
    matchId: string,
    intervalMs: number = this.defaultIntervalMs
  ): { started: boolean; status: 'started' | 'already_running'; simulator: SimulatorStatus } {
    if (this.isRunning(matchId)) {
      return {
        started: false,
        status: 'already_running',
        simulator: this.getStatus(matchId),
      };
    }

    const safeIntervalMs = Math.min(Math.max(intervalMs, 50), 3000);
    const handle: SimulatorHandle = {
      matchId,
      intervalMs: safeIntervalMs,
      timer: null,
      stopped: false,
      inFlight: false,
      startedAt: new Date(),
      ballsEmitted: 0,
    };
    this.handles.set(matchId, handle);

    logger.info('Ball simulator started', { matchId, intervalMs: safeIntervalMs });

    const scheduleNext = () => {
      if (handle.stopped) return;
      handle.timer = setTimeout(() => {
        void runTick();
      }, handle.intervalMs);
      handle.timer.unref?.();
    };

    const runTick = async () => {
      if (handle.stopped || handle.inFlight) return;
      handle.inFlight = true;
      try {
        await this.emitOne(matchId);
        handle.ballsEmitted += 1;
      } catch (err) {
        logger.error('Simulator tick failed', {
          matchId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        handle.inFlight = false;
        scheduleNext();
      }
    };

    // Emit the first delivery promptly on start, then continue every intervalMs.
    scheduleNext();

    return {
      started: true,
      status: 'started',
      simulator: this.getStatus(matchId),
    };
  }

  stop(matchId: string): { stopped: boolean; simulator: SimulatorStatus } {
    const handle = this.handles.get(matchId);
    if (!handle || handle.stopped) {
      return { stopped: false, simulator: this.getStatus(matchId) };
    }

    handle.stopped = true;
    if (handle.timer) {
      clearTimeout(handle.timer);
      handle.timer = null;
    }

    logger.info('Ball simulator stopped', { matchId, ballsEmitted: handle.ballsEmitted });
    return { stopped: true, simulator: this.getStatus(matchId) };
  }

  stopAll(): void {
    for (const matchId of Array.from(this.handles.keys())) {
      this.stop(matchId);
    }
  }

  async emitOne(matchId: string): Promise<PersistedBallResult> {
    const outcome = this.outcomeGenerator(this.rng);
    return this.matchService.recordSimulatedDelivery(matchId, outcome, {
      loopForever: true,
    });
  }
}
