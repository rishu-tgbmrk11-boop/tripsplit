"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Snapshot } from "@/lib/dto";
import { api, ClientError, errorMessage } from "./api";
import { loadOutbox, markWaiting, QUEUEABLE, saveOutbox, withOutbox, type Queued } from "./outbox";
import { getSession, saveSession, setTripName, switchMember, tokenFor, type TripSession } from "./session";

const POLL_MS = 3000;
/** While the live connection is up, polling is only a safety net: it bounds how stale a phone
 *  can get if a live update is ever lost on the way (seen once on live: 20 s with a 30 s net). */
const LIVE_POLL_MS = 10_000;
/** How long a save may hang before the phone treats it as "no network". */
const SAVE_TIMEOUT_MS = 15_000;
const giveUpAfter = (ms: number) => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined);

export type TripStatus = "loading" | "ready" | "no-session" | "error";

/**
 * The last snapshot this phone saw, per trip and person, so the trip opens instantly and also
 * with no network (the installed app's offline mode). The server's copy always wins once it
 * arrives.
 */
const snapKey = (tripId: string, memberId: string) => `tripsplit:snap:${tripId}:${memberId}`;
function saveSnap(s: Snapshot) {
  try {
    window.localStorage.setItem(snapKey(s.trip.id, s.me.memberId), JSON.stringify(s));
  } catch {
    /* storage full or blocked: the app still works online */
  }
}
function loadSnap(tripId: string, memberId: string | undefined): Snapshot | null {
  if (!memberId) return null;
  try {
    const raw = window.localStorage.getItem(snapKey(tripId, memberId));
    const s = raw ? (JSON.parse(raw) as Snapshot) : null;
    return s?.me?.memberId === memberId ? s : null;
  } catch {
    return null;
  }
}

/**
 * Loads a trip and keeps it in sync. Each open screen holds a live connection
 * (/api/trips/:id/events) that announces the trip's new revision the moment anyone changes it,
 * and then fetches the new snapshot. If that connection is down, the screen polls every 3 s with
 * its revision number instead; the server answers "unchanged" cheaply, or with the full snapshot.
 * Every change goes through `run`, which returns the fresh snapshot.
 */
