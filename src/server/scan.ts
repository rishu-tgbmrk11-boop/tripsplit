import "server-only";
import { z } from "zod";
import { CATEGORIES, parseAmountToPaise, type Category } from "@/lib/engine";
import { ApiError } from "./errors";
import { geminiConfigured, geminiJson } from "./gemini";

/**
 * "Scan a bill": read a photo of a receipt and suggest the expense's title, total, category and
 * date. Suggestions only. Gemini copies the printed grand total as text; turning it into paise
 * is done here by the same deterministic parser the expense form uses, and the person checks
 * everything before saving. Nothing is saved by this endpoint.
 */
export interface ScanSuggestion {
  title: string | null;
  amount: number | null; // paise
  category: Category | null;
  date: string | null; // YYYY-MM-DD as printed
  time: string | null; // HH:MM, 24-hour
  currency: string | null; // ISO code if printed
  /** Line items as printed (name, line amount in paise), for "split by item". May be empty. */
  items: { name: string; amount: number }[];
}

export const scanInput = z.object({
  image: z
    .string()
    .min(100)
    .max(4_000_000, "That photo is too large. Try again with a smaller photo.")
    .regex(/^[A-Za-z0-9+/=]+$/, "The photo couldn't be read."),
  mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

const raw = z.object({
  isBill: z.boolean(),
  title: z.string().max(200).default(""),
  total: z.string().max(40).default(""),
  currency: z.string().max(10).default(""),
  category: z.string().max(20).default("other"),
  date: z.string().max(20).default(""),
  time: z.string().max(10).default(""),
  items: z.array(z.object({ name: z.string().max(80).default(""), amount: z.string().max(40).default("") })).max(60).default([]),
});

const PROMPT =
  "This is a photo taken by someone on a group trip in India. If it is a bill, receipt, invoice or ticket, extract:\n" +
  "- title: a short expense title (max 6 words) naming what it was and where, e.g. 'Dinner at Chokhi Dhani', 'Taxi to Amber Fort', 'Hotel Pearl Palace'.\n" +
  "- total: the final amount paid (grand total / net payable, including taxes and service charge), copied exactly as printed, digits and decimal point only, e.g. '1850.00'. Do not add up or calculate anything yourself; if no total is printed, return ''.\n" +
  "- currency: ISO code if shown (e.g. INR), else ''.\n" +
  "- category: one of stay, food, transport, activities, shopping, other.\n" +
  "- date: the bill date as YYYY-MM-DD if printed, else ''. Indian bills usually print DD/MM/YYYY.\n" +
  "- time: the bill time as HH:MM 24-hour if printed, else ''.\n" +
  "- items: every line item, in the order printed: name (short, as printed) and amount = that line's printed amount (the amount column, i.e. quantity x price), copied exactly as printed, digits and decimal point only. Do not include tax, GST, service charge, discounts, round-off, subtotals or totals as items. Do not calculate anything. Empty list if there are no line items.\n" +
  "Set isBill to false if the photo is not a bill or is unreadable.";

const SCHEMA = {
  type: "OBJECT",
  properties: {
    isBill: { type: "BOOLEAN" },
    title: { type: "STRING" },
    total: { type: "STRING" },
    currency: { type: "STRING" },
    category: { type: "STRING", enum: [...CATEGORIES] },
    date: { type: "STRING" },
    time: { type: "STRING" },
    items: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { name: { type: "STRING" }, amount: { type: "STRING" } }, required: ["name", "amount"] },
    },
  },
  required: ["isBill", "title", "total", "currency", "category", "date", "time", "items"],
};

const unavailable = () =>
  new ApiError(503, "scan_unavailable", "Couldn't read the bill right now. Enter it by hand, it only takes a few taps.");

/** JPEG, PNG or WebP, judged by the file's first bytes (not by what the phone says it is). */
function looksLikePhoto(image: string): boolean {
  const head = Buffer.from(image.slice(0, 24), "base64");
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = head.subarray(0, 4).toString("hex") === "89504e47";
  const webp = head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP";
  return jpeg || png || webp;
}

export async function scanBill(image: string, mime: string): Promise<ScanSuggestion> {
  if (!looksLikePhoto(image)) throw new ApiError(422, "not_a_photo", "That file isn't a photo. Take a picture of the bill, or enter it by hand.");
  if (!geminiConfigured()) throw unavailable();
  const out = await geminiJson(
    [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT }],
    SCHEMA,
    (x) => {
      const p = raw.safeParse(x);
      return p.success ? p.data : null;
    },
    { deadlineMs: 20000, temperature: 0 },
  );
  if (!out) throw unavailable();
  if (!out.isBill) throw new ApiError(422, "not_a_bill", "That doesn't look like a bill. Try a clearer photo, or enter it by hand.");

  const category = (CATEGORIES as readonly string[]).includes(out.category) ? (out.category as Category) : null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(out.date) && !Number.isNaN(Date.parse(out.date)) ? out.date : null;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(out.time) ? out.time : null;
  return {
    title: out.title.trim().slice(0, 80) || null,
    amount: out.total ? parseAmountToPaise(out.total) : null,
    category,
    date,
    time,
    currency: /^[A-Z]{3}$/.test(out.currency.trim().toUpperCase()) ? out.currency.trim().toUpperCase() : null,
    // Amounts read by the same parser as typed ones; unreadable lines are left out.
    items: out.items
      .map((i) => ({ name: i.name.trim().slice(0, 40), amount: parseAmountToPaise(i.amount) }))
      .filter((i): i is { name: string; amount: number } => Boolean(i.name) && i.amount !== null)
      .slice(0, 40),
  };
}
