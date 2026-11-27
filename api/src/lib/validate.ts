import { z, ZodError, type ZodTypeAny } from 'zod';
import { badRequest } from './errors.js';

/**
 * One parse helper, so a validation failure always comes back naming
 * the field that failed. A form can then highlight the box; "invalid
 * request" makes the person guess.
 */
export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const out = schema.safeParse(data);
  if (out.success) return out.data;
  throw badRequest('Some of that could not be accepted.', fieldsOf(out.error));
}

function fieldsOf(err: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/** Trimmed, and empty becomes absent rather than an empty string in the database. */
export const trimmed = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v));

export const requiredText = (max = 200, label = 'This') =>
  z.string().trim().min(1, `${label} is required.`).max(max);

/** A calendar day, not an instant — a delivery date has no time zone. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-14.')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'That is not a real date.');

/** Money arrives as a string or a number and is normalised to a string. */
export const money = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const t = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(2) : null) : normalise(v);
  if (t === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter an amount like 450 or 450.00.' });
    return z.NEVER;
  }
  return t;
});

function normalise(v: string): string | null {
  const t = v.trim().replace(/[R\s,]/g, '');
  if (!/^-?\d{1,10}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return `${whole}.${(frac + '00').slice(0, 2)}`;
}

export const uuid = z.string().uuid('That is not a valid id.');
