import { randomBytes, randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { caller } from '../call-auth.js';
import * as rules from '../chess/game.js';
import { activeGame, activeTimedGames, gameById, recordOf, saveGame, shownGame } from '../chess/store.js';
import { db } from '../db.js';
import type { CallControl } from '../livekit.js';
import { CHESS_TIMES, CHESS_TOPIC, type ChessChallenge, type ChessColor, type ChessMessage, type ChessState } from '../protocol.js';

/** How long a challenge waits for an answer. */
export const CHALLENGE_MS = 60_000;

const id = () => randomBytes(9).toString('base64url');
const encoder = new TextEncoder();

const timeSchema = z
  .object({ baseMs: z.number().int(), incMs: z.number().int() })
  .nullable()
  .refine((t) => t === null || CHESS_TIMES.some((c) => c.baseMs === t.baseMs && c.incMs === t.incMs), 'Unknown time control');

const challengeBody = z.object({
  to: z.object({ identity: z.string().min(1).max(128), name: z.string().trim().min(1).max(32) }),
  time: timeSchema,
  color: z.enum(['w', 'b', 'random']),
  /** your name now, if you renamed since joining */
  name: z.string().trim().min(1).max(32).optional(),
});
const square = z.string().regex(/^[a-h][1-8]$/);
const moveBody = z.object({ from: square, to: square, promotion: z.enum(['q', 'r', 'b', 'n']).optional() });
const answerBody = z.object({ action: z.enum(['offer', 'accept', 'decline']) });

const ERRORS: Record<rules.ChessErrorCode, number> = {
  not_your_turn: 409,
  illegal: 400,
  game_over: 409,
  not_player: 403,
  untimed_only: 400,
  nothing_to_answer: 409,
};

/**
 * Chess between two people in a call. The server keeps the game: it checks every move, runs the
 * clocks and keeps the result, then tells everyone in the call (players and watchers alike).
 */
export function chessRoutes(control: CallControl) {
  return async function (app: FastifyInstance) {
    const challenges = new Map<string, ChessChallenge & { roomId: string }>();

    const tell = (roomId: string, msg: ChessMessage, to?: string[]) =>
      control.send(roomId, CHESS_TOPIC, encoder.encode(JSON.stringify(msg)), to).catch((err: unknown) => app.log.warn({ err }, 'chess: could not reach the call'));
    const publish = (g: rules.SavedGame) => {
      saveGame(g);
      void tell(g.roomId, { t: 'game', game: rules.view(g, Date.now()) });
    };
    /** A game whose clock ran out ends before anything else happens to it. */
    const settle = (g: rules.SavedGame | null) => {
      if (!g) return g;
      const out = rules.flagged(g, Date.now());
      if (!out) return g;
      publish(out);
      return out;
    };

    // Clocks run out even when nobody makes a move.
    const timer = setInterval(() => {
      const now = Date.now();
      for (const g of activeTimedGames()) settle(g);
      for (const [key, c] of challenges) if (c.expiresAt < now) challenges.delete(key);
    }, 1000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));

    const roomExists = (roomId: string) => !!db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(roomId);
    const denied = { error: 'Not in this call', code: 'not_in_call' };
    async function who(req: FastifyRequest, reply: FastifyReply) {
      const roomId = (req.params as { id: string }).id;
      const person = await caller(req, roomId);
      if (!person || !roomExists(roomId)) {
        void reply.code(403).send(denied);
        return null;
      }
      return { ...person, roomId };
    }

    const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

    app.get('/api/rooms/:id/chess', limit(60), async (req, reply): Promise<ChessState | undefined> => {
      const me = await who(req, reply);
      if (!me) return;
      const now = Date.now();
      settle(activeGame(me.roomId));
      const game = shownGame(me.roomId, now);
      return {
        game: game && rules.view(game, now),
        record: recordOf(me.device),
        challenges: [...challenges.values()]
          .filter((c) => c.roomId === me.roomId && c.to.device === me.device && c.expiresAt > now)
          .map(({ roomId: _r, ...c }) => c),
      };
    });

    app.get('/api/rooms/:id/chess/record', limit(60), async (req, reply) => {
      const me = await who(req, reply);
      if (!me) return;
      return { record: recordOf(me.device) };
    });

    app.post('/api/rooms/:id/chess/challenges', limit(20), async (req, reply) => {
      const me = await who(req, reply);
      if (!me) return;
      const body = challengeBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid request' });
      const { to, time, color, name } = body.data;
      const toDevice = to.identity.split(':')[0] ?? to.identity;
      if (toDevice === me.device) return reply.code(400).send({ error: 'You cannot play yourself', code: 'chess_self' });
      if (settle(activeGame(me.roomId))?.status === 'active')
        return reply.code(409).send({ error: 'A game is already being played here', code: 'chess_busy' });
      // One open challenge per person: a new one replaces the old.
      for (const [key, c] of challenges)
        if (c.roomId === me.roomId && c.from.device === me.device) {
          challenges.delete(key);
          void tell(me.roomId, { t: 'withdrawn', challengeId: c.id }, [c.to.identity]);
        }
      const challenge: ChessChallenge = {
        id: id(),
        from: { identity: me.identity, device: me.device, name: name ?? me.name },
        to: { identity: to.identity, device: toDevice, name: to.name },
        time,
        color,
        expiresAt: Date.now() + CHALLENGE_MS,
      };
      challenges.set(challenge.id, { ...challenge, roomId: me.roomId });
      await tell(me.roomId, { t: 'challenge', challenge }, [to.identity]);
      return { challenge };
    });

    const openChallenge = (roomId: string, cid: string) => {
      const c = challenges.get(cid);
      if (!c || c.roomId !== roomId || c.expiresAt < Date.now()) return null;
      return c;
    };

    app.post('/api/rooms/:id/chess/challenges/:cid/accept', limit(20), async (req, reply) => {
      const me = await who(req, reply);
      if (!me) return;
      const c = openChallenge(me.roomId, (req.params as { cid: string }).cid);
      if (!c || c.to.device !== me.device) return reply.code(404).send({ error: 'This challenge is no longer open', code: 'chess_gone' });
      if (settle(activeGame(me.roomId))?.status === 'active')
        return reply.code(409).send({ error: 'A game is already being played here', code: 'chess_busy' });
      challenges.delete(c.id);
      const fromColor: ChessColor = c.color === 'random' ? (randomInt(2) ? 'w' : 'b') : c.color;
      const challenger = { device: c.from.device, name: c.from.name };
      const accepter = { device: me.device, name: me.name };
      const game = rules.newGame(
        {
          id: id(),
          roomId: me.roomId,
          white: fromColor === 'w' ? challenger : accepter,
          black: fromColor === 'w' ? accepter : challenger,
          time: c.time,
        },
        Date.now(),
      );
      publish(game);
      return { game: rules.view(game, Date.now()) };
    });

    app.post('/api/rooms/:id/chess/challenges/:cid/decline', limit(30), async (req, reply) => {
      const me = await who(req, reply);
      if (!me) return;
      const c = openChallenge(me.roomId, (req.params as { cid: string }).cid);
      if (!c || (c.to.device !== me.device && c.from.device !== me.device)) return { ok: true };
      challenges.delete(c.id);
      if (c.to.device === me.device) await tell(me.roomId, { t: 'declined', challengeId: c.id, by: c.to.name }, [c.from.identity]);
      else await tell(me.roomId, { t: 'withdrawn', challengeId: c.id }, [c.to.identity]);
      return { ok: true };
    });

    /** Runs one player's action on the room's game and tells the call. */
    async function act(req: FastifyRequest, reply: FastifyReply, run: (g: rules.SavedGame, color: ChessColor, now: number) => rules.Outcome) {
      const me = await who(req, reply);
      if (!me) return;
      const g = settle(gameById((req.params as { gid: string }).gid));
      if (!g || g.roomId !== me.roomId) return reply.code(404).send({ error: 'No such game', code: 'chess_gone' });
      const color = rules.colorOf(g, me.device);
      if (!color) return reply.code(403).send({ error: 'You are not playing in this game', code: 'not_player' });
      const now = Date.now();
      const out = run(g, color, now);
      if (!out.ok) return reply.code(ERRORS[out.code]).send({ error: out.code, code: `chess_${out.code}`, game: rules.view(g, now) });
      publish(out.game);
      return { game: rules.view(out.game, now) };
    }

    app.post('/api/rooms/:id/chess/games/:gid/move', limit(240), async (req, reply) => {
      const body = moveBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid request' });
      return act(req, reply, (g, color, now) => rules.move(g, color, body.data, now));
    });
    app.post('/api/rooms/:id/chess/games/:gid/resign', limit(30), (req, reply) => act(req, reply, rules.resign));
    app.post('/api/rooms/:id/chess/games/:gid/draw', limit(30), async (req, reply) => {
      const body = answerBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid request' });
      return act(req, reply, (g, color, now) => rules.draw(g, color, body.data.action, now));
    });
    app.post('/api/rooms/:id/chess/games/:gid/cancel', limit(30), async (req, reply) => {
      const body = answerBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid request' });
      return act(req, reply, (g, color, now) => rules.cancel(g, color, body.data.action, now));
    });
  };
}
