"use client";
import { useEffect, useMemo, useReducer } from "react";
import type { StopDTO, TravelMode } from "../dto";

/**
 * Real road distance, driving time and the road's shape between two stops, from the free
 * OpenStreetMap routing service (OSRM). Asked once per pair of places, one request at a time
 * (the public server allows about one a second), and kept on the phone. If it is slow, down or
 * the phone is offline, the app quietly uses its straight-line estimate instead.
 */
export interface RoadInfo {
  km: number;
  /** Driving time by car, in minutes. */
  carMinutes: number;
  /** [lat, lon] points along the road, for the map. */
  path: [number, number][];
}

const OSRM = "https://router.project-osrm.org/route/v1/driving";
const PREFIX = "tripsplit:road:";
/** Travel modes that follow roads; trains, flights and ferries keep the straight-line estimate. */
export const ROAD_MODES: ReadonlySet<TravelMode> = new Set<TravelMode>(["car", "bus", "bike", "auto", "walk"]);

type Entry = RoadInfo | "pending" | "fail";
const mem = new Map<string, Entry>();
const listeners = new Set<() => void>();
const queue: string[] = [];
let running = false;

const notify = () => listeners.forEach((l) => l());
const coordKey = (a: StopDTO, b: StopDTO) => `${a.lon!.toFixed(4)},${a.lat!.toFixed(4)};${b.lon!.toFixed(4)},${b.lat!.toFixed(4)}`;

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const key = queue.shift()!;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${OSRM}/${key}?overview=simplified&geometries=geojson`, { signal: ctrl.signal });
      const data = (await res.json()) as { code?: string; routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] };
      const r = data.routes?.[0];
      if (!res.ok || data.code !== "Ok" || !r || !(r.distance > 0)) throw new Error("no route");
      const coords = r.geometry.coordinates;
      const step = Math.max(1, Math.ceil(coords.length / 300));
      const path = coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map(([lon, lat]) => [lat, lon] as [number, number]);
      const info: RoadInfo = { km: r.distance / 1000, carMinutes: r.duration / 60, path };
      mem.set(key, info);
      try {
        window.localStorage.setItem(PREFIX + key, JSON.stringify(info));
      } catch {
        /* storage full: keep it for this session only */
      }
    } catch {
      mem.set(key, "fail"); // not retried this session; the estimate is shown
    } finally {
      window.clearTimeout(timer);
    }
    notify();
    if (queue.length) await new Promise((r) => window.setTimeout(r, 1100));
  }
  running = false;
}

function request(key: string) {
  if (mem.has(key)) return;
  try {
    const saved = window.localStorage.getItem(PREFIX + key);
    if (saved) {
      mem.set(key, JSON.parse(saved) as RoadInfo);
      notify();
      return;
    }
  } catch {
    /* ignore */
  }
  if (!navigator.onLine) return;
  mem.set(key, "pending");
  queue.push(key);
  void pump();
}

/** Road info for each consecutive pair of stops that both have coordinates, keyed "fromId>toId". */
export function useRoadInfo(stops: StopDTO[]): Map<string, RoadInfo> {
  const [version, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);
  const pairs = useMemo(() => {
    const out: { id: string; key: string }[] = [];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) continue;
      out.push({ id: `${a.id}>${b.id}`, key: coordKey(a, b) });
    }
    return out;
  }, [stops]);
  const keys = pairs.map((p) => p.key).join("|");
  useEffect(() => {
    for (const p of pairs) request(p.key);
    // pairs changes identity on every sync; only the coordinates matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return useMemo(() => {
    const out = new Map<string, RoadInfo>();
    for (const p of pairs) {
      const v = mem.get(p.key);
      if (v && typeof v === "object") out.set(p.id, v);
    }
    return out;
    // version: re-read when a lookup finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairs, version]);
}

/** Time for a road mode from the real road: car as routed, the others scaled from it. */
export function roadMinutes(info: RoadInfo, mode: TravelMode): number {
  switch (mode) {
    case "bus":
      return info.carMinutes * 1.35 + 20;
    case "bike":
      return info.carMinutes * 1.15;
    case "auto":
      return (info.km / 25) * 60;
    case "walk":
      return (info.km / 4.5) * 60;
    default:
      return info.carMinutes;
  }
}
