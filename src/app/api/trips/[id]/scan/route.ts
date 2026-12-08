import { requireMember, tokenFrom } from "@/server/auth";
import { db } from "@/server/db";
import { handle } from "@/server/errors";
import { scanBill, scanInput } from "@/server/scan";

export const maxDuration = 30;

/** Read a photo of a bill and suggest the expense fields (members only; nothing is saved). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await requireMember(db(), id, tokenFrom(req));
  const { image, mime } = scanInput.parse(await req.json());
  return Response.json(await scanBill(image, mime), { headers: { "cache-control": "no-store" } });
});
