/**
 * Makes the AI narration for the v2 demo video: Gemini text-to-speech reads each section of
 * scripts/demo-lines.ts in one go (the free tier allows few requests a day), and the clip is cut
 * into one WAV per line at the pauses between lines. Each line's length goes in clips.json.
 *
 *   GEMINI_API_KEY=... npx tsx scripts/demo-voice.ts        (needs ffmpeg and ffprobe)
 *
 * Writes test-results/demo-voice/. Sections already made with the same text and voice are kept.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LINES, spoken, type LineKey } from "./demo-lines";

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.TTS_MODEL ?? "gemini-3.1-flash-tts-preview";
const VOICE = process.env.TTS_VOICE ?? "Puck";
const OUT = path.resolve("test-results/demo-voice");
const BIN = process.env.FFMPEG_DIR ?? path.join(process.env.LOCALAPPDATA ?? "", "Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin");
const FFMPEG = path.join(BIN, "ffmpeg.exe");
const FFPROBE = path.join(BIN, "ffprobe.exe");

const GROUPS: Record<string, LineKey[]> = {
  hook: ["hook1", "hook2"],
  route: ["route1", "route2"],
  expenses: ["voice1", "voice2", "item1", "item2"],
  late: ["late1", "late2", "late3"],
  settle: ["settle1", "settle2", "settle3", "settle4", "settle5"],
  close: ["close1", "close2"],
};

type Clips = Record<string, { text: string; voice: string; model: string; file: string; seconds: number }>;

async function tts(prompt: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": KEY! },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] };
      const b64 = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
      if (b64) return Buffer.from(b64, "base64");
      throw new Error("no audio in the reply");
    }
    const body = await res.text();
    if (res.status >= 500 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 5000 * attempt));
      continue;
    }
    throw new Error(`TTS ${res.status}: ${body.slice(0, 300)}`);
  }
}

const duration = (file: string) => Number(execFileSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());

/** A rough syllable count: vowel groups per word, less a silent final e. */
function syllables(text: string): number {
  let n = 0;
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (/^\d+$/.test(w)) n += Math.ceil(w.length * 1.5);
    else if (w.length === 1) n += 1;
    else {
      let v = (w.match(/[aeiouy]+/g) ?? []).length;
      if (v > 1 && w.endsWith("e") && !w.endsWith("le")) v--;
      n += Math.max(1, v);
    }
  }
  return n;
}

/** Silent stretches inside the clip, as [start, end] in seconds. */
function silences(file: string): [number, number][] {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-40dB:d=0.2", "-f", "null", "-"], { encoding: "utf8" });
  const out: [number, number][] = [];
  let start = 0;
  for (const line of r.stderr.split("\n")) {
    const s = line.match(/silence_start: ([\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) start = Number(s[1]);
    if (e) out.push([start, Number(e[1])]);
  }
  return out;
}

async function main() {
  if (!KEY) throw new Error("GEMINI_API_KEY is not set");
  mkdirSync(OUT, { recursive: true });
  const index = path.join(OUT, "clips.json");
  const clips: Clips = existsSync(index) ? JSON.parse(readFileSync(index, "utf8")) : {};
  for (const [group, keys] of Object.entries(GROUPS)) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(group)) continue;
    const fresh = keys.every((k) => clips[k]?.text === LINES[k] && clips[k]?.voice === VOICE && existsSync(path.join(OUT, clips[k].file)));
    if (fresh) continue;
    // Only the lines: these models read instructions aloud too. A paragraph break gives a pause.
    const prompt = keys.map((k) => spoken(LINES[k])).join("\n\n");
    const raw = path.join(OUT, `${group}.pcm`);
    const wav = path.join(OUT, `${group}.wav`);
    const asked = path.join(OUT, `${group}.txt`);
    // Re-use the section's audio if it was made for the same text (the free tier is small).
    if (!(existsSync(wav) && existsSync(asked) && readFileSync(asked, "utf8") === `${MODEL}|${VOICE}|${prompt}`)) {
      writeFileSync(raw, await tts(prompt));
      execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", raw, wav]);
      writeFileSync(asked, `${MODEL}|${VOICE}|${prompt}`);
    }
    const total = duration(wav);
    // Where the speech starts and ends, then the pauses inside it.
    const all = silences(wav);
    const from = all.find(([s]) => s < 0.05)?.[1] ?? 0;
    const to = all.find(([, e]) => e > total - 0.05)?.[0] ?? total;
    const inner = all.filter(([s, e]) => s > from && e < to);
    // Each line takes about its share of the syllables. Cut at the pause nearest where each line
    // should end, preferring longer pauses (the gap between lines is a little longer than a comma).
    const size = keys.map((k) => syllables(spoken(LINES[k])));
    const all_letters = size.reduce((a, b) => a + b, 0);
    const cuts: number[] = [];
    let done = 0;
    for (let i = 0; i < keys.length - 1; i++) {
      done += size[i];
      const expected = from + ((to - from) * done) / all_letters;
      const after = cuts.at(-1) ?? 0;
      const best = inner
        .filter(([s, e]) => (s + e) / 2 > after + 0.5)
        .map(([s, e]) => ({ mid: (s + e) / 2, cost: Math.abs((s + e) / 2 - expected) - (e - s) }))
        .sort((a, b) => a.cost - b.cost)[0];
      if (!best) throw new Error(`${group}: no pause to cut line ${i + 1} at`);
      cuts.push(best.mid);
    }
    const bounds = [0, ...cuts, total];
    keys.forEach((k, i) => {
      const file = `${k}.wav`;
      execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", wav, "-ss", bounds[i].toFixed(3), "-to", bounds[i + 1].toFixed(3), "-af",
        "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse", path.join(OUT, file)]);
      const seconds = duration(path.join(OUT, file));
      const words = LINES[k].split(" ").length;
      clips[k] = { text: LINES[k], voice: VOICE, model: MODEL, file, seconds };
      // About 2.5 words a second; far off means the cut or the reading went wrong.
      const rate = words / seconds;
      console.log(`${k}: ${seconds.toFixed(2)} s, ${words} words (${rate.toFixed(1)} words/s)${rate < 1.6 || rate > 4 ? "  <-- check" : ""}`);
    });
    writeFileSync(index, JSON.stringify(clips, null, 2));
  }
  console.log(`${Object.keys(clips).length} clips in ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
