/**
 * Browser test of the real UI: four people on four phones (separate browsers, as on separate
 * devices) build the PS Section 9 trip by tapping through the app, and click through every
 * Section 5 edge case. Real-time updates on the other phones are timed.
 *
 *   npx tsx scripts/e2e-ui.ts [baseUrl]          (default http://localhost:3000)
 *
 * Needs Google Chrome (or CHROME_PATH). HEADED=1 shows the browsers. Screenshots go to
 * test-results/e2e-ui/. Creates its own trips, named "E2E …". Reads no secrets.
 */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = path.join(process.cwd(), "test-results", "e2e-ui");
const TZ = "Asia/Kolkata";
const T = 20_000; // generous: the live site is a cold serverless function + a remote database

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ----------------------------------------------------------------------------------------------
// Dates in IST. Today is Day 4 of a 6-day trip, like the PS sample on the day Neha joins.
// ----------------------------------------------------------------------------------------------
const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
function addDays(d: string, n: number) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
const DAY1 = addDays(todayIst, -3);
const DAY2 = addDays(DAY1, 1);
const DAY3 = addDays(DAY1, 2);
const DAY6 = addDays(DAY1, 5);
function wallNowPlus(min: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(Date.now() + min * 60_000))
    .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// ----------------------------------------------------------------------------------------------
// Test harness
// ----------------------------------------------------------------------------------------------
const results: { name: string; ok: boolean; detail: string }[] = [];
const phones: Phone[] = [];
let shotNo = 0;

class Skip extends Error {}

/** ONLY=word runs just the checks whose name contains it (each check builds on the earlier ones). */
const ONLY = process.env.ONLY?.toLowerCase();

async function check(name: string, fn: () => Promise<string>) {
  if (ONLY && !ONLY.split("|").some((w) => name.toLowerCase().includes(w))) return;
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}\n      ${detail}`);
  } catch (e) {
    if (e instanceof Skip) {
      console.log(`SKIP  ${name}\n      ${e.message}`);
      return;
    }
    const detail = (e as Error).message.split("\n").slice(0, 3).join(" | ");
    results.push({ name, ok: false, detail });
    console.log(`FAIL  ${name}\n      ${detail}`);
    for (const p of phones) {
      await p.shot(`FAIL-${p.name}`).catch(() => {});
      // Close any open sheet so the next check starts from a clean screen.
      if (await p.dialog.count().catch(() => 0)) await p.page.keyboard.press("Escape").catch(() => {});
    }
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

/** Wait until `fn` returns something truthy. Returns it and how long it took. */
async function until<R>(what: string, fn: () => Promise<R>, timeout = T): Promise<{ value: R; ms: number }> {
  const t0 = Date.now();
  let last: unknown;
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn();
      if (v) return { value: v, ms: Date.now() - t0 };
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out after ${timeout} ms waiting for ${what}${last ? ` (${(last as Error).message.split("\n")[0]})` : ""}`);
}

class Phone {
  constructor(
    public name: string,
    public page: Page,
  ) {}
  get dialog() {
    return this.page.getByRole("dialog");
  }
  async tab(label: "Route" | "Expenses" | "People" | "Balances") {
    await this.page.locator("nav button", { hasText: label }).click();
  }
  async shot(label: string) {
    shotNo++;
    await this.page.screenshot({ path: path.join(OUT, `${String(shotNo).padStart(2, "0")}-${label}.png`) });
  }
  toast(text: string | RegExp) {
    return this.page.locator("[data-sonner-toast]", { hasText: text });
  }
  /** Text of the main area, for "does this screen show X" checks. */
  async mainText() {
    return (await this.page.locator("main").innerText()).replace(/\s+/g, " ");
  }
  async closeDialog() {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await this.dialog.waitFor({ state: "detached", timeout: T });
  }
  /** Order of stops on the Route tab. */
  async route() {
    return this.page.locator("main [role=button] p.font-semibold").allInnerTexts();
  }
  async legMode(from: string, to: string) {
    return (await this.page.getByRole("button", { name: `Travel mode from ${from} to ${to}` }).innerText()).trim();
  }
  async waitDialogGone() {
    await this.dialog.waitFor({ state: "detached", timeout: T });
  }
}

async function newPhone(browser: Browser, name: string) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: "en-IN",
    timezoneId: TZ,
  });
  // The Next.js dev-mode badge sits over the Route tab on a phone screen; it doesn't exist in production.
  await ctx.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const st = document.createElement("style");
      st.textContent = "nextjs-portal{display:none!important}";
      document.head.appendChild(st);
    });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(T);
  const p = new Phone(name, page);
  phones.push(p);
  return p;
}

/** Type a place; pick the OpenStreetMap suggestion in India if one shows up (it adds the map pin). */
async function place(page: Page, input: Locator, name: string) {
  await input.fill(name);
  const pick = page.locator("ul li button", { hasText: name }).filter({ hasText: /India/ }).first();
  try {
    await pick.waitFor({ state: "visible", timeout: 6000 });
    await pick.click();
  } catch {
    await input.press("Tab"); // suggestions are optional; the stop still works without coordinates
  }
}

