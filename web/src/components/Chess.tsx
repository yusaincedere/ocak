import { useParticipants } from '@livekit/components-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { CHESS_TIMES, chessTimeLabel, type ChessColor, type ChessGame, type ChessTime } from '../../../server/src/protocol';
import { clockLeft, FILES, formatClock, piecesOf, targetsFrom, useChess, type ChessApi, type Square } from '../chess';
import { useT, type MessageKey } from '../i18n';
import { deviceId } from '../identity';
import { deviceOf } from '../presence';
import { sounds } from '../sounds';
import boardImage from '../assets/chess/board.jpg';
import { X } from './Icons';

const PIECES = import.meta.glob('../assets/chess/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const pieceUrl = (code: string) => PIECES[`../assets/chess/${code}.png`]!;

/** The knight, for the call's bottom bar. */
export const KnightIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M19 20H6.5c0-3 1.4-4.6 3.2-6.2-1.6.5-3.3.6-4.6-.2-1-.7-1-2 0-2.9L9 7.2c.4-1.3 1.2-2.3 2.2-2.8l.4-1.6 1.2 1.4c3.4.8 5.3 4.1 5 8.4-.1 2.6-1.2 4.4-1.4 5.4zM11 8.4a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z" />
    <rect x="5" y="20.5" width="15" height="2" rx="1" />
  </svg>
);

// ---------- Menu: challenge someone ----------

export function ChessMenu({ onClose }: { onClose: () => void }) {
  const chess = useChess()!;
  const t = useT();
  const participants = useParticipants();
  const me = deviceId();
  const people = participants.filter((p) => deviceOf(p.identity) !== me);
  const [to, setTo] = useState<string | null>(null);
  const [timed, setTimed] = useState(true);
  const [time, setTime] = useState(1);
  const [color, setColor] = useState<ChessColor | 'random'>('random');
  const ref = useRef<HTMLDivElement>(null);
  const target = people.find((p) => p.identity === to) ?? (people.length === 1 ? people[0] : undefined);
  const busy = chess.game?.status === 'active';

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (!ref.current?.contains(el) && !el.closest('.chess-btn')) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const send = () => {
    if (!target) return;
    const chosen: ChessTime = timed ? CHESS_TIMES[time]! : null;
    void chess.challenge({ identity: target.identity, name: target.name || target.identity }, chosen, color).then(onClose);
  };
  // A game starting (ours or someone else's) closes the menu: the board is on the stage now.
  const gameId = chess.game?.status === 'active' ? chess.game.id : null;
  const firstGame = useRef(gameId);
  useEffect(() => {
    if (gameId && gameId !== firstGame.current) onClose();
  }, [gameId, onClose]);

  return (
    <div className="chess-menu" ref={ref} role="dialog" aria-label={t('chess.title')}>
      <div className="chess-menu-head">
        <strong>{t('chess.title')}</strong>
        <Record />
        <button type="button" className="chess-x" aria-label={t('common.close')} onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      {busy ? (
        <>
          <p className="muted small">{t('chess.inProgress', { white: chess.game!.white.name, black: chess.game!.black.name })}</p>
          {!chess.open && (
            <button type="button" className="btn primary" onClick={() => { chess.setOpen(true); onClose(); }}>
              {t('chess.showBoard')}
            </button>
          )}
        </>
      ) : chess.outgoing ? (
        <>
          <p className="muted small">{t('chess.waiting', { name: chess.outgoing.to.name })}</p>
          <button type="button" className="btn" onClick={chess.withdraw}>{t('chess.withdraw')}</button>
        </>
      ) : people.length === 0 ? (
        <p className="muted small">{t('chess.nobody')}</p>
      ) : (
        <>
          <div className="chess-label">{t('chess.challenge')}</div>
          <div className="chess-people">
            {people.map((p) => (
              <button
                type="button"
                key={p.identity}
                className={`chess-person${target?.identity === p.identity ? ' on' : ''}`}
                onClick={() => setTo(p.identity)}
              >
                {p.name || p.identity}
              </button>
            ))}
          </div>
          <div className="chess-label">{t('chess.time')}</div>
          <div className="chess-seg">
            <button type="button" className={timed ? 'on' : ''} onClick={() => setTimed(true)}>⏱ {t('chess.timed')}</button>
            <button type="button" className={!timed ? 'on' : ''} onClick={() => setTimed(false)}>∞ {t('chess.untimed')}</button>
          </div>
          {timed ? (
            <div className="chess-seg">
              {CHESS_TIMES.map((c, i) => (
                <button type="button" key={i} className={time === i ? 'on' : ''} onClick={() => setTime(i)}>{chessTimeLabel(c)}</button>
              ))}
            </div>
          ) : (
            <p className="muted small">{t('chess.untimedHint')}</p>
          )}
          <div className="chess-label">{t('chess.yourColor')}</div>
          <div className="chess-seg">
            {(['w', 'random', 'b'] as const).map((c) => (
              <button type="button" key={c} className={color === c ? 'on' : ''} onClick={() => setColor(c)}>
                {t(c === 'w' ? 'chess.white' : c === 'b' ? 'chess.black' : 'chess.random')}
              </button>
            ))}
          </div>
          <button type="button" className="btn primary" disabled={!target} onClick={send}>
            {target ? t('chess.send', { name: target.name || target.identity }) : t('chess.pick')}
          </button>
        </>
      )}
    </div>
  );
}

