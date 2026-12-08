import { addDays, daysBetween, tripDayOf, utcToDate, wallToUtcIso } from "../time";
import type { Paise } from "./money";
import { settleTrip } from "./settle";
import type { Category, EngineContext, EngineExpense, EngineMember, EngineTransfer, ExclusionReason, ExpenseSplit } from "./types";
import { CATEGORIES } from "./types";

export interface TripMeta {
  startDate: string; // YYYY-MM-DD
  endDate: string;
  timezone: string;
}

export interface PersonSummary {
  memberId: string;
  paid: Paise;
  consumed: Paise;
  sent: Paise;
  received: Paise;
  net: Paise;
  expenseCount: number;
}

export interface DaySummary {
  date: string;
  day: number; // trip day number
  total: Paise;
  byCategory: Record<Category, Paise>;
}

export interface TripAnalysis {
  total: Paise;
  expenseCount: number;
  people: PersonSummary[];
  byCategory: { category: Category; total: Paise; count: number }[];
  byDay: DaySummary[];
  settlements: { fromId: string; toId: string; amount: Paise }[];
  optimal: boolean;
  /** Payments a naive "everyone pays back each payer" approach would need, for comparison. */
  naiveTransactionCount: number;
  biggestExpense: { id: string; title: string; amount: Paise } | null;
  invalidExpenseIds: string[];
  /** Each expense's split, as used for the numbers above (so the screens need not split again). */
  splits: Map<string, ExpenseSplit>;
}

/** Engine context for a trip: its start instant in the trip's time zone. */
export function tripContext(meta: Pick<TripMeta, "startDate" | "timezone">): EngineContext {
  return { tripStart: wallToUtcIso(meta.startDate, meta.timezone) };
}

const emptyCats = () => Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, Paise>;

/** End-of-trip (or running) analysis: totals, per person, by category, by day, settlement plan. */
export function analyseTrip(
  meta: TripMeta,
  members: EngineMember[],
  expenses: EngineExpense[],
  transfers: EngineTransfer[],
): TripAnalysis {
  const ctx = tripContext(meta);
  const { balances, splits, settlements, optimal } = settleTrip(members, expenses, transfers, ctx);
  const valid = expenses.filter((e) => !splits.get(e.id)?.error);

  const counts = new Map<string, number>();
  const pairs = new Set<string>();
  for (const e of valid) {
    for (const [id, share] of splits.get(e.id)!.shares) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (id !== e.paidBy && share > 0) pairs.add(`${id}>${e.paidBy}`);
    }
  }

  const people: PersonSummary[] = [...members]
    .sort((a, b) => a.order - b.order)
    .map((m) => {
      const b = balances.get(m.id)!;
      return { ...b, expenseCount: counts.get(m.id) ?? 0 };
    });

  const catTotals = new Map<Category, { total: Paise; count: number }>();
  for (const e of valid) {
    const c = catTotals.get(e.category) ?? { total: 0, count: 0 };
    c.total += e.amount;
    c.count++;
    catTotals.set(e.category, c);
  }
  const byCategory = [...catTotals.entries()]
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.total - a.total);

  // Day-wise trend over the whole trip range (plus any days with expenses outside it).
  const dayMap = new Map<string, DaySummary>();
  const span = Math.max(0, daysBetween(meta.startDate, meta.endDate));
  for (let i = 0; i <= Math.min(span, 60); i++) {
    const date = addDays(meta.startDate, i);
    dayMap.set(date, { date, day: i + 1, total: 0, byCategory: emptyCats() });
  }
  for (const e of valid) {
    const date = utcToDate(e.occurredAt, meta.timezone);
    let d = dayMap.get(date);
    if (!d) {
      d = { date, day: tripDayOf(e.occurredAt, meta.startDate, meta.timezone), total: 0, byCategory: emptyCats() };
      dayMap.set(date, d);
    }
    d.total += e.amount;
    d.byCategory[e.category] += e.amount;
  }
  const byDay = [...dayMap.values()].sort((a, b) => (a.date < b.date ? -1 : 1));

  const total = valid.reduce((s, e) => s + e.amount, 0);
  const biggest = valid.reduce<EngineExpense | null>((best, e) => (!best || e.amount > best.amount ? e : best), null);

  return {
    total,
    expenseCount: valid.length,
    people,
    byCategory,
    byDay,
    settlements,
    optimal,
    naiveTransactionCount: pairs.size,
    biggestExpense: biggest ? { id: biggest.id, title: biggest.title, amount: biggest.amount } : null,
    invalidExpenseIds: expenses.filter((e) => splits.get(e.id)?.error).map((e) => e.id),
    splits,
  };
}

export interface LedgerLine {
  expenseId: string;
  title: string;
  occurredAt: string;
  amount: Paise;
  paidBy: string;
  /** What this person was charged (0 if not charged). */
  share: Paise;
  /** What this person paid (expense amount if they paid it, else 0). */
  paid: Paise;
  /** Effect on their balance: paid - share. */
  effect: Paise;
  status: "charged" | "charged_override" | "excluded" | "not_involved";
  reason?: ExclusionReason;
  splitCount: number;
}

/**
 * "Why is my balance what it is?" - every expense line for one person, including the
 * expenses they were NOT charged for and why (joined later / already left).
 */
export function personLedger(
  memberId: string,
  members: EngineMember[],
  expenses: EngineExpense[],
  ctx: EngineContext = {},
): LedgerLine[] {
  const { splits } = settleTrip(members, expenses, [], ctx);
  return [...expenses]
    .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1))
    .map((e): LedgerLine => {
      const s = splits.get(e.id)!;
      const share = s.shares.get(memberId) ?? 0;
      const paid = e.paidBy === memberId ? e.amount : 0;
      const ex = s.excluded.find((x) => x.memberId === memberId);
      let status: LedgerLine["status"] = "not_involved";
      if (share > 0) status = s.overridden.includes(memberId) ? "charged_override" : "charged";
      else if (ex) status = "excluded";
      return {
        expenseId: e.id,
        title: e.title,
        occurredAt: e.occurredAt,
        amount: e.amount,
        paidBy: e.paidBy,
        share,
        paid,
        effect: s.error ? 0 : paid - share,
        status,
        reason: ex?.reason,
        splitCount: s.shares.size,
      };
    });
}
