import type { Paise } from "./money";

export const CATEGORIES = ["stay", "food", "transport", "activities", "shopping", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const SPLIT_TYPES = ["equal", "exact", "shares"] as const;
export type SplitType = (typeof SPLIT_TYPES)[number];

/** Minimal member shape the engine needs. Times are ISO strings (UTC instants). */
export interface EngineMember {
  id: string;
  name: string;
  /** Instant from which the member is on the trip, or null = on the trip from the start. */
  joinedAt: string | null;
  /** Instant from which the member is no longer on the trip (exclusive), or null. */
  leftAt: string | null;
  /** Stable order used for deterministic tie-breaking (join order). */
  order: number;
}

export interface EngineExpense {
  id: string;
  title: string;
  amount: Paise;
  category: Category;
  occurredAt: string;
  paidBy: string;
  splitType: SplitType;
  /**
   * For equal splits: "all" = everyone on the trip at occurredAt,
   * "some" = only `participants` (still filtered to people on the trip at that time).
   */
  participantMode: "all" | "some";
  participants: string[];
  /** Exact split: memberId -> paise. Must add up to `amount`. */
  exactShares?: Record<string, Paise> | null;
  /** Shares split: memberId -> positive integer weight (e.g. a couple = 2). */
  shareWeights?: Record<string, number> | null;
  /** Members an admin explicitly included even though they were not on the trip at occurredAt. */
  includeOverride: string[];
}

export interface EngineContext {
  /** Instant the trip starts (00:00 on the start date in the trip's time zone). */
  tripStart?: string;
}

export interface EngineTransfer {
  id: string;
  fromId: string;
  toId: string;
  amount: Paise;
  occurredAt: string;
}

export type ExclusionReason = "not_joined_yet" | "already_left" | "unknown_member";

export interface ExpenseSplit {
  /** memberId -> share in paise. Sum always equals the expense amount (when valid). */
  shares: Map<string, Paise>;
  /** People who were selected / on the trip but are not charged, with why. */
  excluded: { memberId: string; reason: ExclusionReason }[];
  /** Members charged only because an admin explicitly included them. */
  overridden: string[];
  /** Problems that make the split invalid (no one to split among, exact shares do not add up...). */
  error: string | null;
}

export interface Balance {
  memberId: string;
  /** Total this person paid for expenses. */
  paid: Paise;
  /** Total this person consumed (sum of their shares). */
  consumed: Paise;
  /** Settlement payments this person sent to others. */
  sent: Paise;
  /** Settlement payments this person received from others. */
  received: Paise;
  /** paid - consumed + sent - received. Positive = is owed money, negative = owes money. */
  net: Paise;
}

export interface Settlement {
  fromId: string;
  toId: string;
  amount: Paise;
}