function Record() {
  const chess = useChess()!;
  const t = useT();
  const r = chess.record;
  if (!r) return null;
  return (
    <span className="chess-record" title={t('chess.recordTitle')}>
      <b className="w">{r.wins}{t('chess.w')}</b> <b className="l">{r.losses}{t('chess.l')}</b> <b>{r.draws}{t('chess.d')}</b>
    </span>
  );
}

// ---------- Challenges sent to you ----------

export function ChessChallenges() {
  const chess = useChess()!;
  const t = useT();
  if (!chess.incoming.length) return null;
  const c = chess.incoming[chess.incoming.length - 1]!;
  const color = c.color === 'random' ? t('chess.randomColors') : t(c.color === 'w' ? 'chess.theyWhite' : 'chess.theyBlack');
  return (
    <div className="chess-toast" role="alertdialog" aria-label={t('chess.challengeFrom', { name: c.from.name })}>
      <span className="chess-toast-icon"><KnightIcon size={22} /></span>
      <div className="chess-toast-text">
        <b>{t('chess.challengeFrom', { name: c.from.name })}</b>
        <div>{c.time ? `⏱ ${chessTimeLabel(c.time)}` : `∞ ${t('chess.untimed')}`} · {color}</div>
      </div>
      <button type="button" className="btn primary" onClick={() => void chess.accept(c)}>{t('chess.accept')}</button>
      <button type="button" className="btn" onClick={() => chess.decline(c)}>{t('chess.decline')}</button>
    </div>
  );
}

// ---------- The board on the stage ----------

export function ChessTile() {
  const chess = useChess()!;
  const t = useT();
  const game = chess.game!;
  const me = chess.me;
  const bottom: ChessColor = me ?? 'w';
  const top: ChessColor = bottom === 'w' ? 'b' : 'w';
  const now = useNow(game.status === 'active' && !!game.clocks);
  useLowTimeWarning(chess, now);

  return (
    <div className="chess-tile">
      <div className="chess-tile-head">
        <KnightIcon size={16} />
        <b>{game.white.name}</b> <span className="muted">{t('chess.vs')}</span> <b>{game.black.name}</b>
        <span className="chess-pill">{game.time ? chessTimeLabel(game.time) : t('chess.untimed')}</span>
        {!me && game.status === 'active' && <span className="chess-pill live">● {t('chess.live')}</span>}
        <span className="spacer" />
        <button type="button" className="chess-tool" onClick={() => chess.setOpen(false)}>
          {t(game.status === 'active' ? 'chess.smaller' : 'chess.closeBoard')}
        </button>
      </div>
      <div className="chess-tile-body">
        <div className="chess-board-col">
          <PlayerRow game={game} color={top} now={now} receivedAt={chess.receivedAt} />
          <Board chess={chess} flipped={bottom === 'b'} />
          <PlayerRow game={game} color={bottom} now={now} receivedAt={chess.receivedAt} />
        </div>
        <SidePanel chess={chess} />
      </div>
      {game.status === 'ended' && <Result chess={chess} />}
    </div>
  );
}

