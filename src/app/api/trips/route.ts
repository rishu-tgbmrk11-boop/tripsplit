import { handle } from "@/server/errors";
import { createTrip } from "@/server/trips";


/** Create a trip. Returns the device token for the creator (the trip's first admin). */
export const POST = handle(async (req: Request) => {
  const body = await req.json();
  const result = await createTrip(body);
  return Response.json(result, { status: 201 });
});
