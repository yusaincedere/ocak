// Chess in a call: the room's game as the server last told us, plus our own bits (challenges, board open).
import { useRoomContext } from '@livekit/components-react';
import { Chess } from 'chess.js';
import { ConnectionState, RoomEvent, type RemoteParticipant } from 'livekit-client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHESS_TOPIC,
  type ChessChallenge,
  type ChessColor,
  type ChessGame,
  type ChessMessage,
  type ChessRecord,
  type ChessTime,
} from '../../server/src/protocol';
import { api, ApiError } from './api';
import { translate } from './i18n';
import { deviceId } from './identity';
import { sounds } from './sounds';
import { useStore, type Call } from './store';

export type Square = string;
export const FILES = 'abcdefgh';

/** Which side this device plays in a game, if any. */
export function myColor(game: ChessGame | null, device: string): ChessColor | null {
  if (!game) return null;
  if (game.white.device === device) return 'w';
  if (game.black.device === device) return 'b';
  return null;
}

/** ms left on a clock, counting down from when we got the game. */
export function clockLeft(game: ChessGame, color: ChessColor, receivedAt: number, now: number) {
  if (!game.clocks) return null;
  const base = game.clocks[color];
  if (game.status !== 'active' || game.turn !== color) return base;
  return Math.max(0, base - (now - receivedAt));
}

/** "4:07", "0:09.4" under ten seconds. */
export function formatClock(ms: number) {
  if (ms < 10_000) return `0:0${(Math.floor(ms / 100) / 10).toFixed(1)}`;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The sound for a move, from its notation. */
export function moveSound(san: string): 'check' | 'capture' | 'move' {
  if (san.includes('+') || san.includes('#')) return 'check';
  if (san.includes('x')) return 'capture';
  return 'move';
}

/** Pieces on the board by square ("e4" → "wP"). */
export function piecesOf(fen: string): Map<Square, string> {
  const out = new Map<Square, string>();
  fen
    .split(' ')[0]!
    .split('/')
    .forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += Number(ch);
        else {
          out.set(`${FILES[f]}${8 - r}`, (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase());
          f++;
        }
      }
    });
  return out;
}

/** Where the piece on `from` may go (empty if it isn't the side to move). */
export function targetsFrom(fen: string, from: Square): { to: Square; promotion: boolean }[] {
  try {
    const chess = new Chess(fen);
    return chess
      .moves({ square: from as never, verbose: true })
      .filter((m, i, all) => all.findIndex((x) => x.to === m.to) === i)
      .map((m) => ({ to: m.to, promotion: !!m.promotion }));
  } catch {
    return [];
  }
}

/** The position after a move, to show it before the server answers (null if it isn't legal). */
export function predict(game: ChessGame, m: { from: Square; to: Square; promotion?: string }): ChessGame | null {
  try {
    const chess = new Chess(game.fen);
    const done = chess.move({ from: m.from, to: m.to, promotion: m.promotion ?? 'q' });
    return {
      ...game,
      fen: chess.fen(),
      moves: [...game.moves, done.san],
      turn: chess.turn(),
      lastMove: { from: done.from, to: done.to },
      drawOffer: game.drawOffer === game.turn ? game.drawOffer : null,
    };
  } catch {
    return null;
  }
}

export interface ChessApi {
  game: ChessGame | null;
  /** performance.now() when `game` arrived: clocks count down from there */
  receivedAt: number;
  me: ChessColor | null;
  record: ChessRecord | null;
  incoming: ChessChallenge[];
  /** the challenge we sent that is still waiting */
  outgoing: ChessChallenge | null;
  /** the board is on the stage */
  open: boolean;
  setOpen: (open: boolean) => void;
  challenge: (to: { identity: string; name: string }, time: ChessTime, color: ChessColor | 'random') => Promise<void>;
  withdraw: () => void;
  accept: (c: ChessChallenge) => Promise<void>;
  decline: (c: ChessChallenge) => void;
  move: (m: { from: Square; to: Square; promotion?: string }) => void;
  resign: () => void;
  draw: (action: 'offer' | 'accept' | 'decline') => void;
  cancel: (action: 'offer' | 'accept' | 'decline') => void;
  /** players of the game in progress, by device */
  playing: Set<string>;
}

export const ChessContext = createContext<ChessApi | null>(null);
export const useChess = () => useContext(ChessContext);

const decoder = new TextDecoder();
const notice = (err: unknown) =>
  useStore.getState().setNotice(err instanceof ApiError ? err.message : translate('common.somethingWrong'));

