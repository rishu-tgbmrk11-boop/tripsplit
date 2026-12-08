/* eslint-disable @typescript-eslint/no-explicit-any -- test script */
/**
 * Worst cases for the screens, in a real browser on a small phone:
 *  - the smallest common screen (320 px wide) with the longest names the app allows, 30 people,
 *    40 stops and ₹1 crore amounts: nothing may spill off the side of any tab or sheet;
 *  - every button that opens a sheet is tapped (on every tab), with no errors in the page;
 *  - HTML and script typed into a title must show as text and never run;
 *  - a double tap on Save, a reply lost after the server saved it, a save that hangs, a slow
 *    3G network, and a long time offline: each expense is saved exactly once.
 *
 *   npx tsx scripts/stress-screens.ts http://localhost:3100
 *
 * Creates data: run it against a local or test database, not production. Screenshots go to
 * test-results/stress-screens/.
 */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { addDays, utcToDate, wallToUtcIso } from "../src/lib/time";

const BASE = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = path.join(process.cwd(), "test-results", "stress-screens");
const TZ = "Asia/Kolkata";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let n = 0;
const rid = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function call(p: string, body?: unknown, token?: string): Promise<any> {
  const res = await fetch(BASE + p, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const results: { name: string; ok: boolean; detail: string }[] = [];
let onFail: () => Promise<void> = async () => {};
/** ONLY=word|word runs just the checks whose name contains one of the words. */
const ONLY = process.env.ONLY?.toLowerCase();
async function check(name: string, fn: () => Promise<string>) {
  if (ONLY && !ONLY.split("|").some((w) => name.toLowerCase().includes(w))) return;
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}\n      ${detail}`);
  } catch (e) {
    const detail = (e as Error).message.split("\n").slice(0, 3).join(" | ");
    results.push({ name, ok: false, detail });
    console.log(`FAIL  ${name}\n      ${detail}`);
    await onFail().catch(() => {});
  }
}
function assert(c: unknown, msg: string): asserts c {
  if (!c) throw new Error(msg);
}

// The longest values the app accepts.
const pad = (s: string, len: number) => (s + " " + "x".repeat(len)).slice(0, len);
const TRIP_NAME = pad("Mega Rajasthan and Gujarat road trip with thirty friends", 60);
const NAMES = [
  pad("Aman Venkataraman Subramaniam Iyer", 40),
  pad("राजेश कुमार शर्मा वर्मा अग्रवाल", 40),
  pad("Priyadarshini 🌸 Chakraborty-Bandyopadhyay", 40),
  ...Array.from({ length: 27 }, (_, i) => pad(`Friend number ${i + 1} with a very long surname`, 40)),
];
const XSS_IMG = `<img src=x onerror="window.__xss=1">`;
const XSS_SCRIPT = `<script>window.__xss=2</script> dinner`;

async function buildTrip() {
  const today = utcToDate(new Date(), TZ);
  const start = addDays(today, -3);
  const r = await call("/api/trips", {
    name: TRIP_NAME,
    origin: { name: pad("Chhatrapati Shivaji Maharaj International Airport Mumbai", 80), lat: 19.09, lon: 72.87 },
    destination: { name: pad("Jaisalmer Fort and the Sam Sand Dunes desert camp", 80), lat: 26.91, lon: 70.91 },
    startDate: start,
    endDate: addDays(today, 2),
    yourName: NAMES[0],
    mode: "car",
  });
  assert(r.status === 200 || r.status === 201, `create trip ${r.status}`);
  const { tripId, token, memberId } = r.data;
  for (const nm of NAMES.slice(1)) await call(`/api/trips/${tripId}/ops`, { op: "member.add", name: nm }, token);
  let s = (await call(`/api/trips/${tripId}`, undefined, token)).data;
  const ids: string[] = s.members.map((m: any) => m.id);
  for (let i = 0; i < 38; i++) {
    const after = s.stops[s.stops.length - 2].id;
    s = (await call(`/api/trips/${tripId}/ops`, { op: "stop.add", id: rid("s"), place: { name: pad(`Stop ${i + 1} Maharana Pratap Smarak and lake view point`, 80), lat: 26 - i * 0.1, lon: 73 - i * 0.05 }, afterStopId: after }, token)).data.snapshot;
  }
  const titles = [XSS_IMG, XSS_SCRIPT, ...Array.from({ length: 58 }, (_, k) => pad(`Expense ${k} dinner at the rooftop restaurant facing the palace`, 80))];
  for (let b = 0; b < titles.length; b += 20) {
    await Promise.all(
      titles.slice(b, b + 20).map((title, j) => {
        const k = b + j;
        return call(
          `/api/trips/${tripId}/ops`,
          {
            op: "expense.add",
            id: rid("e"),
            title,
            amount: k % 10 === 0 ? 1_000_000_000 : 999_999 + k * 7919, // ₹1 crore, and odd amounts
            category: ["food", "transport", "stay", "activities", "shopping", "other"][k % 6],
            occurredAt: wallToUtcIso(`${addDays(start, k % 4)}T${String(8 + (k % 12)).padStart(2, "0")}:00`, TZ),
            paidBy: ids[k % ids.length],
            splitType: k % 7 === 3 ? "shares" : "equal",
            participantMode: k % 3 ? "all" : "some",
            participants: k % 3 ? [] : [ids[k % ids.length], ids[(k + 1) % ids.length], ids[(k + 2) % ids.length]],
            shareWeights: k % 7 === 3 ? Object.fromEntries((k % 3 ? ids : [ids[k % ids.length], ids[(k + 1) % ids.length], ids[(k + 2) % ids.length]]).map((id, i) => [id, (i % 3) + 1])) : null,
            stopId: s.stops[k % s.stops.length].id,
            notes: k % 5 === 0 ? pad("A long note about who ordered what and why the bill was this big ", 500) : null,
          },
          token,
        );
      }),
    );
  }
  for (let k = 0; k < 12; k++) await call(`/api/trips/${tripId}/ops`, { op: "transfer.add", id: rid("t"), fromId: ids[1 + k], toId: memberId, amount: 99_999_99 + k, method: "upi" }, token);
  return { tripId, token, memberId };
}

/** Elements that stick out past the screen's edge (and are not inside something that scrolls or clips). */
async function overflow(page: Page, scope: string) {
  return page.evaluate((scopeSel) => {
    const W = document.documentElement.clientWidth;
    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(`${scopeSel} *`)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || (r.right <= W + 1 && r.left >= -1)) continue;
      let p = el.parentElement;
      let clipped = false;
      while (p && p !== document.body) {
        const cs = getComputedStyle(p);
        if (cs.overflowX !== "visible") {
          const pr = p.getBoundingClientRect();
          if (pr.right <= W + 1 && pr.left >= -1) {
            clipped = true;
            break;
          }
        }
        p = p.parentElement;
      }
      if (!clipped) bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} "${(el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").slice(0, 30)}" right=${Math.round(r.right)}`);
    }
    const page = document.documentElement.scrollWidth - W;
    if (page > 1) {
      // Say what is wider than the screen, even inside something that clips it.
      const wide = [...document.querySelectorAll<HTMLElement>("body *")]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter((x) => x.r.right > W + 1 && x.r.width > 0 && !x.el.closest(".leaflet-container"))
        .sort((a, b) => b.r.right - a.r.right)
        .slice(0, 5)
        .map((x) => `${x.el.tagName.toLowerCase()}.${String(x.el.className).split(" ").slice(0, 4).join(".")} "${(x.el.innerText || "").replace(/\s+/g, " ").slice(0, 24)}" r=${Math.round(x.r.right)}`);
      bad.push(`widest: ${wide.join(" | ")}`);
      // Find the element that makes the page wider: hide children one at a time, go down into
      // the one whose hiding fixes the width.
      let node: Element = document.body;
      const trail: string[] = [];
      for (let depth = 0; depth < 25; depth++) {
        let next: Element | null = null;
        for (const c of [...node.children]) {
          const h = c as HTMLElement;
          const prev = h.style.display;
          h.style.display = "none";
          const fixed = document.documentElement.scrollWidth <= W + 1;
          h.style.display = prev;
          if (fixed) {
            next = c;
            break;
          }
        }
        if (!next) break;
        trail.push(`${next.tagName.toLowerCase()}.${String((next as HTMLElement).className).split(" ").slice(0, 4).join(".")}`);
        node = next;
      }
      bad.push(`culprit: ${trail.slice(-3).join(" > ")} "${((node as HTMLElement).innerText || "").replace(/\s+/g, " ").slice(0, 40)}"`);
    }
    return { page, bad: bad.slice(-2), count: bad.length };
  }, scope);
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME });
  const trip = await buildTrip();
  const errors: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "en-IN", timezoneId: TZ });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  page.on("dialog", (d) => {
    errors.push(`a browser dialog opened: ${d.message()}`);
    void d.dismiss();
  });
  await page.goto(BASE + "/");
  await page.evaluate((t) => {
    localStorage.setItem("tripsplit:sessions:v1", JSON.stringify({ [t.tripId]: { tripId: t.tripId, memberId: t.memberId, tokens: { [t.memberId]: t.token }, savedAt: Date.now() } }));
  }, trip);
  const tripUrl = `${BASE}/t/${trip.tripId}`;
  await page.goto(tripUrl);
  await page.locator("main").getByText(/Stop 1 Maharana/).first().waitFor({ timeout: 60_000 });
  const tab = async (name: string) => {
    await page.locator("nav button", { hasText: name }).click();
    await page.waitForTimeout(700);
  };
  const shot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const dialog = page.getByRole("dialog");
  const expenseCount = async (title: string) => (await call(`/api/trips/${trip.tripId}`, undefined, trip.token)).data.expenses.filter((e: any) => e.title === title).length;

  const TABS = ["Route", "Expenses", "People", "Balances"];
  // After a failed check: close any open sheet and undo network tricks, so the next check starts clean.
  onFail = async () => {
    if (errors.length) console.log(`      page errors so far: ${errors.join(" | ")}`);
    await shot(`FAIL-${results.length}`);
    await page.unroute("**/api/trips/*/ops").catch(() => {});
    await ctx.setOffline(false);
    for (let i = 0; i < 3 && (await dialog.count()); i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
  };
  await check("320 px phone, longest names, 30 people, 40 stops, ₹1 crore amounts: no tab spills off the screen", async () => {
    const out: string[] = [];
    const spills: string[] = [];
    for (const t of TABS) {
      await tab(t);
      for (let y = 0; y < 3; y++) {
        const o = await overflow(page, "body");
        await shot(`320-${t}-${y}`);
        if (o.page > 1 || o.count) spills.push(`${t} tab (scrolled ${y * 1500}px): page ${o.page}px wider; ${o.bad.join(" ; ")}`);
        await page.mouse.wheel(0, 1500);
        await page.waitForTimeout(250);
      }
      out.push(`${t} ok`);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    assert(spills.length === 0, spills.join(" || "));
    return out.join(", ");
  });

  const SKIP = /delete|remove|close the trip|close & |leave|undo|copy|share|download|csv|recap|scan|say it|photo|install|reopen|act as|acting as|all trips|new link|whatsapp|log ?out|rotate|left early|back on the trip|use now|show more/i;
  await check("Every button that opens a sheet, on every tab, at 320 px: the sheet fits and closes, no page errors", async () => {
    const opened: string[] = [];
    const spills: string[] = [];
    for (const t of TABS) {
      await tab(t);
      const seen = new Set<string>();
      for (let i = 0; i < 60 && opened.length < 200; i++) {
        const buttons = page.locator("main button:visible, header button:visible");
        const count = await buttons.count();
        if (i >= count) break;
        const b = buttons.nth(i);
        const name = ((await b.getAttribute("aria-label")) || (await b.innerText().catch(() => ""))).trim().split("\n")[0].slice(0, 40);
        const kind = name.replace(/[\d₹,.]+/g, "#").replace(/\s+/g, " ").slice(0, 14);
        if (!name || SKIP.test(name) || seen.has(kind)) continue;
        seen.add(kind);
        await b.scrollIntoViewIfNeeded().catch(() => {});
        await b.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(450);
        if (await dialog.count()) {
          const o = await overflow(page, "[role=dialog]");
          if (o.count) spills.push(`${t} › "${name}" sheet spills: ${o.bad.join(" ; ")}`);
          await shot(`sheet-${t}-${opened.length}`);
          opened.push(`${t} › ${name}`);
          await page.keyboard.press("Escape");
          await dialog.first().waitFor({ state: "detached", timeout: 3000 }).catch(async () => {
            await page.getByRole("button", { name: "Close" }).first().click().catch(() => {});
          });
        }
        if (!page.url().startsWith(tripUrl)) {
          await page.goto(tripUrl);
          await page.locator("main").first().waitFor();
          await tab(t);
        }
      }
      const o = await overflow(page, "body");
      if (o.page > 1) spills.push(`${t} tab spills after tapping around: ${o.bad.join(" ; ")}`);
    }
    assert(spills.length === 0, spills.join(" || "));
    assert(errors.length === 0, `page errors: ${errors.join(" | ")}`);
    return `${opened.length} sheets opened and closed: ${opened.slice(0, 12).join(", ")}${opened.length > 12 ? ", …" : ""}`;
  });

  await check("HTML and script typed into a title show as text and never run", async () => {
    await tab("Expenses");
    await page.getByLabel("Search expenses").fill("window.__xss");
    await page.getByText(XSS_SCRIPT).first().waitFor({ timeout: 5000 });
    await page.getByText(XSS_IMG).first().waitFor({ timeout: 5000 });
    const ran = await page.evaluate(() => (window as any).__xss);
    assert(ran === undefined, `script ran (window.__xss = ${ran})`);
    const imgs = await page.locator("main img[src='x']").count();
    assert(imgs === 0, "an <img> tag was created from the title");
    await page.getByLabel("Search expenses").fill("");
    return "both titles shown literally in the list; nothing ran";
  });

  const addExpense = async (title: string, amount: string) => {
    await tab("Expenses");
    await page.getByRole("button", { name: "Expense", exact: true }).click();
    await page.getByLabel("Amount", { exact: true }).fill(amount);
    await page.getByLabel("Title", { exact: true }).fill(title);
    return page.getByRole("button", { name: /^Add ₹/ });
  };

  await check("Double tap on Save: the expense is saved once", async () => {
    await tab("Expenses");
    const save = await addExpense("Double tap test", "123");
    await save.dblclick(); // the second tap lands on whatever is under the closed form
    await page.waitForTimeout(2500);
    if (await dialog.count()) await page.keyboard.press("Escape");
    await tab("Expenses");
    const c = await expenseCount("Double tap test");
    assert(c === 1, `saved ${c} times`);
    const rows = await page.locator("main").getByText("Double tap test", { exact: true }).count();
    assert(rows === 1, `${rows} rows on the screen`);
    return "1 copy on the server, 1 row on the screen";
  });

  await check("Save shows the expense at once (no waiting for the network), then confirms", async () => {
    await page.route("**/api/trips/*/ops", async (route) => {
      await new Promise((r) => setTimeout(r, 1500)); // a slow network: 1.5 s round trip
      await route.continue();
    });
    const save = await addExpense("Instant save test", "250");
    const t0 = Date.now();
    await save.click();
    await page.locator("main").getByText("Instant save test", { exact: true }).waitFor({ timeout: 5000 });
    const shown = Date.now() - t0;
    await page.locator("main").getByText("Saving…").first().waitFor({ state: "detached", timeout: 10_000 });
    const synced = Date.now() - t0;
    await page.unroute("**/api/trips/*/ops");
    assert(shown < 800, `took ${shown} ms to show`);
    assert((await expenseCount("Instant save test")) === 1, "not saved once");
    return `shown in ${shown} ms with a 1.5 s network; confirmed by the server after ${synced} ms`;
  });

  await check("The reply is lost after the server saved it: the phone sends it again and it is saved once", async () => {
    let dropped = 0;
    await page.route("**/api/trips/*/ops", async (route) => {
      const body = route.request().postData() ?? "";
      if (!dropped && body.includes("Lost reply test")) {
        dropped++;
        await route.fetch(); // the server gets it and saves it...
        await route.abort("connectionreset"); // ...but the answer never reaches the phone
        return;
      }
      await route.continue();
    });
    const save = await addExpense("Lost reply test", "321");
    await save.click();
    await page.locator("main").getByText("Lost reply test", { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForFunction(() => !document.body.innerText.includes("Saved on this phone, syncs when online") && !document.body.innerText.includes("Saving…"), undefined, { timeout: 20_000 });
    await page.unroute("**/api/trips/*/ops");
    const c = await expenseCount("Lost reply test");
    assert(c === 1, `saved ${c} times`);
    const rows = await page.locator("main").getByText("Lost reply test", { exact: true }).count();
    assert(rows === 1, `${rows} rows on the screen`);
    return "reply dropped once; resent automatically; 1 copy on the server and 1 row";
  });

  await check("A save that hangs (the server never answers): the phone gives up after 15 s, keeps it, and sends it later", async () => {
    let hung = 0;
    await page.route("**/api/trips/*/ops", async (route) => {
      const body = route.request().postData() ?? "";
      if (!hung && body.includes("Hanging save test")) {
        hung++;
        await new Promise((r) => setTimeout(r, 25_000));
        await route.abort("timedout").catch(() => {});
        return;
      }
      await route.continue();
    });
    const save = await addExpense("Hanging save test", "77");
    const t0 = Date.now();
    await save.click();
    await page.locator("main").getByText("Hanging save test", { exact: true }).waitFor({ timeout: 5000 });
    const closedIn = Date.now() - t0;
    // The row's label changes from "Saving…" to "Saved on this phone…" when the phone gives up.
    await page.locator("main").getByText("Saved on this phone, syncs when online").first().waitFor({ timeout: 25_000 });
    const gaveUp = Date.now() - t0;
    assert(gaveUp > 14_000, `gave up after only ${gaveUp} ms`);
    await page.waitForFunction(() => !document.body.innerText.includes("Saved on this phone, syncs when online") && !document.body.innerText.includes("Saving…"), undefined, { timeout: 20_000 });
    await page.unroute("**/api/trips/*/ops");
    const c = await expenseCount("Hanging save test");
    assert(c === 1, `saved ${c} times`);
    return `form closed in ${closedIn} ms; gave up waiting after ${(gaveUp / 1000).toFixed(1)} s; sent again and saved once`;
  });

  await check("Offline for a while: 3 expenses made offline survive a reload and each syncs once when the network is back", async () => {
    await ctx.setOffline(true);
    for (const [i, title] of ["Offline chai", "Offline cab", "Offline tickets"].entries()) {
      const save = await addExpense(title, String(40 + i));
      await save.click();
      await dialog.first().waitFor({ state: "detached", timeout: 5000 });
    }
    await page.getByText(/3 changes saved on this phone/).first().waitFor({ timeout: 5000 });
    await shot("offline-queue");
    await page.reload().catch(() => {}); // the app is reopened while still offline
    await page.locator("main").getByText("Offline chai", { exact: true }).waitFor({ timeout: 15_000 });
    await ctx.setOffline(false);
    await page.waitForFunction(() => !document.body.innerText.includes("syncs when online"), undefined, { timeout: 30_000 });
    const counts = await Promise.all(["Offline chai", "Offline cab", "Offline tickets"].map(expenseCount));
    assert(counts.every((c) => c === 1), `server copies: ${counts.join(", ")}`);
    return "kept through a reload while offline; each saved once when back online";
  });

  await check("Slow 3G (400 ms delay, 400 kbit/s): opening the trip and adding an expense stay usable", async () => {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 });
    const t0 = Date.now();
    await page.goto(tripUrl);
    await page.locator("main").getByText(/Stop 1 Maharana/).first().waitFor({ timeout: 60_000 });
    const open = Date.now() - t0;
    await tab("Expenses");
    const save = await addExpense("Slow network test", "99");
    const t1 = Date.now();
    await save.click();
    await page.locator("main").getByText("Slow network test", { exact: true }).waitFor({ timeout: 5000 });
    const shown = Date.now() - t1;
    await page.locator("main").getByText("Saving…").first().waitFor({ state: "detached", timeout: 30_000 });
    const synced = Date.now() - t1;
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    assert((await expenseCount("Slow network test")) === 1, "not saved once");
    return `trip opened in ${(open / 1000).toFixed(1)} s (this phone had it cached); new expense shown in ${shown} ms, on the server after ${(synced / 1000).toFixed(1)} s`;
  });

  await check("Closed trip at 320 px: the final settlement screen fits, no page errors", async () => {
    const r = await call(`/api/trips/${trip.tripId}/ops`, { op: "trip.close" }, trip.token);
    assert(r.status === 200, `close ${r.status}`);
    await page.reload();
    await page.locator("main").first().waitFor();
    await tab("Balances");
    await page.locator("main").getByText(/final settlement/i).first().waitFor({ timeout: 15_000 });
    const o = await overflow(page, "body");
    assert(o.page <= 1 && o.count === 0, `spills: ${o.bad.join(" ; ")}`);
    await shot("320-closed-balances");
    assert(errors.length === 0, `page errors: ${errors.join(" | ")}`);
    return "fits; no errors anywhere in the run";
  });

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed against ${BASE}`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
