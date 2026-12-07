import "server-only";
import postgres, { type Sql } from "postgres";
import type { Tx } from "./db";

/**
 * Live sync. Every change bumps the trip's revision and, in the same transaction, sends a
 * Postgres NOTIFY on one channel with "<tripId>:<rev>". Postgres delivers it only when the
 * transaction commits, so nobody hears about a change that rolled back.
 *
 * Each server instance keeps one LISTEN connection, shared by every open event stream on that
 * instance (src/app/api/trips/[id]/events). LISTEN needs a direct connection: Neon's pooled
 * endpoint (PgBouncer, transaction mode) can send NOTIFY but can't LISTEN.
 */
const CHANNEL = "trip_rev";

export async function bumpRev(tx: Tx, tripId: string): Promise<number> {
  const [row] = await tx<{ rev: string }[]>`update trips set rev = rev + 1, updated_at = now() where id = ${tripId} returning rev`;
  const rev = Number(row?.rev ?? 0);
  await tx`select pg_notify(${CHANNEL}, ${`${tripId}:${rev}`})`;
  return rev;
}

type Listener = (rev: number) => void;

interface Hub {
  subs: Map<string, Set<Listener>>;
  conn: { sql: Sql; ready: Promise<unknown> } | null;
  idle: ReturnType<typeof setTimeout> | null;
}

// Kept on globalThis so dev hot reloads reuse one LISTEN connection instead of leaking them.
declare global {
  var __tripsplitLive: Hub | undefined;
}
const hub: Hub = (globalThis.__tripsplitLive ??= { subs: new Map(), conn: null, idle: null });

/** A direct (non-pooled) URL. Neon's pooled host is the direct host with "-pooler" added. */
export function listenUrl(): string {
  const explicit = process.env.DATABASE_URL_UNPOOLED;
  if (explicit) return explicit;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url.replace("-pooler.", ".");
}

function deliver(payload: string) {
  const i = payload.lastIndexOf(":");
  if (i < 0) return;
  const rev = Number(payload.slice(i + 1));
  for (const fn of hub.subs.get(payload.slice(0, i)) ?? []) {
    try {
      fn(rev);
    } catch {
      /* one broken stream must not stop the others */
    }
  }
}

function connect(): Promise<unknown> {
  if (hub.conn) return hub.conn.ready;
  const sql = postgres(listenUrl(), {
    max: 1,
    connect_timeout: 10,
    connection: { application_name: "tripsplit-live" },
    onnotice: () => {},
  });
  // postgres.js keeps a dedicated connection for LISTEN and re-listens by itself if it drops.
  const ready = sql.listen(CHANNEL, deliver);
  const conn = { sql, ready };
  hub.conn = conn;
  ready.catch(() => {
    if (hub.conn === conn) hub.conn = null;
    sql.end({ timeout: 1 }).catch(() => {});
  });
  return ready;
}

/**
 * Call `fn` with the new revision whenever the trip changes. Returns `live: false` if the LISTEN
 * connection couldn't be opened; callers then fall back to checking the revision themselves.
 */
export async function subscribe(tripId: string, fn: Listener): Promise<{ live: boolean; stop: () => void }> {
  if (hub.idle) {
    clearTimeout(hub.idle);
    hub.idle = null;
  }
  let set = hub.subs.get(tripId);
  if (!set) hub.subs.set(tripId, (set = new Set()));
  set.add(fn);
  let live = true;
  try {
    await connect();
  } catch {
    live = false;
  }
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    set.delete(fn);
    if (!set.size) hub.subs.delete(tripId);
    // Close the LISTEN connection when nobody on this instance has been watching for a while.
    if (!hub.subs.size && !hub.idle) {
      hub.idle = setTimeout(() => {
        hub.idle = null;
        if (!hub.subs.size) void closeRealtime();
      }, 30_000);
    }
  };
  return { live, stop };
}

/** Close the LISTEN connection (tests, and idle instances). */
export async function closeRealtime() {
  const conn = hub.conn;
  hub.conn = null;
  if (conn) await conn.sql.end({ timeout: 2 }).catch(() => {});
}