/** Keeps the room's chess in step with the server (one per call). */
export function useChessState(call: Call, connection: ConnectionState): ChessApi {
  const room = useRoomContext();
  const device = deviceId();
  const [game, setGameState] = useState<ChessGame | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [record, setRecord] = useState<ChessRecord | null>(null);
  const [incoming, setIncoming] = useState<ChessChallenge[]>([]);
  const [outgoing, setOutgoing] = useState<ChessChallenge | null>(null);
  const [open, setOpen] = useState(false);
  const gameRef = useRef<ChessGame | null>(null);
  const { roomId, token } = call;

  /** A newer game state arrived (from the server, or our own move shown early). */
  const setGame = useCallback(
    (next: ChessGame | null, fromServer = true) => {
      const prev = gameRef.current;
      // A late answer must not undo a newer state of the same game.
      if (next && prev && next.id === prev.id && fromServer && next.moves.length < prev.moves.length && next.status === prev.status) return;
      gameRef.current = next;
      setGameState(next);
      setReceivedAt(performance.now());
      if (!next) return;
      const mine = myColor(next, device);
      const isNew = !prev || prev.id !== next.id;
      if (isNew && next.status === 'active') setOpen(true);
      if (!mine || !prev || prev.id !== next.id) return;
      // Sounds are for the two players only; watchers just see the board change.
      // (our own moves already made their sound when we played them)
      const lastBy: ChessColor = (next.moves.length - 1) % 2 === 0 ? 'w' : 'b';
      if (fromServer && next.moves.length > prev.moves.length && lastBy !== mine) {
        const s = moveSound(next.moves.at(-1)!);
        sounds[s === 'check' ? 'chessCheck' : s === 'capture' ? 'chessCapture' : 'chessMove']();
      }
      if (prev.status === 'active' && next.status === 'ended') {
        sounds.chessEnd();
        api.chess.record(roomId, token).then((r) => setRecord(r.record), () => {});
      }
    },
    [device, roomId, token],
  );

  const load = useCallback(() => {
    api.chess.state(roomId, token).then(
      (s) => {
        setRecord(s.record);
        setIncoming(s.challenges);
        if (s.game) setGame(s.game);
      },
      () => {},
    );
  }, [roomId, token, setGame]);

  // On joining and after reconnecting, catch up with what happened meanwhile.
  useEffect(() => {
    if (connection === ConnectionState.Connected) load();
  }, [connection, load]);

  useEffect(() => {
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _k?: unknown, topic?: string) => {
      // Only the server speaks on this topic; anything a participant sends here is ignored.
      if (topic !== CHESS_TOPIC || from) return;
      let msg: ChessMessage;
      try {
        msg = JSON.parse(decoder.decode(payload)) as ChessMessage;
      } catch {
        return;
      }
      if (msg.t === 'game') {
        setGame(msg.game);
        setOutgoing(null);
        setIncoming([]);
      } else if (msg.t === 'challenge') {
        setIncoming((list) => [...list.filter((c) => c.from.device !== msg.challenge.from.device), msg.challenge]);
        sounds.chessChallenge();
      } else if (msg.t === 'declined') {
        setOutgoing((c) => (c?.id === msg.challengeId ? null : c));
        useStore.getState().setNotice(translate('chess.declined', { name: msg.by }));
      } else if (msg.t === 'withdrawn') {
        setIncoming((list) => list.filter((c) => c.id !== msg.challengeId));
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, setGame]);

  // Challenges run out quietly.
  useEffect(() => {
    if (!incoming.length && !outgoing) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setIncoming((list) => (list.some((c) => c.expiresAt < now) ? list.filter((c) => c.expiresAt >= now) : list));
      setOutgoing((c) => (c && c.expiresAt < now ? null : c));
    }, 1000);
    return () => clearInterval(timer);
  }, [incoming.length, outgoing]);

  const run = useCallback(
    (action: () => Promise<{ game: ChessGame }>) => {
      action().then(
        (r) => setGame(r.game),
        (err: unknown) => {
          notice(err);
          load(); // back to what the server has
        },
      );
    },
    [setGame, load],
  );

  const me = myColor(game, device);
  const playing = useMemo(
    () => new Set(game && game.status === 'active' ? [game.white.device, game.black.device] : []),
    [game],
  );
  const gameId = game?.id;
  const api_: ChessApi = {
    game,
    receivedAt,
    me,
    record,
    incoming,
    outgoing,
    open: open && !!game,
    setOpen,
    async challenge(to, time, color) {
      try {
        const name = useStore.getState().name ?? undefined;
        const r = await api.chess.challenge(roomId, token, { to, time, color, name });
        setOutgoing(r.challenge);
        useStore.getState().setNotice(translate('chess.sent', { name: to.name }));
      } catch (err) {
        notice(err);
      }
    },
    withdraw() {
      if (outgoing) void api.chess.decline(roomId, token, outgoing.id).catch(() => {});
      setOutgoing(null);
    },
    async accept(c) {
      setIncoming((list) => list.filter((x) => x.id !== c.id));
      try {
        setGame((await api.chess.accept(roomId, token, c.id)).game);
      } catch (err) {
        notice(err);
      }
    },
    decline(c) {
      setIncoming((list) => list.filter((x) => x.id !== c.id));
      void api.chess.decline(roomId, token, c.id).catch(() => {});
    },
    move(m) {
      const current = gameRef.current;
      if (!current || !gameId) return;
      const early = predict(current, m);
      if (!early) return;
      // Show it right away (the server will confirm it in a moment).
      setGame(early, false);
      const s = moveSound(early.moves.at(-1)!);
      sounds[s === 'check' ? 'chessCheck' : s === 'capture' ? 'chessCapture' : 'chessMove']();
      run(() => api.chess.move(roomId, token, gameId, m));
    },
    resign: () => gameId && run(() => api.chess.resign(roomId, token, gameId)),
    draw: (action) => gameId && run(() => api.chess.draw(roomId, token, gameId, action)),
    cancel: (action) => gameId && run(() => api.chess.cancel(roomId, token, gameId, action)),
    playing,
  };
  return api_;
}
