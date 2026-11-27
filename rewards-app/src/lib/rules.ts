/* The card's rules, for the screen's preview only. The server decides (services/rewards/rules.ts in Ops); these
   mirror it so the counter sees "+2 stamps" before saving, and tests/unit/rules.test.mjs checks the two agree. */
import type { RewardKind } from './types';

export const CARD_SIZE = 10;
export const MILESTONES: { at: number; reward: RewardKind; short: string }[] = [
  { at: 4, reward: 'ice_20', short: '20% off ice' },
  { at: 7, reward: 'refill_choice', short: '20% off alkaline or 10% off re-mineralised' },
  { at: 10, reward: 'free_refill', short: 'Free refill' }
];

export function stampsFor(paidBottles: number): 0 | 1 | 2 {
  if (!Number.isFinite(paidBottles) || paidBottles <= 0) return 0;
  return paidBottles >= 4 ? 2 : 1;
}

/* Rules version 3 (the owner, 21 November 2026): any paid refill of 5 L and up earns the visit 1 stamp; more than
   three paid bottles of 18.9 L and up earn 2 in total. One calculation for the visit, never per bottle or line. */
export const REFILL_MIN_LITRES = 5;
export const LARGE_MIN_LITRES = 18.9;
export function litresOf(size: string): number {
  const m = /(\d+(?:[.,]\d+)?)\s*L\b/i.exec(size);
  return m ? Number(m[1]!.replace(',', '.')) : 0;
}
export const earnsStamp = (size: string) => litresOf(size) >= REFILL_MIN_LITRES - 1e-9;
export const isLarge = (size: string) => litresOf(size) >= LARGE_MIN_LITRES - 1e-9;
export function visitStampCount(eligible: number, large: number): 0 | 1 | 2 {
  if (!Number.isFinite(eligible) || eligible <= 0) return 0;
  return Number.isFinite(large) && large >= 4 ? 2 : 1;
}
export function visitStamps(lines: { qty: number; free?: boolean; size: string }[]) {
  const paid = lines.filter((l) => !l.free).reduce((s, l) => s + l.qty, 0);
  const free = lines.filter((l) => l.free).reduce((s, l) => s + l.qty, 0);
  const eligible = lines.filter((l) => !l.free && earnsStamp(l.size)).reduce((s, l) => s + l.qty, 0);
  const large = lines.filter((l) => !l.free && isLarge(l.size)).reduce((s, l) => s + l.qty, 0);
  return { paid, free, eligible, large, stamps: visitStampCount(eligible, large) };
}

export function crossed(from: number, to: number): RewardKind[] {
  const out: RewardKind[] = [];
  for (let n = from + 1; n <= to; n++) {
    const onCard = ((n - 1) % CARD_SIZE) + 1;
    const m = MILESTONES.find((x) => x.at === onCard);
    if (m) out.push(m.reward);
  }
  return out;
}

export const REWARD_LABEL: Record<RewardKind, string> = {
  ice_20: '20% off ice',
  refill_choice: '7-stamp reward',
  free_refill: 'Free refill',
  legacy_ice_30: '30% off 2 bags of ice',
  legacy_alkaline_20: '20% off alkaline'
};
/* What the till gives for each (the two "old card" rewards are carried over from the old app, worded as promised). */
export const REWARD_GIVES: Record<RewardKind, string> = {
  ice_20: 'one 3kg bag',
  refill_choice: 'one refill',
  free_refill: '1 bottle free',
  legacy_ice_30: '2 bags · old card',
  legacy_alkaline_20: 'alkaline water · old card'
};