/** Fill the Add-expense sheet. Leaves it open so the caller can check the preview. */
async function fillExpense(
  p: Phone,
  e: { amount: string; title: string; category?: string; when?: string; where?: string; paidBy?: string; only?: string[]; fixed?: boolean },
) {
  const d = p.dialog;
  await d.getByLabel("Amount", { exact: true }).fill(e.amount);
  await d.getByLabel("Title", { exact: true }).fill(e.title);
  if (e.category) await d.getByRole("group", { name: "Category" }).getByRole("button", { name: e.category, exact: true }).click();
  if (e.paidBy) await d.getByRole("group", { name: "Paid by" }).getByRole("button", { name: new RegExp(`^${e.paidBy}`) }).click();
  if (e.when) await d.getByLabel("When", { exact: true }).fill(e.when);
  if (e.where) await d.getByLabel("Where", { exact: true }).selectOption({ label: e.where });
  if (e.only) {
    await d.getByRole("switch", { name: "Everyone on the trip at that time" }).click();
    const chips = d.getByRole("group", { name: "Split among" }).getByRole("button");
    for (const chip of await chips.all()) {
      const on = (await chip.getAttribute("aria-pressed")) === "true";
      const want = e.only.includes((await chip.innerText()).trim());
      if (on !== want) await chip.click();
    }
  }
  if (e.fixed) await d.getByRole("switch", { name: "Fixed cost booked in advance" }).click();
}

async function preview(p: Phone) {
  return (await p.dialog.getByRole("region", { name: "Who pays what" }).innerText()).replace(/\s+/g, " ");
}

async function openExpense(p: Phone, title: string) {
  await p.tab("Expenses");
  await p.page.locator("main button", { hasText: title }).first().click();
  await p.dialog.waitFor();
}

async function addStop(p: Phone, after: string, before: string, name: string, extra?: { arrive?: string; depart?: string; notes?: string }) {
  await p.page.getByRole("button", { name: `Add a stop between ${after} and ${before}` }).click();
  await place(p.page, p.dialog.getByLabel("Place", { exact: true }), name);
  if (extra?.arrive) await p.dialog.getByLabel("Arrive", { exact: true }).fill(extra.arrive);
  if (extra?.depart) await p.dialog.getByLabel("Depart", { exact: true }).fill(extra.depart);
  if (extra?.notes) await p.dialog.getByLabel("Notes", { exact: true }).fill(extra.notes);
  await p.dialog.getByRole("button", { name: "Add stop" }).click();
  await p.waitDialogGone();
}

async function setLeg(p: Phone, from: string, to: string, mode: string) {
  await p.page.getByRole("button", { name: `Travel mode from ${from} to ${to}` }).click();
  await p.dialog.getByRole("button", { name: new RegExp(`^${mode.replace(/[/]/g, "\\/")}`) }).click();
  await p.waitDialogGone();
}

/** Net balance shown for `who` on the People tab, in rupees (negative = owes). */
async function netOnPeople(p: Phone, who: string) {
  const row = p.page.locator("main button", { hasText: who }).filter({ hasText: /settled|gets back|owes/ }).first();
  const txt = (await row.innerText()).replace(/\s+/g, " ");
  if (/settled/.test(txt)) return 0;
  const m = txt.match(/([+-])₹([\d,]+(?:\.\d+)?)/);
  assert(m, `no balance in "${txt}"`);
  return (m[1] === "-" ? -1 : 1) * Number(m[2].replace(/,/g, ""));
}

