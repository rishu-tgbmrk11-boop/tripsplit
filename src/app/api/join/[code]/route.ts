import { tokenFrom } from "@/server/auth";
import { handle } from "@/server/errors";
import { joinTrip, previewJoin } from "@/server/trips";


export const GET = handle(async (req: Request, ctx: { params: Promise<{ code: string }> }) => {
  const { code } = await ctx.params;
  return Response.json(await previewJoin(code, tokenFrom(req)), { headers: { "cache-control": "no-store" } });
});

export const POST = handle(async (req: Request, ctx: { params: Promise<{ code: string }> }) => {
  const { code } = await ctx.params;
  const body = await req.json();
  return Response.json(await joinTrip(code, body), { status: 201 });
});
