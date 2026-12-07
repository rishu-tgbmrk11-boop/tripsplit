/** Convert API snapshot shapes into the engine's input shapes. Shared by the UI and tests. */
import type { ExpenseDTO, MemberDTO, Snapshot, TransferDTO } from "./dto";
import type { EngineExpense, EngineMember, EngineTransfer, TripMeta } from "./engine";

export const toEngineMember = (m: MemberDTO): EngineMember => ({
  id: m.id,
  name: m.name,
  joinedAt: m.joinedAt,
  leftAt: m.leftAt,
  order: m.order,
});

export const toEngineExpense = (e: ExpenseDTO): EngineExpense => ({
  id: e.id,
  title: e.title,
  amount: e.amount,
  category: e.category,
  occurredAt: e.occurredAt,
  paidBy: e.paidBy,
  splitType: e.splitType,
  participantMode: e.participantMode,
  participants: e.participants,
  exactShares: e.exactShares,
  shareWeights: e.shareWeights,
  includeOverride: e.includeOverride,
});

export const toEngineTransfer = (t: TransferDTO): EngineTransfer => ({
  id: t.id,
  fromId: t.fromId,
  toId: t.toId,
  amount: t.amount,
  occurredAt: t.occurredAt,
});

export function engineInputs(s: Pick<Snapshot, "trip" | "members" | "expenses" | "transfers">) {
  const meta: TripMeta = { startDate: s.trip.startDate, endDate: s.trip.endDate, timezone: s.trip.timezone };
  return {
    meta,
    members: s.members.map(toEngineMember),
    expenses: s.expenses.map(toEngineExpense),
    transfers: s.transfers.map(toEngineTransfer),
  };
}
