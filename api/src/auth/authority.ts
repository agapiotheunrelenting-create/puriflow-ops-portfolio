/**
 * v216.11 — WHO MAY DO WHAT (the owner, 12 November: "I want to change the authority so administrators or retail admins
 * can add new items from the invoices … level of authorities for all the sections in the app, I should be able to change
 * it for the levels or access").
 *
 * Each action below has the lowest level that may do it. Its `base` is the rule the code had until this release, so
 * nothing changes until a Senior Manager changes it in Settings → Who may do what (PUT /settings/authority, audited).
 * The levels chosen are kept in the settings ('access'.authority: only the actions moved off their base) and read here,
 * in memory, by CAN (roles.ts): the server enforces them, and the screens read the same map (GET /settings and GET
 * /inventory/status return it). This file is pure — no database — so roles.ts can import it without a cycle; the
 * loading is services/authorityStore.ts.
 *
 * Fixed, never in this list: who changes this list (a Senior Manager), who manages logins and Senior Managers (a login
 * that could raise its own level), sign-in and passkey rules, and the Workshop's own fence (a kind of login, not a level).
 */
export const AUTHORITY_LEVELS = ['Admin', 'Supervisor', 'Manager', 'Management'] as const;
export type AuthorityLevel = (typeof AUTHORITY_LEVELS)[number];
const RANK: Record<AuthorityLevel, number> = { Admin: 1, Supervisor: 2, Manager: 3, Management: 4 };

export interface AuthorityAction { key: string; section: string; words: string; base: AuthorityLevel }

/* The order is the screen's: section by section, the most used first. */
export const AUTHORITY_ACTIONS = [
  { key: 'addItems', section: 'Stock', words: 'Add a stock item from a supplier\'s invoice (Receive stock)', base: 'Supervisor' },
  { key: 'editItems', section: 'Stock', words: 'Change an item\'s details', base: 'Supervisor' },
  { key: 'setLevels', section: 'Stock', words: 'Set levels and stock rules', base: 'Supervisor' },
  { key: 'seeCosts', section: 'Stock', words: 'See costs, stock value and margins', base: 'Supervisor' },
  { key: 'damagedStock', section: 'Stock', words: 'Record damaged stock and corrections', base: 'Supervisor' },
  { key: 'fixOthersStock', section: 'Stock', words: 'Correct or undo someone else\'s stock record', base: 'Supervisor' },
  { key: 'finishCounts', section: 'Stock', words: 'Finish or return a month-end count; settle a transfer difference', base: 'Supervisor' },
  { key: 'stockChecks', section: 'Stock', words: 'The stock checks', base: 'Supervisor' },
  { key: 'inventoryManage', section: 'Stock', words: 'Stock reports, recipes, reorder priority, purchasing details, reopen a count', base: 'Management' },
  /* V9.1 L0 (the owner, 23 November: "admins also … perhaps in a case where there is an outstanding dispenser and they
     need to dispatch and sign off … supervisors may not always be available"): the Service Book's steps, an Admin and
     above until changed here. A failed safety check is never released, whatever the level (services/dispenserCheck.ts). */
  { key: 'serviceOutstanding', section: 'Service Book', words: 'Read Outstanding: every open job and why it is open', base: 'Admin' },
  { key: 'dispenserRelease', section: 'Service Book', words: 'Release a dispenser to go back after a failed (non-safety) check', base: 'Admin' },
  { key: 'jobOfficeClose', section: 'Service Book', words: 'Close a technician\'s job or mark an installation done in the office, with the day it was done', base: 'Admin' }
] as const satisfies readonly AuthorityAction[];

export type AuthorityKey = (typeof AUTHORITY_ACTIONS)[number]['key'];
export const AUTHORITY_KEYS = AUTHORITY_ACTIONS.map((a) => a.key) as AuthorityKey[];
const BASE = Object.fromEntries(AUTHORITY_ACTIONS.map((a) => [a.key, a.base])) as Record<AuthorityKey, AuthorityLevel>;
export const authorityBase = (k: AuthorityKey): AuthorityLevel => BASE[k];
export const isAuthorityKey = (k: unknown): k is AuthorityKey => typeof k === 'string' && Object.hasOwn(BASE, k);
export const isAuthorityLevel = (v: unknown): v is AuthorityLevel => typeof v === 'string' && (AUTHORITY_LEVELS as readonly string[]).includes(v);

/** The levels stored (only the actions moved off their base) over the bases; anything unknown or unreadable is ignored. */
export function authorityOf(stored: unknown): Record<AuthorityKey, AuthorityLevel> {
  const out = { ...BASE };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) if (isAuthorityKey(k) && isAuthorityLevel(v)) out[k] = v;
  }
  return out;
}
/** What is stored for a whole map: only the actions off their base, in the list's order. */
export function authorityStored(levels: Record<AuthorityKey, AuthorityLevel>): Partial<Record<AuthorityKey, AuthorityLevel>> {
  return Object.fromEntries(AUTHORITY_KEYS.filter((k) => levels[k] !== BASE[k]).map((k) => [k, levels[k]])) as Partial<Record<AuthorityKey, AuthorityLevel>>;
}

/** A set of levels that cannot work as asked, or null. Stock management shows costs, so it is never below "See costs". */
export function authorityProblem(levels: Record<AuthorityKey, AuthorityLevel>): string | null {
  if (RANK[levels.inventoryManage] < RANK[levels.seeCosts]) {
    return '"See costs, stock value and margins" must be at the level of "Stock reports, recipes …" or lower: those screens show costs.';
  }
  return null;
}

/* The levels in force in this process: set by services/authorityStore.ts from the settings (and at once by the save). */
let now: Record<AuthorityKey, AuthorityLevel> = { ...BASE };
export const setAuthorityLevels = (levels: Record<AuthorityKey, AuthorityLevel>) => { now = { ...levels }; };
export const authorityNow = (): Record<AuthorityKey, AuthorityLevel> => ({ ...now });
/** The lowest level that may do this now. */
export const minLevel = (k: AuthorityKey): AuthorityLevel => now[k] ?? BASE[k];
/** A role at or above this action's level (the Workshop, and any role outside the four, never). */
export const levelAllows = (role: string, k: AuthorityKey): boolean =>
  isAuthorityLevel(role) && RANK[role] >= RANK[minLevel(k)];

const LEVEL_WORDS: Record<AuthorityLevel, string> = { Admin: 'Admin', Supervisor: 'Supervisor', Manager: 'Manager', Management: 'Senior Manager' };
export const levelLabel = (l: AuthorityLevel) => LEVEL_WORDS[l];
/** Who does it, for a refusal: "a Supervisor and above", "an Admin and above", "a Senior Manager" ("or above" where the
 *  sentence always said so). */
export function whoMay(k: AuthorityKey, joiner: 'and' | 'or' = 'and'): string {
  const l = minLevel(k);
  if (l === 'Management') return 'a Senior Manager';
  return `${l === 'Admin' ? 'an' : 'a'} ${LEVEL_WORDS[l]} ${joiner} above`;
}
/** The same at the start of a sentence. */
export const WhoMay = (k: AuthorityKey, joiner: 'and' | 'or' = 'and') => { const w = whoMay(k, joiner); return w[0]!.toUpperCase() + w.slice(1); };
