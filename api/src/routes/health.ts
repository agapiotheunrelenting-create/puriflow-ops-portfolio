import { Router } from 'express';
import { pool } from '../db/pool.js';

export const healthRouter = Router();

const startedAt = Date.now();

/**
 * Two questions, answered separately.
 *
 * Render restarts a service whose health check fails, so this must not
 * report unhealthy for something a restart cannot fix. A slow database
 * is one of those: restarting the API does not help and takes the
 * office offline while it happens. So the check reports the database's
 * state honestly and still answers 200 unless the process itself is
 * broken.
 */
healthRouter.get('/', async (_req, res) => {
  let db: 'up' | 'down' = 'down';
  let latencyMs: number | null = null;
  try {
    const t = Date.now();
    await pool.query('select 1');
    latencyMs = Date.now() - t;
    db = 'up';
  } catch {
    db = 'down';
  }
  res.json({
    ok: true,
    db,
    latencyMs,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }
  });
});

/** For a deploy gate: this one does say no when the database is unreachable. */
healthRouter.get('/ready', async (_req, res) => {
  try {
    await pool.query('select 1');
    res.json({ ready: true });
  } catch {
    res.status(503).json({ ready: false });
  }
});
