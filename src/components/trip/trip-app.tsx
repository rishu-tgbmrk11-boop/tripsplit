"use client";
import { Bell, ChevronDown, CloudUpload, Home as HomeIcon, Lock, Plus, Receipt, Route, Scale, Users, WifiOff } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ExpenseDTO, Snapshot } from "@/lib/dto";
import { analyseTrip, formatMoney, tripContext } from "@/lib/engine";
import { daysBetween, formatPlainDate, utcToDate } from "@/lib/time";
import { engineInputs } from "@/lib/to-engine";
import { useTrip } from "@/lib/client/use-trip";
import { rememberForOffline } from "../pwa";
import { Avatar, Button, cx, Empty, Sheet, Spinner } from "../ui";
import { ActivitySheet } from "./activity";
import { TripContext, type TabId, type TripCtx } from "./context";
import { ExpenseSheet } from "./expense-sheet";
import { ExpensesTab } from "./expenses-tab";
import { PeopleTab } from "./people-tab";
import { RouteTab } from "./route-tab";
import { SettleTab } from "./settle-tab";

const TABS: { id: TabId; label: string; icon: typeof Route }[] = [
  { id: "route", label: "Route", icon: Route },
  { id: "expenses", label: "Expenses", icon: Receipt },
  { id: "people", label: "People", icon: Users },
  { id: "settle", label: "Balances", icon: Scale },
];

/**
 * /t/<id> is served by one static page (next.config rewrites it to /trip), and the id is read
 * from the address bar in the browser. Every trip URL is then the same fully static document
 * (the data always comes from the API), so it loads with no extra server round trip and the
 * installed app can open a saved trip with no network at all.
 * undefined = not read yet (server render, first paint), null = no trip id in the URL.
 */
function useTripId(): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // After commit: Next.js has already put the new URL in the address bar by now.
    const m = window.location.pathname.match(/^\/t\/([^/?#]+)/);
    setId(m ? decodeURIComponent(m[1]) : null);
  }, []);
  return id;
}

export function TripApp() {
  const id = useTripId();
  if (id === undefined) return <TripSkeleton />;
  if (id === null) {
    return (
      <div className="mx-auto max-w-md px-4 pt-16">
        <Empty
          icon={<Route className="size-6" />}
          title="No trip here"
          action={
            <Link href="/" className="inline-flex h-10 items-center rounded-xl bg-brand-600 px-4 text-sm font-medium text-white">
              Go to TripSplit
            </Link>
          }
        >
          Open a trip from the home page, or use the invite link someone shared with you.
        </Empty>
      </div>
    );
  }
  return <TripScreen key={id} id={id} />;
}

