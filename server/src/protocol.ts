// Types shared by the server and the web app. Keep free of runtime imports.

export type Gender = 'male' | 'female';

export interface ServerConfig {
  /** Starting a call needs the server's create code. */
  createCodeRequired: boolean;
  /** Which kinds of random profile picture this server can hand out (empty: no pictures). */
  avatarGenders: Gender[];
  /** An admin key is configured (the /admin page can be used). */
  adminEnabled: boolean;
}

/** A random profile picture. `src` is a same-origin path served by this server. */
export interface RandomAvatar {
  src: string;
  /** Size of the original image, when the picture API says so. */
  width: number | null;
  height: number | null;
}

export interface CreatedRoom {
  id: string;
  password: string;
}

export interface JoinResult {
  /** LiveKit URL to connect to */
  url: string;
  /** LiveKit access token */
  token: string;
  roomId: string;
}

// ---------- Admin ----------

// Nobody in a call can tell who is an admin: only the admin's own call token says so.

/** A saved text message of a room's group chat. */
export interface SavedMessage {
  id: string;
  /** the sender's connection (device id + a suffix) */
  identity: string;
  /** their name when they sent it */
  name: string;
  body: string;
  /** ms since epoch, as the server received it */
  sentAt: number;
}

/** Who is in the calls of rooms you have the password for, by room id (only rooms with someone in them). */
export interface RoomsPresence {
  rooms: Record<string, string[]>;
}

/** Someone in a call right now, as the admin dashboard sees them. */
export interface AdminPerson {
  identity: string;
  name: string;
  /** ms since epoch */
  joinedAt: number;
  micOn: boolean;
}

export interface AdminRoom {
  id: string;
  createdAt: number;
  lastUsedAt: number;
  /** when the room is deleted if nobody joins it again */
  expiresAt: number;
  /** who is in the call now */
  people: AdminPerson[];
}

export interface AdminRooms {
  rooms: AdminRoom[];
  /** false when LiveKit couldn't be reached: `people` is then empty for every room */
  live: boolean;
}

/** Sent over the LiveKit data channel on this topic for remote-control (future). */
export const CONTROL_TOPIC = 'ocak-control';

// ---------- League of Legends helpers ----------

export type LolRole = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export type LolLang = 'tr' | 'en';

/** Rank brackets the stats are kept in, lowest first (Master includes Grandmaster and Challenger). */
export const LOL_TIERS = ['GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER'] as const;
export type LolTier = (typeof LOL_TIERS)[number];
/** Stats are shown for a rank and everything above it ("Platinum+"). */
export const DEFAULT_LOL_RANK: LolTier = 'PLATINUM';
export const isLolTier = (v: unknown): v is LolTier => typeof v === 'string' && (LOL_TIERS as readonly string[]).includes(v);
/** "PLATINUM" → Platinum, Emerald, Diamond and Master. */
export const tiersFrom = (rank: LolTier): LolTier[] => LOL_TIERS.slice(LOL_TIERS.indexOf(rank));

export interface LolMeta {
  enabled: boolean;
  /** Configured, but static champion data is still loading; clients should retry. */
  loading?: boolean;
  /** Data Dragon version, for icon URLs */
  version?: string;
  patch?: string;
  /** games collected for the newest patch with data */
  games?: number;
  champions?: { id: string; key: number; name: string; roles?: LolRole[] }[];
}

export interface LolNamed {
  id: number;
  name: string;
}
export interface LolRune extends LolNamed {
  /** icon path under https://ddragon.leagueoflegends.com/cdn/img/ */
  icon: string;
}
export interface LolSpell extends LolNamed {
  /** icon file under /cdn/<version>/img/spell/ */
  image: string;
}

export interface LolBuild {
  champion: { id: string; key: number; name: string };
  patch: string;
  role: LolRole;
  roles: { role: LolRole; games: number; winRate: number }[];
  games: number;
  winRate: number;
  skills: { order: string; first: string | null } | null;
  /** Q/W/E/R names and icons (null if Data Dragon didn't have them) */
  abilities: { key: 'Q' | 'W' | 'E' | 'R'; name: string; image: string }[] | null;
  start: LolNamed[] | null;
  core: LolNamed[] | null;
  boots: LolNamed | null;
  runes: LolRunePage | null;
  spells: LolSpell[] | null;
  /**
   * Up to three ways people build this champion (keystone + core items), the recommended one
   * first; `core` and `runes` above are the first variant's.
   */
  variants: LolVariant[];
  counters: {
    /** champions this one loses to most */
    hard: LolCounter[];
    /** champions this one beats most */
    easy: LolCounter[];
  };
}

