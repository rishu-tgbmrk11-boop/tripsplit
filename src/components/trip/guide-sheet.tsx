"use client";
import { Lightbulb, MapPin, Sparkles, Utensils } from "lucide-react";
import { useEffect, useState } from "react";
import type { StopDTO } from "@/lib/dto";
import { api, errorMessage } from "@/lib/client/api";
import { getSession, tokenFor } from "@/lib/client/session";
import { Button, Sheet, Spinner } from "../ui";
import { useT } from "./context";

interface Guide {
  place: string;
  summary: string;
  places: { name: string; why: string }[];
  food: { name: string; why: string }[];
  tips: string[];
  source: "ai" | "curated" | "generic";
}

export function GuideSheet({ stop, onClose }: { stop: StopDTO; onClose: () => void }) {
  const t = useT();
  const [guide, setGuide] = useState<Guide | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    api<Guide>(`/api/trips/${t.s.trip.id}/guide`, { body: { stopId: stop.id }, token: tokenFor(getSession(t.s.trip.id)) })
      .then((g) => live && setGuide(g))
      .catch((e) => live && setErr(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [stop.id, t.s.trip.id, attempt]);

  const maps = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${q}, ${stop.name}`)}`;

  return (
    <Sheet open onClose={onClose} title={`Explore ${stop.name}`}>
      {!guide && !err && (
        <div className="flex flex-col items-center gap-3 py-12 text-sm text-zinc-500">
          <Spinner />
          Finding the best places and local food…
        </div>
      )}
      {err && (
        <div className="py-8 text-center">
          <p className="text-sm text-rose-600">{err}</p>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => {
              setErr(null);
              setAttempt((a) => a + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {guide && (
        <div className="space-y-5 pb-4">
          <p className="text-[15px] leading-relaxed text-zinc-700">{guide.summary}</p>
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <MapPin className="size-4 text-brand-600" /> Places to visit
            </h4>
            <ul className="space-y-2">
              {guide.places.map((p) => (
                <li key={p.name}>
                  <a href={maps(p.name)} target="_blank" rel="noreferrer" className="block rounded-xl bg-white p-3 ring-1 ring-zinc-200 hover:ring-brand-300">
                    <span className="block text-sm font-medium text-zinc-900">{p.name}</span>
                    <span className="block text-xs text-zinc-500">{p.why}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <Utensils className="size-4 text-saffron-500" /> Local food to try
            </h4>
            <ul className="space-y-2">
              {guide.food.map((p) => (
                <li key={p.name} className="rounded-xl bg-white p-3 ring-1 ring-zinc-200">
                  <span className="block text-sm font-medium text-zinc-900">{p.name}</span>
                  <span className="block text-xs text-zinc-500">{p.why}</span>
                </li>
              ))}
            </ul>
          </section>
          {guide.tips.length > 0 && (
            <section className="rounded-2xl bg-amber-50 p-3">
              <h4 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-amber-800">
                <Lightbulb className="size-4" /> Tips
              </h4>
              <ul className="list-disc space-y-1 pl-5 text-xs text-amber-900">
                {guide.tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </section>
          )}
          <p className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Sparkles className="size-3" />
            {guide.source === "ai"
              ? "Suggested by Google Gemini. Double-check opening times before you go."
              : guide.source === "curated"
                ? "From TripSplit's built-in guide."
                : "AI suggestions are unavailable right now; showing general tips."}
          </p>
        </div>
      )}
    </Sheet>
  );
}
