"use client";
import { customAlphabet } from "nanoid";
import type { ApiErrorBody } from "@/lib/dto";

/** Client-generated ids make "add" requests safe to retry: the server ignores a repeat. */
export const clientId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 16);

export class ClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers: {
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ClientError(0, "offline", "You seem to be offline. Check your connection and try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON (e.g. a platform error page) */
  }
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    throw new ClientError(res.status, e?.code ?? "http_" + res.status, e?.message ?? `Something went wrong (${res.status}). Please try again.`, e?.details);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ClientError) return err.message;
  return "Something went wrong. Please try again.";
}
