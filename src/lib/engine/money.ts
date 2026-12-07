/**
 * Money helpers. All money is stored and computed as integer minor units
 * ("paise" for INR). Floats are never used for money.
 */

export type Paise = number;

/** Largest amount we accept for one expense: 1 crore in major units. */
export const MAX_AMOUNT_PAISE = 1_000_000_000;

export const CURRENCIES = [
  { code: "INR", label: "Indian Rupee", symbol: "₹" },
  { code: "USD", label: "US Dollar", symbol: "$" },
  { code: "EUR", label: "Euro", symbol: "€" },
  { code: "GBP", label: "British Pound", symbol: "£" },
  { code: "AED", label: "UAE Dirham", symbol: "AED" },
  { code: "SGD", label: "Singapore Dollar", symbol: "S$" },
  { code: "THB", label: "Thai Baht", symbol: "฿" },
  { code: "NPR", label: "Nepalese Rupee", symbol: "रू" },
  { code: "LKR", label: "Sri Lankan Rupee", symbol: "Rs" },
  { code: "AUD", label: "Australian Dollar", symbol: "A$" },
  { code: "CAD", label: "Canadian Dollar", symbol: "C$" },
  { code: "MYR", label: "Malaysian Ringgit", symbol: "RM" },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]["code"];

export function isCurrency(code: string): code is CurrencyCode {
  return CURRENCIES.some((c) => c.code === code);
}

/**
 * Parse a user-typed amount ("1,200", "₹ 99.5", "2400.00") into integer paise.
 * Returns null when the input is not a valid positive amount with at most 2 decimals.
 * Pure string arithmetic: no floating point involved.
 */
export function parseAmountToPaise(input: string): Paise | null {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/[\s,₹$€£]/g, "").replace(/^(rs\.?|inr)/i, "");
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const wholeNum = Number(whole);
  const fracNum = Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(wholeNum)) return null;
  const paise = wholeNum * 100 + fracNum;
  if (paise <= 0 || paise > MAX_AMOUNT_PAISE) return null;
  return paise;
}

/** Format paise for an input field: 120050 -> "1200.50", 120000 -> "1200". */
export function paiseToInput(paise: Paise): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return frac === 0 ? `${sign}${whole}` : `${sign}${whole}.${String(frac).padStart(2, "0")}`;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

/** Display money, e.g. formatMoney(120050, "INR") -> "₹1,200.50" (Indian digit grouping). */
export function formatMoney(paise: Paise, currency: string = "INR", opts: { compact?: boolean; signed?: boolean } = {}): string {
  const showDecimals = paise % 100 !== 0;
  const key = `${currency}|${showDecimals}|${opts.compact ? 1 : 0}`;
  let f = formatterCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: opts.compact ? 0 : showDecimals ? 2 : 0,
      maximumFractionDigits: opts.compact ? 1 : 2,
      notation: opts.compact ? "compact" : "standard",
    });
    formatterCache.set(key, f);
  }
  const text = f.format(Math.abs(paise) / 100);
  if (paise < 0) return `-${text}`;
  if (opts.signed && paise > 0) return `+${text}`;
  return text;
}
