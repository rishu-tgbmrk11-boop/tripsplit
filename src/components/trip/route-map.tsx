"use client";
import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { LegDTO, StopDTO, TravelMode } from "@/lib/dto";
import { ROAD_MODES, type RoadInfo } from "@/lib/client/road";

const DASH: Record<string, string | undefined> = { flight: "2 8", train: "8 6", walk: "1 6", ferry: "4 6" };

function Fit({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = points.map((p) => p.join(",")).join(";");
  useEffect(() => {
    if (points.length < 2) return;
    const fit = () => {
      // Skip while hidden (another tab) or being removed, and don't animate: an animation still
      // running when the tab switches made Leaflet throw ("_leaflet_pos" of undefined).
      const el = map.getContainer();
      if (!el.isConnected || el.clientWidth === 0 || el.clientHeight === 0) return;
      map.invalidateSize({ animate: false });
      map.fitBounds(points, { padding: [24, 24], animate: false });
    };
    fit();
    // The container can change size after the first fit (late layout, rotation); Leaflet
    // keeps the old size and cuts off the end of the route unless it is told and refits.
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    return () => ro.disconnect();
    // Only refit when the stops actually move, not on every sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

/**
 * OpenStreetMap view of the route. Only stops with coordinates are drawn. Road legs follow the
 * real road once the routing service has answered; other legs are straight (dashed) lines.
 */
export default function RouteMap({ stops, legs, road }: { stops: StopDTO[]; legs: LegDTO[]; road?: Map<string, RoadInfo> }) {
  const pts = stops.filter((s) => s.lat != null && s.lon != null);
  const points = pts.map((s) => [s.lat!, s.lon!] as [number, number]);
  const segs: { a: StopDTO; b: StopDTO; mode: TravelMode }[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (a.lat == null || b.lat == null) continue;
    segs.push({ a, b, mode: (legs.find((l) => l.fromStopId === a.id && l.toStopId === b.id)?.mode ?? "car") as TravelMode });
  }
  return (
    <div className="h-52 overflow-hidden rounded-2xl ring-1 ring-zinc-200">
      <MapContainer center={points[0]} zoom={6} scrollWheelZoom={false} attributionControl className="h-full w-full">
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
        {segs.map((s) => (
          <Polyline
            key={`${s.a.id}-${s.b.id}`}
            positions={
              (ROAD_MODES.has(s.mode) && road?.get(`${s.a.id}>${s.b.id}`)?.path) || [
                [s.a.lat!, s.a.lon!],
                [s.b.lat!, s.b.lon!],
              ]
            }
            pathOptions={{ color: "#4b45e0", weight: 3, dashArray: DASH[s.mode] }}
          />
        ))}
        {pts.map((s, i) => (
          <CircleMarker
            key={s.id}
            center={[s.lat!, s.lon!]}
            radius={i === 0 || i === pts.length - 1 ? 7 : 5}
            pathOptions={{ color: "#fff", weight: 2, fillColor: i === 0 || i === pts.length - 1 ? "#4b45e0" : "#f7861b", fillOpacity: 1 }}
          >
            <Tooltip>{s.name}</Tooltip>
          </CircleMarker>
        ))}
        <Fit points={points} />
      </MapContainer>
    </div>
  );
}