/** Time now, redrawn often while a clock runs. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(timer);
  }, [running]);
  return running ? now : performance.now();
}

/** One beep for the player whose clock drops under ten seconds. */
function useLowTimeWarning(chess: ChessApi, now: number) {
  const warned = useRef<string | null>(null);
  const g = chess.game;
  const left = g && chess.me ? clockLeft(g, chess.me, chess.receivedAt, now) : null;
  useEffect(() => {
    if (!g || left === null || g.status !== 'active' || g.turn !== chess.me) return;
    if (left < 10_000 && left > 0 && warned.current !== g.id) {
      warned.current = g.id;
      sounds.chessLowTime();
    }
  }, [g, left, chess.me]);
}

function PlayerRow({ game, color, now, receivedAt }: { game: ChessGame; color: ChessColor; now: number; receivedAt: number }) {
  const t = useT();
  const player = color === 'w' ? game.white : game.black;
  const left = clockLeft(game, color, receivedAt, now);
  const toMove = game.status === 'active' && game.turn === color;
  return (
    <div className="chess-player">
      <img className="chess-player-piece" src={pieceUrl(`${color}K`)} alt="" />
      <span className="chess-player-name">{player.name}</span>
      {left === null ? (
        <span className={`chess-turn${toMove ? ' on' : ''}`}>{toMove ? t('chess.toMove') : ''}</span>
      ) : (
        <span className={`chess-clock${toMove ? ' run' : ''}${left < 20_000 && toMove ? ' low' : ''}`}>{formatClock(left)}</span>
      )}
    </div>
  );
}

interface Drag {
  from: Square;
  code: string;
  x: number;
  y: number;
  size: number;
  moved: boolean;
}

