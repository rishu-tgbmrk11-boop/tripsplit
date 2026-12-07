import "server-only";
import postgres, { type Sql, type TransactionSql } from "postgres";

declare global {
  var __tripsplitSql: Sql | undefined;
}

/**
 * One connection pool per server instance (reused across hot reloads in dev).
 * prepare is off by default in postgres.js v4, which keeps it compatible with
 * Neon's pooled (PgBouncer, transaction mode) connection string.
 */
export function db(): Sql {
  if (!globalThis.__tripsplitSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.__tripsplitSql = postgres(url, {
      max: Number(process.env.DB_POOL_MAX ?? 5),
      idle_timeout: 20,
      connect_timeout: 15,
      connection: { TimeZone: "UTC", application_name: "tripsplit" },
      onnotice: () => {},
    });
  }
  return globalThis.__tripsplitSql;
}

/** Either the pool or a transaction: both run tagged-template queries. */
export type Tx = Sql | TransactionSql;
