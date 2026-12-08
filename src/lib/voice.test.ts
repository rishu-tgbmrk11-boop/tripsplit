import { describe, expect, it } from "vitest";
import { parseSpokenExpense } from "./voice";

const M = [
  { id: "aman", name: "Aman" },
  { id: "riya", name: "Riya" },
  { id: "karan", name: "Karan" },
  { id: "neha", name: "Neha Sharma" },
];
const say = (text: string) => parseSpokenExpense(text, M, "aman");

describe("add an expense by voice", () => {
  it("reads amount, title and 'split with' (me plus them)", () => {
    expect(say("paid 600 for chai split with Riya and Karan")).toEqual({ amount: 60000, title: "Chai", paidBy: null, participants: ["aman", "riya", "karan"] });
  });

  it("reads who paid and 'everyone'", () => {
    expect(say("Riya paid ₹2,400 for dinner at Chokhi Dhani for everyone")).toEqual({ amount: 240000, title: "Dinner at chokhi dhani", paidBy: "riya", participants: "all" });
    expect(say("I paid 300 for the auto").paidBy).toBe("aman");
  });

  it("understands Hinglish", () => {
    expect(say("Maine chai ke liye 600 diye Riya aur Karan ke saath")).toEqual({ amount: 60000, title: "Chai", paidBy: "aman", participants: ["aman", "riya", "karan"] });
    expect(say("Karan ne petrol ke 2 hazar diye sab ke liye")).toEqual({ amount: 200000, title: "Petrol", paidBy: "karan", participants: "all" });
  });

  it("'between' means only those people", () => {
    expect(say("1.5k hotel booking between Riya and Neha").participants).toEqual(["riya", "neha"]);
    expect(say("1.5k hotel booking between Riya and Neha").amount).toBe(150000);
  });

  it("keeps paise exact and leaves unsaid things alone", () => {
    expect(say("99.50 water")).toEqual({ amount: 9950, title: "Water", paidBy: null, participants: null });
    expect(say("snacks").amount).toBeNull();
  });
});

describe("voice titles", () => {
  it("keeps 'and' between two things, not between two people", () => {
    expect(parseSpokenExpense("Riya paid 900 for lassi and kachori split with Karan", M, "aman").title).toBe("Lassi and kachori");
  });
});