export interface LolRunePage {
  primary: LolRune;
  keystone: LolRune;
  primaryRunes: LolRune[];
  secondary: LolRune;
  secondaryRunes: LolRune[];
  shards: number[];
}

export interface LolVariant {
  games: number;
  winRate: number;
  /** share of this champion's games in this role, in percent */
  pickRate: number;
  core: LolNamed[] | null;
  runes: LolRunePage | null;
}

export interface LolCounter {
  champion: { id: string; key: number; name: string };
  games: number;
  winRate: number;
}

export interface LolPlayerStats {
  puuid: string;
  /** "Name#TAG" */
  riotId: string;
  /** Data Dragon champion id, e.g. "MonkeyKing" */
  champion: string;
  championKey: number;
  teamId: number;
  position: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  damageTaken: number;
  mitigated: number;
  healing: number;
  gold: number;
  cs: number;
  vision: number;
  ccTime: number;
  level: number;
  largestMultiKill: number;
  pentaKills: number;
  quadraKills: number;
  killParticipation: number;
  soloKills: number;
  skillshotsDodged: number;
  items: number[];
  spells: number[];
}

export interface LolMatchSummary {
  id: string;
  queueId: number;
  /** seconds */
  duration: number;
  endedAt: number;
  version: string;
  players: LolPlayerStats[];
}

/** Sent over the call's data channel on this topic: "a game with one of us just ended". */
export const LOL_TOPIC = 'ocak-lol';

// ---------- Chess ----------

/** The server's chess messages into a call (sent by the server, never by a participant). */
export const CHESS_TOPIC = 'ocak.chess';

export type ChessColor = 'w' | 'b';
/** null: untimed */
export type ChessTime = { baseMs: number; incMs: number } | null;
/** The time controls offered for timed games. */
export const CHESS_TIMES: { baseMs: number; incMs: number }[] = [
  { baseMs: 3 * 60_000, incMs: 2_000 },
  { baseMs: 5 * 60_000, incMs: 0 },
  { baseMs: 10 * 60_000, incMs: 0 },
  { baseMs: 15 * 60_000, incMs: 10_000 },
];
/** "5+0", "3+2" */
export const chessTimeLabel = (t: { baseMs: number; incMs: number }) => `${t.baseMs / 60_000}+${t.incMs / 1000}`;

export interface ChessPlayer {
  /** device id (the part of a call identity before ':'); a reconnect keeps playing the same side */
  device: string;
  name: string;
}

export type ChessResult = '1-0' | '0-1' | '1/2-1/2' | 'cancelled';
export type ChessEndReason =
  | 'checkmate'
  | 'resign'
  | 'timeout'
  | 'agreed'
  | 'stalemate'
  | 'repetition'
  | 'material'
  | 'fifty'
  | 'cancelled';

export interface ChessGame {
  id: string;
  white: ChessPlayer;
  black: ChessPlayer;
  time: ChessTime;
  /** moves so far, in SAN ("e4", "Nf3", "O-O") */
  moves: string[];
  /** the position now */
  fen: string;
  turn: ChessColor;
  lastMove: { from: string; to: string } | null;
  /** ms left on each clock at the moment the server sent this (timed games only) */
  clocks: { w: number; b: number } | null;
  /** whoever offered a draw that is still open */
  drawOffer: ChessColor | null;
  /** untimed games: whoever asked to cancel the game */
  cancelOffer: ChessColor | null;
  status: 'active' | 'ended';
  result: ChessResult | null;
  reason: ChessEndReason | null;
  startedAt: number;
  endedAt: number | null;
}

export interface ChessChallenge {
  id: string;
  from: ChessPlayer & { identity: string };
  to: ChessPlayer & { identity: string };
  time: ChessTime;
  /** the challenger's color; 'random' is decided when it's accepted */
  color: ChessColor | 'random';
  /** ms since epoch */
  expiresAt: number;
}

export interface ChessRecord {
  wins: number;
  losses: number;
  draws: number;
}

export interface ChessState {
  /** the room's game in progress, or the one that ended last (for a few minutes) */
  game: ChessGame | null;
  /** your record (by device) */
  record: ChessRecord;
  /** challenges sent to you that are still open */
  challenges: ChessChallenge[];
}

export type ChessMessage =
  | { t: 'game'; game: ChessGame }
  | { t: 'challenge'; challenge: ChessChallenge }
  | { t: 'declined'; challengeId: string; by: string }
  | { t: 'withdrawn'; challengeId: string };
