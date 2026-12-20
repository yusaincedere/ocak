// The rules of one game, as plain functions of its saved state and the time now (easy to test).
import { Chess } from 'chess.js';
import type { ChessColor, ChessEndReason, ChessGame, ChessPlayer, ChessResult, ChessTime } from '../protocol.js';

/** A game as the server keeps it. */
export interface SavedGame {
  id: string;
  roomId: string;
  white: ChessPlayer;
  black: ChessPlayer;
  time: ChessTime;
  moves: string[];
  /** timed games: ms left on each clock when the current turn started */
  clocks: { w: number; b: number } | null;
  /** when the side to move started thinking (ms since epoch) */
  turnStartedAt: number;
  drawOffer: ChessColor | null;
  cancelOffer: ChessColor | null;
  status: 'active' | 'ended';
  result: ChessResult | null;
  reason: ChessEndReason | null;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export type Outcome = { ok: true; game: SavedGame } | { ok: false; code: ChessErrorCode };
export type ChessErrorCode = 'not_your_turn' | 'illegal' | 'game_over' | 'not_player' | 'untimed_only' | 'nothing_to_answer';

const other = (c: ChessColor): ChessColor => (c === 'w' ? 'b' : 'w');
const winFor = (c: ChessColor): ChessResult => (c === 'w' ? '1-0' : '0-1');

export function newGame(g: { id: string; roomId: string; white: ChessPlayer; black: ChessPlayer; time: ChessTime }, now: number): SavedGame {
  return {
    ...g,
    moves: [],
    clocks: g.time ? { w: g.time.baseMs, b: g.time.baseMs } : null,
    turnStartedAt: now,
    drawOffer: null,
    cancelOffer: null,
    status: 'active',
    result: null,
    reason: null,
    startedAt: now,
    updatedAt: now,
    endedAt: null,
  };
}

/** The game's position after its moves. */
export function replay(moves: string[]) {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return chess;
}

export const turnOf = (g: SavedGame): ChessColor => (g.moves.length % 2 === 0 ? 'w' : 'b');

/** Which side this device plays, if any. */
export function colorOf(g: SavedGame, device: string): ChessColor | null {
  if (g.white.device === device) return 'w';
  if (g.black.device === device) return 'b';
  return null;
}

/** What players and watchers get: the position and the clocks as of `now`. */
export function view(g: SavedGame, now: number): ChessGame {
  const chess = replay(g.moves);
  const last = chess.history({ verbose: true }).at(-1);
  const turn = turnOf(g);
  let clocks = g.clocks && { ...g.clocks };
  if (clocks && g.status === 'active') clocks[turn] = Math.max(0, clocks[turn] - (now - g.turnStartedAt));
  return {
    id: g.id,
    white: g.white,
    black: g.black,
    time: g.time,
    moves: g.moves,
    fen: chess.fen(),
    turn,
    lastMove: last ? { from: last.from, to: last.to } : null,
    clocks,
    drawOffer: g.drawOffer,
    cancelOffer: g.cancelOffer,
    status: g.status,
    result: g.result,
    reason: g.reason,
    startedAt: g.startedAt,
    endedAt: g.endedAt,
  };
}

function end(g: SavedGame, result: ChessResult, reason: ChessEndReason, now: number): SavedGame {
  return { ...g, status: 'ended', result, reason, drawOffer: null, cancelOffer: null, updatedAt: now, endedAt: now };
}

/** A timed game whose side to move ran out of time ends (a draw if the other side has only a king). Otherwise null. */
export function flagged(g: SavedGame, now: number): SavedGame | null {
  if (g.status !== 'active' || !g.clocks) return null;
  const turn = turnOf(g);
  if (g.clocks[turn] - (now - g.turnStartedAt) > 0) return null;
  const onlyKing = replay(g.moves)
    .board()
    .flat()
    .filter((p) => p?.color === other(turn)).length === 1;
  const clocks = { ...g.clocks, [turn]: 0 };
  return end({ ...g, clocks }, onlyKing ? '1/2-1/2' : winFor(other(turn)), 'timeout', now);
}

export function move(g: SavedGame, color: ChessColor, m: { from: string; to: string; promotion?: string }, now: number): Outcome {
  if (g.status !== 'active') return { ok: false, code: 'game_over' };
  if (turnOf(g) !== color) return { ok: false, code: 'not_your_turn' };
  const chess = replay(g.moves);
  let san: string;
  try {
    san = chess.move({ from: m.from, to: m.to, promotion: m.promotion ?? 'q' }).san;
  } catch {
    return { ok: false, code: 'illegal' };
  }
  let clocks = g.clocks;
  if (clocks && g.time) clocks = { ...clocks, [color]: clocks[color] - (now - g.turnStartedAt) + g.time.incMs };
  let next: SavedGame = {
    ...g,
    moves: [...g.moves, san],
    clocks,
    turnStartedAt: now,
    // moving instead of answering turns down the other side's offers
    drawOffer: g.drawOffer === color ? color : null,
    cancelOffer: g.cancelOffer === color ? color : null,
    updatedAt: now,
  };
  if (chess.isCheckmate()) next = end(next, winFor(color), 'checkmate', now);
  else if (chess.isStalemate()) next = end(next, '1/2-1/2', 'stalemate', now);
  else if (chess.isInsufficientMaterial()) next = end(next, '1/2-1/2', 'material', now);
  else if (chess.isThreefoldRepetition()) next = end(next, '1/2-1/2', 'repetition', now);
  else if (chess.isDrawByFiftyMoves()) next = end(next, '1/2-1/2', 'fifty', now);
  return { ok: true, game: next };
}

export function resign(g: SavedGame, color: ChessColor, now: number): Outcome {
  if (g.status !== 'active') return { ok: false, code: 'game_over' };
  return { ok: true, game: end(g, winFor(other(color)), 'resign', now) };
}

/** Offer a draw, or accept / turn down the other side's offer. */
export function draw(g: SavedGame, color: ChessColor, action: 'offer' | 'accept' | 'decline', now: number): Outcome {
  if (g.status !== 'active') return { ok: false, code: 'game_over' };
  const theirs = g.drawOffer === other(color);
  if (action === 'offer') {
    if (theirs) return { ok: true, game: end(g, '1/2-1/2', 'agreed', now) };
    return { ok: true, game: { ...g, drawOffer: color, updatedAt: now } };
  }
  if (!theirs) return { ok: false, code: 'nothing_to_answer' };
  if (action === 'accept') return { ok: true, game: end(g, '1/2-1/2', 'agreed', now) };
  return { ok: true, game: { ...g, drawOffer: null, updatedAt: now } };
}

/** Untimed games: both agree to call the game off (no result). */
export function cancel(g: SavedGame, color: ChessColor, action: 'offer' | 'accept' | 'decline', now: number): Outcome {
  if (g.status !== 'active') return { ok: false, code: 'game_over' };
  if (g.time) return { ok: false, code: 'untimed_only' };
  const theirs = g.cancelOffer === other(color);
  if (action === 'offer') {
    if (theirs) return { ok: true, game: end(g, 'cancelled', 'cancelled', now) };
    return { ok: true, game: { ...g, cancelOffer: color, updatedAt: now } };
  }
  if (!theirs) return { ok: false, code: 'nothing_to_answer' };
  if (action === 'accept') return { ok: true, game: end(g, 'cancelled', 'cancelled', now) };
  return { ok: true, game: { ...g, cancelOffer: null, updatedAt: now } };
}
