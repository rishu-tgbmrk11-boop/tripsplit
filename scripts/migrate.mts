/**
 * Apply db/schema.sql (idempotent). Usage: npm run db:migrate
 * Reads DATABASE_URL from the environment or from .env.local.
 */
import { readFileSync, existsSync } from "node:fs";
import postgres from "postgres";

function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]] && m[2]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}
loadEnvFile(".env.local");

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const sql = postgres(url, { max: 1, onnotice: () => {} });
const schema = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
await sql.unsafe(schema);
const tables = await sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`;
console.log("Schema applied. Tables:", tables.map((t) => t.table_name).join(", "));
await sql.end();
