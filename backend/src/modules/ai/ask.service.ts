import { AppError } from '../../middleware/errorHandler';
import { MatchService } from '../matches/matches.service';
import { BallRecord, MatchRecord } from '../matches/matches.types';
import { computeMatchScoreboard } from '../scoring/scoring.engine';
import { MatchScoreboard } from '../scoring/scoring.types';
import { AiClient } from './ai.client';
import { UserSlidingWindowLimiter } from '../chat/chat.rateLimiter';

export interface AskMatchResult {
  answer: string;
  source: 'sql' | 'ai' | 'unavailable';
}

interface OverAggregate {
  innings: number;
  overNumber: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  extras: number;
  ballCount: number;
}

const UNAVAILABLE_ANSWER =
  'This information is unavailable in the stored match data.';

const ASK_SYSTEM_PROMPT = [
  'You are Krikbuzz Live Ask the Match assistant.',
  'Answer the user question concisely using ONLY the supplied JSON match statistics.',
  'NEVER invent player names, scores, overs, events, or historical trivia.',
  `If the supplied JSON does not contain the answer, respond exactly: "${UNAVAILABLE_ANSWER}"`,
].join(' ');

const NUMBER_WORD_VALUES: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

export class AskRateLimitError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super(429, 'Too many Ask the Match requests. Please try again later.', 'RATE_LIMITED');
  }
}

function answerContainsUnverifiedNumbers(answer: string, context: unknown): boolean {
  const factNumbers = new Set(
    (JSON.stringify(context).match(/\d+(?:\.\d+)?/g) ?? []).map((value) => Number(value))
  );
  const answerNumbers = answer.match(/\b\d[\d,]*(?:\.\d+)?\b/g) ?? [];
  const answerWords = answer.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  return (
    answerNumbers.some((value) => !factNumbers.has(Number(value.replace(/,/g, '')))) ||
    answerWords.some(
      (word) => word in NUMBER_WORD_VALUES && !factNumbers.has(NUMBER_WORD_VALUES[word])
    )
  );
}

function isMatchDataQuestion(question: string): boolean {
  const normalized = question.toLowerCase();
  if (
    /\b(weather|forecast|history|historical|world cup|venue|pitch|toss|injury|will|predict|prediction|winning|winner)\b/.test(
      normalized
    )
  ) {
    return false;
  }
  return /\b(match|score|run|wicket|over|innings|ball|batter|batsman|bowler|team|boundary|six|four|delivery|target|extra|wide|bye|result|performance|summary|summar|recap|happen|situation|player)\b/.test(
    normalized
  );
}

