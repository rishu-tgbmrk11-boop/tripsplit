"use client";
import { rateFromNumber } from "../engine";

/**
 * A suggested exchange rate for an expense paid in another currency. It is only a suggestion:
 * the payer sees it, can change it, and the confirmed rate is what gets saved. The money
 * conversion itself is exact integer arithmetic (convertToTripPaise), never this float.
 *
 * Source: Frankfurter (European Central Bank reference rates, free, no key). Currencies it does
 * not carry use their official peg: the UAE dirham to the US dollar (3.6725) and the Nepalese
 * rupee to the Indian rupee (1.6). Anything else (Sri Lankan rupee) is typed by hand.
 */
export interface RateSuggestion {
  rateMicro: number;
  /** e.g. "ECB rate, 7 Dec" */
  source: string;
}

const API = "https://api.frankfurter.dev/v1/latest";
const ECB = new Set(["USD", "EUR", "GBP", "SGD", "THB", "AUD", "CAD", "MYR", "INR"]);
/** 1 unit = factor × anchor. */
const PEG: Record<string, { anchor: string; factor: number; note: string }> = {
  AED: { anchor: "USD", factor: 1 / 3.6725, note: "AED peg to USD" },
  NPR: { anchor: "INR", factor: 1 / 1.6, note: "NPR peg to INR" },
};

function anchorOf(code: string): { anchor: string; factor: number; note?: string } | null {
  if (ECB.has(code)) return { anchor: code, factor: 1 };
  return PEG[code] ?? null;
}

async function ecbRate(from: string, to: string): Promise<{ rate: number; date: string } | null> {
  if (from === to) return { rate: 1, date: "" };
  const day = new Date().toISOString().slice(0, 10);
  const key = `tripsplit:fx:${day}:${from}:${to}`;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved) return JSON.parse(saved) as { rate: number; date: string };
  } catch {
    /* ignore */
  }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(`${API}?base=${from}&symbols=${to}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { date?: string; rates?: Record<string, number> };
    const rate = data.rates?.[to];
    if (!rate || !(rate > 0)) return null;
    const out = { rate, date: data.date ?? day };
    try {
      window.localStorage.setItem(key, JSON.stringify(out));
    } catch {
      /* storage full */
    }
    return out;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Trip-currency units per 1 unit of `from`, or null when no rate is available (type it). */
export async function suggestRate(from: string, to: string): Promise<RateSuggestion | null> {
  const a = anchorOf(from);
  const b = anchorOf(to);
  if (!a || !b) return null;
  const base = await ecbRate(a.anchor, b.anchor);
  if (!base) return null;
  const rateMicro = rateFromNumber((base.rate * a.factor) / b.factor);
  if (!rateMicro) return null;
  const notes = [a.note, b.note].filter(Boolean);
  const when = base.date ? new Date(`${base.date}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
  const source = [base.date ? `ECB rate, ${when}` : null, ...notes].filter(Boolean).join(" · ");
  return { rateMicro, source };
}
