"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Snapshot } from "@/lib/dto";
import { api, ClientError, errorMessage } from "./api";
import { getSession, setTripName, switchMember, tokenFor, type TripSession } from "./session";

const POLL_MS = 3000;

export type TripStatus = "loading" | "ready" | "no-session" | "error";

/**
 * Loads a trip and keeps it in sync. Every open screen polls the server with the trip's
 * revision number; the server answers "unchanged" cheaply, or with the full snapshot when
 * anyone changed anything. Every change goes through `run`, which returns the fresh snapshot.
 */
export function useTrip(tripId: string) {
  const [session, setSession] = useState<TripSession | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<TripStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const revRef = useRef<number | null>(null);
  const sessionRef = useRef<TripSession | null>(null);

  const token = tokenFor(session);

  const apply = useCallback(
    (s: Snapshot) => {
      revRef.current = s.trip.rev;
      setSnapshot(s);
      setStatus("ready");
      setError(null);
      setTripName(tripId, s.trip.name);
    },
    [tripId],
  );

  const refresh = useCallback(
    async (full = false) => {
      const s = sessionRef.current;
      const tk = tokenFor(s);
      if (!tk) return;
      const since = !full && revRef.current != null ? `?since=${revRef.current}` : "";
      try {
        const data = await api<Snapshot | { unchanged: true; rev: number }>(`/api/trips/${tripId}${since}`, { token: tk });
        setOffline(false);
        if ("unchanged" in data) return;
        // Ignore a response for a member we switched away from while it was in flight.
        if (sessionRef.current?.memberId !== s?.memberId) return;
        apply(data);
      } catch (err) {
        if (err instanceof ClientError && err.status === 0) {
          setOffline(true);
          return;
        }
        if (err instanceof ClientError && (err.status === 401 || err.status === 404)) {
          setStatus(err.status === 401 ? "no-session" : "error");
          setError(err.message);
          return;
        }
        if (revRef.current == null) {
          setStatus("error");
          setError(errorMessage(err));
        }
      }
    },
    [tripId, apply],
  );

  // Load the device session for this trip.
  useEffect(() => {
    const s = getSession(tripId);
    sessionRef.current = s;
    setSession(s);
    if (!s || !tokenFor(s)) setStatus("no-session");
  }, [tripId]);

  // Initial load + polling while the tab is visible.
  useEffect(() => {
    if (!token) return;
    revRef.current = null;
    refresh(true);
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const id = window.setInterval(tick, POLL_MS);
    const onVis = () => tick();
    window.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    window.addEventListener("online", onVis);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      window.removeEventListener("online", onVis);
    };
  }, [token, refresh]);

  /** Apply one change. Throws (after showing a toast) if the server refused it. */
  const run = useCallback(
    async <R = unknown>(op: Record<string, unknown>, opts: { success?: string; quiet?: boolean } = {}): Promise<R> => {
      const tk = tokenFor(sessionRef.current);
      try {
        const { snapshot: s, result } = await api<{ snapshot: Snapshot; result: R }>(`/api/trips/${tripId}/ops`, { body: op, token: tk });
        apply(s);
        if (opts.success) toast.success(opts.success);
        return result;
      } catch (err) {
        if (!opts.quiet) toast.error(errorMessage(err));
        // Someone else changed it: load the latest so the user sees what changed.
        if (err instanceof ClientError && (err.status === 409 || err.status === 404)) refresh(true);
        throw err;
      }
    },
    [tripId, apply, refresh],
  );

  const actAs = useCallback(
    (memberId: string) => {
      switchMember(tripId, memberId);
      const s = getSession(tripId);
      sessionRef.current = s;
      setSession(s);
    },
    [tripId],
  );

  return { session, snapshot, status, error, offline, run, refresh, actAs };
}
