import "server-only";
import { z } from "zod";
import type { Tx } from "./db";

/**
 * Stop guide: places to visit, local food and tips for a stop. Suggestions only: nothing here
 * ever touches money. Gemini is tried first (several models, short timeouts) and good answers
 * are cached per place; when no key is set or Gemini is down, a built-in guide is used, so
 * the feature never breaks the app.
 */

export interface Guide {
  place: string;
  summary: string;
  places: { name: string; why: string }[];
  food: { name: string; why: string }[];
  tips: string[];
  source: "ai" | "curated" | "generic";
}

const guideSchema = z.object({
  summary: z.string().min(1).max(600),
  places: z.array(z.object({ name: z.string().min(1).max(80), why: z.string().max(300) })).min(1).max(6),
  food: z.array(z.object({ name: z.string().min(1).max(80), why: z.string().max(300) })).min(1).max(6),
  tips: z.array(z.string().max(300)).max(4),
});

// Asked in parallel; the first valid answer wins and the rest are cancelled. Gemini often
// answers 503 "high demand" after a long wait, so one-by-one fallbacks were too slow.
const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-flash-lite-latest"];
const AI_DEADLINE_MS = 9000;

export const placeKey = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const CURATED: Record<string, Omit<Guide, "place" | "source">> = {
  delhi: {
    summary: "India's capital: Mughal monuments in Old Delhi, wide boulevards in New Delhi and some of the country's best street food.",
    places: [
      { name: "Red Fort & Chandni Chowk", why: "Mughal fort, then a cycle-rickshaw ride through the old bazaar lanes." },
      { name: "Humayun's Tomb", why: "The garden tomb that inspired the Taj Mahal; quieter in the early morning." },
      { name: "Qutub Minar", why: "73 m tall 12th-century minaret in a ruins-filled complex." },
      { name: "India Gate & Kartavya Path", why: "Best in the evening when it is lit up." },
    ],
    food: [
      { name: "Paranthe Wali Gali parathas", why: "Deep-fried stuffed parathas in a lane off Chandni Chowk." },
      { name: "Chole bhature", why: "Delhi's favourite heavy breakfast." },
      { name: "Daulat ki chaat", why: "Airy milk froth sold only in winter in Old Delhi." },
      { name: "Butter chicken", why: "Delhi claims it; try it where it was invented." },
    ],
    tips: ["The Metro is the fastest way around; buy a smart card.", "Most monuments are closed one day a week (Red Fort: Monday)."],
  },
  jaipur: {
    summary: "The Pink City: hill forts, palaces and bazaars full of block prints and jewellery.",
    places: [
      { name: "Amber Fort", why: "Hilltop fort with the Sheesh Mahal mirror hall; go early to beat the heat and crowds." },
      { name: "Hawa Mahal", why: "The honeycomb façade; the café opposite has the best view." },
      { name: "City Palace & Jantar Mantar", why: "Royal residence next to a UNESCO-listed stone observatory." },
      { name: "Nahargarh Fort", why: "Sunset over the whole city." },
    ],
    food: [
      { name: "Dal baati churma", why: "Rajasthan's signature: baked wheat balls, lentils and sweet crumble." },
      { name: "Pyaaz kachori", why: "Onion-stuffed kachori, best at Rawat Mishthan Bhandar." },
      { name: "Lassi at Lassiwala, MI Road", why: "Thick lassi in clay cups since 1944." },
      { name: "Ghewar", why: "Honeycomb-shaped festive sweet." },
    ],
    tips: ["A composite ticket covers Amber, Nahargarh, Hawa Mahal and more for 2 days.", "Bargain in Johari and Bapu Bazaar; start at about half."],
  },
  ajmer: {
    summary: "Pilgrimage city around the Dargah of Khwaja Moinuddin Chishti, on the way to Pushkar.",
    places: [
      { name: "Ajmer Sharif Dargah", why: "Sufi shrine visited by people of every faith; qawwalis in the evening." },
      { name: "Adhai Din Ka Jhonpra", why: "12th-century mosque with beautiful carved pillars, a short walk from the Dargah." },
      { name: "Ana Sagar Lake", why: "Lakeside promenade with marble pavilions; nice at sunset." },
    ],
    food: [
      { name: "Sohan halwa", why: "Ajmer's famous chewy, ghee-rich sweet; good to take home." },
      { name: "Kadhi kachori", why: "Kachori dunked in tangy kadhi, a local breakfast." },
      { name: "Biryani near the Dargah", why: "Cooked in the giant degs around the shrine." },
    ],
    tips: ["Cover your head inside the Dargah; carry a scarf or buy one outside.", "Shoes are left outside: use the paid shoe stands."],
  },
  pushkar: {
    summary: "Small holy town around a sacred lake, ringed by 52 ghats and temples, with a laid-back café scene.",
    places: [
      { name: "Pushkar Lake ghats", why: "Evening aarti on the ghats is the highlight of a visit." },
      { name: "Brahma Temple", why: "One of very few temples in the world dedicated to Brahma." },
      { name: "Savitri Temple", why: "Hike or take the ropeway for sunrise or sunset over the town and desert." },
      { name: "Camel safari in the dunes", why: "Short rides at sunset just outside town." },
    ],
    food: [
      { name: "Malpua", why: "Syrupy fried pancakes; Pushkar's famous sweet." },
      { name: "Rajasthani thali", why: "Unlimited vegetarian thalis everywhere." },
      { name: "Falafel and Israeli food", why: "A Pushkar quirk thanks to decades of backpackers." },
    ],
    tips: ["Pushkar is strictly vegetarian and alcohol-free.", "Politely decline 'priests' offering flowers at the ghats: they ask for big donations."],
  },
  udaipur: {
    summary: "The City of Lakes: palaces on the water, havelis and rooftop restaurants with lake views.",
    places: [
      { name: "City Palace", why: "Huge palace complex on Lake Pichola; allow 2-3 hours." },
      { name: "Lake Pichola boat ride", why: "Sunset boat to Jag Mandir island." },
      { name: "Sajjangarh (Monsoon) Palace", why: "Hilltop palace with sunset views over the lakes." },
      { name: "Bagore Ki Haveli", why: "Evening Rajasthani folk dance show." },
    ],
    food: [
      { name: "Dal baati at a lakeside rooftop", why: "Classic food with the best view in town." },
      { name: "Mirchi bada", why: "Stuffed fried chilli, the local snack." },
      { name: "Kachori at Jagdish Chowk", why: "Morning kachoris near the Jagdish Temple." },
    ],
    tips: ["Book the sunset boat ride in advance in season.", "Auto-rickshaws are cheap; agree the fare first."],
  },
  agra: {
    summary: "Home of the Taj Mahal and the Mughal forts around it.",
    places: [
      { name: "Taj Mahal", why: "Go at sunrise; closed on Fridays." },
      { name: "Agra Fort", why: "Red sandstone fort with views of the Taj." },
      { name: "Mehtab Bagh", why: "Garden across the river for a sunset view of the Taj." },
    ],
    food: [
      { name: "Petha", why: "Agra's translucent ash-gourd sweet." },
      { name: "Bedai and jalebi", why: "The classic Agra breakfast." },
    ],
    tips: ["Only small bags, phones and water are allowed inside the Taj."],
  },
  goa: {
    summary: "Beaches, Portuguese-era churches and seafood.",
    places: [
      { name: "Old Goa churches", why: "Basilica of Bom Jesus and Sé Cathedral." },
      { name: "Fontainhas, Panaji", why: "Colourful Latin quarter to walk through." },
      { name: "Palolem / Anjuna beaches", why: "Calm south vs. lively north." },
    ],
    food: [
      { name: "Fish curry rice", why: "Goa's everyday staple." },
      { name: "Pork vindaloo / xacuti", why: "Goan-Portuguese classics." },
      { name: "Bebinca", why: "Layered coconut dessert." },
    ],
    tips: ["Renting scooters is the easiest way around; carry your licence."],
  },
};

