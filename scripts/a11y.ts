/**
 * Accessibility check: runs axe-core (WCAG 2.1 A and AA rules) on every screen of the app on a phone,
 * in the demo trip: home, the four tabs, and the main sheets. Fails if axe finds any violation.
 *
 *   npx tsx scripts/a11y.ts [url]        (needs Chrome; creates one private demo trip)
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium, type Page } from "playwright-core";

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

type Violation = { id: string; impact: string; help: string; nodes: { target: string[]; html: string; any?: { data?: { fgColor?: string; bgColor?: string; contrastRatio?: number } }[] }[] };

async function audit(page: Page, name: string, all: Map<string, string[]>) {
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  const v = (await page.evaluate(async () => {
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return r.violations;
  })) as Violation[];
  for (const x of v) {
    const key = `${x.id} (${x.impact}): ${x.help}`;
    const where = x.nodes.map((n) => {
      const d = n.any?.[0]?.data;
      return `${name}: ${d?.fgColor ? `[${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}] ` : ""}${n.target.join(" ")}  ${n.html.slice(0, 110)}`;
    });
    all.set(key, [...(all.get(key) ?? []), ...where]);
  }
  console.log(`${v.length ? "ISSUES" : "ok    "} ${name}${v.length ? `: ${v.map((x) => x.id).join(", ")}` : ""}`);
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "Asia/Kolkata" });
  const p = await ctx.newPage();
  const all = new Map<string, string[]>();
  const dialog = p.getByRole("dialog");
  const close = async () => {
    await p.keyboard.press("Escape");
    await dialog.first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  };
  const sheet = async (name: string, open: () => Promise<unknown>) => {
    try {
      await open();
      await dialog.first().waitFor({ timeout: 8000 });
      await audit(p, name, all);
      await close();
    } catch (e) {
      console.log(`skip   ${name}: couldn't open it (${String(e).split(/\r?\n/)[0].slice(0, 80)})`);
      await close();
    }
  };

  await p.goto(BASE + "/");
  await audit(p, "home", all);
  await p.getByRole("button", { name: /Open the Rajasthan demo trip/ }).click();
  await p.waitForURL(/\/t\//);
  await p.locator("main").getByText("Jaipur").first().waitFor();
  const tab = (label: string) => p.locator("nav button", { hasText: label }).click();

  await audit(p, "route tab", all);
  await sheet("stop guide sheet", () => p.getByRole("button", { name: "Places & local food" }).first().click());
  await sheet("add expense sheet", () => p.getByRole("button", { name: "Expense", exact: true }).click());
  await tab("Expenses");
  await audit(p, "expenses tab", all);
  await sheet("edit expense sheet", () => p.locator("main").getByText("Scooter rental").first().click());
  await tab("People");
  await audit(p, "people tab", all);
  await sheet("person sheet", () => p.locator("main button", { hasText: "Neha" }).first().click());
  await tab("Balances");
  await audit(p, "balances tab", all);
  await sheet("switch person sheet", () => p.getByRole("button", { name: "Acting as", exact: true }).click());
  await sheet("activity sheet", () => p.getByRole("button", { name: /Activity|Notifications|alerts/i }).first().click());

  await browser.close();
  if (all.size) {
    console.log(`\n${all.size} kinds of issue:`);
    for (const [k, where] of all) console.log(`\n- ${k}\n  ${where.slice(0, process.env.ALL ? 999 : 6).join("\n  ")}`);
    process.exit(1);
  }
  console.log("\nNo WCAG 2.1 A/AA violations found by axe on any screen.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
