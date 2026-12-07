import { connection } from "next/server";
import { db } from "@/server/db";


/** Liveness + database check, used by the deploy smoke test. */
export async function GET() {
  await connection(); // always run at request time, never prerendered
  const started = Date.now();
  try {
    const [row] = await db()`select count(*)::int as trips from trips`;
    return Response.json({ ok: true, db: "up", trips: row.trips, ms: Date.now() - started, ai: Boolean(process.env.GEMINI_API_KEY) });
  } catch (err) {
    return Response.json({ ok: false, db: "down", error: String((err as Error).message).slice(0, 120) }, { status: 503 });
  }
}