// ----------------------------------------------------------------------------------------------
// The run
// ----------------------------------------------------------------------------------------------
async function main() {
  console.log(`E2E UI test against ${BASE} (today ${todayIst} IST is Day 4; trip ${DAY1} to ${DAY6})\n`);
  const browser = await chromium.launch({ executablePath: CHROME, headless: !process.env.HEADED });
  const aman = await newPhone(browser, "aman");
  const riya = await newPhone(browser, "riya");
  const karan = await newPhone(browser, "karan");
  const neha = await newPhone(browser, "neha");
  let tripUrl = "";
  let code = "";

  await check("4.1 Aman creates the trip on his phone (name, from, to, dates, currency, mode)", async () => {
    await aman.page.goto(BASE + "/");
    await aman.page.getByRole("button", { name: "Plan a new trip" }).click();
    await aman.page.getByLabel("Trip name", { exact: true }).fill("E2E Rajasthan Trip");
    await place(aman.page, aman.page.getByLabel("From", { exact: true }), "Delhi");
    await place(aman.page, aman.page.getByLabel("To", { exact: true }), "Udaipur");
    await aman.page.getByRole("button", { name: "Train", exact: true }).click();
    await aman.page.getByLabel("Starts", { exact: true }).fill(DAY1);
    await aman.page.getByLabel("Ends", { exact: true }).fill(DAY6);
    await aman.page.getByLabel(/^Your name/).fill("Aman");
    await aman.page.getByRole("button", { name: "Create trip" }).click();
    await aman.page.waitForURL(/\/t\/[^/?]+\?tab=people/);
    tripUrl = aman.page.url().split("?")[0];
    const link = (await aman.page.locator("p", { hasText: "/join/" }).first().innerText()).trim();
    code = link.match(/\/join\/([A-Z0-9]+)/)![1];
    const header = await aman.page.getByRole("banner").innerText();
    assert(/Day 4 of 6/.test(header), `header should say Day 4 of 6: ${header}`);
    await aman.shot("aman-created");
    return `trip page ${tripUrl.replace(BASE, "")}; invite code ${code}; header "${header.replace(/\s+/g, " ").slice(0, 60)}"`;
  });

  await check("4.1 Admin adds Riya and Karan from the start; they claim their names from the invite link on their own phones", async () => {
    for (const name of ["Riya", "Karan"]) {
      await aman.page.getByRole("button", { name: "Add", exact: true }).click();
      await aman.dialog.getByLabel(/^Name/).fill(name);
      await aman.dialog.getByRole("button", { name: "Add", exact: true }).click();
      await aman.waitDialogGone();
    }
    for (const [p, name] of [
      [riya, "Riya"],
      [karan, "Karan"],
    ] as const) {
      await p.page.goto(`${BASE}/join/${code}`);
      await p.page.getByRole("button", { name: `I'm ${name}` }).click();
      await p.page.waitForURL(/\/t\//);
      await p.page.getByRole("banner").getByText("Live", { exact: true }).waitFor();
    }
    await until("Aman's screen to show Riya and Karan as joined", async () => !/Invite not opened/.test(await aman.mainText()));
    await aman.page.getByRole("banner").getByText("Live", { exact: true }).waitFor();
    return `Riya and Karan claimed their names; Aman's People tab updated without a refresh; all three show "Live"`;
  });

  await check("4.1 Roles: a member sees no admin controls (settings, add people, close trip)", async () => {
    await riya.tab("People");
    const people = await riya.mainText();
    assert(!(await riya.page.getByRole("button", { name: "Trip settings" }).count()), "member sees Trip settings");
    assert(!(await riya.page.getByRole("button", { name: "Add", exact: true }).count()), "member sees Add person");
    await riya.tab("Balances");
    assert(!(await riya.page.getByRole("button", { name: /Close the trip/ }).count()), "member sees Close the trip");
    await aman.tab("Balances");
    assert(await aman.page.getByRole("button", { name: /Close the trip/ }).count(), "admin should see Close the trip");
    return `Riya: no Trip settings, no Add, no Close (${people.includes("Admin") ? "Aman tagged Admin" : ""}); Aman sees Close the trip`;
  });

  await check("4.2 Route: stops added in the middle with arrival, departure, stay and notes; a mode per leg", async () => {
    await aman.tab("Route");
    await addStop(aman, "Delhi", "Udaipur", "Jaipur", { arrive: `${DAY1}T10:00`, depart: `${DAY3}T09:00`, notes: "Hotel near Hawa Mahal" });
    await addStop(aman, "Jaipur", "Udaipur", "Pushkar");
    await setLeg(aman, "Delhi", "Jaipur", "Train");
    await setLeg(aman, "Jaipur", "Pushkar", "Car / Cab");
    await setLeg(aman, "Pushkar", "Udaipur", "Bus");
    const order = await aman.route();
    assert(order.join(" → ") === "Delhi → Jaipur → Pushkar → Udaipur", `route is ${order.join(" → ")}`);
    const text = await aman.mainText();
    assert(/stay/.test(text) && /Hawa Mahal/.test(text), "Jaipur should show its stay and notes");
    const modes = [await aman.legMode("Delhi", "Jaipur"), await aman.legMode("Jaipur", "Pushkar"), await aman.legMode("Pushkar", "Udaipur")];
    assert(modes.join("|") === "Train|Car / Cab|Bus", `modes ${modes.join("|")}`);
    await aman.shot("aman-route");
    const stay = text.match(/· ([\dhdm ]+) stay/)?.[1];
    return `${order.join(" → ")}; legs ${modes.join(", ")}; Jaipur stay ${stay ?? "?"} with notes`;
  });

  await check("4.3 Fixed cost entered up front with the people who pay (Jaipur hotel ₹9,000, Day 1)", async () => {
    await aman.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(aman, { amount: "9000", title: "Jaipur hotel booking", category: "Stay", when: `${DAY1}T14:00`, where: "Jaipur", only: ["Aman", "Riya", "Karan"], fixed: true });
    const pv = await preview(aman);
    assert((pv.match(/₹3,000/g) ?? []).length === 3, `preview ${pv}`);
    await aman.dialog.getByRole("button", { name: /^Add ₹9,000/ }).click();
    await aman.waitDialogGone();
    await aman.toast("Added Jaipur hotel booking").waitFor();
    return `split ₹3,000 × 3 in the preview; saved as a fixed cost`;
  });

  await check("Section 5: same person pays and is in the split (Riya's ₹2,400 dinner, Day 2)", async () => {
    await riya.tab("Route");
    await riya.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(riya, { amount: "2400", title: "Dinner at Chokhi Dhani", category: "Food", when: `${DAY2}T20:30`, where: "Jaipur" });
    const pv = await preview(riya);
    assert(/Riya\s*paid, own share ₹800/.test(pv), `preview should mark Riya's own share: ${pv}`);
    await riya.shot("riya-dinner-preview");
    await riya.dialog.getByRole("button", { name: /^Add ₹2,400/ }).click();
    await riya.waitDialogGone();
    await riya.tab("Expenses");
    const row = (await riya.page.locator("main button", { hasText: "Dinner at Chokhi Dhani" }).innerText()).replace(/\s+/g, " ");
    assert(/you lent ₹1,600/.test(row), `Riya's row: ${row}`);
    return `preview "Riya paid, own share ₹800"; Riya's list says "you lent ₹1,600" (not ₹2,400)`;
  });

  await check("Section 5: new stop added between two existing stops; the route updates for everyone", async () => {
    await aman.tab("Route");
    await riya.tab("Route");
    await karan.tab("Route");
    const t0 = Date.now();
    await addStop(karan, "Jaipur", "Pushkar", "Ajmer");
    const saved = Date.now() - t0;
    const want = "Delhi → Jaipur → Ajmer → Pushkar → Udaipur";
    const [a, r] = await Promise.all(
      [aman, riya].map((p) => until(`${p.name} to show Ajmer`, async () => (await p.route()).join(" → ") === want)),
    );
    const modes = [await aman.legMode("Jaipur", "Ajmer"), await aman.legMode("Ajmer", "Pushkar")];
    assert(modes.join("|") === "Car / Cab|Car / Cab", `split leg modes ${modes}`);
    await riya.shot("riya-route-after-ajmer");
    return `Karan inserted Ajmer; Aman's and Riya's screens showed "${want}" ${a.ms} ms and ${r.ms} ms after Karan's save (${saved} ms incl. typing); the cab leg was split into two cab legs`;
  });

  await check("Section 5: travel mode changed between two stops; saved and shown for that journey on every phone", async () => {
    const t0 = Date.now();
    await setLeg(riya, "Ajmer", "Pushkar", "Bike / Scooter");
    const saved = Date.now() - t0;
    const [a, k] = await Promise.all([aman, karan].map((p) => until(`${p.name} to show Bike`, async () => (await p.legMode("Ajmer", "Pushkar")) === "Bike / Scooter")));
    assert((await karan.legMode("Jaipur", "Ajmer")) === "Car / Cab", "other legs must not change");
    // Put it back to the PS plan (cab), again checking it reaches the others.
    await setLeg(aman, "Ajmer", "Pushkar", "Car / Cab");
    await until("Riya to show Cab again", async () => (await riya.legMode("Ajmer", "Pushkar")) === "Car / Cab");
    return `Riya set Ajmer → Pushkar to Bike / Scooter: Aman ${a.ms} ms, Karan ${k.ms} ms after her save (${saved} ms); Jaipur → Ajmer stayed Car / Cab; changed back to cab`;
  });

  await check("Section 5: person joins mid-trip (Neha, Day 4) and the scooter added right after charges her ₹300", async () => {
    await neha.page.goto(`${BASE}/join/${code}`);
    await neha.page.getByLabel(/^Your name/).fill("Neha");
    await neha.page.getByRole("button", { name: "Join the trip" }).click();
    await neha.page.waitForURL(/\/t\//);
    await karan.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(karan, { amount: "1200", title: "Scooter rental", category: "Transport", where: "Pushkar" });
    await until("Neha in Karan's split preview", async () => /Neha/.test(await preview(karan)));
    const pv = await preview(karan);
    assert((pv.match(/₹300/g) ?? []).length === 4, `preview ${pv}`);
    await karan.dialog.getByRole("button", { name: /^Add ₹1,200/ }).click();
    await karan.waitDialogGone();
    await neha.tab("Balances");
    const { ms } = await until("Neha to owe ₹300", async () => /You owe ₹300/.test(await neha.mainText()));
    await neha.shot("neha-balance");
    return `Neha joined from the link with no time picked; Karan's preview showed ₹300 × 4; Neha's phone showed "You owe ₹300" ${ms} ms after the save`;
  });

  await check("Section 5: Neha is not charged for the Day 1 hotel or the Day 2 dinner, and can see why", async () => {
    await aman.tab("Expenses");
    const hotel = (await aman.page.locator("main button", { hasText: "Jaipur hotel booking" }).innerText()).replace(/\s+/g, " ");
    const dinner = (await aman.page.locator("main button", { hasText: "Dinner at Chokhi Dhani" }).innerText()).replace(/\s+/g, " ");
    // The hotel was booked for the three named people, so Neha is simply not part of it.
    assert(/split 3 ways/.test(hotel) && !/Neha/.test(hotel), `hotel row: ${hotel}`);
    assert(/Neha not charged \(joined later\)/.test(dinner), `dinner row: ${dinner}`);
    await aman.tab("People");
    await aman.page.locator("main button", { hasText: "Neha" }).filter({ hasText: "owes" }).click();
    await aman.dialog.getByText(/Why this balance\?/).click();
    const why = (await aman.dialog.innerText()).replace(/\s+/g, " ");
    const n = (why.match(/not charged: hadn't joined yet/g) ?? []).length;
    assert(n === 1 && /Dinner at Chokhi Dhani/.test(why) && !/Jaipur hotel/.test(why), `ledger: ${why.slice(0, 300)}`);
    await aman.shot("aman-neha-why");
    await aman.closeDialog();
    return `hotel: "split 3 ways" (the three named people); dinner: "Neha not charged (joined later)"; her "Why this balance?" shows the dinner as "not charged: hadn't joined yet" and only the scooter as her share`;
  });

  await check("Section 5: only the admin can include a late joiner in an earlier expense (and undo it)", async () => {
    await openExpense(neha, "Dinner at Chokhi Dhani");
    const npv = await preview(neha);
    assert(/Neha isn't charged: hadn't joined yet/.test(npv), `Neha's preview: ${npv}`);
    assert((await neha.dialog.getByRole("button", { name: "Include" }).count()) === 0, "a member must not see Include");
    await neha.closeDialog();
    await neha.tab("Balances");

    await openExpense(aman, "Dinner at Chokhi Dhani");
    await aman.dialog.getByRole("button", { name: "Include" }).click();
    const apv = await preview(aman);
    assert(/included by admin/.test(apv) && (apv.match(/₹600/g) ?? []).length === 4, `admin preview: ${apv}`);
    await aman.dialog.getByRole("button", { name: "Save changes" }).click();
    await aman.waitDialogGone();
    const inc = await until("Neha to owe ₹900", async () => /You owe ₹900/.test(await neha.mainText()));
    await openExpense(aman, "Dinner at Chokhi Dhani");
    await aman.dialog.getByRole("button", { name: "Undo admin inclusions" }).click();
    await aman.dialog.getByRole("button", { name: "Save changes" }).click();
    await aman.waitDialogGone();
    await neha.tab("Balances");
    const back = await until("Neha back to ₹300", async () => /You owe ₹300/.test(await neha.mainText()));
    return `Neha sees why and no Include button; Aman's Include made it ₹600 × 4 and Neha's phone showed ₹900 (${inc.ms} ms); undo put her back to ₹300 (${back.ms} ms)`;
  });

  await check("Section 5: amounts that don't divide evenly add up exactly (₹100 among 3)", async () => {
    await aman.tab("Route");
    await aman.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(aman, { amount: "100", title: "Rounding check", only: ["Aman", "Riya", "Karan"] });
    const pv = await preview(aman);
    const shares = [...pv.matchAll(/₹([\d.]+)/g)].map((m) => Number(m[1]));
    const sum = Math.round(shares.reduce((a, b) => a + b, 0) * 100);
    assert(sum === 10000 && shares.includes(33.34) && shares.filter((x) => x === 33.33).length === 2, `shares ${shares}`);
    await aman.closeDialog();
    return `preview ₹${shares.join(" + ₹")} = ₹${(sum / 100).toFixed(2)}; the extra paisa goes to the payer (not saved)`;
  });

  await check("Section 5: expense split among only some people affects only them", async () => {
    await aman.tab("People");
    const before = { karan: await netOnPeople(aman, "Karan"), riya: await netOnPeople(aman, "Riya"), neha: await netOnPeople(aman, "Neha") };
    await aman.tab("Route");
    await aman.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(aman, { amount: "1000", title: "Camel safari", category: "Activities", only: ["Riya", "Neha"] });
    await aman.dialog.getByRole("button", { name: /^Add ₹1,000/ }).click();
    await aman.waitDialogGone();
    await aman.tab("People");
    const moved = await until("balances to move", async () => {
      const v = { karan: await netOnPeople(aman, "Karan"), riya: await netOnPeople(aman, "Riya"), neha: await netOnPeople(aman, "Neha") };
      return v.riya !== before.riya ? v : null;
    });
    const after = moved.value!;
    assert(after.karan === before.karan, `Karan changed ${before.karan} -> ${after.karan}`);
    assert(after.riya === before.riya - 500 && after.neha === before.neha - 500, `Riya/Neha ${JSON.stringify(after)}`);
    // Remove it again so the trip matches the PS sample, and check undo is offered.
    await openExpense(aman, "Camel safari");
    await aman.dialog.getByRole("button", { name: "Delete expense" }).click();
    await aman.waitDialogGone();
    await aman.toast("Deleted Camel safari").getByRole("button", { name: "Undo" }).waitFor();
    return `₹1,000 among Riya and Neha: each −₹500, Karan unchanged at ₹${before.karan}; deleted again (with Undo offered)`;
  });

  await check("Section 5: two people editing the same expense at the same time: no data loss", async () => {
    await openExpense(riya, "Dinner at Chokhi Dhani");
    await openExpense(karan, "Dinner at Chokhi Dhani");
    await karan.dialog.getByLabel("Title", { exact: true }).fill("Dinner at Chokhi Dhani (Day 2)");
    await riya.dialog.getByLabel("Notes", { exact: true }).fill("Great thali");
    const t0 = Date.now();
    await riya.dialog.getByRole("button", { name: "Save changes" }).click();
    await riya.waitDialogGone();
    const saved = Date.now() - t0;
    const banner = await until("Karan's warning", async () => (await karan.dialog.getByRole("alert").count()) > 0);
    const warn = (await karan.dialog.getByRole("alert").innerText()).replace(/\s+/g, " ");
    assert(/Riya just changed this expense/.test(warn), `banner: ${warn}`);
    await karan.shot("karan-conflict-banner");
    // Karan saves anyway: refused, nothing overwritten.
    await karan.dialog.getByRole("button", { name: "Save changes" }).click();
    await karan.toast(/while you were editing/).waitFor();
    // He loads Riya's version, makes his change again, and saves.
    await karan.dialog.getByRole("button", { name: "Load it" }).click();
    await until("Riya's note in Karan's form", async () => (await karan.dialog.getByLabel("Notes", { exact: true }).inputValue()) === "Great thali");
    await karan.dialog.getByLabel("Title", { exact: true }).fill("Dinner at Chokhi Dhani (Day 2)");
    await karan.dialog.getByRole("button", { name: "Save changes" }).click();
    await karan.waitDialogGone();
    await openExpense(aman, "Dinner at Chokhi Dhani (Day 2)");
    const notes = await aman.dialog.getByLabel("Notes", { exact: true }).inputValue();
    assert(notes === "Great thali", `notes on Aman's phone: ${notes}`);
    await aman.closeDialog();
    return `Karan's open editor warned "${warn.slice(0, 48)}…" ${banner.ms} ms after Riya's save (${saved} ms); his stale save was refused; after "Load it" both changes are kept (title + Riya's note)`;
  });

  await check("Section 5: person leaves early: not charged for expenses after their exit", async () => {
    await karan.tab("People");
    await karan.page.locator("main button", { hasText: "Karan (you)" }).click();
    await karan.dialog.getByRole("button", { name: "Use now" }).click();
    await karan.dialog.getByRole("button", { name: "Set", exact: true }).click();
    await karan.waitDialogGone();
    await aman.tab("People");
    await until("Aman to see Karan left", async () => /· left \d/.test(await aman.mainText()));
    await aman.tab("Route");
    await aman.page.getByRole("button", { name: "Expense", exact: true }).click();
    await fillExpense(aman, { amount: "900", title: "Farewell lunch", category: "Food", when: wallNowPlus(10) });
    const pv = await preview(aman);
    assert(/Karan isn't charged: had already left/.test(pv) && (pv.match(/₹300/g) ?? []).length === 3, `preview ${pv}`);
    await aman.dialog.getByRole("button", { name: /^Add ₹900/ }).click();
    await aman.waitDialogGone();
    await aman.tab("Expenses");
    const row = (await aman.page.locator("main button", { hasText: "Farewell lunch" }).innerText()).replace(/\s+/g, " ");
    assert(/Karan not charged \(had left\)/.test(row), `row ${row}`);
    await aman.shot("aman-karan-left");
    await openExpense(aman, "Farewell lunch");
    await aman.dialog.getByRole("button", { name: "Delete expense" }).click();
    await aman.waitDialogGone();
    return `Karan tapped "Use now" → Set on his phone; Aman's lunch 10 min later splits ₹300 × 3 and the list says "Karan not charged (had left)"; deleted again`;
  });

  await check("4.4 / 4.5 Admin closes the trip: every phone gets the final analysis and the minimised settlement", async () => {
    await riya.tab("Balances");
    await aman.tab("Balances");
    await aman.page.getByRole("button", { name: /Close the trip/ }).click();
    const t0 = Date.now();
    await aman.dialog.getByRole("button", { name: "Close & show final settlement" }).click();
    await aman.waitDialogGone();
    const seen = await until("Riya to see the trip closed", async () => /The trip is closed/.test(await riya.page.locator("body").innerText()));
    const text = await riya.mainText();
    for (const want of [/Final settlement/i, /Karan\s*Aman\s*₹2,900/, /You\s*Aman\s*₹1,700/, /Neha\s*Aman\s*₹300/, /Total\s*₹12,600/, /Paid vs\. consumed/, /By category/, /Day by day/]) {
      assert(want.test(text), `Riya's Balances lack ${want}`);
    }
    const charts = await riya.page.locator("main svg.recharts-surface").count();
    assert(charts >= 3, `only ${charts} charts`);
    await riya.shot("riya-final-settlement");
    await riya.page.locator("main").getByText("Day by day").scrollIntoViewIfNeeded();
    await riya.shot("riya-final-charts");
    await riya.tab("Route");
    assert((await riya.page.getByRole("button", { name: "Expense", exact: true }).count()) === 0, "closed trip still offers Add expense");
    await riya.tab("Balances");
    return `Riya's phone showed the closed trip ${seen.ms} ms after Aman confirmed (${Date.now() - t0} ms total): total ₹12,600; Karan → Aman ₹2,900, Riya → Aman ₹1,700, Neha → Aman ₹300; ${charts} charts; no Add expense`;
  });

  await check("Settle-up: only the payer or the receiver gets the buttons; Neha pays and Aman's phone updates", async () => {
    await neha.tab("Balances");
    const rowRiyaSees = riya.page.locator("main li", { hasText: "Neha" });
    assert((await rowRiyaSees.getByRole("button").count()) === 0, "Riya must not get a button on Neha's payment");
    const rowAman = aman.page.locator("main li", { hasText: "Neha" });
    assert((await rowAman.getByRole("button", { name: "Received?" }).count()) === 1, "Aman should see Received?");
    await neha.page.locator("main li").getByRole("button", { name: "Pay", exact: true }).click();
    await neha.dialog.getByRole("button", { name: "Paid in cash" }).click();
    await neha.waitDialogGone();
    const seen = await until("Aman to see Neha's payment", async () => /Neha paid Aman ₹300/.test(await aman.mainText()));
    const text = await neha.mainText();
    assert(/All settled/.test(text), `Neha: ${text.slice(0, 200)}`);
    await aman.shot("aman-payment-received");
    return `Riya has no button on Neha → Aman; Aman has "Received?"; Neha tapped Pay → Paid in cash; Aman's phone listed it ${seen.ms} ms later; Neha "All settled"`;
  });

  // Trip B: circular debts on a fresh phone.
  const asha = await newPhone(browser, "asha");
  await check("Section 5: circular debts (A→B→C→A) are simplified away", async () => {
    await asha.page.goto(BASE + "/");
    await asha.page.getByRole("button", { name: "Plan a new trip" }).click();
    await asha.page.getByLabel("Trip name", { exact: true }).fill("E2E Circular debts");
    await asha.page.getByLabel("From", { exact: true }).fill("Patna");
    await asha.page.getByLabel("To", { exact: true }).fill("Bodh Gaya");
    await asha.page.getByLabel(/^Your name/).fill("Asha");
    await asha.page.getByRole("button", { name: "Create trip" }).click();
    await asha.page.waitForURL(/\/t\//);
    for (const name of ["Bala", "Chirag"]) {
      await asha.page.getByRole("button", { name: "Add", exact: true }).click();
      await asha.dialog.getByLabel(/^Name/).fill(name);
      await asha.dialog.getByRole("button", { name: "Add", exact: true }).click();
      await asha.waitDialogGone();
    }
    await asha.tab("Route");
    for (const [payer, owes] of [
      ["Asha", "Bala"],
      ["Bala", "Chirag"],
      ["Chirag", "Asha"],
    ]) {
      await asha.page.getByRole("button", { name: "Expense", exact: true }).click();
      await fillExpense(asha, { amount: "500", title: `${payer} paid for ${owes}`, category: "Other", paidBy: payer, only: [owes] });
      await asha.dialog.getByRole("button", { name: /^Add ₹500/ }).click();
      await asha.waitDialogGone();
    }
    await asha.tab("Balances");
    await until("settled", async () => /Everyone is settled up/.test(await asha.mainText()));
    await asha.shot("asha-circular");
    return `Asha → Bala → Chirag → Asha, ₹500 each: "Everyone is settled up." with no payments`;
  });

  await check("Bonus: an expense paid in US dollars is converted at a rate the payer confirms, and split in rupees", async () => {
    await asha.tab("Route");
    await asha.page.getByRole("button", { name: "Expense", exact: true }).click();
    const d = asha.dialog;
    await d.getByLabel("Currency", { exact: true }).selectOption("USD");
    await fillExpense(asha, { amount: "45", title: "Museum tickets (USD)", category: "Other", only: ["Asha", "Bala"] });
    const rate = d.getByLabel(/^Exchange rate/);
    await until("rate suggested", async () => (await rate.inputValue()) !== "" || /No rate available/.test(await d.innerText()), 10000).catch(() => {});
    const suggested = await rate.inputValue();
    // Use a fixed rate so the expected rupee amount is exact.
    await rate.fill("92.73");
    await until("converted", async () => /= ₹4,172\.85/.test(await d.innerText()));
    await asha.shot("asha-usd-sheet");
    const pv = await preview(asha);
    assert(/₹2,086\.4[23]/.test(pv), `preview ${pv}`);
    await d.getByRole("button", { name: /^Add ₹4,172\.85/ }).click();
    await asha.waitDialogGone();
    await asha.tab("Expenses");
    const row = (await asha.page.locator("main button", { hasText: "Museum tickets (USD)" }).innerText()).replace(/\s+/g, " ");
    assert(/₹4,172\.85/.test(row) && /Paid \$45(\.00)? at 92\.73/.test(row), `row: ${row}`);
    await asha.shot("asha-usd-expense");
    return `rate suggested ${suggested || "(none, service unreachable)"}; at 92.73, $45 = ₹4,172.85, split ₹2,086.43 / ₹2,086.42; row shows "Paid $45.00 at 92.73"`;
  });

  await check("Bonus: split a bill by item; tax and service shared in proportion to what each person had", async () => {
    await asha.tab("Route");
    await asha.page.getByRole("button", { name: "Expense", exact: true }).click();
    const d = asha.dialog;
    await d.getByLabel("Amount", { exact: true }).fill("330");
    await d.getByLabel("Title", { exact: true }).fill("Dinner by item");
    await d.getByRole("button", { name: "By item", exact: true }).click();
    await d.getByLabel("Item 1 name").fill("Thali");
    await d.getByLabel("Item 1 price").fill("200");
    await d.getByRole("button", { name: "Add item" }).click();
    await d.getByLabel("Item 2 name").fill("Beer");
    await d.getByLabel("Item 2 price").fill("100");
    const beer = d.getByRole("group", { name: "Who had item 2" });
    await beer.getByRole("button", { name: "Asha", exact: true }).click();
    await beer.getByRole("button", { name: "Bala", exact: true }).click();
    await until("tax line", async () => /tax & service ₹30 shared in proportion/.test(await d.innerText()));
    const pv = (await preview(asha)).replace(/\s+/g, " ");
    // Items ₹300 on a ₹330 bill: Asha and Bala had a third of the thali each, Chirag a third and the beer.
    assert(/Asha.*₹73\.34/.test(pv) && /Bala ₹73\.34/.test(pv) && /Chirag ₹183\.32/.test(pv), `preview ${pv}`);
    await asha.shot("asha-by-item");
    await d.getByRole("button", { name: /^Add ₹330/ }).click();
    await asha.waitDialogGone();
    await asha.tab("Expenses");
    await asha.page.locator("main button", { hasText: "Dinner by item" }).first().waitFor();
    return "₹330 bill, items ₹300 (thali for all three, beer for Chirag): Asha ₹73.34, Bala ₹73.34, Chirag ₹183.32; saved";
  });

  await check("Bonus: say (or type) an expense and the form fills itself", async () => {
    await asha.tab("Route");
    await asha.page.getByRole("button", { name: "Expense", exact: true }).click();
    const d = asha.dialog;
    await d.getByRole("button", { name: "Say it", exact: true }).click();
    await d.getByLabel("Say or type the expense").fill("Chirag paid 450 for chai and samosa split with Bala");
    await d.getByRole("button", { name: "Fill in", exact: true }).click();
    assert((await d.getByLabel("Amount", { exact: true }).inputValue()) === "450", "amount");
    assert((await d.getByLabel("Title", { exact: true }).inputValue()) === "Chai and samosa", "title");
    const pv = (await preview(asha)).replace(/\s+/g, " ");
    assert(/Bala ₹225/.test(pv) && /Chirag.*₹225/.test(pv) && !/Asha/.test(pv), `preview ${pv}`);
    await asha.shot("asha-voice");
    await d.getByRole("button", { name: /^Add ₹450/ }).click();
    await asha.waitDialogGone();
    return `"Chirag paid 450 for chai and samosa split with Bala" → ₹450, "Chai and samosa", paid by Chirag, Bala ₹225 / Chirag ₹225`;
  });

  await check("Bonus: a shareable trip recap image is made on the phone", async () => {
    await asha.tab("Balances");
    await asha.page.getByRole("button", { name: /Share the trip recap/ }).click();
    const img = asha.page.getByRole("img", { name: /Recap of/ });
    await img.waitFor();
    const size = await img.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      return `${el.naturalWidth}x${el.naturalHeight}`;
    });
    assert(size === "1080x1920", `size ${size}`);
    await asha.shot("asha-recap");
    await asha.page.keyboard.press("Escape");
    return `recap image ${size}`;
  });

  // The installed app with no network (needs a production build: the dev server has no service worker).
  const off = await newPhone(browser, "offline");
  await check("Installable app: manifest and icons; a trip opened once opens again with no network, and changes made offline sync later", async () => {
    const m = await off.page.request.get(`${BASE}/manifest.webmanifest`);
    assert(m.ok(), `manifest ${m.status()}`);
    const man = (await m.json()) as { display: string; icons: { src: string; purpose?: string }[] };
    assert(man.display === "standalone" && man.icons.some((i) => i.purpose === "maskable"), `manifest ${JSON.stringify(man).slice(0, 120)}`);
    for (const i of man.icons) assert((await off.page.request.get(BASE + i.src)).ok(), `icon ${i.src}`);
    await off.page.goto(`${BASE}/`);
    await off.page.getByRole("button", { name: /Open the Rajasthan demo trip/ }).click();
    await off.page.waitForURL(/\/t\//);
    await off.page.getByRole("banner").getByText("Live", { exact: true }).waitFor();
    const reg = await off.page.evaluate(async () => Boolean(await navigator.serviceWorker?.getRegistration()));
    if (!reg) throw new Skip("no service worker on this server (dev mode); run against a production build or the live site");
    const pathname = new URL(off.page.url()).pathname;
    await until("this trip page to be saved on the phone", () => off.page.evaluate(async (p) => Boolean(await caches.match(p)), pathname), 15_000);
    const ctx = off.page.context();
    await ctx.setOffline(true);
    try {
      await off.page.reload();
      await off.page.getByText(/^Offline\./).waitFor();
      const header = (await off.page.getByRole("banner").innerText()).replace(/\s+/g, " ");
      assert(/Rajasthan Trip/.test(header), `offline header ${header}`);
      // Add an expense with no network: kept on the phone.
      await off.page.getByRole("button", { name: "Expense", exact: true }).click();
      await fillExpense(off, { amount: "150", title: "Chai at the dhaba", category: "Food" });
      await off.dialog.getByRole("button", { name: /^Add ₹150/ }).click();
      await off.waitDialogGone();
      await off.page.getByText(/1 change saved on this phone/).waitFor();
      await off.shot("offline-trip");
      // Home and back, still offline (full page loads served by the service worker).
      await off.page.goto(`${BASE}/`);
      await off.page.getByRole("button", { name: /Rajasthan Trip/ }).first().click();
      await off.page.getByText(/^Offline\./).waitFor();
    } finally {
      await ctx.setOffline(false);
    }
    await off.page.evaluate(() => window.dispatchEvent(new Event("online")));
    const synced = await until("the offline expense to sync", async () => (await off.toast(/Synced 1 change made offline/).count()) > 0);
    return `manifest standalone with ${man.icons.length} icons; reloaded the trip with the network off: it opened from the phone's copy; an expense added offline waited on the phone and synced ${synced.ms} ms after the network came back`;
  });

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed against ${BASE}. Screenshots in ${OUT}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
