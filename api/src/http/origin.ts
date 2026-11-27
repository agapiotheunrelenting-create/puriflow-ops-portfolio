import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { forbidden } from '../lib/errors.js';
import { isRewardsPath } from '../auth/rewardsSession.js';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Cross-site request forgery, handled where it can actually be checked.
 *
 * The session cookie has to be SameSite=None, because Render puts the
 * office site and this API on different sites and a Lax cookie would
 * never be sent. That removes the browser's own CSRF defence, so it is
 * replaced here: a request that changes anything must come from an
 * origin we published. A page on someone else's domain can make the
 * browser send the request, but it cannot forge the Origin header —
 * that one is written by the browser and is not scriptable.
 *
 * Reads are left alone: they change nothing, and CORS already stops
 * another site from seeing the response.
 */
export function checkOrigin(req: Request, _res: Response, next: NextFunction) {
  if (!UNSAFE.has(req.method)) return next();

  const origin = req.get('origin');
  /* No Origin at all is a server-to-server caller — curl, the bridge,
     a health probe — not a browser. Those are authenticated by their
     own means (signature or session) and have no cookie to abuse. */
  if (!origin) return next();

  /* Puriflow Rewards' own site, for its own paths only (http/rewardsCors.ts). */
  if (isRewardsPath(req.path) && config.rewardsOrigins.includes(origin)) return next();
  if (!config.corsOrigins.includes(origin)) {
    throw forbidden('That request came from somewhere this system does not publish.');
  }
  next();
}
