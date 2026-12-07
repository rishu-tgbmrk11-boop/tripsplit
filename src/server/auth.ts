import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { customAlphabet } from "nanoid";
import type { Tx } from "./db";
import { unauthorized } from "./errors";

export const newId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 14);
/** Join codes avoid look-alike characters (0/O, 1/I/L). */
export const newInviteCode = customAlphabet("23456789ABCDEFGHJKMNPQRSTUVWXYZ", 6);

export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tokenFrom(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (h?.startsWith("Bearer ")) return h.slice(7).trim() || null;
  return null;
}

export interface Caller {
  memberId: string;
  role: "admin" | "member";
  name: string;
}

/** Resolve the calling member for a trip from the bearer token, or throw 401. */
export async function requireMember(sql: Tx, tripId: string, token: string | null): Promise<Caller> {
  if (!token) throw unauthorized();
  const rows = await sql<{ memberId: string; role: "admin" | "member"; name: string }[]>`
    select m.id as "memberId", m.role, m.name
    from sessions s join members m on m.id = s.member_id
    where s.token_hash = ${hashToken(token)} and s.trip_id = ${tripId}
  `;
  if (!rows.length) throw unauthorized();
  return rows[0];
}

/** Create a device session for a member and return the raw token (shown once). */
export async function createSession(sql: Tx, tripId: string, memberId: string): Promise<string> {
  const token = newToken();
  await sql`insert into sessions (token_hash, member_id, trip_id) values (${hashToken(token)}, ${memberId}, ${tripId})`;
  await sql`update members set claimed = true where id = ${memberId}`;
  return token;
}
