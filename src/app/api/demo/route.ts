import { createDemoTrip } from "@/server/demo";
import { handle } from "@/server/errors";


/** Create a private copy of the PS sample scenario and sign the caller in as every member. */
export const POST = handle(async () => {
  return Response.json(await createDemoTrip(), { status: 201 });
});
