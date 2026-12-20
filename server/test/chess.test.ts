import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { CallControl } from '../src/livekit.js';
import type { ChessGame, ChessMessage } from '../src/protocol.js';

// Configure before the server modules load (they read env at import time).
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'ocak-chess-test-')), 'test.db');
process.env.ADMIN_KEY = 'admin-key-for-tests';
process.env.CREATE_CODE = '';
process.env.WEB_DIST = '/nonexistent';
process.env.NODE_ENV = 'test';

const sent: { roomId: string; to?: string[]; msg: ChessMessage }[] = [];
const control: CallControl = {
  people: async () => new Map(),
  mute: async () => false,
  kick: async () => false,
  end: async () => {},
  knock: async () => false,
  setVoice: async () => false,
  async send(roomId, _topic, data, to) {
    sent.push({ roomId, to, msg: JSON.parse(new TextDecoder().decode(data)) as ChessMessage });
  },
};

type Rules = typeof import('../src/chess/game.js');
let rules: Rules;
let app: FastifyInstance;
before(async () => {
  rules = await import('../src/chess/game.js');
  const { buildApp } = await import('../src/app.js');
  app = await buildApp({ logger: false, rateLimits: false, control });
});
after(() => app.close());

const white = { device: 'whitedev', name: 'Yusa' };
const black = { device: 'blackdev', name: 'Mert' };
const fresh = (time: { baseMs: number; incMs: number } | null = null, now = 0) =>
  rules.newGame({ id: 'g', roomId: 'r', white, black, time }, now);
function play(g: ReturnType<typeof fresh>, ...moves: [string, string][]) {
  for (const [from, to] of moves) {
    const out = rules.move(g, rules.turnOf(g), { from, to }, g.updatedAt);
    assert.ok(out.ok, `${from}-${to} should be legal`);
    g = out.game;
  }
  return g;
}

describe('chess rules', () => {
  test("fool's mate ends the game: black wins by checkmate", () => {
    const g = play(fresh(), ['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']);
    assert.equal(g.status, 'ended');
    assert.equal(g.result, '0-1');
    assert.equal(g.reason, 'checkmate');
    assert.deepEqual(g.moves, ['f3', 'e5', 'g4', 'Qh4#']);
  });

  test('illegal moves, moving out of turn and moving after the end are refused', () => {
    const g = fresh();
    assert.deepEqual(rules.move(g, 'w', { from: 'e2', to: 'e5' }, 0), { ok: false, code: 'illegal' });
    assert.deepEqual(rules.move(g, 'b', { from: 'e7', to: 'e5' }, 0), { ok: false, code: 'not_your_turn' });
    const over = rules.resign(g, 'w', 0);
    assert.ok(over.ok);
    assert.equal(over.game.result, '0-1');
    assert.deepEqual(rules.move(over.game, 'w', { from: 'e2', to: 'e4' }, 0), { ok: false, code: 'game_over' });
  });

  test('clocks: thinking time comes off, the increment goes on, and running out loses', () => {
    let g = fresh({ baseMs: 60_000, incMs: 2_000 }, 0);
    const out = rules.move(g, 'w', { from: 'e2', to: 'e4' }, 10_000);
    assert.ok(out.ok);
    g = out.game;
    assert.deepEqual(g.clocks, { w: 52_000, b: 60_000 });
    assert.equal(rules.view(g, 25_000).clocks?.b, 45_000);
    assert.equal(rules.flagged(g, 69_999), null);
    const flagged = rules.flagged(g, 70_000);
    assert.equal(flagged?.result, '1-0');
    assert.equal(flagged?.reason, 'timeout');
    assert.equal(flagged?.clocks?.b, 0);
    // untimed games never run out
    assert.equal(rules.flagged(fresh(null, 0), 10 ** 12), null);
  });

  test('running out of time on the first move still loses (the other side can mate)', () => {
    const g = rules.newGame({ id: 'g', roomId: 'r', white, black, time: { baseMs: 1000, incMs: 0 } }, 0);
    assert.equal(rules.flagged(g, 5000)?.result, '0-1');
  });

  test('a draw needs both sides; moving instead turns the offer down', () => {
    let g = fresh();
    let out = rules.draw(g, 'w', 'offer', 0);
    assert.ok(out.ok);
    assert.equal(out.game.drawOffer, 'w');
    assert.deepEqual(rules.draw(out.game, 'w', 'accept', 0), { ok: false, code: 'nothing_to_answer' });
    const declinedByMoving = play({ ...out.game }, ['e2', 'e4'], ['e7', 'e5']);
    assert.equal(declinedByMoving.drawOffer, null);
    out = rules.draw(g, 'b', 'offer', 0);
    assert.ok(out.ok);
    out = rules.draw(out.game, 'w', 'accept', 0);
    assert.ok(out.ok);
    assert.equal(out.game.result, '1/2-1/2');
    assert.equal(out.game.reason, 'agreed');
    g = out.game;
    assert.equal(g.status, 'ended');
  });

  test('only untimed games can be called off, and only when both agree', () => {
    assert.deepEqual(rules.cancel(fresh({ baseMs: 60_000, incMs: 0 }), 'w', 'offer', 0), { ok: false, code: 'untimed_only' });
    const asked = rules.cancel(fresh(), 'w', 'offer', 0);
    assert.ok(asked.ok);
    assert.equal(asked.game.status, 'active');
    const done = rules.cancel(asked.game, 'b', 'accept', 0);
    assert.ok(done.ok);
    assert.equal(done.game.result, 'cancelled');
  });

  test('a pawn reaching the last rank promotes to the chosen piece', () => {
    let g = play(fresh(), ['h2', 'h4'], ['g7', 'g5'], ['h4', 'g5'], ['g8', 'f6'], ['g5', 'g6'], ['f6', 'e4'], ['g6', 'g7'], ['e4', 'd6']);
    const out = rules.move(g, 'w', { from: 'g7', to: 'h8', promotion: 'n' }, 0);
    assert.ok(out.ok);
    g = out.game;
    assert.equal(g.moves.at(-1), 'gxh8=N');
  });
});

