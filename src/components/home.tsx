"use client";
import { ArrowRight, ChevronRight, Route, Sparkles, Users, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { TravelMode } from "@/lib/dto";
import { TRAVEL_MODES } from "@/lib/dto";
import { CURRENCIES } from "@/lib/engine";
import { MODE_LABEL } from "@/lib/labels";
import { addDays } from "@/lib/time";
import { api, errorMessage } from "@/lib/client/api";
import { listSessions, saveSession, type TripSession } from "@/lib/client/session";
import { PlaceInput, type PlaceValue } from "./place-input";
import { InstallCard } from "./pwa";
import { MODE_ICON } from "./trip/meta";
import { Button, Card, Chip, Field, inputCls } from "./ui";

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function Home() {
  const router = useRouter();
  const [trips, setTrips] = useState<TripSession[]>([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [code, setCode] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => setTrips(listSessions()), []);

  async function openDemo() {
    setDemoLoading(true);
    try {
      const r = await api<{ tripId: string; memberId: string; token: string; demoTokens: Record<string, string> }>("/api/demo", { body: {} });
      saveSession({ tripId: r.tripId, tripName: "Rajasthan Trip (demo)", memberId: r.memberId, tokens: r.demoTokens, isDemo: true });
      router.push(`/t/${r.tripId}`);
    } catch (err) {
      toast.error(errorMessage(err));
      setDemoLoading(false);
    }
  }

  return (
    <div className="mx-auto min-h-dvh max-w-md px-4 pb-16">
      <header className="flex items-center gap-2 pt-6">
        <div className="flex size-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-md shadow-brand-600/30">
          <Route className="size-5" />
        </div>
        <span className="text-lg font-bold tracking-tight">TripSplit</span>
      </header>

      <section className="pt-8">
        <h1 className="text-[32px] font-bold leading-tight tracking-tight text-zinc-900">
          Plan the route.
          <br />
          <span className="text-brand-600">Split the costs.</span>
          <br />
          Settle in one tap.
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-zinc-600">
          Multi-stop routes with travel modes, friends who join late or leave early, live balances and the fewest possible UPI
          payments at the end.
        </p>
        <div className="mt-6 grid gap-3">
          <Button size="lg" onClick={openDemo} loading={demoLoading}>
            <Sparkles className="size-5" /> Open the Rajasthan demo trip
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setShowCreate((v) => !v)}>
            Plan a new trip
          </Button>
        </div>
        <p className="mt-2 text-center text-xs text-zinc-500">The demo is your own private copy: change anything, nobody else sees it.</p>
      </section>

      {showCreate && <CreateTrip />}

      <Card className="mt-6 p-4">
        <p className="text-sm font-semibold text-zinc-800">Got a join code?</p>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (c.length < 4) return toast.error("Join codes are 6 letters and numbers, like K7PM3Q.");
            router.push(`/join/${c}`);
          }}
        >
          <input
            className={inputCls + " font-mono uppercase tracking-[0.2em]"}
            placeholder="K7PM3Q"
            value={code}
            maxLength={12}
            onChange={(e) => setCode(e.target.value)}
            autoCapitalize="characters"
          />
          <Button type="submit" variant="secondary" className="h-11">
            Join <ArrowRight className="size-4" />
          </Button>
        </form>
      </Card>

      {trips.length > 0 && (
        <section className="mt-6">
          <h2 className="px-1 pb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Your trips on this device</h2>
          <Card className="divide-y divide-zinc-100">
            {trips.map((t) => (
              <button
                key={t.tripId}
                // Offline, open it as a full page so the copy saved on this phone is used.
                onClick={() => (navigator.onLine ? router.push(`/t/${t.tripId}`) : window.location.assign(`/t/${t.tripId}`))}
                className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-zinc-50">
                <span className="font-medium text-zinc-800">{t.tripName ?? "Trip"}</span>
                <ChevronRight className="size-4 text-zinc-400" />
              </button>
            ))}
          </Card>
        </section>
      )}

      <InstallCard />

      <section className="mt-8 grid grid-cols-3 gap-2 text-center">
        {[
          { icon: Route, t: "Any number of stops", d: "with a mode for every leg" },
          { icon: Users, t: "Late joiners", d: "only pay from when they join" },
          { icon: Wallet, t: "Fewest payments", d: "with UPI links and QR" },
        ].map(({ icon: Icon, t, d }) => (
          <div key={t} className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200/70">
            <Icon className="mx-auto size-5 text-brand-600" />
            <p className="mt-1.5 text-xs font-semibold text-zinc-800">{t}</p>
            <p className="text-[11px] leading-snug text-zinc-500">{d}</p>
          </div>
        ))}
      </section>

      <p className="mt-8 text-center text-xs text-zinc-500">
        Built for GDG IIT Patna x Hack2Skill ·{" "}
        <a href="https://github.com/rishu-tgbmrk11-boop/tripsplit" target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline underline-offset-2">
          Source on GitHub
        </a>
      </p>
    </div>
  );
}

function CreateTrip() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState<PlaceValue>({ name: "" });
  const [dest, setDest] = useState<PlaceValue>({ name: "" });
  const [start, setStart] = useState(todayLocal());
  const [end, setEnd] = useState(addDays(todayLocal(), 3));
  const [currency, setCurrency] = useState("INR");
  const [yourName, setYourName] = useState("");
  const [mode, setMode] = useState<TravelMode>("train");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) return setErr("Give the trip a name.");
    if (!origin.name.trim() || !dest.name.trim()) return setErr("Add where you start and where you're going.");
    if (!yourName.trim()) return setErr("Add your name so the group knows who you are.");
    if (end < start) return setErr("The trip can't end before it starts.");
    setBusy(true);
    try {
      const r = await api<{ tripId: string; memberId: string; token: string }>("/api/trips", {
        body: {
          name,
          origin,
          destination: dest,
          startDate: start,
          endDate: end,
          currency,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
          yourName,
          mode,
        },
      });
      saveSession({ tripId: r.tripId, tripName: name, memberId: r.memberId, tokens: { [r.memberId]: r.token } });
      router.push(`/t/${r.tripId}?tab=people&welcome=1`);
    } catch (e2) {
      setErr(errorMessage(e2));
      setBusy(false);
    }
  }

  return (
    <Card className="animate-sheet mt-6 p-4">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-base font-semibold">New trip</p>
        <Field label="Trip name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa with the gang" maxLength={60} />
        </Field>
        <Field label="From">
          <PlaceInput value={origin} onChange={setOrigin} placeholder="Delhi" />
        </Field>
        <Field label="To">
          <PlaceInput value={dest} onChange={setDest} placeholder="Udaipur" />
        </Field>
        <div>
          <span className="mb-1 block text-sm font-medium text-zinc-700">Getting there by</span>
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {TRAVEL_MODES.map((m) => {
              const Icon = MODE_ICON[m];
              return (
                <Chip key={m} active={mode === m} onClick={() => setMode(m)}>
                  <Icon className="size-4" /> {MODE_LABEL[m]}
                </Chip>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-zinc-500">You can add stops in between and change modes later.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts">
            <input type="date" className={inputCls} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Ends">
            <input type="date" className={inputCls} value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Currency">
            <select className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} · {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Your name">
            <input className={inputCls} value={yourName} onChange={(e) => setYourName(e.target.value)} placeholder="Aman" maxLength={40} />
          </Field>
        </div>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Create trip
        </Button>
      </form>
    </Card>
  );
}