export function useTrip(tripId: string) {
  const [session, setSession] = useState<TripSession | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<TripStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [live, setLive] = useState(false);
  const liveRef = useRef(false);
  const offlineRef = useRef(false);
  useEffect(() => {
    offlineRef.current = offline;
  }, [offline]);
  const lastPoll = useRef(0);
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
      saveSnap(s);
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
          // Nothing shown yet: open the copy saved on this phone, if there is one.
          if (revRef.current == null) {
            const cached = loadSnap(tripId, s?.memberId);
            if (cached) {
              revRef.current = cached.trip.rev;
              setSnapshot(cached);
              setStatus("ready");
            } else {
              setStatus((st) => (st === "ready" ? st : "error"));
              setError("You're offline, and this trip hasn't been opened on this phone before. Connect once and it will open offline after that.");
            }
          }
          return;
        }
        if (err instanceof ClientError && (err.status === 401 || err.status === 404)) {
          if (s?.memberId) window.localStorage.removeItem(snapKey(tripId, s.memberId));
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
          const { snapshot: s } = await api<{ snapshot: Snapshot }>(`/api/trips/${tripId}/ops`, { body: q.op, token: q.token, signal: giveUpAfter(SAVE_TIMEOUT_MS) });
          setOutbox(outboxRef.current.filter((x) => x.op.id !== q.op.id));
          apply(s);
          if (q.sending) {
            if (q.success) toast.success(q.success);
          } else sent++;
        } catch (err) {
          if (err instanceof ClientError && (err.status === 0 || err.status >= 500)) {
            // No network (or the server is down): keep everything on this phone and try later.
            if (outboxRef.current.some((x) => x.sending)) {
              setOutbox(outboxRef.current.map(markWaiting));
              setOffline(true);
              toast("Saved on this phone", { description: "No network right now. It will sync by itself when you're back online." });
            }
            break;
          }
          // The server refused it (trip closed, person removed...): drop it and say why.
          setOutbox(outboxRef.current.filter((x) => x.op.id !== q.op.id));
          toast.error(`Couldn't ${q.sending ? "save" : "sync"} “${q.label}”: ${errorMessage(err)}`);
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
    // Show this phone's last copy at once; the fresh one replaces it a moment later.
    const cached = loadSnap(tripId, sessionRef.current?.memberId);
    if (cached) {
      setSnapshot(cached);
      setStatus("ready");
    }
    refresh(true);
    const tick = () => {
      if (outboxRef.current.length) void flush();
      if (document.visibilityState !== "visible") return;
      // While the live connection is up, polling is a slow safety net; after a failed request
      // (offline flag set), poll every tick until a request gets through again.
      if (liveRef.current && !offlineRef.current && Date.now() - lastPoll.current < LIVE_POLL_MS) return;
      lastPoll.current = Date.now();
      refresh();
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

  // Live connection: server-sent events read with fetch (EventSource can't send the token header).
  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const mark = (v: boolean) => {
      liveRef.current = v;
      setLive(v);
    };
    const connect = async () => {
      if (stopped || ctrl || document.visibilityState !== "visible" || !navigator.onLine) return;
      const tk = tokenFor(sessionRef.current);
      if (!tk) return;
      const mine = (ctrl = new AbortController());
      try {
        const res = await fetch(`/api/trips/${tripId}/events`, {
          headers: { authorization: `Bearer ${tk}`, accept: "text/event-stream" },
          cache: "no-store",
          signal: mine.signal,
        });
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`);
        mark(true);
        fails = 0;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let end: number;
          while ((end = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, end);
            buf = buf.slice(end + 2);
            const data = block.split("\n").find((l) => l.startsWith("data:"));
            const rev = data ? Number(data.slice(5).trim()) : NaN;
            if (Number.isFinite(rev) && (revRef.current == null || rev > revRef.current)) void refresh();
          }
        }
      } catch {
        if (!mine.signal.aborted) fails++;
      } finally {
        if (ctrl === mine) ctrl = null;
        mark(false);
      }
      // The server ends each stream after a few minutes: reconnect straight away. After errors,
      // back off (1 s, 2 s, 4 s ... 10 s) while the 3-second polling keeps the screen current.
      if (!stopped) retry = setTimeout(connect, fails ? Math.min(10_000, 500 * 2 ** Math.min(fails, 6)) : 200);
    };
    const onChange = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        clearTimeout(retry);
        void connect();
      } else {
        ctrl?.abort(); // phones drop background connections anyway; reopen when back
      }
    };
    void connect();
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("online", onChange);
    window.addEventListener("offline", onChange);
    return () => {
      stopped = true;
      clearTimeout(retry);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("online", onChange);
      window.removeEventListener("offline", onChange);
      mark(false);
    };
  }, [token, tripId, refresh]);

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
      if (canQueue) {
        // Adds show up at once and are sent in the background (in order, behind anything still
        // waiting), so saving never waits on the network. If the server refuses one, a toast
        // says why; if there is no network, it simply waits on this phone.
        const s = sessionRef.current;
        setOutbox([
          ...outboxRef.current,
          {
            op: op as Queued["op"],
            memberId: s?.memberId ?? "",
            token: tk,
            queuedAt: new Date().toISOString(),
            label: opts.label ?? String(op.title ?? "payment"),
            sending: true,
            success: opts.success,
          },
        ]);
        void flush();
        return undefined as R;
      }
      try {
        // A save that hangs (a stalled mobile connection) gives up after a while instead of
        // spinning forever; adds are then kept on the phone and sent again (their ids make a
        // repeat harmless if the first one did reach the server).
        const { snapshot: s, result } = await api<{ snapshot: Snapshot; result: R }>(`/api/trips/${tripId}/ops`, { body: op, token: tk, signal: giveUpAfter(SAVE_TIMEOUT_MS) });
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
    [tripId, apply, refresh, setOutbox, flush],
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

  return { session, snapshot: view, status, error, offline, live, pendingCount: outbox.filter((q) => !q.sending).length, run, refresh, actAs };
}
