// Chess games in SQLite: games in progress survive restarts, finished ones make up everyone's record.
import { db } from '../db.js';
import type { ChessColor, ChessEndReason, ChessRecord, ChessResult } from '../protocol.js';
import type { SavedGame } from './game.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS chess_games (
    id              TEXT PRIMARY KEY,
    room_id         TEXT NOT NULL,
    white_device    TEXT NOT NULL,
    white_name      TEXT NOT NULL,
    black_device    TEXT NOT NULL,
    black_name      TEXT NOT NULL,
    base_ms         INTEGER,
    inc_ms          INTEGER,
    moves           TEXT NOT NULL,
    white_ms        INTEGER,
    black_ms        INTEGER,
    turn_started_at INTEGER NOT NULL,
    draw_offer      TEXT,
    cancel_offer    TEXT,
    status          TEXT NOT NULL,
    result          TEXT,
    reason          TEXT,
    started_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    ended_at        INTEGER
  );
  CREATE INDEX IF NOT EXISTS chess_by_room ON chess_games (room_id, status);
  CREATE INDEX IF NOT EXISTS chess_white ON chess_games (white_device, status);
  CREATE INDEX IF NOT EXISTS chess_black ON chess_games (black_device, status);
`);

/** An untimed game nobody touched for this long is dropped (no result), like old chat. */
export const UNTIMED_KEEP_DAYS = 30;
/** A finished game stays on the room's board this long, for anyone who joins right after. */
export const ENDED_SHOWN_MS = 5 * 60_000;

interface Row {
  id: string;
  room_id: string;
  white_device: string;
  white_name: string;
  black_device: string;
  black_name: string;
  base_ms: number | null;
  inc_ms: number | null;
  moves: string;
  white_ms: number | null;
  black_ms: number | null;
  turn_started_at: number;
  draw_offer: string | null;
  cancel_offer: string | null;
  status: string;
  result: string | null;
  reason: string | null;
  started_at: number;
  updated_at: number;
  ended_at: number | null;
}

const fromRow = (r: Row): SavedGame => ({
  id: r.id,
  roomId: r.room_id,
  white: { device: r.white_device, name: r.white_name },
  black: { device: r.black_device, name: r.black_name },
  time: r.base_ms === null ? null : { baseMs: r.base_ms, incMs: r.inc_ms ?? 0 },
  moves: JSON.parse(r.moves) as string[],
  clocks: r.white_ms === null || r.black_ms === null ? null : { w: r.white_ms, b: r.black_ms },
  turnStartedAt: r.turn_started_at,
  drawOffer: r.draw_offer as ChessColor | null,
  cancelOffer: r.cancel_offer as ChessColor | null,
  status: r.status as SavedGame['status'],
  result: r.result as ChessResult | null,
  reason: r.reason as ChessEndReason | null,
  startedAt: r.started_at,
  updatedAt: r.updated_at,
  endedAt: r.ended_at,
});

export function saveGame(g: SavedGame) {
  db.prepare(
    `INSERT OR REPLACE INTO chess_games (id, room_id, white_device, white_name, black_device, black_name, base_ms, inc_ms, moves,
       white_ms, black_ms, turn_started_at, draw_offer, cancel_offer, status, result, reason, started_at, updated_at, ended_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    g.id,
    g.roomId,
    g.white.device,
    g.white.name,
    g.black.device,
    g.black.name,
    g.time?.baseMs ?? null,
    g.time?.incMs ?? null,
    JSON.stringify(g.moves),
    g.clocks?.w ?? null,
    g.clocks?.b ?? null,
    g.turnStartedAt,
    g.drawOffer,
    g.cancelOffer,
    g.status,
    g.result,
    g.reason,
    g.startedAt,
    g.updatedAt,
    g.endedAt,
  );
}

export function activeGame(roomId: string): SavedGame | null {
  const r = db.prepare(`SELECT * FROM chess_games WHERE room_id = ? AND status = 'active' LIMIT 1`).get(roomId) as Row | undefined;
  return r ? fromRow(r) : null;
}

/** The room's game in progress, else the one that just ended (if it ended recently). */
export function shownGame(roomId: string, now: number): SavedGame | null {
  const active = activeGame(roomId);
  if (active) return active;
  const r = db
    .prepare(`SELECT * FROM chess_games WHERE room_id = ? AND status = 'ended' AND ended_at >= ? ORDER BY ended_at DESC LIMIT 1`)
    .get(roomId, now - ENDED_SHOWN_MS) as Row | undefined;
  return r ? fromRow(r) : null;
}

export function gameById(id: string): SavedGame | null {
  const r = db.prepare('SELECT * FROM chess_games WHERE id = ?').get(id) as Row | undefined;
  return r ? fromRow(r) : null;
}

/** Every timed game in progress (their clocks are watched). */
export function activeTimedGames(): SavedGame[] {
  return (db.prepare(`SELECT * FROM chess_games WHERE status = 'active' AND base_ms IS NOT NULL`).all() as unknown as Row[]).map(fromRow);
}

/** Wins, losses and draws of one device (games called off don't count). */
export function recordOf(device: string): ChessRecord {
  const r = db
    .prepare(
      `SELECT
         SUM(CASE WHEN (white_device = ?1 AND result = '1-0') OR (black_device = ?1 AND result = '0-1') THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN (white_device = ?1 AND result = '0-1') OR (black_device = ?1 AND result = '1-0') THEN 1 ELSE 0 END) AS losses,
         SUM(CASE WHEN result = '1/2-1/2' THEN 1 ELSE 0 END) AS draws
       FROM chess_games WHERE status = 'ended' AND (white_device = ?1 OR black_device = ?1)`,
    )
    .get(device) as { wins: number | null; losses: number | null; draws: number | null };
  return { wins: r.wins ?? 0, losses: r.losses ?? 0, draws: r.draws ?? 0 };
}

/** Drops untimed games nobody has touched for a month. */
export function pruneChess(now = Date.now()) {
  db.prepare(`DELETE FROM chess_games WHERE status = 'active' AND base_ms IS NULL AND updated_at < ?`).run(
    now - UNTIMED_KEEP_DAYS * 24 * 60 * 60 * 1000,
  );
}
