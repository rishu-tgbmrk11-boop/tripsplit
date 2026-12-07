import type { NextRequest } from "next/server";
import { hashToken, requireMember, tokenFrom } from "@/server/auth";
import { db } from "@/server/db";
import { handle, unauthorized } from "@/server/errors";
import { loadSnapshot } from "@/server/snapshot";


/**
 * Trip snapshot. Clients poll with ?since=<rev>; if nothing changed we answer with a tiny
 * { unchanged: true } after a single indexed lookup, otherwise the full snapshot.
 */
export const GET = handle(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const token = tokenFrom(req);
  if (!token) throw unauthorized();
  const sql = db();
  const since = req.nextUrl.searchParams.get("since");
  if (since) {
    const [row] = await sql<{ rev: string; memberId: string }[]>`
      select t.rev, s.member_id as "memberId" from trips t join sessions s on s.trip_id = t.id
      where t.id = ${id} and s.token_hash = ${hashToken(token)}`;
    if (!row) throw unauthorized();
    if (String(row.rev) === since) {
      return Response.json({ unchanged: true, rev: Number(row.rev) }, { headers: { "cache-control": "no-store" } });
    }
  }
  const me = await requireMember(sql, id, token);
  const snapshot = await loadSnapshot(sql, id, me);
  return Response.json(snapshot, { headers: { "cache-control": "no-store" } });
});