const GENERIC = (place: string): Guide => ({
  place,
  summary: `Explore ${place} with the group. Detailed suggestions aren't available for this stop right now.`,
  places: [
    { name: "Old town / main market", why: "The busiest bazaar is usually the best first walk." },
    { name: "A viewpoint at sunset", why: "Ask your hotel for the local favourite." },
  ],
  food: [{ name: "The local thali", why: "The quickest way to taste the region's food in one meal." }],
  tips: ["Check opening days for monuments before you go.", "Agree auto and taxi fares before getting in."],
  source: "generic",
});

async function askGemini(place: string, detail: string | null): Promise<Omit<Guide, "place" | "source"> | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const prompt =
    `You are a concise Indian travel guide. A group of friends is stopping at "${place}"${detail ? ` (${detail})` : ""}. ` +
    "Return JSON with: summary (1-2 sentences), places (4 must-see places, each with a one-line reason), " +
    "food (4 local dishes or famous eateries, one line each), tips (2 practical tips). Be specific and accurate; " +
    "if you don't know the place, give sensible general suggestions and say so in the summary. No prices.";
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.4,
      thinkingConfig: { thinkingLevel: "low" },
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          summary: { type: "STRING" },
          places: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, why: { type: "STRING" } }, required: ["name", "why"] } },
          food: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, why: { type: "STRING" } }, required: ["name", "why"] } },
          tips: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["summary", "places", "food", "tips"],
      },
    },
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_DEADLINE_MS);
  try {
    return await Promise.any(
      MODELS.map(async (model) => {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`${model}: ${res.status}`); // overloaded or retired model
        const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
        if (!text) throw new Error(`${model}: empty`);
        const parsed = guideSchema.safeParse(JSON.parse(text));
        if (!parsed.success) throw new Error(`${model}: bad shape`);
        return parsed.data;
      }),
    );
  } catch {
    return null; // every model failed or the deadline passed: the caller falls back
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // cancel the slower requests
  }
}

export async function getGuide(sql: Tx, place: string, detail: string | null): Promise<Guide> {
  const key = placeKey(place);
  const [cached] = await sql<{ data: Omit<Guide, "place">; source: string }[]>`select data, source from guides where place_key = ${key}`;
  if (cached) return { ...cached.data, place, source: cached.source as Guide["source"] };

  const ai = await askGemini(place, detail);
  if (ai) {
    await sql`
      insert into guides (place_key, data, source) values (${key}, ${JSON.stringify(ai)}::text::jsonb, 'ai')
      on conflict (place_key) do nothing`;
    return { ...ai, place, source: "ai" };
  }
  const first = key.split(" ")[0];
  const curated = CURATED[key] ?? CURATED[first];
  if (curated) return { ...curated, place, source: "curated" };
  return GENERIC(place);
}
