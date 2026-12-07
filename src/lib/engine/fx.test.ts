import { describe, expect, it } from "vitest";
import { convertToTripPaise, formatMoney, parseRate, rateFromNumber, rateToInput } from "./money";

describe("expenses paid in another currency", () => {
  it("parses rates exactly, with at most 6 decimals", () => {
    expect(parseRate("92.73")).toBe(92_730_000);
    expect(parseRate("0.000001")).toBe(1);
    expect(parseRate("1")).toBe(1_000_000);
    expect(parseRate("0")).toBeNull();
    expect(parseRate("-2")).toBeNull();
    expect(parseRate("1.2345678")).toBeNull();
    expect(parseRate("abc")).toBeNull();
    expect(rateToInput(92_730_000)).toBe("92.73");
    expect(rateToInput(625_000)).toBe("0.625");
    expect(rateFromNumber(92.73)).toBe(92_730_000);
    expect(rateFromNumber(0)).toBeNull();
  });

  it("converts to trip paise deterministically, rounding half up", () => {
    // $45.00 at ₹92.73 = ₹4,172.85
    expect(convertToTripPaise(4500, parseRate("92.73")!)).toBe(417285);
    // ฿1,250 at ₹2.6789 = ₹3,348.625 -> ₹3,348.63
    expect(convertToTripPaise(125000, parseRate("2.6789")!)).toBe(334863);
    // NPR 1,000 at the peg ₹0.625 = ₹625
    expect(convertToTripPaise(100000, parseRate("0.625")!)).toBe(62500);
    // Large amounts stay exact (no floating point): ¥9,999,999.99 at 0.555555
    expect(convertToTripPaise(999999999, parseRate("0.555555")!)).toBe(555554999);
    expect(formatMoney(convertToTripPaise(4500, parseRate("92.73")!), "INR")).toBe("₹4,172.85");
  });
});
