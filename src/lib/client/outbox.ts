"use client";
import type { ExpenseDTO, Snapshot, TransferDTO } from "@/lib/dto";

/**
 * Offline outbox. Trains, highways and hill towns often have no network, so adding an expense
 * (or recording a cash payment) must not need one. Such changes are kept in localStorage and
 * sent in order when the phone is back online. Every add carries an id made on the phone, so a
 * change that reached the server before the connection dropped is never saved twice.
 */
export const QUEUEABLE = new Set(["expense.add", "transfer.add"]);

export interface Queued {
  op: Record<string, unknown> & { op: string; id: string };
  memberId: string;
  token: string;
  queuedAt: string;
  label: string;
  /** True while the first, live send is on its way: the change is shown at once instead of
   *  after the round trip. Cleared if that send finds no network. */
  sending?: boolean;
  /** Message to show once the server has it. */
  success?: string;
}

/** After a send found no network: from now on the change waits on this phone, and keeps the
 *  time it was made (a live send leaves the time to the server's clock). */
export function markWaiting(q: Queued): Queued {
  if (!q.sending) return q;
  return { ...q, sending: false, success: undefined, op: { occurredAt: q.queuedAt, ...q.op } };
}

const key = (tripId: string) => `tripsplit:outbox:v1:${tripId}`;

export function loadOutbox(tripId: string): Queued[] {
  try {
    const raw = localStorage.getItem(key(tripId));
    const list = raw ? (JSON.parse(raw) as Queued[]) : [];
    // A send cut short by closing the app counts as waiting on this phone.
    return Array.isArray(list) ? list.filter((q) => q && q.op && typeof q.op.id === "string").map(markWaiting) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(tripId: string, list: Queued[]) {
  try {
    if (list.length) localStorage.setItem(key(tripId), JSON.stringify(list));
    else localStorage.removeItem(key(tripId));
  } catch {
    /* storage full or blocked: the change stays in memory for this session */
  }
}

/** Show queued adds as if they were saved, marked as pending, until the server has them. */
export function withOutbox(s: Snapshot, list: Queued[]): Snapshot {
  if (!list.length) return s;
  const haveExp = new Set(s.expenses.map((e) => e.id));
  const haveTr = new Set(s.transfers.map((x) => x.id));
  const expenses: ExpenseDTO[] = [...s.expenses];
  const transfers: TransferDTO[] = [...s.transfers];
  for (const q of list) {
    const o = q.op as unknown as Partial<ExpenseDTO> & Partial<TransferDTO>;
    if (q.op.op === "expense.add" && !haveExp.has(q.op.id)) {
      expenses.push({
        id: q.op.id,
        title: o.title ?? "",
        amount: o.amount ?? 0,
        category: o.category ?? "other",
        occurredAt: o.occurredAt ?? q.queuedAt,
        paidBy: o.paidBy ?? q.memberId,
        splitType: o.splitType ?? "equal",
        participantMode: o.participantMode ?? "all",
        participants: o.participants ?? [],
        exactShares: o.exactShares ?? null,
        shareWeights: o.shareWeights ?? null,
        includeOverride: o.includeOverride ?? [],
        isPlanned: Boolean(o.isPlanned),
        stopId: o.stopId ?? null,
        notes: o.notes ?? null,
        fx: o.fx ?? null,
        createdBy: q.memberId,
        updatedBy: q.memberId,
        version: 0,
        createdAt: q.queuedAt,
        updatedAt: q.queuedAt,
        pending: true,
        sending: Boolean(q.sending),
      });
    } else if (q.op.op === "transfer.add" && !haveTr.has(q.op.id)) {
      transfers.push({
        id: q.op.id,
        fromId: o.fromId ?? "",
        toId: o.toId ?? "",
        amount: o.amount ?? 0,
        occurredAt: o.occurredAt ?? q.queuedAt,
        method: o.method ?? "cash",
        note: o.note ?? null,
        createdBy: q.memberId,
        createdAt: q.queuedAt,
        pending: true,
        sending: Boolean(q.sending),
      });
    }
  }
  // Same order as the server: newest first.
  const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  expenses.sort((a, b) => desc(new Date(a.occurredAt).toISOString(), new Date(b.occurredAt).toISOString()) || desc(a.createdAt, b.createdAt));
  transfers.sort((a, b) => desc(new Date(a.occurredAt).toISOString(), new Date(b.occurredAt).toISOString()));
  return { ...s, expenses, transfers };
}