function TripScreen({ id }: { id: string }) {
  const { session, snapshot: s, status, error, offline, live, pendingCount, run, actAs } = useTrip(id);
  const [tab, setTabState] = useState<TabId>("route");
  const [expenseSheet, setExpenseSheet] = useState<{ open: boolean; expense: ExpenseDTO | null; preset?: Partial<ExpenseDTO> }>({ open: false, expense: null });
  const [activityOpen, setActivityOpenState] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const { unread, markSeen } = useActivityAlerts(s, () => setActivityOpenState(true));
  const loaded = Boolean(s);
  useEffect(() => {
    if (loaded) rememberForOffline();
  }, [loaded, id]);
  const setActivityOpen = useCallback(
    (open: boolean) => {
      setActivityOpenState(open);
      if (open) markSeen();
    },
    [markSeen],
  );

  // Tab lives in the URL (?tab=) so a refresh or a shared link opens the same screen.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as TabId | null;
    if (t && TABS.some((x) => x.id === t)) setTabState(t);
  }, []);
  const setTab = useCallback((t: TabId) => {
    setTabState(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    url.searchParams.delete("welcome");
    window.history.replaceState(null, "", url);
    window.scrollTo({ top: 0 });
  }, []);

  const ctx = useMemo<TripCtx | null>(() => {
    if (!s) return null;
    const me = s.members.find((m) => m.id === s.me.memberId);
    if (!me) return null;
    const inputs = engineInputs(s);
    const engineCtx = tripContext(s.trip);
    // One pass of the engine: the analysis already splits every expense.
    const analysis = analyseTrip(inputs.meta, inputs.members, inputs.expenses, inputs.transfers);
    const splits = analysis.splits;
    const byId = new Map(s.members.map((m) => [m.id, m]));
    return {
      s,
      me,
      isAdmin: s.me.role === "admin",
      closed: s.trip.status === "closed",
      byId,
      analysis,
      splits,
      engineCtx,
      tz: s.trip.timezone,
      money: (p, o) => formatMoney(p, s.trip.currency, o),
      run,
      openExpense: (expense, preset) => {
        if (expense?.pending) {
          toast(expense.sending ? "Still saving this expense" : "This expense is saved on this phone", { description: "You can edit it once it has synced." });
          return;
        }
        setExpenseSheet({ open: true, expense: expense ?? null, preset });
      },
      setTab,
      name: (mid) => (mid ? (byId.get(mid)?.name ?? "Someone") : "Someone"),
    };
  }, [s, run, setTab]);

  if (status === "no-session") {
    return (
      <div className="mx-auto max-w-md px-4 pt-16">
        <Empty
          icon={<Lock className="size-6" />}
          title="You're not on this trip on this device"
          action={
            <Link href="/" className="inline-flex h-10 items-center rounded-xl bg-brand-600 px-4 text-sm font-medium text-white">
              Go to TripSplit
            </Link>
          }
        >
          Open the invite link (or type the join code) the trip admin shared with you. Demo copies open from the home page.
        </Empty>
      </div>
    );
  }
  if (status === "error" && !s) {
    return (
      <div className="mx-auto max-w-md px-4 pt-16">
        <Empty icon={<Route className="size-6" />} title="Couldn't load this trip" action={<Button onClick={() => window.location.reload()}>Try again</Button>}>
          {error}
        </Empty>
      </div>
    );
  }
  if (!ctx || !s) return <TripSkeleton />;

  const today = utcToDate(new Date(s.serverTime), s.trip.timezone);
  const totalDays = daysBetween(s.trip.startDate, s.trip.endDate) + 1;
  const dayNo = daysBetween(s.trip.startDate, today) + 1;
  const when =
    ctx.closed ? "Closed" : dayNo < 1 ? `Starts in ${1 - dayNo} day${1 - dayNo === 1 ? "" : "s"}` : dayNo > totalDays ? "Ended · not closed yet" : `Day ${dayNo} of ${totalDays}`;
  const demo = Boolean(session?.isDemo);
  const switchable = s.members.filter((m) => session?.tokens[m.id]);
  const myNet = ctx.analysis.people.find((p) => p.memberId === ctx.me.id)?.net ?? 0;

  return (
    <TripContext.Provider value={ctx}>
      <div className="mx-auto min-h-dvh max-w-md pb-44">
        <header className="sticky top-0 z-30 border-b border-zinc-200/60 bg-background/90 px-4 pb-3 pt-3 backdrop-blur">
          <div className="flex items-center gap-2">
            <Link href="/" className="-ml-2 rounded-full p-2 text-zinc-500 hover:bg-zinc-200/60" aria-label="All trips">
              <HomeIcon className="size-5" />
            </Link>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-lg font-bold leading-tight">{s.trip.name}</h1>
              <p className="text-xs text-zinc-500">
                {formatPlainDate(s.trip.startDate)} – {formatPlainDate(s.trip.endDate)} · <span className={cx(ctx.closed ? "text-rose-600" : "text-brand-600", "font-medium")}>{when}</span>
                {offline ? (
                  <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-[11px] font-medium text-zinc-500" title="No connection; changes are saved on this phone">
                    <span className="inline-flex size-1.5 rounded-full bg-zinc-400" />
                    Offline
                  </span>
                ) : live && (
                  <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-[11px] font-medium text-emerald-700" title="Changes from other phones appear instantly">
                    <span className="relative flex size-1.5">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                    </span>
                    Live
                  </span>
                )}
              </p>
            </div>
            <button
              onClick={() => setActivityOpen(true)}
              className="relative rounded-full p-2 text-zinc-600 hover:bg-zinc-200/60"
              aria-label={unread ? `Activity, ${unread} new` : "Activity"}
            >
              <Bell className="size-5" />
              {unread > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-saffron-600 px-1 text-[10px] font-bold leading-none text-white">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </button>
            <button
              onClick={() => switchable.length > 1 && setSwitcherOpen(true)}
              className={cx("flex items-center gap-1 rounded-full py-1 pl-1 pr-2", switchable.length > 1 ? "bg-white ring-1 ring-zinc-200" : "")}
              aria-label="Acting as"
            >
              <Avatar name={ctx.me.name} order={ctx.me.order} size="sm" />
              {switchable.length > 1 && <ChevronDown className="size-4 text-zinc-500" />}
            </button>
          </div>
          {demo && (
            <button onClick={() => setSwitcherOpen(true)} className="mt-2 w-full rounded-xl bg-saffron-50 px-3 py-2 text-left text-xs text-saffron-600">
              <b>Demo trip.</b> You&apos;re acting as <b>{ctx.me.name}</b>
              {ctx.isAdmin ? " (admin)" : ""}. Tap to switch person and see the same trip from their phone.
            </button>
          )}
          {offline ? (
            <p className="mt-2 flex items-center gap-2 rounded-xl bg-zinc-800 px-3 py-2 text-xs text-white">
              <WifiOff className="size-4 shrink-0" />
              {pendingCount > 0
                ? `Offline. ${pendingCount} change${pendingCount === 1 ? "" : "s"} saved on this phone will sync when you're back online.`
                : "Offline. You can still add expenses and payments; they sync when you're back online."}
            </p>
          ) : (
            pendingCount > 0 && (
              <p className="mt-2 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-900">
                <CloudUpload className="size-4 shrink-0" /> Syncing {pendingCount} change{pendingCount === 1 ? "" : "s"} made offline…
              </p>
            )
          )}
        </header>

        {!ctx.closed && ctx.isAdmin && dayNo > totalDays && tab !== "settle" && (
          <div className="mx-4 mt-3 flex items-center gap-3 rounded-2xl bg-saffron-50 px-4 py-3 text-sm text-saffron-600 ring-1 ring-saffron-100">
            <Lock className="size-4 shrink-0" />
            <span className="flex-1">
              The trip ended on {formatPlainDate(s.trip.endDate)}. Close it to lock the numbers and show everyone the final settlement.
            </span>
            <button
              className="shrink-0 rounded-xl bg-saffron-600 px-3 py-2 text-xs font-semibold text-white"
              onClick={() => {
                setTab("settle");
                window.setTimeout(() => document.getElementById("close-trip")?.scrollIntoView({ behavior: "smooth", block: "center" }), 350);
              }}
            >
              Close & settle up
            </button>
          </div>
        )}

        {ctx.closed && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-2xl bg-brand-900 px-4 py-3 text-sm text-white">
            <Lock className="mt-0.5 size-4 shrink-0" />
            <span>
              The trip is closed. The final analysis and settlement are on the{" "}
              <button className="font-semibold underline" onClick={() => setTab("settle")}>
                Balances
              </button>{" "}
              tab.
            </span>
          </div>
        )}

        <main key={tab} className="animate-rise px-4">
          {tab === "route" && <RouteTab />}
          {tab === "expenses" && <ExpensesTab />}
          {tab === "people" && <PeopleTab />}
          {tab === "settle" && <SettleTab />}
        </main>

        {!ctx.closed && (tab === "route" || tab === "expenses") && (
          <button
            onClick={() => ctx.openExpense()}
            className="fixed bottom-24 right-[max(1rem,calc(50vw-14rem+1rem))] z-30 flex h-14 items-center gap-2 rounded-2xl bg-saffron-600 px-5 font-semibold text-white shadow-lg shadow-saffron-500/30 transition-transform active:scale-95"
          >
            <Plus className="size-5" /> Expense
          </button>
        )}

        <nav aria-label="Trip sections" className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/70 bg-white/95 backdrop-blur">
          <div className="mx-auto grid max-w-md grid-cols-4">
            {TABS.map(({ id: t, label, icon: Icon }) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={cx("flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium", tab === t ? "text-brand-600" : "text-zinc-500")}
              >
                <span className={cx("rounded-full px-4 py-1", tab === t && "bg-brand-50")}>
                  <Icon className="size-5" />
                </span>
                {label}
                {t === "settle" && myNet !== 0 && (
                  <span className={cx("-mt-0.5 text-[10px] font-semibold tabular", myNet > 0 ? "text-emerald-600" : "text-rose-600")}>
                    {ctx.money(myNet, { signed: true, compact: true })}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>

        <ExpenseSheet
          open={expenseSheet.open}
          expense={expenseSheet.expense}
          preset={expenseSheet.preset}
          onClose={() => setExpenseSheet((x) => ({ ...x, open: false }))}
        />
        <ActivitySheet open={activityOpen} onClose={() => setActivityOpen(false)} />
        <Sheet open={switcherOpen} onClose={() => setSwitcherOpen(false)} title="Act as">
          <p className="pb-3 text-sm text-zinc-500">
            This device holds sign-ins for these people. Switching shows exactly what their phone would show, with their role.
          </p>
          <div className="space-y-2 pb-2">
            {switchable.map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  actAs(m.id);
                  setSwitcherOpen(false);
                }}
                className={cx("flex w-full items-center gap-3 rounded-2xl bg-white px-3 py-3 text-left ring-1", m.id === ctx.me.id ? "ring-2 ring-brand-500" : "ring-zinc-200")}
              >
                <Avatar name={m.name} order={m.order} />
                <span className="flex-1">
                  <span className="block font-medium">{m.name}</span>
                  <span className="block text-xs text-zinc-500">{m.role === "admin" ? "Trip admin" : "Member"}</span>
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      </div>
    </TripContext.Provider>
  );
}

/**
 * Live alerts: when someone else changes the trip, a toast says what changed ("Karan added
 * “Parking” · ₹50"), and the bell counts what you haven't looked at yet. History from before
 * this screen opened is never toasted.
 */
function useActivityAlerts(s: Snapshot | null, openActivity: () => void) {
  const seen = useRef<{ member: string; id: number } | null>(null);
  const [seenUpTo, setSeenUpTo] = useState<number | null>(null);
  const me = s?.me.memberId;
  const tripId = s?.trip.id;
  const top = s?.activity[0]?.id ?? 0;
  const key = tripId && me ? `tripsplit:seen:${tripId}:${me}` : null;

  // The bell's "last looked at" mark, kept per person on this device.
  useEffect(() => {
    if (!key) return;
    const stored = Number(window.localStorage.getItem(key));
    if (stored > 0) setSeenUpTo(stored);
    else {
      window.localStorage.setItem(key, String(top));
      setSeenUpTo(top);
    }
    // Only when the person (or trip) changes, not on every new activity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!s || !me) return;
    const prev = seen.current;
    seen.current = { member: me, id: Math.max(top, prev?.member === me ? prev.id : 0) };
    if (!prev || prev.member !== me) return;
    const fresh = s.activity.filter((a) => a.id > prev.id && a.memberId !== me).reverse();
    if (!fresh.length) return;
    const action = { label: "See all", onClick: openActivity };
    if (fresh.length > 3) toast(`${fresh.length} changes from others`, { action });
    else for (const a of fresh) toast(a.message, { action });
  }, [s, me, top, openActivity]);

  const markSeen = useCallback(() => {
    if (!key) return;
    window.localStorage.setItem(key, String(top));
    setSeenUpTo(top);
  }, [key, top]);

  const unread = s && seenUpTo != null ? s.activity.filter((a) => a.id > seenUpTo && a.memberId !== me).length : 0;
  return { unread, markSeen };
}

export function TripSkeleton() {
  return (
    <div className="mx-auto max-w-md px-4 pt-6">
      <div className="h-7 w-40 animate-pulse rounded-lg bg-zinc-200" />
      <div className="mt-2 h-4 w-28 animate-pulse rounded bg-zinc-200" />
      <div className="mt-6 space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-2xl bg-zinc-200/70" />
        ))}
      </div>
      <div className="mt-8 flex justify-center">
        <Spinner />
      </div>
    </div>
  );
}
