import type { FastifyRequest } from 'fastify';
import { TokenVerifier } from 'livekit-server-sdk';
import { config } from './config.js';
import { livekitRoom } from './livekit.js';

const verifier = new TokenVerifier(config.livekit.apiKey, config.livekit.apiSecret);

/**
 * Who is asking: someone with a call token for this room (the one they got when joining). That
 * token is signed by us, so it can't be made up, and it only works for its own room.
 */
export async function caller(req: FastifyRequest, roomId: string) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return null;
  try {
    const claims = await verifier.verify(token);
    if (!claims.sub || !claims.video?.roomJoin || claims.video.room !== livekitRoom(roomId)) return null;
    return { identity: claims.sub, name: claims.name ?? claims.sub, device: claims.sub.split(':')[0] ?? claims.sub };
  } catch {
    return null; // expired, signed with another key, or not a token at all
  }
}