async function room() {
  return (await app.inject({ method: 'POST', url: '/api/rooms', payload: {} })).json() as { id: string; password: string };
}
async function enter(r: { id: string; password: string }, name: string, deviceId: string) {
  const res = await app.inject({ method: 'POST', url: `/api/rooms/${r.id}/join`, payload: { password: r.password, name, deviceId } });
  const token = res.json().token as string;
  const identity = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sub as string;
  return { token, identity, name };
}
const post = (url: string, token: string, payload: object = {}) =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload });
const get = (url: string, token: string) => app.inject({ url, headers: { authorization: `Bearer ${token}` } });

describe('chess in a call', () => {
  test('challenge, accept, play to the end; watchers see every move but cannot play; records count', async () => {
    const r = await room();
    const yusa = await enter(r, 'Yusa', 'yusadevice1');
    const mert = await enter(r, 'Mert', 'mertdevice1');
    const ayse = await enter(r, 'Ayşe', 'aysedevice1');
    const base = `/api/rooms/${r.id}/chess`;

    sent.length = 0;
    const c = await post(`${base}/challenges`, yusa.token, { to: { identity: mert.identity, name: 'Mert' }, time: { baseMs: 300_000, incMs: 0 }, color: 'w' });
    assert.equal(c.statusCode, 200);
    const challengeId = c.json().challenge.id as string;
    // only Mert is told about the challenge
    assert.deepEqual(sent.map((s) => [s.msg.t, s.to]), [['challenge', [mert.identity]]]);
    assert.equal((await get(base, mert.token)).json().challenges.length, 1);
    assert.equal((await get(base, ayse.token)).json().challenges.length, 0);

    // only the person challenged can accept
    assert.equal((await post(`${base}/challenges/${challengeId}/accept`, ayse.token)).statusCode, 404);
    const accepted = await post(`${base}/challenges/${challengeId}/accept`, mert.token);
    assert.equal(accepted.statusCode, 200);
    const game = accepted.json().game as ChessGame;
    assert.equal(game.white.name, 'Yusa');
    assert.equal(game.black.name, 'Mert');
    assert.equal(game.clocks?.b, 300_000);
    assert.ok(game.clocks!.w > 299_000); // white's clock is already running

    // one game at a time per room
    const busy = await post(`${base}/challenges`, ayse.token, { to: { identity: yusa.identity, name: 'Yusa' }, time: null, color: 'random' });
    assert.equal(busy.json().code, 'chess_busy');

    const move = (who: { token: string }, from: string, to: string) => post(`${base}/games/${game.id}/move`, who.token, { from, to });
    assert.equal((await move(ayse, 'e2', 'e4')).statusCode, 403); // a watcher
    assert.equal((await move(mert, 'e7', 'e5')).statusCode, 409); // not Mert's turn
    sent.length = 0;
    assert.equal((await move(yusa, 'f2', 'f3')).statusCode, 200);
    // the whole call (players and watchers) gets the new position
    assert.deepEqual(sent.map((s) => [s.msg.t, s.to]), [['game', undefined]]);
    await move(mert, 'e7', 'e5');
    await move(yusa, 'g2', 'g4');
    const mate = await move(mert, 'd8', 'h4');
    assert.equal(mate.json().game.result, '0-1');
    assert.equal(mate.json().game.reason, 'checkmate');

    // joining right after still shows the finished game
    assert.equal((await get(base, ayse.token)).json().game.status, 'ended');
    assert.deepEqual((await get(base, mert.token)).json().record, { wins: 1, losses: 0, draws: 0 });
    assert.deepEqual((await get(base, yusa.token)).json().record, { wins: 0, losses: 1, draws: 0 });
    assert.deepEqual((await get(base, ayse.token)).json().record, { wins: 0, losses: 0, draws: 0 });

    // a new game can start now
    const next = await post(`${base}/challenges`, ayse.token, { to: { identity: yusa.identity, name: 'Yusa' }, time: null, color: 'random' });
    assert.equal(next.statusCode, 200);
  });

  test('declining tells the challenger; a reconnect (new connection, same device) keeps playing', async () => {
    const r = await room();
    const a = await enter(r, 'A', 'adevice0001');
    const b = await enter(r, 'B', 'bdevice0001');
    const base = `/api/rooms/${r.id}/chess`;
    const c1 = (await post(`${base}/challenges`, a.token, { to: { identity: b.identity, name: 'B' }, time: null, color: 'b' })).json().challenge.id;
    sent.length = 0;
    await post(`${base}/challenges/${c1}/decline`, b.token);
    assert.deepEqual(sent.map((s) => [s.msg.t, s.to]), [['declined', [a.identity]]]);
    assert.equal((await post(`${base}/challenges/${c1}/accept`, b.token)).statusCode, 404);

    const c2 = (await post(`${base}/challenges`, a.token, { to: { identity: b.identity, name: 'B' }, time: null, color: 'b' })).json().challenge.id;
    const game = (await post(`${base}/challenges/${c2}/accept`, b.token)).json().game as ChessGame;
    assert.equal(game.white.device, 'bdevice0001');
    assert.equal(game.time, null);
    const bAgain = await enter(r, 'B', 'bdevice0001'); // B left and came back
    assert.equal((await post(`${base}/games/${game.id}/move`, bAgain.token, { from: 'e2', to: 'e4' })).statusCode, 200);
  });

  test('bad requests and outsiders are refused', async () => {
    const r = await room();
    const other = await room();
    const a = await enter(r, 'A', 'adevice0002');
    const stranger = await enter(other, 'S', 'sdevice0002');
    const base = `/api/rooms/${r.id}/chess`;
    assert.equal((await get(base, stranger.token)).statusCode, 403);
    assert.equal((await app.inject({ url: base })).statusCode, 403);
    // unknown time control, playing yourself
    assert.equal((await post(`${base}/challenges`, a.token, { to: { identity: 'x:1', name: 'X' }, time: { baseMs: 1, incMs: 0 }, color: 'w' })).statusCode, 400);
    assert.equal((await post(`${base}/challenges`, a.token, { to: { identity: a.identity, name: 'A' }, time: null, color: 'w' })).json().code, 'chess_self');
  });
});
