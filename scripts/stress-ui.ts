/* eslint-disable @typescript-eslint/no-explicit-any -- test script */
/**
 * How the screens hold up on a mid-range phone: CPU slowed 4× (Chrome DevTools throttling) and,
 * optionally, a slow 4G network. Builds a very big trip (30 people, 40 stops, 600 expenses,
 * 100 payments) through the API, then times opening it, switching tabs, opening the expense
 * form, typing, and scrolling, and counts "long tasks" (main thread blocked > 50 ms = lag).
 *
 *   npx tsx scripts/stress-ui.ts http://localhost:3100 [--slow-net]
 *
 * Creates data: run it against a local or test database, not production.
 */
import { createRequire } from "node:module";
import { addDays, utcToDate, wallToUtcIso } from "../src/lib/time";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core") as typeof import("playwright-core");
const BASE = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const SLOW_NET = process.argv.includes("--slow-net");
const SIZE = Number(process.env.SIZE ?? 600);
const TZ = "Asia/Kolkata";
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
let n = 0;
const rid = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function call(path: string, body?: unknown, token?: string): Promise<any> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function bigTrip(size: number) {
  const today = utcToDate(new Date(), TZ);
  const start = addDays(today, -3);
  const r = await call("/api/trips", {
    name: `UI stress ${size}`,
    origin: { name: "Delhi", lat: 28.61, lon: 77.21 },
    destination: { name: "Udaipur", lat: 24.58, lon: 73.71 },
    startDate: start,
    endDate: addDays(today, 2),
    yourName: "Aman",
    mode: "train",
  });
  const { tripId, token, memberId } = r.data;
  const people = size >= 100 ? 29 : 3;
  await Promise.all(Array.from({ length: people }, (_, i) => call(`/api/trips/${tripId}/ops`, { op: "member.add", name: `Friend ${i + 1}` }, token)));
  let s = (await call(`/api/trips/${tripId}`, undefined, token)).data;
  const ids: string[] = s.members.map((m: any) => m.id);
  const stops = size >= 100 ? 38 : 3;
  for (let i = 0; i < stops; i++) {
    const after = s.stops[s.stops.length - 2].id;
    s = (await call(`/api/trips/${tripId}/ops`, { op: "stop.add", id: rid("s"), place: { name: `Town ${i + 1}`, lat: 28 - i * 0.1, lon: 77 - i * 0.08 }, afterStopId: after }, token)).data.snapshot;
  }
  for (let b = 0; b < size / 25; b++) {
    await Promise.all(
      Array.from({ length: 25 }, (_, j) => {
        const k = b * 25 + j;
        const day = (k % 6) + 1;
        return call(
          `/api/trips/${tripId}/ops`,
          {
            op: "expense.add",
            id: rid("e"),
            title: `${["Dinner", "Cab", "Hotel", "Tickets", "Chai", "Shopping"][k % 6]} ${k}`,
            amount: 5000 + ((k * 7919) % 300000),
            category: ["food", "transport", "stay", "activities", "food", "shopping"][k % 6],
            occurredAt: wallToUtcIso(`${addDays(start, day - 1)}T${String(8 + (k % 12)).padStart(2, "0")}:00`, TZ),
            paidBy: ids[k % ids.length],
            splitType: "equal",
            participantMode: k % 3 ? "all" : "some",
            participants: k % 3 ? [] : [ids[k % ids.length], ids[(k + 1) % ids.length]],
            stopId: s.stops[k % s.stops.length].id,
          },
          token,
        );
      }),
    );
  }
  for (let k = 0; k < Math.min(100, size / 6); k++) {
    await call(`/api/trips/${tripId}/ops`, { op: "transfer.add", id: rid("t"), fromId: ids[1 + (k % (ids.length - 1))], toId: memberId, amount: 1000 + k, method: "upi" }, token);
  }
  return { tripId, token, memberId };
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME });
  const rows: string[] = [];
  for (const size of [40, SIZE]) {
    const trip = await bigTrip(size);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "en-IN", timezoneId: TZ });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    if (SLOW_NET) {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    }
    await page.addInitScript(() => {
      (window as any).__long = [] as number[];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) (window as any).__long.push(e.duration);
      }).observe({ type: "longtask", buffered: true });
    });
    await page.goto(BASE + "/");
    await page.evaluate((t) => {
      localStorage.setItem("tripsplit:sessions:v1", JSON.stringify({ [t.tripId]: { tripId: t.tripId, memberId: t.memberId, tokens: { [t.memberId]: t.token }, savedAt: Date.now() } }));
    }, trip);
    const lag = async () => page.evaluate(() => {
      const l = (window as any).__long as number[];
      const out = { count: l.length, worst: Math.round(Math.max(0, ...l)), total: Math.round(l.reduce((a, b) => a + b, 0)) };
      l.length = 0;
      return out;
    });
    const timed = async (label: string, fn: () => Promise<unknown>) => {
      await lag();
      const t0 = Date.now();
      try {
        await fn();
      } catch (e) {
        const shot = `stress-ui-fail-${size}.png`;
        await page.screenshot({ path: shot }).catch(() => {});
        console.error(`${size} exp | ${label}: failed (screenshot ${shot})`);
        throw e;
      }
      const ms = Date.now() - t0;
      await page.waitForTimeout(300);
      const l = await lag();
      rows.push(`${String(size).padStart(4)} exp | ${label.padEnd(34)} | ${String(ms).padStart(5)} ms | long tasks ${l.count}, worst ${l.worst} ms, blocked ${l.total} ms`);
    };
    const tab = (name: string) => page.locator("nav button", { hasText: name }).click();
    await timed("open the trip", async () => {
      await page.goto(`${BASE}/t/${trip.tripId}`);
      await page.locator("main").getByText("Town 1").first().waitFor({ timeout: 60000 });
    });
    await timed("Expenses tab", async () => {
      await tab("Expenses");
      await page.locator("main").getByText(/Dinner|Cab|Hotel|Shopping/).first().waitFor();
    });
    await timed("scroll the expense list", async () => {
      for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 2000);
    });
    await timed("People tab", async () => {
      await tab("People");
      await page.locator("main").getByText("Friend 1", { exact: true }).first().waitFor();
    });
    await timed("Balances tab (analysis + charts)", async () => {
      await tab("Balances");
      await page.locator("main").getByText(/Settle up|Final settlement/).first().waitFor();
    });
    await timed("Route tab (map)", async () => {
      await tab("Route");
      await page.locator(".leaflet-container").first().waitFor();
    });
    await timed("open Add expense", async () => {
      await page.getByRole("button", { name: "Expense", exact: true }).click();
      await page.getByLabel("Amount", { exact: true }).waitFor();
    });
    await timed("type 8 characters in Amount", async () => {
      await page.getByLabel("Amount", { exact: true }).pressSequentially("12345.50", { delay: 60 });
    });
    await timed("type a 20-letter title", async () => {
      await page.getByLabel("Title", { exact: true }).pressSequentially("Dinner at the palace", { delay: 60 });
    });
    await timed("save it", async () => {
      await page.getByRole("button", { name: /^Add ₹/ }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
    });
    await ctx.close();
  }
  await browser.close();
  console.log(`CPU 4× slower${SLOW_NET ? ", slow 4G" : ""} · ${BASE}\n` + rows.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
