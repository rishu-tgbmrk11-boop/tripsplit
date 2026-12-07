import type { NextRequest } from "next/server";
import { requireMember, tokenFrom } from "@/server/auth";
import { db } from "@/server/db";
import { handle } from "@/server/errors";
import { subscribe } from "@/server/realtime";

// Hobby plan maximum. Each stream ends itself a little earlier and the phone reconnects at once.
export const maxDuration = 300;
const LIFETIME_MS = 240_000;
const HEARTBEAT_MS = 15_000;

/**
 * Live updates for one trip, as server-sent events: `event: rev` with the trip's revision,
 * sent when the stream opens and the moment anyone changes the trip. The phone then fetches
 * the new snapshot. Only members can listen (Authorization: Bearer <token>).
 */
export const GET = handle(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const sql = db();
  await requireMember(sql, id, tokenFrom(req));
  const enc = new TextEncoder();
  let stopStream = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let last = -1;
      const timers: ReturnType<typeof setInterval>[] = [];
      let unsubscribe = () => {};
      const close = () => {
        if (closed) return;
        closed = true;
        timers.forEach((x) => clearInterval(x));
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      };
      stopStream = close;
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(text));
        } catch {
          close();
        }
      };
      const sendRev = (rev: number) => {
        if (rev > last) {
          last = rev;
          send(`event: rev\ndata: ${rev}\n\n`);
        }
      };
      const check = async () => {
        try {
          const [row] = await sql<{ rev: string }[]>`select rev from trips where id = ${id}`;
          if (row) sendRev(Number(row.rev));
          else close();
        } catch {
          /* database hiccup: the next check or the phone's own poll catches up */
        }
      };

      const sub = await subscribe(id, sendRev);
      unsubscribe = sub.stop;
      req.signal.addEventListener("abort", close);
      await check();
      // Comments keep proxies and phones from closing an idle connection.
      timers.push(setInterval(() => send(`: ping\n\n`), HEARTBEAT_MS));
      // Safety net for a notification lost while the LISTEN connection was reconnecting; checks
      // often if LISTEN isn't available at all.
      timers.push(setInterval(check, sub.live ? 10_000 : 1_500));
      timers.push(setTimeout(close, LIFETIME_MS) as unknown as ReturnType<typeof setInterval>);
    },
    cancel() {
      stopStream();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
});
