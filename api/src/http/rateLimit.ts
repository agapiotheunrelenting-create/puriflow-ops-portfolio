import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../lib/errors.js';
import { clientIp } from '../auth/session.js';

/**
 * A fixed-window counter held in memory.
 *
 * In memory is the right call here and worth saying why: this is one
 * small service on one instance, and a shared store would add Redis to
 * the bill and a dependency to the boot path in order to defend a
 * system with a dozen users. If Ops ever runs on two instances the
 * limit simply becomes per-instance, which is still a limit. What it
 * stops is the thing that actually happens: a runaway script, a stuck
 * retry loop, or somebody working through passwords.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

export function rateLimit(opts: {
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
  message?: string;
}) {
  const buckets = new Map<string, Bucket>();
  const keyOf = opts.key ?? ((req: Request) => clientIp(req) ?? 'unknown');

  /* Sweep on a timer rather than on every request: a request-path
     sweep is O(n) on a hot path for no reason. */
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }, Math.max(opts.windowMs, 30_000));
  sweep.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = keyOf(req);
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, b);
    }
    b.count += 1;

    const remaining = Math.max(0, opts.max - b.count);
    res.setHeader('RateLimit-Limit', String(opts.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil((b.resetAt - now) / 1000)));

    if (b.count > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((b.resetAt - now) / 1000)));
      throw new ApiError(
        429,
        'too_many_requests',
        opts.message ?? 'That is more requests than this system accepts in a moment. Try again shortly.'
      );
    }
    next();
  };
}
