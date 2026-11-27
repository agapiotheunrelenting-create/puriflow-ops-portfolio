/**
 * v136: the office page's Content-Security-Policy (the pre-launch audit's open item).
 *
 * What the page may load, and from where. Everything is the office's own address but
 * for two things: Google Fonts (the app's @import of Inter and Cormorant Garamond),
 * and pictures, voice and files the app makes in the browser itself (data: and blob:
 * URLs: photos and receipts shrunk before upload, signatures, Clara's voice, a PDF
 * opened in a new tab). The page's two small inline scripts (the light/dark ground and
 * the service worker) are allowed by the hash of their exact words, so no other inline
 * script runs. Inline styles stay allowed: React draws <style> blocks and the print
 * frame sets a style attribute, and a style cannot run code.
 *
 * PF_API_BASE and PF_DRIVER_BRIDGE (the build's own settings, scripts/build-dist.mjs)
 * are allowed to be talked to when they point elsewhere; empty, as on Render, the
 * page talks only to its own address.
 *
 * A blocked load is reported to /csp-report and written to the log once an hour per
 * kind, so anything missed shows in Render's log rather than as a silent failure.
 */
import { createHash } from 'node:crypto';
import express from 'express';

const originOf = (u: string | undefined): string | null => {
  if (!u) return null;
  try { const o = new URL(u).origin; return o === 'null' ? null : o; } catch { return null; }
};

/** The sha256 of each inline <script> (one without a src), as CSP writes it. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1] ?? '')) continue;
    out.push(createHash('sha256').update(m[2] ?? '', 'utf8').digest('base64'));
  }
  return out;
}

export function contentSecurityPolicy(html: string, env: NodeJS.ProcessEnv = process.env): string {
  const scripts = inlineScriptHashes(html).map((h) => `'sha256-${h}'`);
  const elsewhere = [...new Set([originOf(env.PF_API_BASE), originOf(env.PF_DRIVER_BRIDGE)].filter((o): o is string => !!o))];
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scripts].join(' '),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    ["connect-src 'self'", ...elsewhere].join(' '),
    "worker-src 'self'",
    "manifest-src 'self'",
    /* A PDF opened from the app is a blob: of the office's own making. */
    "frame-src 'self' blob: data:",
    "object-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'report-uri /csp-report'
  ].join('; ');
}

/* ── The reports ─────────────────────────────────────────────────── */
const seen = new Map<string, number>();
const HOUR = 3_600_000;
/** Where it was blocked, without the query (a record's id) and with only the origin of what was blocked. */
const pathOf = (u: unknown): string => { try { return new URL(String(u)).pathname; } catch { return '?'; } };
const blockedOf = (u: unknown): string => {
  const s = String(u ?? '');
  if (!s) return '(none)';
  if (/^(inline|eval|wasm-eval|data|blob|self)$/i.test(s)) return s;
  return originOf(s) ?? s.split(':')[0] ?? '?';
};

export function cspReports(): express.Router {
  const router = express.Router();
  router.post('/csp-report',
    express.json({ type: ['application/csp-report', 'application/json', 'application/reports+json'], limit: '16kb' }),
    (req, res) => {
      const body = req.body as Record<string, unknown> | unknown[] | undefined;
      const list = Array.isArray(body) ? body.map((r) => (r as { body?: unknown })?.body ?? r) : [(body as { 'csp-report'?: unknown })?.['csp-report'] ?? body];
      for (const r of list) {
        const x = (r ?? {}) as Record<string, unknown>;
        const directive = String(x['effective-directive'] ?? x.effectiveDirective ?? x['violated-directive'] ?? '?').split(' ')[0];
        const blocked = blockedOf(x['blocked-uri'] ?? x.blockedURL);
        const where = pathOf(x['document-uri'] ?? x.documentURL);
        const key = `${directive}|${blocked}|${where}`;
        const last = seen.get(key) ?? 0;
        if (Date.now() - last < HOUR) continue;
        seen.set(key, Date.now());
        if (seen.size > 500) seen.clear();
        console.warn(`[csp] the page blocked ${blocked} (${directive}) on ${where}`);
      }
      res.status(204).end();
    });
  return router;
}
