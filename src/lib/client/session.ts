"use client";
/**
 * Device sessions, kept in localStorage. There are no passwords: joining a trip gives this
 * device a random token for one member of that trip. A demo trip stores a token for every
 * member, so one evaluator can switch between people to try multi-user behaviour.
 */

export interface TripSession {
  tripId: string;
  tripName?: string;
  /** Member this device acts as right now. */
  memberId: string;
  /** memberId -> token. Normally one entry; demo trips have one per person. */
  tokens: Record<string, string>;
  isDemo?: boolean;
  savedAt: number;
}

const KEY = "tripsplit:sessions:v1";

function readAll(): Record<string, TripSession> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, TripSession>) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the session lasts for this tab only */
  }
}

export function getSession(tripId: string): TripSession | null {
  return readAll()[tripId] ?? null;
}

export function listSessions(): TripSession[] {
  return Object.values(readAll()).sort((a, b) => b.savedAt - a.savedAt);
}

export function saveSession(s: Omit<TripSession, "savedAt">) {
  const all = readAll();
  const prev = all[s.tripId];
  all[s.tripId] = { ...prev, ...s, tokens: { ...(prev?.tokens ?? {}), ...s.tokens }, savedAt: Date.now() };
  writeAll(all);
}

export function switchMember(tripId: string, memberId: string) {
  const all = readAll();
  if (all[tripId]?.tokens[memberId]) {
    all[tripId].memberId = memberId;
    writeAll(all);
  }
}

export function setTripName(tripId: string, name: string) {
  const all = readAll();
  if (all[tripId] && all[tripId].tripName !== name) {
    all[tripId].tripName = name;
    writeAll(all);
  }
}

export function forgetSession(tripId: string) {
  const all = readAll();
  delete all[tripId];
  writeAll(all);
}

export function tokenFor(s: TripSession | null): string | null {
  return s ? (s.tokens[s.memberId] ?? null) : null;
}
