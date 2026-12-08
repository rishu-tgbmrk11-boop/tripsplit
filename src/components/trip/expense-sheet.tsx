"use client";
import { Minus, Plus, ScanLine, Trash, UserCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ExpenseDTO } from "@/lib/dto";
import {
  CATEGORIES,
  CURRENCIES,
  computeSplit,
  convertToTripPaise,
  formatMoney,
  isCurrency,
  parseAmountToPaise,
  parseRate,
  paiseToInput,
  rateToInput,
  type Category,
  type EngineExpense,
  type SplitType,
} from "@/lib/engine";
import { suggestRate } from "@/lib/client/fx";
import { CATEGORY_LABEL, guessCategory } from "@/lib/labels";
import { utcToWall, wallToUtcIso } from "@/lib/time";
import { toEngineMember } from "@/lib/to-engine";
import { api, ClientError, clientId, errorMessage } from "@/lib/client/api";
import { photoToJpegBase64 } from "@/lib/client/image";
import { getSession, tokenFor } from "@/lib/client/session";
import { Avatar, Button, Chip, cx, Field, inputCls, Sheet, Spinner, Toggle } from "../ui";
import { useT } from "./context";
import { CATEGORY_ICON } from "./meta";

interface ScanSuggestion {
  title: string | null;
  amount: number | null;
  category: Category | null;
  date: string | null;
  time: string | null;
  currency: string | null;
}

const REASON: Record<string, string> = {
  not_joined_yet: "hadn't joined yet",
  already_left: "had already left",
  unknown_member: "not on the trip",
};

export function ExpenseSheet({ open, expense, preset, onClose }: { open: boolean; expense: ExpenseDTO | null; preset?: Partial<ExpenseDTO>; onClose: () => void }) {
  if (!open) return null;
  return <ExpenseForm key={expense ? `${expense.id}:${expense.version}` : "new"} expense={expense} preset={preset} onClose={onClose} />;
}

