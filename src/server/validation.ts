import { z } from "zod";
import { CATEGORIES, MAX_AMOUNT_PAISE, RATE_SCALE, SPLIT_TYPES, isCurrency } from "@/lib/engine";
import { TRAVEL_MODES } from "@/lib/dto";

export const id = z.string().trim().min(4).max(40).regex(/^[A-Za-z0-9_-]+$/, "Invalid id");
export const plainDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
export const instant = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date-time")
  .transform((s) => new Date(s).toISOString());
// Characters that print as nothing (zero-width spaces, direction marks, control codes). Text made
// only of these looks blank on every screen, so it is refused like an empty name.
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF\s]/g;
const visible = (v: string) => v.replace(INVISIBLE, "").length > 0;
// Control codes (newlines, tabs) inside one-line text become spaces.
const oneLine = (v: string) => v.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();

export const money = z.number().int("Amount must be in whole paise").min(1, "Amount must be more than zero").max(MAX_AMOUNT_PAISE, "Amount is too large");
export const name = z
  .string()
  .transform(oneLine)
  .pipe(z.string().min(1, "Name is required").max(40, "Name is too long (40 characters max)").refine(visible, "Name is required"));
export const placeName = z.string().transform(oneLine).pipe(z.string().min(1, "Stop name is required").max(80).refine(visible, "Stop name is required"));
export const notes = z.string().trim().max(500).nullish().transform((v) => (v ? v : null));
export const mode = z.enum(TRAVEL_MODES);
export const lat = z.number().min(-90).max(90).nullish();
export const lon = z.number().min(-180).max(180).nullish();
export const upi = z
  .string()
  .trim()
  .max(60)
  .regex(/^$|^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/, "UPI ID looks wrong (example: name@okaxis)")
  .nullish()
  .transform((v) => (v ? v : null));

export const place = z.object({
  name: placeName,
  lat,
  lon,
  placeDetail: z.string().trim().max(200).nullish(),
});

export const expenseFields = z.object({
  title: z.string().transform(oneLine).pipe(z.string().min(1, "Give the expense a title").max(80).refine(visible, "Give the expense a title")),
  amount: money,
  category: z.enum(CATEGORIES),
  occurredAt: instant,
  paidBy: id,
  splitType: z.enum(SPLIT_TYPES),
  participantMode: z.enum(["all", "some"]).default("all"),
  participants: z.array(id).max(100).default([]),
  exactShares: z.record(z.string(), z.number().int().min(0).max(MAX_AMOUNT_PAISE)).nullish(),
  shareWeights: z.record(z.string(), z.number().int().min(0).max(100)).nullish(),
  includeOverride: z.array(id).max(100).default([]),
  isPlanned: z.boolean().default(false),
  stopId: id.nullish(),
  notes,
  /** Paid in another currency: what was paid, in that currency, and the confirmed rate. */
  fx: z
    .object({
      currency: z.string().refine(isCurrency, "That currency isn't supported"),
      amount: money,
      rateMicro: z.number().int().min(1).max(1_000_000 * RATE_SCALE),
    })
    .nullish(),
});

export const createTripInput = z
  .object({
    name: z.string().transform(oneLine).pipe(z.string().min(1, "Trip name is required").max(60).refine(visible, "Trip name is required")),
    origin: place,
    destination: place,
    startDate: plainDate,
    endDate: plainDate,
    currency: z.string().length(3).default("INR"),
    timezone: z.string().max(60).default("Asia/Kolkata"),
    yourName: name,
    mode: mode.default("car"),
  })
  .refine((v) => v.endDate >= v.startDate, { message: "The trip can't end before it starts", path: ["endDate"] });

export const joinInput = z.union([
  z.object({ name }),
  z.object({ claimMemberId: id }),
]);

export const opInput = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("trip.update"),
    version: z.number().int(),
    name: z.string().transform(oneLine).pipe(z.string().min(1).max(60).refine(visible, "Trip name is required")).optional(),
    startDate: plainDate.optional(),
    endDate: plainDate.optional(),
    currency: z.string().length(3).optional(),
    budgetPaise: money.nullable().optional(),
  }),
  z.object({ op: z.literal("trip.close") }),
  z.object({ op: z.literal("trip.reopen") }),
  z.object({ op: z.literal("trip.rotateInvite") }),

  // joinedNow / leftNow: "right now" by the server's clock, to the millisecond (the same clock
  // that stamps expenses), instead of a minute picked on a phone.
  z.object({ op: z.literal("member.add"), name, joinedAt: instant.nullish(), joinedNow: z.literal(true).optional() }),
  z.object({
    op: z.literal("member.update"),
    memberId: id,
    version: z.number().int().optional(),
    name: name.optional(),
    upiId: upi.optional(),
    joinedAt: instant.nullable().optional(),
    leftAt: instant.nullable().optional(),
    leftNow: z.literal(true).optional(),
    role: z.enum(["admin", "member"]).optional(),
  }),
  z.object({ op: z.literal("member.remove"), memberId: id }),
  z.object({ op: z.literal("member.deviceLink"), memberId: id }),

  z.object({
    op: z.literal("stop.add"),
    id,
    place,
    afterStopId: id.nullable(),
    arriveAt: instant.nullish(),
    departAt: instant.nullish(),
    notes,
    modeIn: mode.nullish(),
    modeOut: mode.nullish(),
  }),
  z.object({
    op: z.literal("stop.update"),
    stopId: id,
    version: z.number().int(),
    place: place.optional(),
    arriveAt: instant.nullable().optional(),
    departAt: instant.nullable().optional(),
    notes: notes.optional(),
  }),
  z.object({ op: z.literal("stop.move"), stopId: id, afterStopId: id.nullable() }),
  z.object({ op: z.literal("stop.delete"), stopId: id }),
  z.object({ op: z.literal("stop.restore"), stopId: id }),
  z.object({ op: z.literal("leg.set"), fromStopId: id, toStopId: id, mode, notes: notes.optional(), version: z.number().int().optional() }),

  // occurredAt may be left out on add: the server stamps the exact moment it is saved, so an
  // expense added seconds after someone joins counts them in (a minute-precision "now" would not).
  z.object({ op: z.literal("expense.add"), id }).extend({ ...expenseFields.shape, occurredAt: instant.nullish() }),
  z.object({ op: z.literal("expense.update"), expenseId: id, version: z.number().int() }).extend(expenseFields.shape),
  z.object({ op: z.literal("expense.delete"), expenseId: id }),
  z.object({ op: z.literal("expense.restore"), expenseId: id }),

  z.object({
    op: z.literal("transfer.add"),
    id,
    fromId: id,
    toId: id,
    amount: money,
    method: z.enum(["upi", "cash", "bank", "other"]).default("upi"),
    note: notes,
    occurredAt: instant.nullish(),
  }),
  z.object({ op: z.literal("transfer.delete"), transferId: id }),
]);

export type OpInput = z.infer<typeof opInput>;
export type ExpenseFields = z.infer<typeof expenseFields>;
