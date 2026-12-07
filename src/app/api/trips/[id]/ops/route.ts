import { tokenFrom } from "@/server/auth";
import { handle } from "@/server/errors";
import { runOp } from "@/server/ops";


/** Apply one change ({ op: "expense.add", ... }) and return the fresh snapshot. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await req.json();
  const { snapshot, result } = await runOp(id, tokenFrom(req), body);
  return Response.json({ snapshot, result }, { headers: { "cache-control": "no-store" } });
});