function ExpenseForm({ expense, preset, onClose }: { expense: ExpenseDTO | null; preset?: Partial<ExpenseDTO>; onClose: () => void }) {
  const t = useT();
  const { members, stops } = t.s;
  const base = { ...preset, ...expense } as Partial<ExpenseDTO>;
  const nowWall = utcToWall(new Date(), t.tz);

  const tripCur = t.s.trip.currency;
  // The amount is typed in `cur`, the currency it was paid in; for another currency it is
  // converted to the trip currency at the rate the payer confirms (`rate`).
  const [cur, setCur] = useState(base.fx?.currency ?? tripCur);
  const [amount, setAmount] = useState(base.fx ? paiseToInput(base.fx.amount) : base.amount ? paiseToInput(base.amount) : "");
  const [rate, setRate] = useState(base.fx ? rateToInput(base.fx.rateMicro) : "");
  const [rateNote, setRateNote] = useState<string | null>(base.fx ? "Rate saved with this expense" : null);
  const [rateLoading, setRateLoading] = useState(false);
  const foreign = cur !== tripCur;
  const rateTouched = useRef(Boolean(base.fx));
  const [title, setTitle] = useState(base.title ?? "");
  const [pickedCategory, setCategory] = useState<Category>(base.category ?? "food");
  const [catTouched, setCatTouched] = useState(Boolean(expense));
  // Category follows the title ("dinner" -> Food) until the user picks one.
  const category: Category = catTouched ? pickedCategory : (guessCategory(title) ?? pickedCategory);
  const [paidBy, setPaidBy] = useState(base.paidBy ?? t.me.id);
  const tripEnd = t.s.trip.endDate;
  const afterTrip = !base.occurredAt && nowWall.slice(0, 10) > tripEnd;
  const [when, setWhenState] = useState(base.occurredAt ? utcToWall(base.occurredAt, t.tz) : afterTrip ? `${tripEnd}T${nowWall.slice(11, 16)}` : nowWall);
  // A new expense whose time was left alone happens "now": the server stamps the exact second.
  // After the trip has ended, it defaults to the last day instead, so it lands inside the trip.
  const [whenTouched, setWhenTouched] = useState(Boolean(base.occurredAt) || afterTrip);
  const setWhen = (v: string) => {
    setWhenState(v);
    setWhenTouched(true);
  };
  const [splitType, setSplitType] = useState<SplitType>(base.splitType ?? "equal");
  const [everyone, setEveryone] = useState((base.participantMode ?? "all") === "all");
  const [picked, setPicked] = useState<string[]>(base.participants?.length ? base.participants : members.map((m) => m.id));
  const [exact, setExact] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(base.exactShares ?? {}).map(([k, v]) => [k, paiseToInput(v)])),
  );
  const [weights, setWeights] = useState<Record<string, number>>(base.shareWeights ?? Object.fromEntries(members.map((m) => [m.id, 1])));
  const [override, setOverride] = useState<string[]>(base.includeOverride ?? []);
  const [isPlanned, setIsPlanned] = useState(base.isPlanned ?? false);
  const [stopId, setStopId] = useState<string | null>(() => {
    if (base.stopId !== undefined) return base.stopId ?? null;
    const now = Date.now();
    const here = stops.find((s) => s.arriveAt && new Date(s.arriveAt).getTime() <= now && (!s.departAt || now < new Date(s.departAt).getTime()));
    return here?.id ?? null;
  });
  const [notes, setNotes] = useState(base.notes ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const errRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (err) errRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [err]);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<{ text: string; warn: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Live sync: if someone else saves or deletes this expense while it's open here, say so at
  // once. Saving the old version would be refused (409), so nobody's change is lost either way.
  const latest = expense ? t.s.expenses.find((x) => x.id === expense.id) : null;
  const changedElsewhere = expense && latest && latest.version !== expense.version && busy !== "save" ? latest : null;
  const deletedElsewhere = Boolean(expense && !latest && busy === null);

  /** Read a photo of the bill and pre-fill the form. The person checks it before saving. */
  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setScanning(true);
    setScanNote(null);
    setErr(null);
    try {
      let image: string;
      try {
        image = await photoToJpegBase64(file);
      } catch {
        throw new Error("That photo couldn't be opened. Try another one.");
      }
      const s = await api<ScanSuggestion>(`/api/trips/${t.s.trip.id}/scan`, {
        body: { image, mime: "image/jpeg" },
        token: tokenFor(getSession(t.s.trip.id)),
      });
      if (s.amount) setAmount(paiseToInput(s.amount));
      if (s.currency && isCurrency(s.currency)) changeCurrency(s.currency);
      if (s.title) setTitle(s.title);
      if (s.category) {
        setCategory(s.category);
        setCatTouched(true);
      }
      let whenText = "";
      if (s.date) {
        const time = s.time ?? (when.split("T")[1] || "12:00");
        setWhen(`${s.date}T${time}`);
        // Put it at the stop the group was at on that date and time, if any.
        const at = new Date(wallToUtcIso(`${s.date}T${time}`, t.tz)).getTime();
        const here = stops.find((x) => x.arriveAt && new Date(x.arriveAt).getTime() <= at && (!x.departAt || at < new Date(x.departAt).getTime()));
        if (here) setStopId(here.id);
        whenText = ` · ${new Date(`${s.date}T${time}`).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`;
      }
      const parts: string[] = [];
      if (!s.amount) parts.push("Couldn't find the total, so type the amount.");
      if (s.currency && s.currency !== tripCur && !isCurrency(s.currency)) parts.push(`The bill is in ${s.currency}, which TripSplit can't convert; type the amount in ${tripCur}.`);
      const billCur = s.currency && isCurrency(s.currency) ? s.currency : cur;
      setScanNote(
        parts.length
          ? { text: parts.join(" "), warn: true }
          : {
              text: `Filled in from the bill: ${formatMoney(s.amount!, billCur)}${billCur !== tripCur ? ` (in ${billCur}; check the rate below)` : ""}${whenText}. Check it and pick who shares it.`,
              warn: false,
            },
      );
    } catch (e) {
      setScanNote({ text: e instanceof ClientError || !(e instanceof Error) ? errorMessage(e) : e.message, warn: true });
    } finally {
      setScanning(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function changeCurrency(next: string) {
    setCur(next);
    if (next === tripCur) return;
    if (next !== cur) {
      rateTouched.current = false;
      setRate("");
      setRateNote(null);
    }
  }

  // Suggest today's rate when a foreign currency is picked (only until the payer types their own).
  useEffect(() => {
    if (!foreign || rateTouched.current) return;
    let live = true;
    setRateLoading(true);
    void suggestRate(cur, tripCur).then((r) => {
      if (!live || rateTouched.current) return;
      setRateLoading(false);
      if (r) {
        setRate(rateToInput(r.rateMicro));
        setRateNote(`Suggested from ${r.source}; change it to the rate you actually got`);
      } else {
        setRateNote(`No rate available right now; type the rate you got (${tripCur} for 1 ${cur})`);
      }
    });
    return () => {
      live = false;
      setRateLoading(false);
    };
  }, [cur, foreign, tripCur]);

  const typed = parseAmountToPaise(amount);
  const rateMicro = foreign ? parseRate(rate.replace(/,/g, "")) : null;
  const converted = foreign && typed && rateMicro ? convertToTripPaise(typed, rateMicro) : null;
  const paise = foreign ? converted || null : typed;
  const occurredAt = whenTouched && when ? wallToUtcIso(when, t.tz) : new Date().toISOString();
  const exactPaise = Object.fromEntries(
    Object.entries(exact)
      .map(([k, v]) => [k, v.trim() ? (parseAmountToPaise(v) ?? -1) : 0] as const)
      .filter(([, v]) => v !== 0),
  );
  const exactSum = Object.values(exactPaise).reduce((a, b) => a + Math.max(0, b), 0);

  const draft: EngineExpense = {
    id: expense?.id ?? "draft",
    title,
    amount: paise ?? 0,
    category,
    occurredAt,
    paidBy,
    splitType,
    participantMode: splitType === "equal" ? (everyone ? "all" : "some") : "some",
    participants: splitType === "equal" && !everyone ? picked : [],
    exactShares: splitType === "exact" ? exactPaise : null,
    shareWeights: splitType === "shares" ? Object.fromEntries(Object.entries(weights).filter(([, w]) => w > 0)) : null,
    includeOverride: override,
  };
  const preview = paise ? computeSplit(draft, members.map(toEngineMember), t.engineCtx) : null;

  async function save() {
    setErr(null);
    if (!typed) return setErr("Enter an amount, like 1200 or 99.50.");
    if (foreign && !rateMicro) return setErr(`Enter the exchange rate: how many ${tripCur} you paid for 1 ${cur}.`);
    if (!paise) return setErr("That converts to less than the smallest amount. Check the rate.");
    if (!title.trim()) return setErr("Add a short title, like “Dinner at Chokhi Dhani”.");
    if (splitType === "exact" && Object.values(exactPaise).some((v) => v < 0)) return setErr("One of the amounts isn't a valid number.");
    if (splitType === "exact" && exactSum !== paise) return setErr(`The amounts add up to ${t.money(exactSum)}, but the expense is ${t.money(paise)}.`);
    if (splitType === "equal" && !everyone && picked.length === 0) return setErr("Pick at least one person.");
    if (preview?.error) return setErr(preview.error === "No one to split among." ? "Nobody in this split was on the trip at that time." : preview.error);
    const fields = {
      title: title.trim(),
      amount: paise,
      category,
      // Left out for a new expense at "now", so the server uses its own clock (the same clock
      // that recorded join and leave times).
      ...(expense || whenTouched ? { occurredAt } : {}),
      paidBy,
      splitType,
      participantMode: draft.participantMode,
      participants: draft.participants,
      exactShares: draft.exactShares,
      shareWeights: draft.shareWeights,
      includeOverride: override,
      isPlanned,
      stopId,
      notes: notes.trim() || null,
      fx: foreign && typed && rateMicro ? { currency: cur, amount: typed, rateMicro } : null,
    };
    setBusy("save");
    try {
      if (expense) {
        await t.run({ op: "expense.update", expenseId: expense.id, version: expense.version, ...fields }, { success: "Expense updated" });
      } else {
        await t.run({ op: "expense.add", id: clientId(), ...fields }, { success: `Added ${fields.title} · ${t.money(paise)}` });
      }
      onClose();
    } catch {
      setBusy(null);
      // A conflict reloads the latest data; close so the user reopens the fresh version.
    }
  }

  async function remove() {
    if (!expense) return;
    setBusy("delete");
    try {
      await t.run({ op: "expense.delete", expenseId: expense.id }, { quiet: true });
      onClose();
      toast(`Deleted ${expense.title}`, {
        action: { label: "Undo", onClick: () => void t.run({ op: "expense.restore", expenseId: expense.id }, { success: "Expense restored" }).catch(() => {}) },
      });
    } catch (e) {
      setBusy(null);
      setErr((e as Error).message);
    }
  }

  const readOnly = t.closed;
  const sortedMembers = [...members].sort((a, b) => a.order - b.order);

  return (
    <Sheet
      open
      onClose={onClose}
      title={expense ? "Edit expense" : "Add expense"}
      footer={
        !readOnly && (
          <div className="flex gap-2">
            {expense && (
              <Button variant="secondary" onClick={remove} loading={busy === "delete"} disabled={busy !== null} aria-label="Delete expense">
                <Trash className="size-4 text-rose-600" />
              </Button>
            )}
            <Button size="lg" className="flex-1" onClick={save} loading={busy === "save"} disabled={busy !== null}>
              {expense ? "Save changes" : paise ? `Add ${t.money(paise)}` : "Add expense"}
            </Button>
          </div>
        )
      }
    >
      <fieldset disabled={readOnly} className="min-w-0 space-y-4 pb-2">
        {(changedElsewhere || deletedElsewhere) && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
            <span>
              {changedElsewhere
                ? `${t.name(changedElsewhere.updatedBy)} just changed this expense. Load their version first so nothing gets overwritten.`
                : "Someone just deleted this expense."}
            </span>
            {changedElsewhere && (
              <button type="button" className="shrink-0 font-semibold text-amber-900 underline" onClick={() => t.openExpense(changedElsewhere)}>
                Load it
              </button>
            )}
          </div>
        )}
        {!expense && !readOnly && (
          <div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void onPhoto(e.target.files?.[0])} aria-label="Photo of the bill" />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={scanning}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-brand-200 bg-brand-50/70 py-2.5 text-sm font-semibold text-brand-700 active:bg-brand-100 disabled:opacity-80"
            >
              {scanning ? (
                <>
                  <Spinner className="size-4" /> Reading the bill…
                </>
              ) : (
                <>
                  <ScanLine className="size-4" /> Scan a bill to fill this in
                </>
              )}
            </button>
            {scanNote && <p className={cx("mt-1.5 text-xs", scanNote.warn ? "text-amber-700" : "text-zinc-600")}>{scanNote.text}</p>}
          </div>
        )}
        <div className="flex items-center gap-2 rounded-2xl bg-white px-4 py-2 ring-1 ring-zinc-200 focus-within:ring-2 focus-within:ring-brand-500">
          <select
            value={cur}
            onChange={(e) => changeCurrency(e.target.value)}
            aria-label="Currency"
            className="h-10 shrink-0 cursor-pointer rounded-lg bg-zinc-100 px-1.5 text-sm font-semibold text-zinc-600 outline-none"
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.symbol === c.code ? c.code : `${c.symbol} ${c.code}`}
              </option>
            ))}
          </select>
          <input
            className="h-12 w-full bg-transparent text-3xl font-bold outline-none placeholder:text-zinc-300 tabular"
            inputMode="decimal"
            placeholder="0"
            value={amount}
            autoFocus={!expense}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
            aria-label="Amount"
          />
        </div>
        {foreign && (
          <div className="-mt-2 space-y-1 rounded-2xl bg-brand-50/60 px-4 py-2.5 ring-1 ring-brand-100">
            <div className="flex items-center gap-2 text-sm">
              <label htmlFor="fx-rate" className="shrink-0 text-zinc-600">
                1 {cur} =
              </label>
              <input
                id="fx-rate"
                className="h-9 w-28 rounded-lg bg-white px-2 text-sm font-semibold tabular outline-none ring-1 ring-zinc-200 focus:ring-2 focus:ring-brand-500"
                inputMode="decimal"
                placeholder={rateLoading ? "…" : "rate"}
                value={rate}
                onChange={(e) => {
                  rateTouched.current = true;
                  setRate(e.target.value.replace(/[^\d.]/g, ""));
                  setRateNote("Your rate");
                }}
                aria-label={`Exchange rate, ${tripCur} per 1 ${cur}`}
              />
              <span className="text-zinc-600">{tripCur}</span>
              {rateLoading && <Spinner className="size-3.5 text-brand-600" />}
              <span className="ml-auto text-right font-semibold text-brand-700 tabular" aria-live="polite">
                {converted ? `= ${t.money(converted)}` : ""}
              </span>
            </div>
            {rateNote && <p className="text-[11px] text-zinc-500">{rateNote}. Everyone splits the {tripCur} amount.</p>}
          </div>
        )}
        <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What was it for?" maxLength={80} aria-label="Title" />
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5" role="group" aria-label="Category">
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <Chip
                key={c}
                active={category === c}
                onClick={() => {
                  setCategory(c);
                  setCatTouched(true);
                }}
              >
                <Icon className="size-4" /> {CATEGORY_LABEL[c]}
              </Chip>
            );
          })}
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-zinc-700">Paid by</span>
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5" role="group" aria-label="Paid by">
            {[...sortedMembers].sort((a, b) => Number(b.id === t.me.id) - Number(a.id === t.me.id)).map((m) => (
              <Chip key={m.id} active={paidBy === m.id} onClick={() => setPaidBy(m.id)}>
                {m.name}
                {m.id === t.me.id ? " (you)" : ""}
              </Chip>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <Field label="When">
            <input type="datetime-local" className={inputCls + " text-sm"} value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When" />
            {when && when.slice(0, 10) > tripEnd && (
              <p className="mt-1 text-[11px] text-amber-700">That&apos;s after the trip ends ({tripEnd}). Check the date.</p>
            )}
            {when && when.slice(0, 10) < t.s.trip.startDate && (
              <p className="mt-1 text-[11px] text-zinc-500">Before the trip starts: fine for things booked in advance.</p>
            )}
          </Field>
          <Field label="Where">
            <select className={inputCls + " text-sm"} value={stopId ?? ""} onChange={(e) => setStopId(e.target.value || null)} aria-label="Where">
              <option value="">No stop</option>
              {stops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-zinc-700">Split</span>
          <div className="grid grid-cols-3 rounded-xl bg-zinc-200/60 p-1 text-sm font-medium" role="group" aria-label="Split type">
            {(["equal", "exact", "shares"] as SplitType[]).map((st) => (
              <button
                type="button"
                key={st}
                onClick={() => setSplitType(st)}
                className={cx("rounded-lg py-1.5", splitType === st ? "bg-white shadow-sm" : "text-zinc-600")}
              >
                {st === "equal" ? "Equally" : st === "exact" ? "Exact amounts" : "By shares"}
              </button>
            ))}
          </div>
        </div>

        {splitType === "equal" && (
          <div className="space-y-2">
            <Toggle
              checked={everyone}
              onChange={setEveryone}
              label="Everyone on the trip at that time"
              hint="People who joined later or had left aren't charged."
            />
            {!everyone && (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Split among">
                {sortedMembers.map((m) => {
                  const on = picked.includes(m.id);
                  return (
                    <Chip key={m.id} active={on} onClick={() => setPicked(on ? picked.filter((x) => x !== m.id) : [...picked, m.id])}>
                      {m.name}
                    </Chip>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {splitType === "exact" && (
          <div className="space-y-2">
            {sortedMembers.map((m) => (
              <div key={m.id} className="flex items-center gap-3">
                <Avatar name={m.name} order={m.order} size="sm" />
                <span className="flex-1 text-sm font-medium">{m.name}</span>
                <input
                  className={inputCls + " h-9 w-28 text-right tabular"}
                  inputMode="decimal"
                  placeholder="0"
                  value={exact[m.id] ?? ""}
                  onChange={(e) => setExact({ ...exact, [m.id]: e.target.value.replace(/[^\d.,]/g, "") })}
                  aria-label={`${m.name}'s amount`}
                />
              </div>
            ))}
            {paise ? (
              <p className={cx("text-right text-xs font-medium tabular", exactSum === paise ? "text-emerald-600" : "text-rose-600")}>
                {exactSum === paise ? "Adds up ✓" : exactSum < paise ? `${t.money(paise - exactSum)} left to assign` : `${t.money(exactSum - paise)} too much`}
              </p>
            ) : null}
            {paise && exactSum < paise ? (
              <button
                type="button"
                className="ml-auto block text-xs font-semibold text-brand-600"
                onClick={() => {
                  // Give the rest to the payer.
                  const cur = exactPaise[paidBy] ?? 0;
                  setExact({ ...exact, [paidBy]: paiseToInput(Math.max(0, cur) + (paise - exactSum)) });
                }}
              >
                Put the rest on {t.name(paidBy)}
              </button>
            ) : null}
          </div>
        )}

        {splitType === "shares" && (
          <div className="space-y-2">
            {sortedMembers.map((m) => (
              <div key={m.id} className="flex items-center gap-3">
                <Avatar name={m.name} order={m.order} size="sm" />
                <span className="flex-1 text-sm font-medium">{m.name}</span>
                <button type="button" className="rounded-full bg-white p-1.5 ring-1 ring-zinc-200" onClick={() => setWeights({ ...weights, [m.id]: Math.max(0, (weights[m.id] ?? 0) - 1) })} aria-label={`Fewer shares for ${m.name}`}>
                  <Minus className="size-4" />
                </button>
                <span className="w-6 text-center font-semibold tabular">{weights[m.id] ?? 0}</span>
                <button type="button" className="rounded-full bg-white p-1.5 ring-1 ring-zinc-200" onClick={() => setWeights({ ...weights, [m.id]: Math.min(20, (weights[m.id] ?? 0) + 1) })} aria-label={`More shares for ${m.name}`}>
                  <Plus className="size-4" />
                </button>
              </div>
            ))}
            <p className="text-xs text-zinc-500">E.g. a couple = 2 shares. 0 = not part of it.</p>
          </div>
        )}

        {preview && (
          <div className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200" role="region" aria-label="Who pays what">
            <p className="pb-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">Who pays what</p>
            {preview.error ? (
              <p className="text-sm text-rose-600">{preview.error === "No one to split among." ? "Nobody in this split was on the trip at that time." : preview.error}</p>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {[...preview.shares.entries()].map(([id, share]) => (
                  <li key={id} className="flex items-center justify-between py-1.5 text-sm">
                    <span>
                      {t.name(id)}
                      {preview.overridden.includes(id) && <span className="ml-1 text-xs text-amber-600">(included by admin)</span>}
                      {id === paidBy && <span className="ml-1 text-xs text-zinc-400">paid, own share</span>}
                    </span>
                    <span className="font-medium tabular">{t.money(share)}</span>
                  </li>
                ))}
              </ul>
            )}
            {preview.excluded
              .filter((x) => x.reason !== "unknown_member")
              .map((x) => (
                <div key={x.memberId} className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-2 text-xs text-zinc-500">
                  <span>
                    <b className="text-zinc-700">{t.name(x.memberId)}</b> isn&apos;t charged: {REASON[x.reason]} at that time.
                  </span>
                  {t.isAdmin && (
                    <button type="button" className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand-600" onClick={() => setOverride([...override, x.memberId])}>
                      <UserCheck className="size-3.5" /> Include
                    </button>
                  )}
                </div>
              ))}
            {override.length > 0 && t.isAdmin && (
              <button type="button" className="mt-2 text-xs font-semibold text-zinc-500 underline" onClick={() => setOverride([])}>
                Undo admin inclusions
              </button>
            )}
          </div>
        )}

        <Toggle checked={isPlanned} onChange={setIsPlanned} label="Fixed cost booked in advance" hint="Hotel, tickets, a rented cab… Pick exactly who shares it above." />
        <Field label="Notes">
          <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" maxLength={500} />
        </Field>
        {err && (
          <p ref={errRef} role="alert" className="scroll-mb-24 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {err}
          </p>
        )}
        {expense?.updatedBy && <p className="text-[11px] text-zinc-400">Last changed by {t.name(expense.updatedBy)}</p>}
      </fieldset>
    </Sheet>
  );
}
