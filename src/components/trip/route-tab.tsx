"use client";
import { ArrowDown, ArrowUp, Clock, Flag, Leaf, MapPin, Plus, Sparkles, StickyNote, Trash } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { toast } from "sonner";
import type { LegDTO, StopDTO, TravelMode } from "@/lib/dto";
import { TRAVEL_MODES } from "@/lib/dto";
import { MODE_CO2_KG_PER_KM, MODE_LABEL, MODE_SPEED } from "@/lib/labels";
import { formatDateTime, formatDuration, utcToWall, wallToUtcIso } from "@/lib/time";
import { ClientError, clientId } from "@/lib/client/api";
import { ROAD_MODES, roadMinutes, useRoadInfo, type RoadInfo } from "@/lib/client/road";
import { PlaceInput, type PlaceValue } from "../place-input";
import { Button, Card, cx, Field, inputCls, Sheet } from "../ui";
import { useT } from "./context";
import { GuideSheet } from "./guide-sheet";
import { MODE_ICON } from "./meta";

const RouteMap = dynamic(() => import("./route-map"), {
  ssr: false,
  loading: () => <div className="h-44 animate-pulse rounded-2xl bg-zinc-200/70" />,
});

/** Great-circle distance in km. */
function haversine(a: StopDTO, b: StopDTO): number | null {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return null;
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function legEstimate(a: StopDTO, b: StopDTO, mode: TravelMode) {
  const km = haversine(a, b);
  if (km == null) return null;
  const sp = MODE_SPEED[mode];
  const road = km * sp.roadFactor;
  return { km: road, minutes: (road / sp.kmh) * 60 + sp.overheadMin, co2: road * MODE_CO2_KG_PER_KM[mode] };
}

/** Real road distance and time when the routing service has them; otherwise the estimate. */
export function travelEstimate(a: StopDTO, b: StopDTO, mode: TravelMode, road: RoadInfo | undefined) {
  if (road && ROAD_MODES.has(mode)) {
    return { km: road.km, minutes: roadMinutes(road, mode), co2: road.km * MODE_CO2_KG_PER_KM[mode], byRoad: true };
  }
  const est = legEstimate(a, b, mode);
  return est ? { ...est, byRoad: false } : null;
}

function stayLabel(s: StopDTO): string | null {
  if (!s.arriveAt || !s.departAt) return null;
  const mins = (new Date(s.departAt).getTime() - new Date(s.arriveAt).getTime()) / 60000;
  if (mins <= 0) return null;
  return formatDuration(mins);
}

export function RouteTab() {
  const t = useT();
  const { stops, legs } = t.s;
  const [stopSheet, setStopSheet] = useState<{ mode: "add"; after: string | null } | { mode: "edit"; stop: StopDTO } | null>(null);
  const [legSheet, setLegSheet] = useState<{ from: StopDTO; to: StopDTO; leg: LegDTO | undefined } | null>(null);
  const [guideStop, setGuideStop] = useState<StopDTO | null>(null);
  const road = useRoadInfo(stops);
  const roadOf = (a: StopDTO, b: StopDTO) => road.get(`${a.id}>${b.id}`);

  const legOf = (a: StopDTO, b: StopDTO) => legs.find((l) => l.fromStopId === a.id && l.toStopId === b.id);
  const spentAt = (sid: string) => t.s.expenses.filter((e) => e.stopId === sid).reduce((sum, e) => sum + e.amount, 0);

  let totalKm = 0;
  let totalCo2 = 0;
  let measured = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const est = travelEstimate(stops[i], stops[i + 1], (legOf(stops[i], stops[i + 1])?.mode ?? "car") as TravelMode, roadOf(stops[i], stops[i + 1]));
    if (est) {
      totalKm += est.km;
      totalCo2 += est.co2;
      measured++;
    }
  }
  const mapped = stops.filter((s) => s.lat != null && s.lon != null).length >= 2;

  return (
    <div className="pt-3">
      {mapped && <RouteMap stops={stops} legs={legs} road={road} />}
      <div className="mt-3 flex items-center gap-3 px-1 text-xs text-zinc-500">
        <span className="font-semibold text-zinc-800">{stops.length} stops</span>
        {measured > 0 && (
          <>
            <span>≈ {Math.round(totalKm).toLocaleString("en-IN")} km</span>
            <span className="inline-flex items-center gap-1">
              <Leaf className="size-3.5 text-emerald-600" /> ≈ {Math.round(totalCo2)} kg CO₂ per person
            </span>
          </>
        )}
      </div>

      <div className="mt-3">
        {!t.closed && <AddStopButton label="Add a starting point" onClick={() => setStopSheet({ mode: "add", after: null })} />}
        {stops.map((stop, i) => {
          const next = stops[i + 1];
          const leg = next ? legOf(stop, next) : undefined;
          const mode = (leg?.mode ?? "car") as TravelMode;
          const Icon = MODE_ICON[mode];
          const est = next ? travelEstimate(stop, next, mode, roadOf(stop, next)) : null;
          const stay = stayLabel(stop);
          const spent = spentAt(stop.id);
          const first = i === 0;
          const last = i === stops.length - 1;
          return (
            <div key={stop.id}>
              {/* The whole card opens the stop on tap; the stop's name is the keyboard-reachable button. */}
              <div onClick={() => setStopSheet({ mode: "edit", stop })} className="block w-full cursor-pointer text-left">
                <Card className="flex gap-3 p-3.5 transition-colors hover:ring-brand-200">
                  <div
                    className={cx(
                      "flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                      first || last ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-700",
                    )}
                  >
                    {first ? <MapPin className="size-4" /> : last ? <Flag className="size-4" /> : i}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <button type="button" data-stop-name className="truncate text-left font-semibold">
                        {stop.name}
                      </button>
                      {spent > 0 && <span className="shrink-0 text-xs font-medium text-zinc-500 tabular">{t.money(spent)}</span>}
                    </div>
                    {stop.placeDetail && <p className="truncate text-xs text-zinc-500">{stop.placeDetail}</p>}
                    {(stop.arriveAt || stop.departAt) && (
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-zinc-600">
                        <Clock className="size-3.5 text-zinc-400" />
                        {stop.arriveAt && <span>In {formatDateTime(stop.arriveAt, t.tz)}</span>}
                        {stop.departAt && <span>Out {formatDateTime(stop.departAt, t.tz)}</span>}
                        {stay && <span className="font-medium text-brand-600">· {stay} stay</span>}
                      </p>
                    )}
                    {stop.notes && (
                      <p className="mt-1 flex gap-1 text-xs text-zinc-500">
                        <StickyNote className="mt-0.5 size-3 shrink-0" />
                        <span className="line-clamp-2">{stop.notes}</span>
                      </p>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setGuideStop(stop);
                      }}
                      className="hit-area mt-2 inline-flex items-center gap-1 rounded-full bg-saffron-50 px-3 py-1.5 text-[11px] font-semibold text-saffron-600 hover:bg-saffron-100"
                    >
                      <Sparkles className="size-3.5" /> Places & local food
                    </button>
                  </div>
                </Card>
              </div>
              {next && (
                <div className="flex items-stretch gap-3 pl-[30px]">
                  <div className="w-px bg-[repeating-linear-gradient(to_bottom,#c5caff_0,#c5caff_4px,transparent_4px,transparent_8px)]" />
                  <div className="flex flex-1 items-center gap-2 py-2">
                    <button
                      onClick={() => !t.closed && setLegSheet({ from: stop, to: next, leg })}
                      className="hit-area inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-semibold text-zinc-700 ring-1 ring-zinc-200 hover:ring-brand-300"
                      aria-label={`${MODE_LABEL[mode]}: travel mode from ${stop.name} to ${next.name}`}
                    >
                      <Icon className="size-4 text-brand-600" /> {MODE_LABEL[mode]}
                    </button>
                    {est && (
                      <span className="text-[11px] text-zinc-500" title={est.byRoad ? "Road distance and time from OpenStreetMap routing" : "Estimate from straight-line distance"}>
                        ~{Math.round(est.km)} km{est.byRoad ? " by road" : ""} · {formatDuration(est.minutes)}
                      </span>
                    )}
                    {est && est.km > 3000 && mode !== "flight" && (
                      <span className="text-[11px] font-medium text-amber-700">Very far: is the stop in the right place?</span>
                    )}
                    {!t.closed && (
                      <button
                        onClick={() => setStopSheet({ mode: "add", after: stop.id })}
                        aria-label={`Add a stop between ${stop.name} and ${next.name}`}
                        className="hit-area ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-2 text-[11px] font-semibold text-brand-600 hover:bg-brand-50"
                      >
                        <Plus className="size-3.5" /> Stop
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {!t.closed && <AddStopButton label="Add a stop at the end" onClick={() => setStopSheet({ mode: "add", after: stops[stops.length - 1]?.id ?? null })} />}
      </div>

      {stopSheet && <StopSheet state={stopSheet} onClose={() => setStopSheet(null)} />}
      {legSheet && <LegSheet {...legSheet} road={roadOf(legSheet.from, legSheet.to)} onClose={() => setLegSheet(null)} />}
      {guideStop && <GuideSheet stop={guideStop} onClose={() => setGuideStop(null)} />}
    </div>
  );
}

function AddStopButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="my-2 flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-zinc-300 py-2.5 text-sm font-medium text-zinc-500 hover:border-brand-300 hover:text-brand-600">
      <Plus className="size-4" /> {label}
    </button>
  );
}

function LegSheet({ from, to, leg, road, onClose }: { from: StopDTO; to: StopDTO; leg: LegDTO | undefined; road: RoadInfo | undefined; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  async function pick(mode: TravelMode) {
    if (mode === leg?.mode) return onClose();
    setBusy(mode);
    try {
      await t.run({ op: "leg.set", fromStopId: from.id, toStopId: to.id, mode, version: leg?.version }, { success: `${from.name} → ${to.name}: ${MODE_LABEL[mode]}` });
      onClose();
    } catch {
      onClose();
    }
  }
  return (
    <Sheet open onClose={onClose} title={`${from.name} → ${to.name}`}>
      <p className="pb-3 text-sm text-zinc-500">How is the group travelling this leg?</p>
      <div className="grid grid-cols-2 gap-2 pb-3">
        {TRAVEL_MODES.map((m) => {
          const Icon = MODE_ICON[m];
          const est = travelEstimate(from, to, m, road);
          const active = (leg?.mode ?? "car") === m;
          return (
            <button
              key={m}
              onClick={() => pick(m)}
              disabled={busy !== null}
              className={cx("flex items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1", active ? "ring-2 ring-brand-500" : "ring-zinc-200 hover:bg-zinc-50")}
            >
              <Icon className={cx("size-5", active ? "text-brand-600" : "text-zinc-500")} />
              <span>
                <span className="block text-sm font-semibold">{MODE_LABEL[m]}</span>
                {est && <span className="block text-[11px] text-zinc-500">{formatDuration(est.minutes)} · {est.co2.toFixed(0)} kg CO₂</span>}
              </span>
            </button>
          );
        })}
      </div>
      <p className="pb-2 text-[11px] text-zinc-400">
        {road
          ? `Road distance ${Math.round(road.km)} km and car time from OpenStreetMap routing; bus, scooter, auto and walking times are scaled from it. Train, flight and ferry are estimates from straight-line distance.`
          : "Times and CO₂ are rough estimates from straight-line distance."}
      </p>
    </Sheet>
  );
}

function StopSheet({ state, onClose }: { state: { mode: "add"; after: string | null } | { mode: "edit"; stop: StopDTO }; onClose: () => void }) {
  const t = useT();
  const stop = state.mode === "edit" ? state.stop : null;
  const [place, setPlace] = useState<PlaceValue>(stop ? { name: stop.name, lat: stop.lat, lon: stop.lon, placeDetail: stop.placeDetail } : { name: "" });
  const [arrive, setArrive] = useState(stop?.arriveAt ? utcToWall(stop.arriveAt, t.tz) : "");
  const [depart, setDepart] = useState(stop?.departAt ? utcToWall(stop.departAt, t.tz) : "");
  const [notes, setNotes] = useState(stop?.notes ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const stops = t.s.stops;
  const idx = stop ? stops.findIndex((x) => x.id === stop.id) : -1;
  const after = state.mode === "add" ? stops.find((x) => x.id === state.after) : null;
  const before = state.mode === "add" ? stops[state.after ? stops.findIndex((x) => x.id === state.after) + 1 : 0] : null;
  const title =
    state.mode === "edit" ? stop!.name : after && before ? `Stop between ${after.name} and ${before.name}` : after ? `Stop after ${after.name}` : "New starting point";

  const toIso = (w: string) => (w ? wallToUtcIso(w, t.tz) : null);

  async function save() {
    setErr(null);
    if (!place.name.trim()) return setErr("Give the stop a name.");
    if (arrive && depart && depart < arrive) return setErr("Departure can't be before arrival.");
    setBusy("save");
    try {
      if (state.mode === "add") {
        await t.run(
          { op: "stop.add", id: clientId(), place, afterStopId: state.after, arriveAt: toIso(arrive), departAt: toIso(depart), notes: notes || null },
          { success: `${place.name.trim()} added to the route` },
        );
      } else {
        await t.run(
          { op: "stop.update", stopId: stop!.id, version: stop!.version, place, arriveAt: toIso(arrive), departAt: toIso(depart), notes: notes || null },
          { success: "Stop saved" },
        );
      }
      onClose();
    } catch (e) {
      setBusy(null);
      // Someone else changed this stop first: the latest version is loaded, so close the form
      // rather than leave the rejected draft on screen.
      if (e instanceof ClientError && e.status === 409) onClose();
    }
  }

  async function move(dir: -1 | 1) {
    if (!stop) return;
    // Move = "place after X": up means after the stop two places above; down means after the next stop.
    const afterId = dir === -1 ? (stops[idx - 2]?.id ?? null) : stops[idx + 1]?.id;
    if (dir === 1 && !afterId) return;
    setBusy(dir === -1 ? "up" : "down");
    try {
      await t.run({ op: "stop.move", stopId: stop.id, afterStopId: afterId });
      onClose();
    } catch {
      setBusy(null);
    }
  }

  async function remove() {
    if (!stop) return;
    setBusy("delete");
    try {
      await t.run({ op: "stop.delete", stopId: stop.id }, { quiet: true });
      onClose();
      toast(`${stop.name} removed from the route`, {
        action: { label: "Undo", onClick: () => void t.run({ op: "stop.restore", stopId: stop.id }, { success: `${stop.name} is back` }).catch(() => {}) },
      });
    } catch (e) {
      setBusy(null);
      setErr((e as Error).message);
    }
  }

  const readOnly = t.closed;
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        !readOnly && (
          <Button className="w-full" size="lg" onClick={save} loading={busy === "save"} disabled={busy !== null && busy !== "save"}>
            {state.mode === "add" ? "Add stop" : "Save stop"}
          </Button>
        )
      }
    >
      <div className="space-y-4 pb-2">
        <Field label="Place">
          <PlaceInput value={place} onChange={setPlace} placeholder="Ajmer" autoFocus={state.mode === "add"} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Arrive">
            <input type="datetime-local" className={inputCls + " text-sm"} value={arrive} onChange={(e) => setArrive(e.target.value)} disabled={readOnly} aria-label="Arrive" />
          </Field>
          <Field label="Depart">
            <input type="datetime-local" className={inputCls + " text-sm"} value={depart} min={arrive || undefined} onChange={(e) => setDepart(e.target.value)} disabled={readOnly} aria-label="Depart" />
          </Field>
        </div>
        {arrive && depart && depart > arrive && (
          <p className="-mt-2 text-xs font-medium text-brand-600">
            Stay: {formatDuration((new Date(toIso(depart)!).getTime() - new Date(toIso(arrive)!).getTime()) / 60000)}
          </p>
        )}
        <Field label="Notes">
          <textarea
            className={inputCls + " h-24 py-2"}
            value={notes}
            maxLength={500}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Hotel near Hawa Mahal, check-in after 2 pm"
            disabled={readOnly}
          />
        </Field>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        {state.mode === "edit" && !readOnly && (
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => move(-1)} disabled={idx <= 0 || busy !== null} loading={busy === "up"}>
              <ArrowUp className="size-4" /> Earlier
            </Button>
            <Button variant="secondary" size="sm" onClick={() => move(1)} disabled={idx >= stops.length - 1 || busy !== null} loading={busy === "down"}>
              <ArrowDown className="size-4" /> Later
            </Button>
            <Button variant="ghost" size="sm" className="ml-auto text-rose-600 hover:bg-rose-50" onClick={remove} loading={busy === "delete"} disabled={busy !== null || stops.length <= 2}>
              <Trash className="size-4" /> Remove
            </Button>
          </div>
        )}
        {state.mode === "edit" && stop?.updatedBy && (
          <p className="text-[11px] text-zinc-400">Last changed by {t.name(stop.updatedBy)}</p>
        )}
      </div>
    </Sheet>
  );
}
