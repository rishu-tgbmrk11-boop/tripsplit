import { z } from "zod";
import { requireMember, tokenFrom } from "@/server/auth";
import { db } from "@/server/db";
import { handle, notFound } from "@/server/errors";
import { getGuide } from "@/server/guide";

const input = z.object({ stopId: z.string().min(4).max(40) });

/** Places to visit, local food and tips for one stop of the trip (members only, cached per place). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { stopId } = input.parse(await req.json());
  const sql = db();
  await requireMember(sql, id, tokenFrom(req));
  const [stop] = await sql<{ name: string; detail: string | null }[]>`
    select name, place_detail as detail from stops where id = ${stopId} and trip_id = ${id}`;
  if (!stop) throw notFound("This stop was removed.");
  return Response.json(await getGuide(sql, stop.name, stop.detail), { headers: { "cache-control": "no-store" } });
});
