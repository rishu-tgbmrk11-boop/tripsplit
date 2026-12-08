import { MAX_AMOUNT_PAISE, type Paise } from "./engine/money";

/**
 * "Add an expense by voice": turn a spoken (or typed) sentence into suggestions for the expense
 * form, e.g. "paid 600 for chai, split with Riya and Karan" or, in Hinglish, "Maine chai ke liye
 * 600 diye Riya aur Karan ke saath". Deterministic rules, no AI and no network: the amount is
 * read by exact decimal arithmetic, and the person checks the filled-in form before saving.
 */
export interface SpokenMember {
  id: string;
  name: string;
}

export interface SpokenExpense {
  amount: Paise | null;
  title: string | null;
  /** Who paid; null = not said (the form keeps its default, "you"). */
  paidBy: string | null;
  /** "all" = everyone; a list = only these people; null = not said. */
  participants: "all" | string[] | null;
}

const ME = new Set(["i", "me", "my", "myself", "mine", "maine", "mainey", "mai", "main", "mujhe", "mera", "meri"]);
const EVERYONE = /\b(everyone|everybody|all of us|whole group|sab(?:ke|ka|ki|ne)?|sabhi|all)\b/;
// "with Riya" = me and Riya; "between Riya and Karan" / "for Riya" / "only Riya" = just them.
const WITH = /\b(with|saath|sath|along)\b/;
const ONLY = /\b(between|among|amongst|only|sirf|just)\b/;
const STOP = new Set([
  ..."paid pay payed spent spend gave give diye diya kiya kar karo karna for on of split splitted splitting divide divided share shared with and between among amongst by the a an rupees rupee rupaye rupay rs inr bucks everyone everybody all us sab sabke sabka sabki sabne sabhi liye ke ka ki ko ne equally only sirf saath sath aur mein hai tha thi was is it to we our group whole include including just total amount add expense along please".split(
    " ",
  ),
]);
const MULT: Record<string, number> = { k: 1000, thousand: 1000, hazar: 1000, hazaar: 1000, hajar: 1000, lakh: 100000, lac: 100000, hundred: 100, sau: 100 };

/** Exact decimal "1,234.5" times a whole multiplier -> paise ("2.5" x 1000 = 250000), no floats. */
function toPaise(num: string, mult: number): Paise | null {
  const [whole, frac = ""] = num.replace(/,/g, "").split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(frac) || frac.length > 6) return null;
  const n = Number((BigInt(whole + frac) * BigInt(mult) * BigInt(100)) / BigInt(10) ** BigInt(frac.length));
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_AMOUNT_PAISE ? n : null;
}

export function parseSpokenExpense(text: string, members: SpokenMember[], meId: string): SpokenExpense {
  const lower = ` ${text.toLowerCase().replace(/[₹]/g, " rs ").replace(/[^\p{L}\p{N}.,\s]/gu, " ")} `.replace(/\s+/g, " ");

  // Amount: the first number, with an optional multiplier ("2.5k", "2 hazar", "5 sau").
  let amount: Paise | null = null;
  const m = lower.match(/(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaa?r|hajar|lakh|lac|hundred|sau)?\b/);
  if (m) amount = toPaise(m[1], m[2] ? MULT[m[2]] : 1);

  // People: first names, whole words. Longer names first so "Amandeep" isn't read as "Aman".
  const named = [...members]
    .map((p) => ({ ...p, key: p.name.toLowerCase().trim().split(/\s+/)[0] }))
    .filter((p) => p.key.length >= 2)
    .sort((a, b) => b.key.length - a.key.length);
  const words = lower.trim().split(" ");
  const nameAt = (w: string) => named.find((p) => p.key === w || p.key === w.replace(/(ne|ko|ka|ki|ke)$/, ""))?.id;

  // Payer: "Riya paid", "paid by Riya", "Riya ne ... diye"; "I paid" / "maine" = me.
  let paidBy: string | null = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const id = nameAt(w);
    const next = words[i + 1] ?? "";
    const prev = words[i - 1] ?? "";
    if (id && (/^(paid|payed|spent|gave)$/.test(next) || next === "ne" || w.endsWith("ne") || prev === "by")) {
      paidBy = id;
      break;
    }
    if (ME.has(w) && (/^(paid|payed|spent|gave)$/.test(next) || w.startsWith("maine") || w === "mainey")) {
      paidBy = meId;
      break;
    }
  }

  // Who shares it: names other than the payer phrase, read after a "with / between / for" word.
  let participants: SpokenExpense["participants"] = null;
  const others = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const id = nameAt(words[i]);
    if (!id) continue;
    const next = words[i + 1] ?? "";
    const isPayerPhrase = id === paidBy && (/^(paid|payed|spent|gave|ne)$/.test(next) || words[i].endsWith("ne") || words[i - 1] === "by");
    if (!isPayerPhrase) others.add(id);
  }
  if (others.size) {
    const list = members.filter((p) => others.has(p.id)).map((p) => p.id);
    if (WITH.test(lower) && !ONLY.test(lower)) {
      const payer = paidBy ?? meId;
      participants = members.filter((p) => p.id === payer || others.has(p.id)).map((p) => p.id);
    } else participants = list;
  } else if (EVERYONE.test(lower)) participants = "all";

  // Title: what's left once numbers, names and filler words are taken out.
  const nameKeys = new Set(named.map((p) => p.key));
  const keep = words.map((w) => {
    const bare = w.replace(/[.,]+$/, "");
    if (!bare || STOP.has(bare) || ME.has(bare) || nameKeys.has(bare) || nameKeys.has(bare.replace(/(ne|ko|ka|ki|ke)$/, ""))) return false;
    if (/^[\d.,]+$/.test(bare) || bare in MULT) return false;
    return true;
  });
  // "lassi and kachori" keeps its "and"; "Riya and Karan" doesn't.
  const kept = words.flatMap((w, i) => (keep[i] ? [w] : /^(and|aur)$/.test(w) && keep[i - 1] && keep[i + 1] ? ["and"] : []));
  const t = kept.join(" ").replace(/\s+/g, " ").trim().slice(0, 60);
  const title = t ? t[0].toUpperCase() + t.slice(1) : null;

  return { amount, title, paidBy, participants };
}
