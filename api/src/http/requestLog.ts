import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

/**
 * One line per request, structured so it can be filtered later.
 *
 * The request id matters more than it looks: when somebody says "it
 * failed at about half past two", a single id ties the 500 in the log,
 * the entry in the error monitor and the response the browser showed
 * together. Without it, all three are guesses.
 *
 * Deliberately not a logging library. This is a handful of fields to
 * stdout, which is exactly what Render collects.
 */
const SLOW_MS = 2000;

export function requestLog(req: Request, res: Response, next: NextFunction) {
  const id = req.get('x-request-id') ?? randomUUID();
  res.setHeader('X-Request-Id', id);
  (req as Request & { id?: string }).id = id;

  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    /* Health probes fire every few seconds and would bury everything
       else. A slow or failing one still gets through. */
    if (req.path === '/health' && res.statusCode < 400 && ms < 500) return;
    /* v212.21 (the owner, 7 November: "when you're marking a payment as paid, it takes about 5 minutes"): every request
       slower than 2 seconds also gets its own line, path and time only, so the slow ones can be counted and named
       before the full regression fixes them at the root. */
    if (ms >= SLOW_MS) console.warn(`[slow] ${req.method} ${req.originalUrl.split('?')[0]} ${Math.round(ms)}ms ${res.statusCode}`);
    console.log(
      JSON.stringify({
        t: new Date().toISOString(),
        id,
        m: req.method,
        p: req.originalUrl.split('?')[0],
        s: res.statusCode,
        ms: Math.round(ms),
        u: req.user?.username ?? '-'
      })
    );
  });
  next();
}
