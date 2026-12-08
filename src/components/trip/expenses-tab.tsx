"use client";
import { CalendarClock, CloudOff, Download, Receipt, Search } from "lucide-react";
import { useState } from "react";
import type { ExpenseDTO } from "@/lib/dto";
import { formatMoney, rateToInput } from "@/lib/engine";
import { formatDay, formatTime, tripDayOf, utcToDate } from "@/lib/time";
import { downloadTripCsv } from "@/lib/client/download";
import { amountSize, Button, Card, Chip, cx, Empty, Pill } from "../ui";
import { useT } from "./context";
import { CATEGORY_BG, CATEGORY_ICON } from "./meta";

const PAGE = 60;

export function ExpensesTab() {
  const t = useT();
  const [filter, setFilter] = useState<"all" | "mine" | "planned">("all");
  const [query, setQuery] = useState("");
  // Long trips render the newest rows first and the rest on request, so the tab opens at once
  // even with hundreds of expenses.
  const [limit, setLimit] = useState(PAGE);
  const { expenses } = t.s;
  const me = t.me.id;

  const myShare = (e: ExpenseDTO) => t.splits.get(e.id)?.shares.get(me) ?? 0;
  const q = query.trim().toLowerCase();
  const list = expenses.filter(
    (e) =>
      (filter === "all" ? true : filter === "planned" ? e.isPlanned : e.paidBy === me || myShare(e) > 0) &&
      (!q || e.title.toLowerCase().includes(q) || t.name(e.paidBy).toLowerCase().includes(q) || (e.notes ?? "").toLowerCase().includes(q)),
  );
  const shown = list.slice(0, limit);

  const groups = new Map<string, ExpenseDTO[]>();
  for (const e of shown) {
    const d = utcToDate(e.occurredAt, t.tz);
    const g = groups.get(d);
    if (g) g.push(e);
    else groups.set(d, [e]);
  }
  const myTotal = t.analysis.people.find((p) => p.memberId === me)?.consumed ?? 0;

  if (expenses.length === 0) {
    return (
      <Empty
        icon={<Receipt className="size-6" />}
        title="No expenses yet"
        action={
          !t.closed && (
            <Button variant="accent" onClick={() => t.openExpense()}>
              Add the first expense
            </Button>
          )
        }
      >
        Add costs as they happen, or enter fixed costs like the hotel booking up front and pick who shares them.
      </Empty>
    );
  }

  return (
    <div className="pt-3">
      <div className="grid grid-cols-2 gap-3">
        <Card className="p-3.5">
          <p className="text-xs text-zinc-500">Trip total</p>
          <p className={cx("font-bold leading-tight tabular [overflow-wrap:anywhere]", amountSize(t.money(t.analysis.total)))}>{t.money(t.analysis.total)}</p>
          <p className="text-[11px] text-zinc-500">{t.analysis.expenseCount} expense{t.analysis.expenseCount === 1 ? "" : "s"}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-zinc-500">Your share</p>
          <p className={cx("font-bold leading-tight tabular [overflow-wrap:anywhere]", amountSize(t.money(myTotal)))}>{t.money(myTotal)}</p>
          {t.s.trip.budgetPaise ? (
            <p className="text-[11px] text-zinc-500">Budget {t.money(t.s.trip.budgetPaise)} for the group</p>
          ) : (
            <p className="text-[11px] text-zinc-500">what you consumed</p>
          )}
        </Card>
      </div>
      {t.s.trip.budgetPaise ? <BudgetBar spent={t.analysis.total} budget={t.s.trip.budgetPaise} money={t.money} /> : null}

      <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto">
        <Chip active={filter === "all"} onClick={() => { setFilter("all"); setLimit(PAGE); }}>
          All
        </Chip>
        <Chip active={filter === "mine"} onClick={() => { setFilter("mine"); setLimit(PAGE); }}>
          Involving me
        </Chip>
        <Chip active={filter === "planned"} onClick={() => { setFilter("planned"); setLimit(PAGE); }}>
          <CalendarClock className="size-4" /> Fixed costs
        </Chip>
        <Chip onClick={() => downloadTripCsv(t.s)} title="Download every expense, share and balance as a spreadsheet" className="ml-auto">
          <Download className="size-4" /> CSV
        </Chip>
      </div>

      {expenses.length > 8 && (
        <label className="mt-3 flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-zinc-200 focus-within:ring-2 focus-within:ring-brand-500">
          <Search className="size-4 text-zinc-400" />
          <input
            className="w-full bg-transparent text-sm outline-none"
            placeholder="Search expenses or who paid"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            aria-label="Search expenses"
          />
        </label>
      )}

      {list.length === 0 && <p className="py-10 text-center text-sm text-zinc-500">{q ? `No expense matches “${query.trim()}”.` : "Nothing here with this filter."}</p>}

      {[...groups.entries()].map(([date, items]) => {
        const day = tripDayOf(items[0].occurredAt, t.s.trip.startDate, t.tz);
        const total = items.reduce((s, e) => s + e.amount, 0);
        return (
          <section key={date}>
            <div className="flex items-baseline justify-between px-1 pb-2 pt-5">
              <h2 className="text-sm font-semibold text-zinc-800">
                {day >= 1 ? `Day ${day}` : "Before the trip"} <span className="font-normal text-zinc-500">· {formatDay(items[0].occurredAt, t.tz)}</span>
              </h2>
              <span className="text-xs font-medium text-zinc-500 tabular">{t.money(total)}</span>
            </div>
            <Card className="divide-y divide-zinc-100">
              {items.map((e) => {
                const Icon = CATEGORY_ICON[e.category];
                const split = t.splits.get(e.id);
                const n = split?.shares.size ?? 0;
                const excluded = (split?.excluded ?? []).filter((x) => x.reason !== "unknown_member");
                const mine = myShare(e);
                const paidByMe = e.paidBy === me;
                const effect = (paidByMe ? e.amount : 0) - mine;
                return (
                  <button key={e.id} onClick={() => t.openExpense(e)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-zinc-50">
                    <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-xl", CATEGORY_BG[e.category])}>
                      <Icon className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="line-clamp-2 font-medium leading-snug">{e.title}</span>
                        {e.isPlanned && <Pill tone="brand">Fixed</Pill>}
                      </span>
                      {e.pending &&
                        (e.sending ? (
                          <span className="text-[11px] font-medium text-zinc-400">Saving…</span>
                        ) : (
                          <span className="flex items-center gap-1 text-[11px] font-medium text-zinc-500">
                            <CloudOff className="size-3" /> Saved on this phone, syncs when online
                          </span>
                        ))}
                      <span className="block truncate text-xs text-zinc-500">
                        {paidByMe ? "You" : t.name(e.paidBy)} paid · {e.splitType === "exact" ? "exact split" : e.splitType === "shares" ? "by shares" : `split ${n} way${n === 1 ? "" : "s"}`} ·{" "}
                        {formatTime(e.occurredAt, t.tz)}
                      </span>
                      {e.fx && (
                        <span className="block truncate text-[11px] text-zinc-500">
                          Paid {formatMoney(e.fx.amount, e.fx.currency)} at {rateToInput(e.fx.rateMicro)}
                        </span>
                      )}
                      {excluded.length > 0 && (
                        <span className="block truncate text-[11px] text-amber-700">
                          {[
                            [excluded.filter((x) => x.reason === "not_joined_yet"), "joined later"] as const,
                            [excluded.filter((x) => x.reason !== "not_joined_yet"), "had left"] as const,
                          ]
                            .filter(([who]) => who.length)
                            .map(([who, why]) => `${who.map((x) => t.name(x.memberId)).join(", ")} not charged (${why})`)
                            .join(" · ")}
                        </span>
                      )}
                      {split?.error && <span className="block text-[11px] text-rose-600">Not counted: {split.error}</span>}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold tabular">{t.money(e.amount)}</span>
                      {effect !== 0 ? (
                        <span className={cx("block text-[11px] font-medium tabular", effect > 0 ? "text-emerald-600" : "text-rose-600")}>
                          {effect > 0 ? `you lent ${t.money(effect)}` : `you owe ${t.money(-effect)}`}
                        </span>
                      ) : (
                        <span className="block text-[11px] text-zinc-400">not involved</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </Card>
          </section>
        );
      })}
      {list.length > shown.length && (
        <div className="mt-4 text-center">
          <Button variant="secondary" onClick={() => setLimit((l) => l + PAGE * 2)}>
            Show {Math.min(PAGE * 2, list.length - shown.length)} more ({list.length - shown.length} left)
          </Button>
        </div>
      )}
    </div>
  );
}

function BudgetBar({ spent, budget, money }: { spent: number; budget: number; money: (p: number) => string }) {
  const pct = Math.min(100, Math.round((spent / budget) * 100));
  const over = spent > budget;
  return (
    <div className="mt-3 px-1">
      <div className="h-2 overflow-hidden rounded-full bg-zinc-200">
        <div className={cx("h-full rounded-full", over ? "bg-rose-500" : pct > 80 ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-zinc-500 tabular">
        {over ? `${money(spent - budget)} over budget` : `${pct}% of the ${money(budget)} budget used · ${money(budget - spent)} left`}
      </p>
    </div>
  );
}
