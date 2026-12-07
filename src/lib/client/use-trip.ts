"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Snapshot } from "@/lib/dto";
import { api, ClientError, errorMessage } from "./api";
import { loadOutbox, QUEUEABLE, saveOutbox, withOutbox, type Queued } from "./outbox";
import { getSession, saveSession, setTripName, switchMember, tokenFor, type TripSession } from "./session";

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
  // Changes made while offline, waiting to be sent (see outbox.ts).
  const [outbox, setOutboxState] = useState<Queued[]>([]);
  const outboxRef = useRef<Queued[]>([]);
  const flushing = useRef(false);
  const setOutbox = useCallback(
    (list: Queued[]) => {
      outboxRef.current = list;
      setOutboxState(list);
      saveOutbox(tripId, list);
    },
    [tripId],
  );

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

  /** Send changes saved while offline, oldest first. Stops at the first network failure. */
  const flush = useCallback(async () => {
    if (flushing.current || outboxRef.current.length === 0) return;
    flushing.current = true;
    let sent = 0;
    try {
      while (outboxRef.current.length) {
        const q = outboxRef.current[0];
        try {
          const { snapshot: s } = await api<{ snapshot: Snapshot }>(`/api/trips/${tripId}/ops`, { body: q.op, token: q.token });
          setOutbox(outboxRef.current.slice(1));
          apply(s);
          sent++;
        } catch (err) {
          if (err instanceof ClientError && (err.status === 0 || err.status >= 500)) break; // still offline: try later
          // The server refused it (trip closed, person removed...): drop it and say why.
          setOutbox(outboxRef.current.slice(1));
          toast.error(`Couldn't sync “${q.label}”: ${errorMessage(err)}`);
        }
      }
    } finally {
      flushing.current = false;
    }
    if (sent) {
      setOffline(false);
      toast.success(sent === 1 ? "Synced 1 change made offline" : `Synced ${sent} changes made offline`);
    }
  }, [tripId, apply, setOutbox]);

  // Load the device session for this trip.
  useEffect(() => {
    // Sign-in link made on another device: /t/<id>#as=<memberId>&k=<token>. The token sits in
    // the URL fragment, which browsers never send to the server; it is stored and removed.
    const h = new URLSearchParams(window.location.hash.slice(1));
    const as = h.get("as");
    const k = h.get("k");
    if (as && k) {
      saveSession({ tripId, memberId: as, tokens: { [as]: k } });
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    const s = getSession(tripId);
    sessionRef.current = s;
    setSession(s);
    if (!s || !tokenFor(s)) setStatus("no-session");
    const saved = loadOutbox(tripId);
    outboxRef.current = saved;
    setOutboxState(saved);
  }, [tripId]);

  // Initial load + polling while the tab is visible.
  useEffect(() => {
    if (!token) return;
    revRef.current = null;
    refresh(true);
    const tick = () => {
      if (outboxRef.current.length) void flush();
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
  }, [token, refresh, flush]);

  /** Apply one change. Throws (after showing a toast) if the server refused it. */
  const run = useCallback(
    async <R = unknown>(op: Record<string, unknown>, opts: { success?: string; quiet?: boolean; label?: string } = {}): Promise<R> => {
      const tk = tokenFor(sessionRef.current);
      const queue = () => {
        const s = sessionRef.current;
        const now = new Date().toISOString();
        const q: Queued = {
          op: { occurredAt: now, ...op } as unknown as Queued["op"],
          memberId: s?.memberId ?? "",
          token: tk ?? "",
          queuedAt: now,
          label: opts.label ?? String(op.title ?? "payment"),
        };
        setOutbox([...outboxRef.current, q]);
        setOffline(true);
        toast("Saved on this phone", { description: "No network right now. It will sync by itself when you're back online." });
        return undefined as R;
      };
      const canQueue = QUEUEABLE.has(String(op.op)) && typeof op.id === "string" && tk;
      if (canQueue && !navigator.onLine) return queue(); // known offline: don't wait for a timeout
      try {
        const { snapshot: s, result } = await api<{ snapshot: Snapshot; result: R }>(`/api/trips/${tripId}/ops`, { body: op, token: tk });
        apply(s);
        if (opts.success) toast.success(opts.success);
        return result;
      } catch (err) {
        if (canQueue && err instanceof ClientError && err.status === 0) return queue();
        if (!opts.quiet) toast.error(errorMessage(err));
        // Someone else changed it: load the latest so the user sees what changed.
        if (err instanceof ClientError && (err.status === 409 || err.status === 404)) refresh(true);
        throw err;
      }
    },
    [tripId, apply, refresh, setOutbox],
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

  const view = useMemo(() => (snapshot ? withOutbox(snapshot, outbox) : null), [snapshot, outbox]);

  return { session, snapshot: view, status, error, offline, pendingCount: outbox.length, run, refresh, actAs };
}
