import 'dotenv/config';

/** A setting as pasted into Render, without the space or line break a
    paste can bring with it — invisible in Render's box, and enough to
    break a database address or a signing secret. */
export const pasted = (key: string) => (process.env[key] ?? '').trim();

/** Read once, at boot, so a missing setting fails loudly rather than on the first request that needs it. */
function required(key: string): string {
  const v = pasted(key);
  if (!v) throw new Error(`${key} is not set. The service cannot start without it.`);
  return v;
}
const flag = (key: string, fallback: boolean) =>
  process.env[key] === undefined ? fallback : process.env[key] === 'true';

const cookieSecure = flag('SESSION_COOKIE_SECURE', process.env.NODE_ENV === 'production');

/* The office site and the API are separate Render services, which makes
   them separate origins. Several are allowed because the same API also
   answers the local build during a tweak. */
/* The local test page's address is allowed only outside production. */
const devOrigins = process.env.NODE_ENV === 'production' ? '' : 'http://localhost:8901,http://127.0.0.1:8901';
const origins = (process.env.CORS_ORIGIN ?? devOrigins)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
/* Render tells every web service its own public address. The office site
   is served from that address (see officeSite in app.ts), so its own
   origin is always allowed without anyone having to type it in. A custom
   domain added later still goes in CORS_ORIGIN. */
const own = (process.env.RENDER_EXTERNAL_URL ?? '').trim().replace(/\/+$/, '');
if (own && !origins.includes(own)) origins.push(own);

/* Puriflow Rewards (the owner, 11 November 2026): its own site's address, for /rewards only (http/rewardsCors.ts).
   Kept apart from CORS_ORIGIN on purpose: that list also opens checkOrigin for every office write. */
const rewardsDev = process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173';
const rewardsOrigins = (process.env.REWARDS_ORIGINS ?? rewardsDev).split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

export const config = {
  port: Number(process.env.PORT ?? 4300),
  databaseUrl: required('DATABASE_URL'),
  corsOrigins: origins,
  /** Puriflow Rewards' site(s), allowed under /rewards only. */
  rewardsOrigins,
  /** Puriflow Rewards on or off; on unless REWARDS_ENABLED=false (switching it off needs no code change). */
  rewardsEnabled: flag('REWARDS_ENABLED', true),

  /* Off only for local http. On a deployed site the cookie must not
     travel over plain http, and this is the switch that decides it. */
  cookieSecure,
  /* onrender.com is a public suffix, so the site and the API are
     cross-site to a browser and a Lax cookie would never be sent.
     None demands Secure, which is why the two move together. CSRF is
     handled by the Origin check in src/http/origin.ts, not by SameSite. */
  cookieSameSite: (process.env.SESSION_COOKIE_SAMESITE ?? (cookieSecure ? 'none' : 'lax')) as
    | 'lax'
    | 'none'
    | 'strict',
  sessionHours: Number(process.env.SESSION_HOURS ?? 12),
  /* v161: Managers and Senior Managers confirm with a passkey after their password (auth/signinStep.ts). On unless
     SIGNIN_PASSKEY=false, which only the local test copy sets. */
  signinPasskey: flag('SIGNIN_PASSKEY', true),

  /* Login throttling. Eight wrong attempts inside the window locks the
     username for the rest of it — enough room for a typed password and
     a forgotten caps lock, not enough for a dictionary. */
  loginMaxFailures: Number(process.env.LOGIN_MAX_FAILURES ?? 8),
  loginWindowMinutes: Number(process.env.LOGIN_WINDOW_MINUTES ?? 15),
  /* A second ceiling, on the connection rather than the username, so
     one machine cannot work through a list of usernames either. Raised
     in local development because the test suite signs in repeatedly;
     left alone in production, where forty sign-ins from one address in
     a quarter of an hour is already generous for an office of twelve. */
  loginIpMax: Number(process.env.LOGIN_IP_MAX ?? 40),

  /* Where a 500 goes so somebody hears about it. Unset in development. */
  sentryDsn: process.env.SENTRY_DSN ?? '',
  env: process.env.NODE_ENV ?? 'development',
  /* Seeding a first Management user on an empty database. Never a
     committed value: it is read from the environment and used once. */
  bootstrapUsername: pasted('BOOTSTRAP_USERNAME'),
  bootstrapPassword: pasted('BOOTSTRAP_PASSWORD'),
  /* The owner's way back in after a forgotten password — see
     db/bootstrap.ts. Set in Render only when needed, then deleted. */
  ownerPasswordReset: pasted('OWNER_PASSWORD_RESET')
};

export const isProduction = config.env === 'production';
