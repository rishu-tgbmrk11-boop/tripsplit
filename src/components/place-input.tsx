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
        const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lang=en&lat=22.5&lon=79`, {
          signal: ctrl.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          features: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[];
        };
        const seen = new Set<string>();
        const list: Suggestion[] = [];
        for (const f of data.features ?? []) {
          const p = f.properties;
          const name = p.name ?? p.city ?? p.county;
          if (!name) continue;
          const detail = [p.city && p.city !== name ? p.city : null, p.state, p.country].filter(Boolean).join(", ");
          const key = `${name}|${detail}`;
          if (seen.has(key)) continue;
          seen.add(key);
          list.push({ key, name, placeDetail: detail || null, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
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
          onChange({ name: e.target.value, lat: null, lon: null, placeDetail: null });
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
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
                  onChange({ name: s.name, lat: s.lat, lon: s.lon, placeDetail: s.placeDetail });
                  setItems([]);
                  setOpen(false);
                }}
              >
                <span className="text-sm font-medium text-zinc-800">{s.name}</span>
                {s.placeDetail && <span className="text-xs text-zinc-500">{s.placeDetail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
