"use client";
import { MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { inputCls } from "./ui";

export interface PlaceValue {
  name: string;
  lat?: number | null;
  lon?: number | null;
  placeDetail?: string | null;
}

interface Suggestion extends PlaceValue {
  key: string;
}

/**
 * Photon ranks by text match, and a map-position bias drags in villages near that point (typing
 * "Udaipur" offered only places in Madhya Pradesh). So ask for more results with no bias, then
 * put cities, towns, states and countries first, and among equals places in India first; the
 * order Photon gave is kept within each group.
 */
const TIER: Record<string, number> = {
  city: 0,
  town: 0,
  state: 0,
  country: 0,
  island: 0,
  county: 1,
  district: 1,
  administrative: 1,
  region: 1,
  municipality: 1,
  borough: 1,
  suburb: 1,
};
function rank(p: Record<string, string>): number {
  const tier =
    p.osm_key === "place" || p.osm_key === "boundary"
      ? (TIER[p.osm_value] ?? 2)
      : p.osm_key === "tourism" || p.osm_key === "historic"
        ? 1
        : 2;
  return tier * 2 + (p.countrycode === "IN" || p.country === "India" ? 0 : 1);
}

/**
 * Place name input with free OpenStreetMap suggestions (Photon). If the lookup fails or is
 * slow, it is just a text box: the trip works the same, only the map has fewer pins.
 */
export function PlaceInput({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: PlaceValue;
  onChange: (v: PlaceValue) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const typed = useRef(false);

  useEffect(() => {
    const q = value.name.trim();
    if (!typed.current || q.length < 2) {
      setItems([]);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=15&lang=en`,
          {
            signal: ctrl.signal,
          },
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          features: {
            geometry: { coordinates: [number, number] };
            properties: Record<string, string>;
          }[];
        };
        const seen = new Set<string>();
        const list: Suggestion[] = [];
        const ranked = (data.features ?? [])
          .map((f, i) => ({ f, r: rank(f.properties), i }))
          .sort((a, b) => a.r - b.r || a.i - b.i);
        for (const { f } of ranked) {
          if (list.length >= 6) break;
          const p = f.properties;
          const name = p.name ?? p.city ?? p.county;
          if (!name) continue;
          const detail = [
            p.city && p.city !== name ? p.city : null,
            p.state,
            p.country,
          ]
            .filter(Boolean)
            .join(", ");
          const key = `${name}|${detail}`;
          if (seen.has(key)) continue;
          seen.add(key);
          list.push({
            key,
            name,
            placeDetail: detail || null,
            lon: f.geometry.coordinates[0],
            lat: f.geometry.coordinates[1],
          });
        }
        setItems(list);
      } catch {
        /* offline / blocked: plain text input */
      }
    }, 250);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [value.name]);

  return (
    <div className="relative">
      <MapPin className="pointer-events-none absolute left-3 top-3 size-5 text-zinc-400" />
      <input
        className={inputCls + " pl-10"}
        value={value.name}
        placeholder={placeholder}
        autoFocus={autoFocus}
        maxLength={80}
        onChange={(e) => {
          typed.current = true;
          setOpen(true);
          onChange({
            name: e.target.value,
            lat: null,
            lon: null,
            placeDetail: null,
          });
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // Typed "Patna" and moved on without tapping the suggestion: use the top suggestion with
          // exactly that name, so the stop still gets a map pin, distance and travel time. (A tap
          // on a different suggestion still wins: it comes after this.)
          const typedName = value.name.trim().toLowerCase();
          const exact = value.lat == null && typedName ? items.find((i) => i.name.toLowerCase() === typedName) : undefined;
          if (exact) {
            typed.current = false;
            onChange({ name: exact.name, lat: exact.lat, lon: exact.lon, placeDetail: exact.placeDetail });
          }
          window.setTimeout(() => setOpen(false), 150);
        }}
      />
      {open && items.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-zinc-200">
          {items.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                className="flex w-full flex-col px-3 py-2 text-left hover:bg-zinc-50"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  typed.current = false;
                  onChange({
                    name: s.name,
                    lat: s.lat,
                    lon: s.lon,
                    placeDetail: s.placeDetail,
                  });
                  setItems([]);
                  setOpen(false);
                }}
              >
                <span className="text-sm font-medium text-zinc-800">
                  {s.name}
                </span>
                {s.placeDetail && (
                  <span className="text-xs text-zinc-500">{s.placeDetail}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
