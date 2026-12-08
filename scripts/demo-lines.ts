/**
 * The narration of the v2 demo video, one line per step: shown as subtitles (CAPTIONS=1) and read
 * aloud by an AI voice (VOICE=1, clips made by scripts/demo-voice.ts). Used by record-demo-v2.ts.
 */
export const LINES = {
  hook1: "Every group trip ends the same way: one person does all the maths, and everyone argues about who owes what.",
  hook2: "TripSplit fixes that. Here is a Rajasthan trip for four friends, seen by Aman, the admin.",
  route1: "The group plans a multi-stop route together. Each leg has its own travel mode, distance, time and CO2.",
  route2: "An AI guide, built on Gemini, suggests places to see and local food at every stop.",
  voice1: "Nobody wants to type on a trip, so just say it.",
  voice2: "It fills in the amount, who paid and the split by itself. It understands Hinglish too.",
  item1: "For restaurant bills, split by item: everyone pays only for what they had.",
  item2: "Tax and service are shared in proportion, and it adds up exactly, to the paisa.",
  late1: "Neha joined on Day 4, and the app recorded exactly when.",
  late2: "So she is never charged for the dinner from before she joined.",
  late3: "And she can see exactly why she owes what she owes. No arguments.",
  settle1: "When the trip ends, the admin closes it.",
  settle2: "TripSplit works out the fewest payments possible: 3 instead of 7.",
  settle3: "Neha pays in one tap: a UPI link that opens her UPI app, or a QR code to scan.",
  settle4: "Her payment is recorded, and every phone in the group sees it live.",
  settle5: "And everyone gets a trip recap card to share.",
  close1: "The full analysis: who paid vs. who consumed, by category, and day by day.",
  close2: "Works offline, syncs live, stress-tested with 600 expenses and 30 phones at once. That's TripSplit.",
} as const;

export type LineKey = keyof typeof LINES;

/** The same line as it should be read aloud. */
export const spoken = (text: string) =>
  text.replace(/TripSplit/g, "Trip Split").replace(/\bCO2\b/g, "C O two").replace(/\bvs\.\s/g, "versus ").replace(/\bUPI\b/g, "U P I").replace(/\bQR\b/g, "Q R");
