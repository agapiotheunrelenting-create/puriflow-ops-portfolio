/* v218.2.1 (the owner, 15 November: "R50.00, as Zoho"): every amount and count the server writes, one way, whatever the
   machine's language — a comma between thousands, a point before the decimals (R1,234.50; 1,250 km). The screens use
   the same rule (PuriflowOps.jsx, numText). Node's South African format wrote "R1 234,50". */

/** A number with a comma between thousands; `minFrac`…`maxFrac` decimals (trailing zeros past `minFrac` dropped). */
export function numText(v: unknown, minFrac = 0, maxFrac = Math.max(minFrac, 3)): string {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''));
  const x = Number.isFinite(n) ? n : 0;
  let s = Math.abs(x).toFixed(maxFrac);
  if (maxFrac > minFrac) s = s.replace(new RegExp(`(\\.\\d{${minFrac}}\\d*?)0+$`), '$1').replace(/\.$/, '');
  const [w, f] = s.split('.') as [string, string | undefined];
  return (x < 0 && Number(s) !== 0 ? '-' : '') + w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
}

/** Rands to the cent: R1,234.50 (a negative amount R-1,234.50, as the screens write it). */
export const randsText = (v: unknown): string => `R${numText(v, 2, 2)}`;

/** Rands, or "no price" where there is none. */
export const randsOrNone = (v: number | null | undefined): string => (v === null || v === undefined ? 'no price' : randsText(v));
