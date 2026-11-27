/**
 * Capabilities, not role checks.
 *
 * The browser version asked "is this user Management?" in forty places.
 * When the answer needed to change for one of them, all forty had to be
 * found. Here a capability is named once and the rule behind it lives
 * in exactly one line.
 *
 * Roles are ordered rather than a set, because every real rule is "at
 * least this much": a Supervisor can do what an Admin can, and
 * Management can do what a Supervisor can.
 */
/*
 * v99, the office's brief of 4 October (§11): Admin → Supervisors →
 * Managers → Senior Managers. The managers the office already had are
 * the Senior Managers; their stored role keeps its name, 'Management',
 * so every rule written for them stays theirs and nothing about an
 * existing login changes. 'Manager' is the new rank between: an
 * Operations Manager, say, who runs the day without the owner's keys.
 * What a Manager may do is decided capability by capability below, never
 * by a person's name or title.
 */
/* v148 (the owner, 21 October): the Workshop repairs dispensers. It ranks below Admin, so no "at least an Admin" rule
   reaches it; what it sees is fenced in auth/middleware.ts (inventoryGate): its repairs, stock and parts, the team chat. */
import { levelAllows } from './authority.js';

const ROLE_RANK = { Workshop: 0, Admin: 1, Supervisor: 2, Manager: 3, Management: 4 } as const;
export type Role = keyof typeof ROLE_RANK;
export const ROLES = Object.keys(ROLE_RANK) as Role[];
/** How a role is written on screen and in notifications. */
export const ROLE_LABEL: Record<Role, string> = {
  Workshop: 'Workshop', Admin: 'Admin', Supervisor: 'Supervisor', Manager: 'Manager', Management: 'Senior Manager'
};

export const atLeast = (role: Role, min: Role) => (ROLE_RANK[role] ?? 0) >= ROLE_RANK[min];
/** A Senior Manager: the role the office's managers have always had. */
export const isSenior = (u: Pick<Principal, 'role'>) => u.role === 'Management';
/** v148: a Workshop login. */
export const isWorkshop = (u: Pick<Principal, 'role'> | null | undefined) => u?.role === 'Workshop';

export interface Principal {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  /** Null means every branch. An Admin belongs to one shop and sees one shop's book. */
  branch: string | null;
  /** The one Management login that adds, removes and resets managers (migration 016). */
  isOwner?: boolean;
  /** Puriflow Inventory (migration 024): none, both workspaces, or inventory only. */
  inventory?: InventoryAccess;
  /** v99 (§26): the title beside the name ("Operations Manager") — words only; rights come from `role`. */
  jobTitle?: string | null;
  /** v135: working at another branch on a grant — `branch` is that branch, this the login's own. */
  homeBranch?: string | null;
  /** v135: when that grant ends (ISO). */
  actingUntil?: string | null;
}

export type InventoryAccess = 'none' | 'both' | 'only';
export const INVENTORY_ACCESS: InventoryAccess[] = ['none', 'both', 'only'];
/** Management always has both; the Workshop the stock and nothing of Operations (v148); everyone else what their login says. */
export const inventoryAccessOf = (u: Principal): InventoryAccess =>
  isSenior(u) ? 'both' : isWorkshop(u) ? 'only' : (u.inventory ?? 'none');
/** A login that sees Puriflow Inventory and nothing else. */
export const inventoryOnly = (u: Principal): boolean => inventoryAccessOf(u) === 'only';

