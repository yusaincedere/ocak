# Chess in a call

## Intent

Something to do with friends in the call while waiting for a League queue to pop (or for someone to join): a 1v1 chess game with someone in the call, which everyone else in the call watches live. Wins, losses and draws are kept.

## What people see

- A chess button in the call's bottom bar opens the chess menu: your record (W/L/D), who to challenge (people in the call), **Timed** (3+2, 5+0, 10+0, 15+10) or **Untimed**, and your color (white, random, black).
- The person challenged gets an Accept / Decline popup. A challenge expires after 60 s.
- When the game starts, the board takes the big spot on the stage, like a screen share. Cameras/shares move to a row beside it; voice-only people stay in the slim row underneath. Anyone can make it smaller ("Smaller") or open it again from the chess button.
- Players: the board (from their side), both clocks (timed), move list, Resign, Offer draw (Accept/Decline when offered), and for untimed games "Agree to cancel".
- Watchers: the same board live, read-only. Move sounds play only for the two players.
- The game ends by checkmate, resignation, timeout, agreed draw, stalemate, threefold repetition, insufficient material, 50-move rule, or (untimed only) both agreeing to cancel (no result). A result card shows the outcome, your updated record, Rematch and Close.
- A League queue popping changes nothing: timed clocks keep running even if a player leaves (they can lose on time); untimed games wait, saved in the room, and continue whenever both are back.

## Rules

- One active game per room (others can watch). A device can be in one active game per room.
- Players are identified by device (the part of the call identity before `:`), so a reconnect or a second tab keeps playing the same side. Phone and PC are different devices, so they keep different records (no accounts).
- Records count finished games only (cancelled untimed games don't count). Timed and untimed games count together.
- An untimed game nobody touches for 30 days is deleted with no result (like old chat).
- On timeout, if the opponent has only a king left, it's a draw.

## Approaches

1. **Server-authoritative, server broadcasts over LiveKit (chosen).** Players send moves to the server (authenticated with their call token, like saved chat). The server checks legality with `chess.js`, runs the clocks, stores the game in SQLite, and sends the new state into the call on a data topic (like the door knock). Nobody can make an illegal move or fake a result; watchers and players see the same state.
2. Peer-to-peer over the data channel, results reported by clients. Less server work, but anyone can fake moves or results and clocks drift. Rejected: the record must be trustworthy.
3. Broadcast the board as a video track. Blurry, costs bandwidth, not interactive. Rejected.

## Build notes

- Server: `server/src/chess/` (game logic + store), `routes/chess.ts`, a `chess_games` table, `CallControl.send()` to broadcast into a call. Clocks are checked every second for timed games; state survives restarts (it's in SQLite).
- Web: `chess.ts` (state hook, data topic), `components/Chess*.tsx` (menu, challenge popup, board tile, result card), generated board image + 12 piece images in `web/src/assets/chess/`, Turkish + English strings, move/capture/check/low-time sounds for players only.
- Promotion asks which piece (queen first).
