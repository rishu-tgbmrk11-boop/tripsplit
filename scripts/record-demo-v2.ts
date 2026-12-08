/**
 * Records the v2 demo video (docs: DEMO_SCRIPT_v2, about 2:15) from the live site: one phone,
 * screen only, no audio, with pauses on the key screens so a voiceover can be dubbed on later.
 * The phone sits in a 1920 × 1080 frame with the section's name beside it.
 *
 *   npx tsx scripts/record-demo-v2.ts [url]        (needs Chrome and ffmpeg on this machine)
 *   CAPTIONS=1 npx tsx scripts/record-demo-v2.ts   (the voiceover lines as on-screen subtitles)
 *   VOICE=1 npx tsx scripts/record-demo-v2.ts      (subtitles and an AI voice reading them; make the
 *                                                   clips first with scripts/demo-voice.ts)
 *
 * Writes test-results/demo-v2/tripsplit-demo-v2.mp4 and tripsplit-demo-v2-cues.md (when each
 * section starts, with its lines, for the voiceover). With CAPTIONS=1 it writes
 * test-results/demo-v2-captioned/tripsplit-demo-v2-captioned.mp4 and a matching .srt instead. Works on a fresh private demo copy; the
 * only changes saved are closing that copy and one payment in it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { LINES, type LineKey } from "./demo-lines";

const BASE = (process.argv[2] ?? "https://tripsplit-gilt.vercel.app").replace(/\/$/, "");
const VOICE = process.env.VOICE === "1";
const CAPTIONS = VOICE || process.env.CAPTIONS === "1";
const NAME = VOICE ? "tripsplit-demo-v2-voice" : CAPTIONS ? "tripsplit-demo-v2-captioned" : "tripsplit-demo-v2";
const OUT = path.resolve(`test-results/${NAME.replace("tripsplit-", "")}`);
const VOICE_DIR = path.resolve("test-results/demo-voice");
const clips: Record<string, { file: string; seconds: number }> = VOICE ? JSON.parse(readFileSync(path.join(VOICE_DIR, "clips.json"), "utf8")) : {};
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const FFMPEG =
  process.env.FFMPEG_PATH ??
  path.join(process.env.LOCALAPPDATA ?? "", "Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe");
const W = 390;
const H = 844;

// title: the section of DEMO_SCRIPT_v2 (for the cue sheet); caption and sub: shown beside the phone.
const sections: { t: number; title: string; caption: string; sub: string; lines: string }[] = [];
let t0 = 0;
const now = () => (Date.now() - t0) / 1000;
const section = (title: string, caption: string, sub: string, lines: string) => {
  sections.push({ t: now(), title, caption, sub, lines });
  console.log(`[${now().toFixed(1)}s] ${title}`);
};
const pause = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
// Subtitles: each line shows from its call until the next one. With the voice on, a line waits
// until the one before has been read out, so the narration never overlaps.
const caps: { t: number; key: LineKey; text: string }[] = [];
const GAP = 0.35;
const voiceFree = async () => {
  const last = caps.at(-1);
  if (!VOICE || !last) return;
  const wait = last.t + clips[last.key].seconds + GAP - now();
  if (wait > 0) await pause(wait);
};
const cap = async (key: LineKey) => {
  await voiceFree();
  caps.push({ t: now(), key, text: LINES[key] });
};
/** Breaks text into lines of at most `width` characters. */
const wrap = (text: string, width: number) => {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if (line && (line + " " + w).length > width) {
      lines.push(line);
      line = w;
    } else line = line ? line + " " + w : w;
  }
  if (line) lines.push(line);
  return lines.join("\n");
};

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    // Chrome hands over frames at the viewport's size; a bigger size only pads them.
    recordVideo: { dir: OUT, size: { width: W, height: H } },
  });
  // Show taps as a ripple, so viewers can follow what is pressed.
  await ctx.addInitScript(() => {
    window.addEventListener(
      "pointerdown",
      (e) => {
        const d = document.createElement("div");
        d.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(247,134,27,.45);border:2px solid rgba(247,134,27,.9);pointer-events:none;z-index:2147483647;transition:transform .45s ease-out,opacity .45s ease-out`;
        document.documentElement.appendChild(d);
        requestAnimationFrame(() => {
          d.style.transform = "scale(1.6)";
          d.style.opacity = "0";
        });
        setTimeout(() => d.remove(), 600);
      },
      true,
    );
  });
  const p = await ctx.newPage();
  const videoStart = Date.now(); // the recording starts with the page
  p.setDefaultTimeout(30_000);
  t0 = Date.now();

  const dialog = p.getByRole("dialog");
  const tab = (label: string) => p.locator("nav button", { hasText: label }).click();
  const top = () => p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  const center = async (text: string | RegExp) => {
    await p.locator("main").getByText(text).first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  };
  const closeSheet = async () => {
    await p.keyboard.press("Escape");
    await dialog.first().waitFor({ state: "detached", timeout: 5000 }).catch(async () => {
      await dialog.getByRole("button", { name: "Close", exact: true }).first().click().catch(() => {});
    });
  };
  const actAs = async (name: string) => {
    await p.getByRole("button", { name: "Acting as", exact: true }).click();
    await pause(0.8);
    await dialog.getByRole("button", { name: new RegExp(`^.?.?\\s*${name}`) }).click();
    await dialog.waitFor({ state: "detached" });
  };
  const typeSlow = (label: string, text: string, delay = 70) => dialog.getByLabel(label, { exact: true }).pressSequentially(text, { delay });

  // ---------------------------------------------------------------------------------------------
  await p.goto(BASE + "/");
  await p.getByRole("button", { name: /Open the Rajasthan demo trip/ }).waitFor();
  t0 = Date.now(); // the video is trimmed to start here
  section("Hook", "Group trips, split fairly", "Rajasthan demo trip: you are Aman, the admin", "\"Every group trip ends the same way: one person does all the maths, someone joined late, and everyone argues about who owes what. I built TripSplit to fix that.\" Tap Open the Rajasthan demo trip (you are Aman, the admin).");
  await cap("hook1");
  await pause(6);
  await cap("hook2");
  await pause(1);
  await p.getByRole("button", { name: /Open the Rajasthan demo trip/ }).click();
  await p.waitForURL(/\/t\//);
  await p.locator("main").getByText("Jaipur").first().waitFor();
  await pause(4);

  // ---------------------------------------------------------------------------------------------
  section("The route", "Plan the route together", "Travel mode, distance, time and CO2 per leg; an AI guide at every stop", "\"The group plans a multi-stop route together. Each leg has its own travel mode, with real distance, time and CO2.\" Then Places & local food on Jaipur: \"And an AI guide, built on Gemini, suggests places and local food at every stop.\"");
  await cap("route1");
  await center("Jaipur");
  await pause(2.5);
  await center("Pushkar");
  await pause(2.5);
  await center("Udaipur");
  await pause(2.5);
  await center("Jaipur");
  await pause(1.2);
  const jaipurCard = p
    .locator("main div")
    .filter({ has: p.getByText("Jaipur", { exact: true }) })
    .filter({ has: p.getByRole("button", { name: "Places & local food" }) })
    .last();
  await cap("route2");
  await jaipurCard.getByRole("button", { name: "Places & local food" }).click();
  await dialog.waitFor();
  // Wait for the guide to load (AI, or the built-in guide if Gemini is busy).
  await dialog.locator("li, h4, p").nth(4).waitFor({ timeout: 30_000 }).catch(() => {});
  await pause(3.5);
  await dialog.locator("div.overflow-y-auto").first().evaluate((el) => el.scrollTo({ top: 420, behavior: "smooth" })).catch(() => {});
  await pause(3);
  await closeSheet();
  await pause(0.8);

  // ---------------------------------------------------------------------------------------------
  section("Adding expenses the fast way", "Add expenses the fast way", "Say it out loud, or split a bill by item", "Tap + Expense, then Say it. \"Nobody wants to type on a trip. I just say it:\" \"Karan paid 450 for chai and samosa, split with Riya.\" \"It fills the amount, payer and split by itself. It even understands Hinglish.\" Then split by item: \"For restaurant bills, split by item: everyone pays for what they ordered, and the tax is shared fairly, exact to the paisa.\"");
  await cap("voice1");
  await top();
  await pause(0.6);
  await p.getByRole("button", { name: "Expense", exact: true }).click();
  await dialog.waitFor();
  await pause(1.2);
  await dialog.getByRole("button", { name: "Say it", exact: true }).click();
  await pause(1);
  await typeSlow("Say or type the expense", "Karan paid 450 for chai and samosa, split with Riya", 55);
  await pause(0.8);
  await dialog.getByRole("button", { name: "Fill in", exact: true }).click();
  await cap("voice2");

  await pause(3);
  await dialog.getByRole("region", { name: "Who pays what" }).evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await pause(5);
  await closeSheet(); // shown, not saved, so the demo's numbers stay those of the PS sample
  await pause(1);

  await p.getByRole("button", { name: "Expense", exact: true }).click();
  await dialog.waitFor();
  await pause(0.8);
  await cap("item1");
  await typeSlow("Amount", "1760", 120);
  await typeSlow("Title", "Lunch at LMB", 60);
  await pause(0.5);
  await dialog.getByRole("button", { name: "By item", exact: true }).click();
  await pause(1);
  await typeSlow("Item 1 name", "Paneer thali", 50);
  await typeSlow("Item 1 price", "1200", 100);
  await dialog.getByRole("button", { name: "Add item" }).click();
  await typeSlow("Item 2 name", "Beer", 70);
  await typeSlow("Item 2 price", "400", 100);
  await pause(0.6);
  const beer = dialog.getByRole("group", { name: "Who had item 2" });
  for (const who of ["Riya", "Neha"]) {
    const b = beer.getByRole("button", { name: who, exact: true });
    if (await b.count()) {
      await b.click();
      await pause(0.6);
    }
  }
  await pause(1.5);
  await cap("item2");
  await dialog.getByRole("region", { name: "Who pays what" }).evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await pause(6);
  await closeSheet();
  await pause(1);

  // ---------------------------------------------------------------------------------------------
  section("The late joiner", "Late joiners pay fairly", "Neha joined on Day 4: never charged for what came before", "Open People, then Expenses. \"Neha joined on Day 4. The app records when she joined, so she is never charged for dinners before that.\" Switch to Neha, Why this balance?: \"And she can see exactly why she owes what she owes. No arguments.\"");
  await cap("late1");
  await tab("People");
  await pause(3.5);
  await tab("Expenses");
  await pause(0.8);
  await cap("late2");
  await center(/Neha not charged/);
  await pause(3);
  await actAs("Neha");
  await tab("People");
  await pause(1);
  await p.locator("main button", { hasText: "Neha" }).filter({ hasText: /owes|gets back|settled/ }).first().click();
  await pause(1.2);
  const why = dialog.getByText(/Why this balance\?/);
  await why.scrollIntoViewIfNeeded();
  await cap("late3");
  await why.click();
  await pause(6.5);
  await closeSheet();
  await pause(0.6);

  // ---------------------------------------------------------------------------------------------
  section("Settle up", "Settle up in one tap", "Fewest payments, UPI link and QR, a recap card to share", "Back to Aman, Balances, Close the trip. \"When the trip ends, TripSplit works out the fewest payments possible: three payments instead of seven.\" Neha taps Pay: UPI link and QR, Paid by UPI. \"One tap opens UPI, and her balance goes to zero on every phone, live.\" Then the trip recap: \"And everyone gets a trip recap card to share.\"");
  await cap("settle1");
  await actAs("Aman");
  await tab("Balances");
  await pause(1.2);
  await p.getByRole("button", { name: /Close the trip/ }).scrollIntoViewIfNeeded();
  await pause(0.8);
  await p.getByRole("button", { name: /Close the trip/ }).click();
  await pause(1.5);
  await dialog.getByRole("button", { name: "Close & show final settlement" }).click();
  await dialog.waitFor({ state: "detached" });
  await top();
  await pause(1.5);
  await cap("settle2");
  await center(/payments? settles? everything/i).catch(() => {});
  await pause(5);
  await actAs("Neha");
  await pause(1);
  await p.locator("main li").getByRole("button", { name: "Pay", exact: true }).first().scrollIntoViewIfNeeded();
  await p.locator("main li").getByRole("button", { name: "Pay", exact: true }).first().click();
  await cap("settle3");

  await pause(2.5);
  await dialog.getByRole("button", { name: /QR to scan/ }).click();
  await pause(1);
  await dialog.locator("img").first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })).catch(() => {});
  await pause(3.5);
  await dialog.getByRole("button", { name: "Paid by UPI" }).scrollIntoViewIfNeeded();
  await dialog.getByRole("button", { name: "Paid by UPI" }).click();
  await dialog.waitFor({ state: "detached" });
  await cap("settle4");
  await top();
  await pause(3.5);
  await p.getByRole("button", { name: /Share the trip recap/ }).scrollIntoViewIfNeeded();
  await pause(0.6);
  await cap("settle5");
  await p.getByRole("button", { name: /Share the trip recap/ }).click();
  await p.getByRole("img", { name: /Recap of/ }).waitFor();
  await pause(4.5);
  await dialog.locator("div.overflow-y-auto").first().evaluate((el) => el.scrollTo({ top: 600, behavior: "smooth" })).catch(() => {});
  await pause(3);
  await closeSheet();

  // ---------------------------------------------------------------------------------------------
  section("Close", "Plan. Spend. Settle.", "The full analysis on every phone, and the route on a map", "\"It works offline, syncs live across phones, and I stress-tested it with 600 expenses, 30 people and 30 phones editing at once. That's TripSplit: plan together, spend freely, settle in one tap. The link is in the description.\"");
  await cap("close1");
  await actAs("Aman");
  await tab("Balances");
  await pause(1);
  await center("Paid vs. consumed");
  await pause(3);
  await center("By category");
  await pause(3);
  await center("Day by day");
  await pause(3);
  await top();
  await pause(1.5);
  await cap("close2");
  await tab("Route");
  await pause(6.5);
  await voiceFree();
  await pause(1.5);
  const end = now();

  const video = p.video();
  await ctx.close();
  await browser.close();
  const raw = path.join(OUT, "raw.webm");
  renameSync((await video!.path()) || path.join(OUT, readdirSync(OUT).find((f) => f.endsWith(".webm"))!), raw);

  // ---- Compose: the phone on the right of a 1920 × 1080 frame, the section's caption on the left. ----
  const skip = (t0 - videoStart) / 1000; // the home page loading before the first section
  const font = "C\\:/Windows/Fonts/segoeuib.ttf";
  const fontR = "C\\:/Windows/Fonts/segoeui.ttf";
  const filters: string[] = [];
  const textFile = (name: string, text: string) => {
    const file = path.join(OUT, name);
    writeFileSync(file, text, "utf8");
    return file.replace(/\\/g, "/").replace(":", "\\:");
  };
  sections.forEach((s, i) => {
    const next = sections[i + 1]?.t ?? end;
    const on = `enable='between(t,${s.t.toFixed(2)},${next.toFixed(2)})'`;
    filters.push(`drawtext=fontfile='${font}':textfile='${textFile(`cap${i}.txt`, s.caption)}':fontcolor=white:fontsize=64:x=140:y=450:${on}`);
    filters.push(`drawtext=fontfile='${fontR}':textfile='${textFile(`sub${i}.txt`, s.sub)}':fontcolor=0xc7d2fe:fontsize=30:x=140:y=545:${on}`);
  });
  if (CAPTIONS) {
    caps.forEach((c, i) => {
      const next = caps[i + 1]?.t ?? end;
      filters.push(
        `drawtext=fontfile='${fontR}':textfile='${textFile(`line${i}.txt`, wrap(c.text, 44))}':fontcolor=white:fontsize=38:line_spacing=12:x=140:y=650:box=1:boxcolor=0x000000@0.3:boxborderw=24:enable='between(t,${c.t.toFixed(2)},${next.toFixed(2)})'`,
      );
    });
  }
  filters.push(`drawtext=fontfile='${font}':text='TripSplit':fontcolor=0xf7861b:fontsize=46:x=140:y=370`);
  filters.push(`drawtext=fontfile='${fontR}':text='tripsplit-gilt.vercel.app':fontcolor=0x9ca3af:fontsize=30:x=140:y=960`);
  const phoneH = 1000;
  const phoneW = Math.round((W / H) * phoneH);
  const graph = [
    `[0:v]trim=start=${skip.toFixed(3)},setpts=PTS-STARTPTS,scale=${phoneW}:${phoneH}:flags=lanczos[ph]`,
    `color=c=0x1e1b4b:s=1920x1080:r=30[bg]`,
    `[bg][ph]overlay=x=W-w-260:y=(H-h)/2:shortest=1,${filters.join(",")},format=yuv420p[v]`,
  ].join(";");
  const mp4 = path.join(OUT, `${NAME}.mp4`);
  const inputs = ["-i", raw];
  let audio: string[] = ["-an"];
  let fullGraph = graph;
  if (VOICE) {
    caps.forEach((c) => inputs.push("-i", path.join(VOICE_DIR, clips[c.key].file)));
    const parts = caps.map((c, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(c.t * 1000)}:all=1[a${i}]`);
    fullGraph += `;${parts.join(";")};${caps.map((_, i) => `[a${i}]`).join("")}amix=inputs=${caps.length}:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`;
    audio = ["-map", "[aout]", "-c:a", "aac", "-b:a", "160k"];
  }
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", ...inputs, "-filter_complex", fullGraph, "-map", "[v]", ...audio, "-t", end.toFixed(2), "-r", "30", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-movflags", "+faststart", mp4], {
    stdio: "inherit",
  });

  const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const srtTime = (t: number) => {
    const ms = Math.round(t * 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  if (CAPTIONS) {
    writeFileSync(
      path.join(OUT, `${NAME}.srt`),
      caps.map((c, i) => `${i + 1}\n${srtTime(c.t)} --> ${srtTime(caps[i + 1]?.t ?? end)}\n${wrap(c.text, 44)}\n`).join("\n"),
      "utf8",
    );
  }
  writeFileSync(
    path.join(OUT, `${NAME}-cues.md`),
    `# TripSplit demo v2: voiceover cues\n\nScreen only, no audio, ${mmss(end)} long. Each section starts at the time shown; the screen pauses on the key moments so the lines fit.\n\n` +
      sections.map((s, i) => `## ${mmss(s.t)} to ${mmss(sections[i + 1]?.t ?? end)} · ${s.title}\n\n${s.lines}\n`).join("\n"),
    "utf8",
  );
  console.log(`\n${mp4} (${end.toFixed(1)} s)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