function Board({ chess, flipped }: { chess: ChessApi; flipped: boolean }) {
  const t = useT();
  const game = chess.game!;
  const pieces = useMemo(() => piecesOf(game.fen), [game.fen]);
  const canMove = !!chess.me && game.status === 'active' && game.turn === chess.me;
  const [selected, setSelected] = useState<Square | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);
  // The move that was dropped by hand doesn't slide again.
  const dropped = useRef<number>(-1);
  const boardRef = useRef<HTMLDivElement>(null);
  const targets = useMemo(() => (selected && canMove ? targetsFrom(game.fen, selected) : []), [selected, canMove, game.fen]);

  useEffect(() => {
    setSelected(null);
    setPromotion(null);
  }, [game.fen]);

  const squares: Square[] = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) squares.push(flipped ? `${FILES[7 - f]}${r + 1}` : `${FILES[f]}${8 - r}`);
  const pos = (sq: Square) => {
    const f = FILES.indexOf(sq[0]!);
    const r = Number(sq[1]);
    return flipped ? { col: 7 - f, row: r - 1 } : { col: f, row: 8 - r };
  };

  const own = (sq: Square) => pieces.get(sq)?.[0] === chess.me;
  const tryMove = (from: Square, to: Square) => {
    const target = targetsFrom(game.fen, from).find((m) => m.to === to);
    if (!target) return false;
    if (target.promotion) setPromotion({ from, to });
    else chess.move({ from, to });
    setSelected(null);
    return true;
  };

  const squareAt = (x: number, y: number): Square | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-square]');
    return el && boardRef.current?.contains(el) ? el.dataset.square! : null;
  };

  const onPointerDown = (sq: Square) => (e: ReactPointerEvent) => {
    if (!canMove || e.button !== 0) return;
    if (selected && selected !== sq && tryMove(selected, sq)) return;
    if (!own(sq)) {
      setSelected(null);
      return;
    }
    setSelected(sq);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDrag({ from: sq, code: pieces.get(sq)!, x: e.clientX, y: e.clientY, size: rect.width, moved: false });
    e.preventDefault();
  };

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => setDrag((d) => d && { ...d, x: e.clientX, y: e.clientY, moved: true });
    const onUp = (e: PointerEvent) => {
      const to = squareAt(e.clientX, e.clientY);
      if (drag && to && to !== drag.from) {
        dropped.current = game.moves.length + 1;
        if (!tryMove(drag.from, to)) dropped.current = -1;
      }
      setDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.from, game.fen]);

  // Only a move that happens while you watch slides (not the last one on opening the board).
  const seen = useRef({ id: game.id, moves: game.moves.length });
  const fresh = seen.current.id === game.id && game.moves.length === seen.current.moves + 1;
  useEffect(() => {
    seen.current = { id: game.id, moves: game.moves.length };
  }, [game.id, game.moves.length]);
  const last = game.lastMove;
  const slide =
    last && fresh && dropped.current !== game.moves.length
      ? { to: last.to, dx: pos(last.from).col - pos(last.to).col, dy: pos(last.from).row - pos(last.to).row }
      : null;
  const inCheck = /[+#]$/.test(game.moves.at(-1) ?? '');
  const king = inCheck ? [...pieces].find(([, c]) => c === `${game.turn}K`)?.[0] : null;

  return (
    <div className="chess-board-wrap">
      <div className="chess-board" ref={boardRef} style={{ backgroundImage: `url(${boardImage})` }} role="grid" aria-label={t('chess.board')}>
        {squares.map((sq) => {
          const code = pieces.get(sq);
          const target = targets.find((m) => m.to === sq);
          const { col, row } = pos(sq);
          const classes = ['chess-sq'];
          if (last && (last.from === sq || last.to === sq)) classes.push('last');
          if (selected === sq) classes.push('sel');
          if (king === sq) classes.push('check');
          if (canMove && own(sq)) classes.push('mine');
          const sliding = slide?.to === sq;
          return (
            <div key={sq} className={classes.join(' ')} data-square={sq} onPointerDown={onPointerDown(sq)}>
              {col === 0 && <span className="chess-coord rank">{sq[1]}</span>}
              {row === 7 && <span className="chess-coord file">{sq[0]}</span>}
              {code && (
                <div
                  key={sliding ? `${sq}-${game.moves.length}` : sq}
                  className={`chess-piece${sliding ? ' slide' : ''}${drag?.from === sq && drag.moved ? ' lifted' : ''}`}
                  style={sliding ? ({ '--dx': slide!.dx, '--dy': slide!.dy } as CSSProperties) : undefined}
                >
                  <img src={pieceUrl(code)} alt={code} draggable={false} />
                </div>
              )}
              {target && <span className={code ? 'chess-ring' : 'chess-dot'} />}
            </div>
          );
        })}
        {promotion && (
          <div className="chess-promotion" role="dialog" aria-label={t('chess.promoteTo')}>
            {(['q', 'r', 'b', 'n'] as const).map((p) => (
              <button
                type="button"
                key={p}
                onClick={() => {
                  chess.move({ ...promotion, promotion: p });
                  setPromotion(null);
                }}
              >
                <img src={pieceUrl(`${chess.me}${p.toUpperCase()}`)} alt={p} />
              </button>
            ))}
            <button type="button" className="chess-promotion-cancel" onClick={() => setPromotion(null)} aria-label={t('common.close')}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
      {drag?.moved && (
        <img
          className="chess-drag"
          src={pieceUrl(drag.code)}
          alt=""
          style={{ width: drag.size, height: drag.size, left: drag.x - drag.size / 2, top: drag.y - drag.size / 2 }}
        />
      )}
    </div>
  );
}

function SidePanel({ chess }: { chess: ChessApi }) {
  const t = useT();
  const game = chess.game!;
  const me = chess.me;
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [game.moves.length]);
  const pairs: [string, string | undefined][] = [];
  for (let i = 0; i < game.moves.length; i += 2) pairs.push([game.moves[i]!, game.moves[i + 1]]);
  const theirs = me === 'w' ? 'b' : 'w';
  const active = game.status === 'active';

  return (
    <div className="chess-side">
      <div className="chess-card">
        <div className="chess-label">{t('chess.moves')}</div>
        <div className="chess-moves" ref={listRef}>
          {pairs.length === 0 && <span className="muted small chess-moves-empty">{t('chess.noMoves')}</span>}
          {pairs.map(([w, b], i) => (
            <div key={i} className="chess-move-row">
              <span className="n">{i + 1}.</span>
              <span className={!b && i === pairs.length - 1 ? 'cur' : ''}>{w}</span>
              <span className={b && i === pairs.length - 1 ? 'cur' : ''}>{b ?? ''}</span>
            </div>
          ))}
        </div>
      </div>

      {me && active && (
        <div className="chess-card">
          {game.drawOffer === theirs && (
            <div className="chess-offer">
              <span>{t('chess.drawOffered')}</span>
              <div className="chess-row">
                <button type="button" className="btn primary" onClick={() => chess.draw('accept')}>{t('chess.accept')}</button>
                <button type="button" className="btn" onClick={() => chess.draw('decline')}>{t('chess.decline')}</button>
              </div>
            </div>
          )}
          {game.cancelOffer === theirs && (
            <div className="chess-offer">
              <span>{t('chess.cancelOffered')}</span>
              <div className="chess-row">
                <button type="button" className="btn primary" onClick={() => chess.cancel('accept')}>{t('chess.accept')}</button>
                <button type="button" className="btn" onClick={() => chess.cancel('decline')}>{t('chess.decline')}</button>
              </div>
            </div>
          )}
          <div className="chess-row">
            <button
              type="button"
              className="btn"
              onClick={() => window.confirm(t('chess.resignConfirm')) && chess.resign()}
            >
              🏳 {t('chess.resign')}
            </button>
            <button type="button" className="btn" disabled={game.drawOffer === me} onClick={() => chess.draw('offer')}>
              ½ {t(game.drawOffer === me ? 'chess.drawSent' : 'chess.offerDraw')}
            </button>
          </div>
          {game.time ? (
            <p className="muted small">{t('chess.timedNote')}</p>
          ) : (
            <>
              <p className="muted small">{t('chess.untimedNote')}</p>
              <button type="button" className="btn subtle" disabled={game.cancelOffer === me} onClick={() => chess.cancel('offer')}>
                {t(game.cancelOffer === me ? 'chess.cancelSent' : 'chess.cancelGame')}
              </button>
            </>
          )}
        </div>
      )}

      {!me && active && (
        <div className="chess-card">
          <div className="chess-label">{t('chess.watching')}</div>
          <p className="muted small">🔇 {t('chess.watchNote')}</p>
        </div>
      )}
    </div>
  );
}

function Result({ chess }: { chess: ChessApi }) {
  const t = useT();
  const game = chess.game!;
  const me = chess.me;
  const winner = game.result === '1-0' ? 'w' : game.result === '0-1' ? 'b' : null;
  const winnerName = winner === 'w' ? game.white.name : winner === 'b' ? game.black.name : '';
  const title =
    game.result === 'cancelled'
      ? t('chess.cancelled')
      : !winner
        ? t('chess.draw')
        : me
          ? t(winner === me ? 'chess.youWon' : 'chess.youLost')
          : t('chess.won', { name: winnerName });
  const loser = winner === 'w' ? game.black.name : game.white.name;
  const how = game.reason ? t(`chess.reason.${game.reason}` as MessageKey, { name: loser }) : '';
  const opponent = me === 'w' ? game.black : game.white;
  const [rematchSent, setRematchSent] = useState(false);
  const participants = useParticipants();
  const opponentHere = participants.find((p) => deviceOf(p.identity) === opponent.device);

  return (
    <div className="chess-result-wrap">
      <div className="chess-result" role="status">
        <div className="muted small">{t('chess.gameOver')}</div>
        <div className="chess-result-title">{winner && winner === me ? '🏆 ' : ''}{title}</div>
        <div className="muted">{how}</div>
        {me && <div className="chess-result-record"><Record /></div>}
        <div className="chess-row">
          {me && opponentHere && (
            <button
              type="button"
              className="btn primary"
              disabled={rematchSent}
              onClick={() => {
                setRematchSent(true);
                void chess.challenge({ identity: opponentHere.identity, name: opponent.name }, game.time, me === 'w' ? 'b' : 'w');
              }}
            >
              {t(rematchSent ? 'chess.rematchSent' : 'chess.rematch')}
            </button>
          )}
          <button type="button" className="btn" onClick={() => chess.setOpen(false)}>{t('chess.closeBoard')}</button>
        </div>
      </div>
    </div>
  );
}

/** A small "playing chess" tag next to the two players' names. */
export function ChessBadge({ identity }: { identity: string }) {
  const chess = useChess();
  const t = useT();
  if (!chess?.playing.has(deviceOf(identity))) return null;
  return (
    <span className="chess-badge" title={t('chess.playing')}>
      <KnightIcon size={11} /> {t('chess.playing')}
    </span>
  );
}
