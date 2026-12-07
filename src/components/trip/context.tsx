"use client";
import { createContext, useContext } from "react";
import type { ExpenseDTO, MemberDTO, Snapshot } from "@/lib/dto";
import type { EngineContext, ExpenseSplit, TripAnalysis } from "@/lib/engine";

export interface TripCtx {
  s: Snapshot;
  me: MemberDTO;
  isAdmin: boolean;
  closed: boolean;
  byId: Map<string, MemberDTO>;
  analysis: TripAnalysis;
  splits: Map<string, ExpenseSplit>;
  engineCtx: EngineContext;
  tz: string;
  money: (paise: number, opts?: { signed?: boolean; compact?: boolean }) => string;
  run: <R = unknown>(op: Record<string, unknown>, opts?: { success?: string; quiet?: boolean }) => Promise<R>;
  openExpense: (e?: ExpenseDTO | null, preset?: Partial<ExpenseDTO>) => void;
  setTab: (t: TabId) => void;
  name: (id: string | null | undefined) => string;
}

export type TabId = "route" | "expenses" | "people" | "settle";

export const TripContext = createContext<TripCtx | null>(null);

export function useT(): TripCtx {
  const v = useContext(TripContext);
  if (!v) throw new Error("useT outside TripContext");
  return v;
}