export const CAN = {
  /** Close an order the office's way, against what the driver recorded. */
  override: (u: Principal) => atLeast(u.role, 'Supervisor'),
  /** v131: set a bottle balance right, with a reason (the owner, 14 October: Managers and
   *  Senior Managers; everyone else flags "Bottle count does not add up"). */
  correctBottles: (u: Principal) => atLeast(u.role, 'Manager'),
  /* v153: a finished order corrected (price, quantity, delivery fee, lines, date), with a reason. */
  correctOrders: (u: Principal) => atLeast(u.role, 'Manager'),
  /* v133: Zoho Billing. A Senior Manager connects or disconnects it; a Manager reads its status,
     syncs, uploads the export and links its customers (reconciliation is the Managers'). */
  connectZoho: (u: Principal) => u.role === 'Management',
  zoho: (u: Principal) => atLeast(u.role, 'Manager'),
  /** See a customer's full statement — their money, not just their deliveries. */
  viewStatements: (u: Principal) => atLeast(u.role, 'Supervisor'),
  /** Deactivate a record. Nothing is ever deleted; this is as far as it goes. */
  removeRecords: (u: Principal) => isSenior(u),
  /** v212.23 (the owner, 8 November, q-e18-who): bring an ended account back — a Supervisor and above. Delete for good
   *  stays a Senior Manager's (removeRecords and the erase route). */
  bringBack: (u: Principal) => atLeast(u.role, 'Supervisor'),
  /** Change a rate. Pricing is the one thing a mistake in is silently expensive. */
  pricing: (u: Principal) => isSenior(u),
  /** v144: Settings → Clara's voice — record her lines in ElevenLabs, or upload the office's own. Senior Managers, as in HR. */
  claraVoice: (u: Principal) => isSenior(u),
  /** Create, deactivate and reset other people's logins (a Manager's too). */
  manageUsers: (u: Principal) => isSenior(u),
  /** Add, remove or reset a Senior Manager: the owner alone. */
  manageManagers: (u: Principal) => isSenior(u) && !!u.isOwner,
  /** The Notifications (v99, §10.1: a section of the office app for every
   *  office login). What each is told is notificationCategoriesFor's. */
  seeNotifications: (u: Principal) => !isWorkshop(u),
  /** v148: the repairs list — the Workshop's, and the office's (Admins and up) for its own branch. */
  workshop: (u: Principal) => isWorkshop(u) || atLeast(u.role, 'Admin'),
  /** v148: record a repair and take its parts off stock: the Workshop's own work. v219.9.1 (the owner, 16 November: "they
   *  can't start it on their login"): as Workshop orders — the Workshop and the Supervisors above (the owner, 21 October:
   *  "the workshop plus the supervisors above"); parts still only from a place the login works (inventory.ts canWork). */
  repair: (u: Principal) => isWorkshop(u) || atLeast(u.role, 'Supervisor'),
  /** v156: send an order to the Workshop, and tell the customer it is ready: the office (Admins and up). */
  workshopSend: (u: Principal) => !isWorkshop(u) && atLeast(u.role, 'Admin'),
  /** v156: start an order, mark it Ready or say what is wrong: the Workshop, or a Supervisor and above (the owner,
   *  21 October: "the workshop plus the supervisors above"). */
  workshopReady: (u: Principal) => isWorkshop(u) || atLeast(u.role, 'Supervisor'),
  /** The fuel report and the Driver App link's test: Senior Managers only (the office, 27 September). */
  seeFleet: (u: Principal) => isSenior(u),
  /** W82 (the owner, 6 November; the plan approved 7 November): where the vans are, for Admins and Supervisors at their
   *  own branch's vans, and for a login over both branches every van. Not the Workshop's, nor a storeroom-only login's.
   *  Which vans is decided where the list is read (routes/fleet.ts, branchScope). */
  seeVans: (u: Principal) => !isWorkshop(u) && !inventoryOnly(u) && atLeast(u.role, 'Admin'),
  /** The team's training progress. */
  seeTeamTraining: (u: Principal) => atLeast(u.role, 'Manager'),
  /** v119: the Saturday reconciliation — the bank's statement read against
   *  the payments recorded (the owner: "senior management, I myself,
   *  managers would do the reconciliation"). One Standard Bank account
   *  carries both branches' money, so it is for a login over every branch:
   *  a login tied to one branch sees only that branch's customers. */
  reconcile: (u: Principal) => atLeast(u.role, 'Manager') && u.branch === null,
  /** v172: the branch's cash-up, recorded at the end of the day (the owner, 27 October: branch Admins too). A login tied to
   *  a branch at its own branch; one over every branch at any. Not the Workshop's, nor a storeroom-only login's. */
  cashUp: (u: Principal) => !isWorkshop(u) && !inventoryOnly(u) && atLeast(u.role, 'Admin'),
  /** v192.8: Flagged payments — the EFTs and debit orders the bank has not shown, to chase with the customer (the owner,
   *  1 November: "flagged for administrators"). Admins and above at the office, their own branch's. */
  flaggedPayments: (u: Principal) => !isWorkshop(u) && !inventoryOnly(u) && atLeast(u.role, 'Admin'),
  /* v192.9 (the brief of 1 November, §4: "admin review"): Billing → Credit notes and Debit notes, the office logins. */
  creditNotes: (u: Principal) => !isWorkshop(u) && !inventoryOnly(u) && atLeast(u.role, 'Admin'),
  /* v163 (§92 decision 5): merging, splitting and adding the customer behind the accounts. */
  identities: (u: Principal) => atLeast(u.role, 'Manager'),
  /** Work outside one's own branch. */
  allBranches: (u: Principal) => u.branch === null,
  /** Add a salesperson to the staff list while recording a quotation (add
   *  only). v104 gave it to Supervisors and above; v118 to Admins too — the
   *  owner, 11 October: "the admins actually count as salespeople, so they
   *  can just add themselves". Not a login that sees the storeroom only. */
  addSalesperson: (u: Principal) => !inventoryOnly(u),
  /** Puriflow Inventory: purchase orders, stock received, the month-end count. */
  inventory: (u: Principal) => inventoryAccessOf(u) !== 'none',
  /** Stock reports, recipes, reorder priority, the purchase-order details, reopen a finished count, the products and stock
   *  export. v216.11: a Senior Manager unless changed in Settings → Who may do what (auth/authority.ts). */
  inventoryManage: (u: Principal) => levelAllows(u.role, 'inventoryManage') && levelAllows(u.role, 'seeCosts'),
  /** v216.11 (Stage C): what stock management used to carry besides, fixed at a Senior Manager and never in Settings → Who
   *  may do what — the master product list and the setup (they write prices and costs), the stock ledger's check and
   *  rebuild, a recipe's cost lines, the week's production posted now. Stock management (above) also needs the costs'
   *  level: its screens show them (a save that would set it below "See costs" is refused, routes/settings.ts). */
  inventorySetup: (u: Principal) => isSenior(u),
  /** v212.20: change an item's minimum, reorder point and maximum, or apply proposed levels — a Supervisor and above
   *  (the owner's answer of 1 November, q188-levels-who: "Supervisor and above"; levels decide what gets ordered). */
  setLevels: (u: Principal) => levelAllows(u.role, 'setLevels'),
  /** v215.2, release 6b (the owner's answer Q2, 8 November): an item's details — name, SKU, unit, group, bale, minimum
   *  order, delivery days, usual supplier, on the stock sheets, switched off or on — and its stock rules (Order when
   *  required, Not sold here …) are changed by a Supervisor and above, as its levels are. Admins read them. Suppliers' own
   *  records stay with every Inventory login (v77). */
  editItems: (u: Principal) => levelAllows(u.role, 'editItems'),
  /** v216.11 (the owner, 12 November: "administrators or retail admins can add new items from the invoices"): adding an
   *  item — on Items, or from a line of a supplier's invoice — is its own action, a Supervisor and above as before
   *  until changed in Settings → Who may do what. Its cost stays CAN.pricing's. */
  addItems: (u: Principal) => levelAllows(u.role, 'addItems'),
  /** v215.2, release 6b (the owner's answer Q1, 8 November): costs — an item's cost, its cost history and Choose cost, the
   *  supplier's list price as a cost, stock value, recipe costs and margins, the cost columns of an export — are seen by a
   *  Supervisor and above. Admins and the Workshop see none, on screen or from the server; Senior Managers change them
   *  (CAN.pricing). A purchase order's and a delivery's own prices stay with the logins that work with them: they are typed
   *  from the supplier's document. */
  seeCosts: (u: Principal) => levelAllows(u.role, 'seeCosts'),
  /** v216.11: rules that were written in the routes until now (routes/inventory.ts), a Supervisor and above as there,
   *  now changeable in Settings → Who may do what: damaged stock and corrections (the Workshop records its own parts
   *  used or damaged, as before); a stock record someone else recorded, corrected or undone; a month-end count finished,
   *  returned or sent up, and a transfer's difference settled; the stock checks. */
  damagedStock: (u: Principal) => levelAllows(u.role, 'damagedStock'),
  fixOthersStock: (u: Principal) => levelAllows(u.role, 'fixOthersStock'),
  finishCounts: (u: Principal) => levelAllows(u.role, 'finishCounts'),
  stockChecks: (u: Principal) => levelAllows(u.role, 'stockChecks'),
  /** V9.1 L0: the Service Book's steps (Settings → Who may do what; an Admin and above unless changed). Office logins only:
   *  the Workshop's fence stays (levelAllows never lets a Workshop login through). */
  serviceOutstanding: (u: Principal) => levelAllows(u.role, 'serviceOutstanding'),
  dispenserRelease: (u: Principal) => levelAllows(u.role, 'dispenserRelease'),
  jobOfficeClose: (u: Principal) => levelAllows(u.role, 'jobOfficeClose'),
  /** Write tasks and give them to people: a Manager's work as much as a Senior Manager's. */
  assignTasks: (u: Principal) => atLeast(u.role, 'Manager'),
  /** Take back a team-chat message someone else wrote. */
  moderateChat: (u: Principal) => atLeast(u.role, 'Manager'),
  /** Work across every branch: a Senior Manager always may; a Manager when their login has no branch. */
  spanBranches: (u: Principal) => atLeast(u.role, 'Manager'),
  /** Ask Clara without the daily limit: Managers and Senior Managers (the owner, 7 October).
   *  Admins and Supervisors keep CLARA_DAILY_LIMIT. */
  claraUnlimited: (u: Principal) => atLeast(u.role, 'Manager'),
  /* Puriflow Rewards (the owner, 11 November 2026). The counter's work for every office login from Admin up (not the
     Workshop, not an Inventory-only login); corrections (undo a used reward, reverse a refill or a money entry,
     correct a name or number) and Activity for the same logins (the owner, 12 November: "no need for a Supervisor …
     no need for tight restrictions"; each still needs a reason and shows in Activity); adjustments, merges,
     write-offs and the dashboard's other periods from Manager; the import, the settings and the devices for a Senior
     Manager. */
  rewards: (u: Principal) => atLeast(u.role, 'Admin') && inventoryAccessOf(u) !== 'only',
  rewardsCorrect: (u: Principal) => atLeast(u.role, 'Admin') && inventoryAccessOf(u) !== 'only',
  rewardsManage: (u: Principal) => atLeast(u.role, 'Manager') && inventoryAccessOf(u) !== 'only',
  rewardsAdmin: (u: Principal) => u.role === 'Management'
} as const;