function buildOverAggregates(balls: BallRecord[]): OverAggregate[] {
  const map = new Map<string, OverAggregate>();
  for (const ball of balls) {
    const key = `${ball.innings}:${ball.overNumber}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        innings: ball.innings,
        overNumber: ball.overNumber,
        runs: 0,
        wickets: 0,
        fours: 0,
        sixes: 0,
        extras: 0,
        ballCount: 0,
      };
      map.set(key, entry);
    }
    entry.runs += ball.runs;
    if (ball.isWicket) entry.wickets += 1;
    if (ball.batsmanRuns === 4) entry.fours += 1;
    if (ball.batsmanRuns === 6) entry.sixes += 1;
    entry.extras += ball.extras;
    entry.ballCount += 1;
  }

  return Array.from(map.values()).sort((a, b) =>
    a.innings !== b.innings ? a.innings - b.innings : a.overNumber - b.overNumber
  );
}

function getAllBatsmen(scoreboard: MatchScoreboard) {
  return [...scoreboard.firstInnings.batsmen, ...(scoreboard.secondInnings?.batsmen ?? [])];
}

function getAllBowlers(scoreboard: MatchScoreboard) {
  return [...scoreboard.firstInnings.bowlers, ...(scoreboard.secondInnings?.bowlers ?? [])];
}

/**
 * Resolves deterministic cricket statistics directly from computed PostgreSQL match state
 * so factual questions never depend on LLM math or risk hallucination.
 */
function answerDeterministicQuestion(
  question: string,
  scoreboard: MatchScoreboard,
  balls: BallRecord[]
): string | null {
  const q = question.toLowerCase();
  const hasBalls = balls.length > 0;
  const overs = buildOverAggregates(balls);
  const allBatsmen = getAllBatsmen(scoreboard);
  const allBowlers = getAllBowlers(scoreboard);

  // Top scorer
  if (/(top|highest|leading)\s+scor|most\s+runs/.test(q)) {
    if (!hasBalls || allBatsmen.length === 0) {
      return 'No batting statistics are available yet because no deliveries have been bowled.';
    }
    const maxRuns = Math.max(...allBatsmen.map((b) => b.runs));
    const leaders = allBatsmen.filter((b) => b.runs === maxRuns);
    const names = leaders.map((b) => `${b.name} (${b.runs} off ${b.ballsFaced} balls)`).join(', ');
    return leaders.length === 1
      ? `The top scorer is ${names}.`
      : `Top scorers are tied: ${names}.`;
  }

  // Most sixes
  if (/most\s+six/.test(q)) {
    if (!hasBalls || allBatsmen.length === 0) {
      return 'No sixes have been recorded yet because no deliveries have been bowled.';
    }
    const maxSixes = Math.max(...allBatsmen.map((b) => b.sixes));
    if (maxSixes === 0) {
      return 'No sixes have been hit in this match yet.';
    }
    const leaders = allBatsmen.filter((b) => b.sixes === maxSixes);
    const names = leaders.map((b) => `${b.name} (${maxSixes})`).join(', ');
    return leaders.length === 1
      ? `${names} has hit the most sixes.`
      : `Players tied for most sixes: ${names}.`;
  }

  // Most wickets / top bowler
  if (/(most|top|leading)\s+wicket|best\s+bowler/.test(q)) {
    if (!hasBalls || allBowlers.length === 0) {
      return 'No bowling statistics are available yet.';
    }
    const maxWickets = Math.max(...allBowlers.map((b) => b.wickets));
    if (maxWickets === 0) {
      return 'No bowler has taken a wicket yet.';
    }
    const leaders = allBowlers.filter((b) => b.wickets === maxWickets);
    const names = leaders
      .map((b) => `${b.name} (${b.wickets}/${b.runsConceded} in ${b.overs} overs)`)
      .join(', ');
    return `Top wicket-taker${leaders.length > 1 ? 's' : ''}: ${names}.`;
  }

  // Boundaries count
  if (/how\s+many\s+boundar|total\s+boundar|how\s+many\s+four|how\s+many\s+six/.test(q)) {
    if (!hasBalls) return 'No boundaries have been hit yet.';
    const fours = balls.filter((b) => b.batsmanRuns === 4).length;
    const sixes = balls.filter((b) => b.batsmanRuns === 6).length;
    if (/four/.test(q) && !/six|boundar/.test(q)) {
      return `${fours} four${fours === 1 ? '' : 's'} have been hit so far.`;
    }
    if (/six/.test(q) && !/four|boundar/.test(q)) {
      return `${sixes} six${sixes === 1 ? '' : 'es'} have been hit so far.`;
    }
    return `${fours + sixes} boundaries have been hit so far (${fours} fours and ${sixes} sixes).`;
  }

  // Previous / last over
  if (/(previous|last)\s+over/.test(q)) {
    if (overs.length === 0) {
      return 'No over has been completed yet.';
    }
    // Prefer the most recently completed over (the one before the active over if active is still ongoing).
    const activeBalls = balls.filter(
      (b) => b.innings === scoreboard.currentInnings && b.overNumber === scoreboard.currentOver
    );
    const activeLegalCount = activeBalls.filter((b) => b.isLegal).length;
    const candidate =
      activeLegalCount > 0 && activeLegalCount < 6 && overs.length >= 2
        ? overs[overs.length - 2]
        : overs[overs.length - 1];
    return `In innings ${candidate.innings}, over ${candidate.overNumber}: ${candidate.runs} run${candidate.runs === 1 ? '' : 's'}, ${candidate.wickets} wicket${candidate.wickets === 1 ? '' : 's'} (${candidate.fours} fours, ${candidate.sixes} sixes, ${candidate.extras} extras).`;
  }

  // Total wickets fallen
  if (/how\s+many\s+wicket|wickets?\s+(have\s+)?fallen|wickets?\s+down/.test(q)) {
    return `${scoreboard.battingTeam} have lost ${scoreboard.wickets} wicket${scoreboard.wickets === 1 ? '' : 's'} in innings ${scoreboard.currentInnings} (${scoreboard.totalRuns}/${scoreboard.wickets} in ${scoreboard.overs} overs).`;
  }

  if (/\bwho won\b|\bmatch result\b/.test(q)) {
    return scoreboard.result ?? 'No match result is available yet because the match is still in progress.';
  }

  // Current run rate
  if (/current\s+run\s+rate|\bcrr\b|run\s+rate/.test(q)) {
    return `The current run rate is ${scoreboard.runRate.toFixed(2)} runs per over (${scoreboard.totalRuns}/${scoreboard.wickets} in ${scoreboard.overs} overs).`;
  }

  // Extras
  if (/how\s+many\s+extras|total\s+extras/.test(q)) {
    const e = scoreboard.extras;
    return `${e.total} extras in the current innings (${e.wides} wides, ${e.noBalls} no-balls, ${e.byes} byes, ${e.legByes} leg-byes).`;
  }

  // Current score / target
  if (/what(?:'s|\s+is)\s+the\s+(current\s+)?score|current\s+score/.test(q)) {
    return `${scoreboard.battingTeam} are ${scoreboard.totalRuns}/${scoreboard.wickets} in ${scoreboard.overs} overs (CRR ${scoreboard.runRate.toFixed(2)}).`;
  }
  if (/target|required\s+runs|how\s+many\s+runs\s+(to\s+win|needed)/.test(q)) {
    if (scoreboard.target === null) {
      return 'No target has been set yet because the first innings is still in progress.';
    }
    if (scoreboard.result) {
      return `Target was ${scoreboard.target}. ${scoreboard.result}.`;
    }
    return `Target is ${scoreboard.target}. ${scoreboard.awayTeam} need ${scoreboard.requiredRuns} more run${scoreboard.requiredRuns === 1 ? '' : 's'}.`;
  }

  if (/\btotal runs\b|how many runs have (?:been )?scored|runs scored/.test(q)) {
    const matchRuns =
      scoreboard.firstInnings.totalRuns + (scoreboard.secondInnings?.totalRuns ?? 0);
    return `The match total is ${matchRuns} runs; ${scoreboard.battingTeam} have scored ${scoreboard.totalRuns} in the current innings.`;
  }

  return null;
}

function buildFactualContext(scoreboard: MatchScoreboard, match: MatchRecord, balls: BallRecord[]) {
  return {
    match: {
      id: match.id,
      name: match.name,
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      status: match.status,
      currentInnings: scoreboard.currentInnings,
      oversPerInnings: match.oversPerInnings,
      target: scoreboard.target,
      requiredRuns: scoreboard.requiredRuns,
      result: scoreboard.result,
    },
    currentScore: {
      battingTeam: scoreboard.battingTeam,
      bowlingTeam: scoreboard.bowlingTeam,
      runs: scoreboard.totalRuns,
      wickets: scoreboard.wickets,
      overs: scoreboard.overs,
      runRate: scoreboard.runRate,
      extras: scoreboard.extras,
    },
    firstInningsBatsmen: scoreboard.firstInnings.batsmen,
    firstInningsBowlers: scoreboard.firstInnings.bowlers,
    secondInningsBatsmen: scoreboard.secondInnings?.batsmen ?? [],
    secondInningsBowlers: scoreboard.secondInnings?.bowlers ?? [],
    overSummaries: buildOverAggregates(balls).slice(-10),
  };
}

export class AskMatchService {
  private readonly limiter = new UserSlidingWindowLimiter(10, 60_000);

  constructor(
    private readonly matchService: MatchService,
    private readonly aiClient: AiClient
  ) {}

  async ask(matchId: string, question: string, requesterKey = 'anonymous'): Promise<AskMatchResult> {
    const rate = this.limiter.consume(requesterKey);
    if (!rate.allowed) {
      throw new AskRateLimitError(rate.retryAfterSeconds);
    }

    const match = await this.matchService.getMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }

    const cycleBalls = await this.matchService.getCycleBalls(matchId, match.cycleNumber);
    const scoreboard = computeMatchScoreboard(cycleBalls, match);

    // 1. Answer deterministic statistical questions directly from persisted match data.
    const deterministic = answerDeterministicQuestion(question, scoreboard, cycleBalls);
    if (deterministic !== null) {
      return { answer: deterministic, source: 'sql' };
    }

    // 2. For open-ended match questions, provide strictly grounded JSON context to the LLM.
    if (!isMatchDataQuestion(question)) {
      return { answer: UNAVAILABLE_ANSWER, source: 'unavailable' };
    }
    if (!this.aiClient.isConfigured()) {
      return { answer: UNAVAILABLE_ANSWER, source: 'unavailable' };
    }

    const context = buildFactualContext(scoreboard, match, cycleBalls);
    const aiAnswer = await this.aiClient.generateText({
      feature: 'ask',
      systemPrompt: ASK_SYSTEM_PROMPT,
      userPrompt: `Match data JSON:\n${JSON.stringify(context)}\n\nQuestion: ${JSON.stringify(question)}`,
      maxTokens: 180,
      temperature: 0,
    });

    if (!aiAnswer) {
      return { answer: UNAVAILABLE_ANSWER, source: 'unavailable' };
    }

    if (
      aiAnswer.includes(UNAVAILABLE_ANSWER) ||
      answerContainsUnverifiedNumbers(aiAnswer, context)
    ) {
      return { answer: UNAVAILABLE_ANSWER, source: 'unavailable' };
    }

    return {
      answer: aiAnswer,
      source: 'ai',
    };
  }
}
