import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

/* ══════════════════════════════════════════════════════════════════
   Puriflow Rewards — cross-origin rules for /rewards only (the owner, 11 November 2026)

   Rewards is a static site on its own address calling /rewards here with a bearer token. Its origin is kept in its
   own list (REWARDS_ORIGINS), never in CORS_ORIGIN: that list also lets an origin through checkOrigin on every office
   write and names the passkey sites. No cookies are involved (credentials stay off), and a preflight always ends
   here, allowed or not, so it never reaches the book check, the session or the rate limit.
   ══════════════════════════════════════════════════════════════════ */

const METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS';
const HEADERS = 'Authorization, Content-Type, Idempotency-Key, X-Request-Id, X-Rewards-Device';

export function rewardsCors(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  const allowed = !!origin && config.rewardsOrigins.includes(origin);
  res.append('Vary', 'Origin');
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin!);
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, RateLimit-Remaining, RateLimit-Reset');
  }
  if (req.method === 'OPTIONS') {
    if (allowed) {
      res.setHeader('Access-Control-Allow-Methods', METHODS);
      res.setHeader('Access-Control-Allow-Headers', HEADERS);
      res.setHeader('Access-Control-Max-Age', '7200'); /* the browser's longest (15 November 2026): one check per address in two hours */
    }
    res.status(204).setHeader('Content-Length', '0');
    return res.end();
  }
  next();
}