export type Capability = keyof typeof CAN;

/**
 * The notification categories a login is told about. A Senior Manager:
 * all of them. A Manager: the work (orders, cancellations, money,
 * exceptions, reviews, drivers, stock, tasks) but not who signed in or
 * was given a password, and not changes to the settings and prices,
 * which stay with the Senior Managers who make them.
 */
/* v135: and the quotations waiting for approval, which only a Senior Manager gives. */
const SENIOR_ONLY_NOTIFICATIONS = new Set(['logins', 'settings', 'approvals']);
/* v99 (§10.1): an Admin or a Supervisor is told about the deliveries —
   delivered, delayed, not delivered and why, a driver's day — for their
   own branch; the managers' categories stay the managers'. */
/* v148: and a repair the workshop has finished on one of their customers' dispensers (the owner: "the branch's office"). */
const DELIVERY_NOTIFICATIONS = new Set(['drivers', 'workshop']);
/* v135: a Supervisor is also told of requests to work at another branch, which they may decide. */
const SUPERVISOR_NOTIFICATIONS = new Set(['drivers', 'access', 'workshop']);
export function notificationCategoriesFor<T extends string>(u: Principal, all: readonly T[]): T[] {
  if (!CAN.seeNotifications(u)) return [];
  if (isSenior(u)) return [...all];
  if (atLeast(u.role, 'Manager')) return all.filter((c) => !SENIOR_ONLY_NOTIFICATIONS.has(c));
  if (u.role === 'Supervisor') return all.filter((c) => SUPERVISOR_NOTIFICATIONS.has(c));
  return all.filter((c) => DELIVERY_NOTIFICATIONS.has(c));
}

/**
 * Which branch a request may touch.
 *
 * Returns null for a user who spans the business — the caller reads
 * that as "no branch filter". Anyone else is pinned to their own, and
 * the pin is applied in the query, not in the response, so a record
 * from another branch never leaves the database in the first place.
 */
export const branchScope = (u: Principal): string | null => (CAN.allBranches(u) ? null : u.branch);
