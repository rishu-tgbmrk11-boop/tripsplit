/**
 * Records the 2-minute demo video from the live site: two phones side by side (Aman, the admin,
 * and a second person) on the Rajasthan demo trip, with captions underneath.
 *
 *   npx tsx scripts/record-demo.ts [url]        (needs Chrome and ffmpeg on this machine)
 *
 * Writes test-results/demo/tripsplit-demo.mp4 (and the raw recordings next to it). Nothing in
 * the demo is saved except the trip close and one payment on a fresh private demo copy.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

const BASE = (process.argv[2] ?? "https://tripsplit-gilt.vercel.app").replace(/\/$/, "");
const OUT = path.resolve("test-results/demo");
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const FFMPEG =
  process.env.FFMPEG_PATH ??
  path.join(process.env.LOCALAPPDATA ?? "", "Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe");
const W = 390;
const H = 844;

const captions: { t: number; text: string }[] = [];
let t0 = 0;
const caption = (text: string) => {
  captions.push({ t: (Date.now() - t0) / 1000, text });
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${text}`);
};
const pause = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

async function phone(browser: Browser, dir: string): Promise<{ ctx: BrowserContext; page: Page; started: number }> {
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    recordVideo: { dir, size: { width: W, height: H } },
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
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  return { ctx, page, started: Date.now() };
}

const tab = (p: Page, label: string) => p.locator("nav button", { hasText: label }).click();
const smoothScroll = (p: Page, y: number) => p.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), y);
async function scrollTo(p: Page, text: string | RegExp) {
  await p.locator("main").getByText(text).first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
}
async function actAs(p: Page, name: string) {
  await p.getByRole("button", { name: "Acting as", exact: true }).click();
  await p.getByRole("dialog").getByRole("button", { name: new RegExp(`^.?.?\\s*${name}`) }).click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
}

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const A = await phone(browser, path.join(OUT, "a"));
  const B = await phone(browser, path.join(OUT, "b"));
  t0 = B.started;
  const a = A.page;
  const b = B.page;

  // Both phones open the home page; Aman opens the demo, the second phone gets the same trip.
  await Promise.all([a.goto(BASE + "/"), b.goto(BASE + "/")]);
  caption("TripSplit: plan a group trip's route together and split its costs fairly. Two phones, one live trip.");
  await pause(3.5);
  caption("Aman opens the Rajasthan demo (PS Section 9): a private copy with four people.");
  await a.getByRole("button", { name: /Open the Rajasthan demo trip/ }).click();
  await a.waitForURL(/\/t\//);
  await a.locator("main").getByText("Jaipur").first().waitFor();
  const url = a.url();
  const sessions = await a.evaluate(() => window.localStorage.getItem("tripsplit:sessions:v1"));
  await b.evaluate((s) => window.localStorage.setItem("tripsplit:sessions:v1", s ?? "{}"), sessions);
  await b.goto(url);
  await b.locator("main").getByText("Jaipur").first().waitFor();
  await actAs(b, "Riya");
  caption("Left: Aman (trip admin). Right: Riya, on her own phone.");
  await pause(3);

  caption("Multi-stop route: Delhi → Jaipur → Ajmer → Pushkar → Udaipur, a travel mode for every journey, real road distances.");
  await pause(1.5);
  await scrollTo(a, "Ajmer");
  await pause(3);
  await scrollTo(b, "Pushkar");
  await pause(2);

  caption("Aman changes Pushkar → Udaipur from bus to train. Riya's phone updates within half a second.");
  await a.getByRole("button", { name: "Travel mode from Pushkar to Udaipur" }).scrollIntoViewIfNeeded();
  await b.getByRole("button", { name: "Travel mode from Pushkar to Udaipur" }).evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await pause(1.5);
  await a.getByRole("button", { name: "Travel mode from Pushkar to Udaipur" }).click();
  await pause(1.5);
  await a.getByRole("dialog").getByRole("button", { name: /^Train/ }).click();
  await a.getByRole("dialog").waitFor({ state: "detached" });
  await pause(4);

  caption("Neha joined on Day 4. The Day 2 dinner doesn't charge her; the Day 4 scooters are split 4 ways.");
  await Promise.all([tab(a, "Expenses"), tab(b, "Expenses")]);
  await pause(1);
  await scrollTo(a, /Neha not charged/);
  await scrollTo(b, /Scooter/);
  await pause(5);

  caption("Adding an expense from before Neha joined: the preview shows she isn't charged, and why.");
  await smoothScroll(a, 0);
  await pause(0.8);
  await a.getByRole("button", { name: "Expense", exact: true }).click();
  const d = a.getByRole("dialog");
  await d.getByLabel("Amount", { exact: true }).pressSequentially("1800", { delay: 120 });
  await d.getByLabel("Title", { exact: true }).pressSequentially("Amber Fort tickets", { delay: 50 });
  // Day 2 of the trip at 11:00, typed into the "When" field (the demo trip's dates move with today).
  const when = d.getByLabel("When", { exact: true });
  const start = await a.evaluate(async (u) => {
    const id = new URL(u).pathname.split("/")[2];
    const s = JSON.parse(window.localStorage.getItem("tripsplit:sessions:v1") ?? "{}")[id];
    const res = await fetch(`/api/trips/${id}`, { headers: { authorization: `Bearer ${s.tokens[s.memberId]}` } });
    return ((await res.json()) as { trip: { startDate: string } }).trip.startDate;
  }, url);
  const dt = new Date(`${start}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  await when.fill(`${dt.toISOString().slice(0, 10)}T11:00`);
  await d.getByRole("region", { name: "Who pays what" }).evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await pause(5.5);

  caption("Paid abroad? Pick the currency: today's rate is suggested, the payer confirms it, everyone splits rupees.");
  await d.evaluate((el) => el.scrollTo({ top: 0, behavior: "smooth" }));
  await d.getByLabel("Amount", { exact: true }).evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await pause(1);
  await d.getByLabel("Currency", { exact: true }).selectOption("USD");
  await d.getByLabel("Amount", { exact: true }).fill("");
  await d.getByLabel("Amount", { exact: true }).pressSequentially("45", { delay: 150 });
  await pause(5);
  await a.keyboard.press("Escape");
  await d.waitFor({ state: "detached" }).catch(() => {});
  if (await d.count()) await d.getByRole("button", { name: "Close", exact: true }).click();
  await pause(0.5);

  caption("On Neha's phone: she owes only her ₹300 share, and \"Why this balance?\" lists every expense she was or wasn't charged for.");
  await actAs(b, "Neha");
  await tab(b, "People");
  await pause(1);
  await b.locator("main button", { hasText: "Neha" }).filter({ hasText: /owes|gets back|settled/ }).first().click();
  await pause(1);
  const why = b.getByRole("dialog").getByText(/Why this balance\?/);
  await why.scrollIntoViewIfNeeded();
  await why.click();
  await pause(5.5);
  await b.keyboard.press("Escape");
  await b.getByRole("dialog").waitFor({ state: "detached" }).catch(() => {});

  caption("Aman closes the trip. The final settlement reaches every phone at once: 3 payments, the fewest possible.");
  await Promise.all([tab(a, "Balances"), tab(b, "Balances")]);
  await pause(1);
  await a.getByRole("button", { name: /Close the trip/ }).scrollIntoViewIfNeeded();
  await pause(1);
  await a.getByRole("button", { name: /Close the trip/ }).click();
  await pause(1.5);
  await a.getByRole("dialog").getByRole("button", { name: "Close & show final settlement" }).click();
  await a.getByRole("dialog").waitFor({ state: "detached" });
  await smoothScroll(a, 0);
  await smoothScroll(b, 0);
  await pause(5);

  caption("Full analysis: total ₹12,600, paid vs. consumed, spend by category and by day.");
  await scrollTo(a, "Paid vs. consumed");
  await pause(3);
  await scrollTo(a, "Day by day");
  await pause(3);

  caption("Only the payer or the receiver can record a payment. Neha pays Aman by UPI; Aman's phone shows it live.");
  await smoothScroll(a, 0);
  await b.locator("main li").getByRole("button", { name: "Pay", exact: true }).click();
  await pause(3.5);
  await b.getByRole("dialog").getByRole("button", { name: "Paid by UPI" }).click();
  await b.getByRole("dialog").waitFor({ state: "detached" });
  await pause(4.5);

  caption("Also: bill scanning, offline use, CSV export, WhatsApp reminders. Live at tripsplit-gilt.vercel.app");
  await pause(5);
  const end = (Date.now() - t0) / 1000;

  await A.ctx.close();
  await B.ctx.close();
  await browser.close();

  // ---- Compose: align the two recordings, put them side by side, captions underneath. ----
  const vid = (dir: string) => path.join(OUT, dir, readdirSync(path.join(OUT, dir)).find((f) => f.endsWith(".webm"))!);
  const va = path.join(OUT, "aman.webm");
  const vb = path.join(OUT, "second.webm");
  renameSync(vid("a"), va);
  renameSync(vid("b"), vb);
  const offA = (B.started - A.started) / 1000;
  const font = "C\\:/Windows/Fonts/segoeui.ttf";
  const filters: string[] = [];
  captions.forEach((c, i) => {
    const next = captions[i + 1]?.t ?? end;
    const file = path.join(OUT, `cap${i}.txt`);
    // Wrap at ~78 characters onto two lines.
    const words = c.text.split(" ");
    const lines = [""];
    for (const w of words) {
      if ((lines[lines.length - 1] + " " + w).trim().length > 78) lines.push(w);
      else lines[lines.length - 1] = (lines[lines.length - 1] + " " + w).trim();
    }
    writeFileSync(file, lines.join("\n"), "utf8");
    const f = file.replace(/\\/g, "/").replace(":", "\\:");
    filters.push(
      `drawtext=fontfile='${font}':textfile='${f}':fontcolor=white:fontsize=40:line_spacing=10:x=(w-text_w)/2:y=${H * 2}+(220-text_h)/2:enable='between(t,${c.t.toFixed(2)},${next.toFixed(2)})'`,
    );
  });
  const graph = [
    `[0:v]trim=start=${offA.toFixed(3)},setpts=PTS-STARTPTS,scale=${W * 2}:${H * 2}[a]`,
    `[1:v]setpts=PTS-STARTPTS,scale=${W * 2}:${H * 2}[b]`,
    `[a][b]hstack=inputs=2,pad=iw:ih+220:0:0:color=0x1e1b4b,${filters.join(",")},scale=-2:1080,format=yuv420p[v]`,
  ].join(";");
  const mp4 = path.join(OUT, "tripsplit-demo.mp4");
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", va, "-i", vb, "-filter_complex", graph, "-map", "[v]", "-t", end.toFixed(2), "-r", "30", "-c:v", "libx264", "-crf", "26", "-preset", "medium", "-movflags", "+faststart", mp4], {
    stdio: "inherit",
  });
  console.log(`\n${mp4} (${end.toFixed(1)} s, ${captions.length} captions)${existsSync(mp4) ? "" : " MISSING"}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
