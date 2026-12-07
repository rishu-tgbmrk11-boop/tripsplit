/**
 * Load DATABASE_URL for the DB integration tests. Prefers TEST_DATABASE_URL, then
 * .env.development.local (the local Docker Postgres). Never reads .env.local, so tests can't
 * touch the production (Neon) database by accident.
 */
import { existsSync, readFileSync } from "node:fs";

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else if (existsSync(".env.development.local")) {
  for (const line of readFileSync(".env.development.local", "utf8").split(/\r?\n/)) {
    const m = /^DATABASE_URL=(.+)$/.exec(line.trim());
    if (m) process.env.DATABASE_URL = m[1].replace(/^"|"$/g, "");
  }
}
