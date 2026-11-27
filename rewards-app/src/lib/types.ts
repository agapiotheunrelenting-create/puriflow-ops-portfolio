export type RewardKind = 'ice_20' | 'refill_choice' | 'free_refill' | 'legacy_ice_30' | 'legacy_alkaline_20';
export type Choice = 'alkaline_20' | 'remineralised_10';
export type Water = 'Re-mineralised' | 'Alkaline';

export interface Me {
  user: { id: string; name: string; username: string; role: string; allBranches: boolean };
  branch: string;
  expiresAt: string;
  hours: { openAt: string; lockAt: string; everyDay: boolean; lock?: boolean };
  lockAt: string;
  passUntil: string | null;
  can: { correct: boolean; manage: boolean; admin: boolean };
}

export interface SizePrice { size: string; litres: number; prices: Record<Water, number | null> }
export interface Config {
  rulesVersion: number;
  milestones: { at: number; reward: RewardKind; title: string; short: string }[];
  choices: Record<Choice, string>;
  waters: Water[];
  sizes: SizePrice[];
  priceSource: 'ops' | 'fallback';
  hours: Me['hours'];
  theme: { season: 'auto' | 'on' | 'off'; techno: boolean; black?: boolean };
  branches: string[];
  undoSeconds: number;
  today: string;
  opsTopics: Record<'lead' | 'follow_up', { id: string; label: string }[]>;
}

export interface Reward { id: string; reward: RewardKind; title: string; short: string; status: string; earnedAt: string; earnedBranch: string }
export interface Card {
  id: string; name: string; phone: string | null; phoneDisplay: string; status: 'active' | 'merged' | 'erased'; mergedInto: string | null;
  firstBranch: string; since: string; source: string; winBackOptOut: boolean; contactedAt: string | null;
  stamps: { total: number; card: number; onCard: number; next: { at: number; reward: RewardKind; short: string; remaining: number } };
  rewards: Reward[]; credit: number; owed: number; refund: number; lastVisit: { at: string; branch: string } | null; visits: number;
  numberToCheck: boolean; flags: { id: string; text: string; by: string; at: string; topic: string | null }[];
}
export interface HistoryItem { kind: 'visit' | 'stamps' | 'reward' | 'money'; at: string; ref: string; branch: string; by: string; [k: string]: any }
export interface MemberDetail extends Card {
  usual: { water: Water; size: string; qty: number | null } | null;
  history: HistoryItem[];
  notes: { id: string; text: string; flagged: boolean; open: boolean; doneBy: string | null; doneAt: string | null; branch: string; by: string; at: string; topic: string | null }[];
  ops: { kind: 'lead' | 'follow_up'; ref: string; state: string; stage: string | null; subject: string; due: string; branch: string; by: string; at: string }[];
}
export interface SearchHit { id: string; name: string; phoneDisplay: string; phoneMasked: string; branch: string; exact: boolean; stamps: number; total: number; lastVisit: string | null; credit: number; ready: number }
export interface ListItem { id: string; name: string; phone: string; phoneDisplay: string; stamps: number; total: number; next: Card['stamps']['next']; lastVisit: string | null; lastBranch: string | null; credit: number; owed: number; refund?: number; ready: number; visits: number; since: string }

export interface VisitResult {
  visitId: string; at: string; paid: number; free: number; stamps: number; noStamp: 'free' | 'size' | null; total: number;
  earned: { id: string; reward: RewardKind; title: string; short: string; seq: number }[];
  used: { id: string; reward: RewardKind; choice: string | null }[];
  sameDayBefore: number; card: Card;
}

/** The branch's weather, from Ops (the forecast model's "now" and the nearest airport's report, merged by the server the
    way Crate Diggers Radio merges them); condition null = no recent reading: the plain scene. */
export type Condition = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'storm' | 'snow';
export interface Weather {
  branch: string; condition: Condition | null; tempC?: number; isDay?: boolean; station?: string;
  observedAt?: string; sunrise?: string | null; sunset?: string | null;
  /** The radio's words ("Thunderstorm", "Light rain" …) and its strengths for the scene, 0 to 1 (rain to 1.15). */
  label?: string; rain?: number; drizzle?: number; storm?: number; hail?: number; cloud?: number;
  /** Rain's slant from the wind, −0.45 to 0.45 (+ to the right). */
  wind?: number;
}
