import "server-only";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new ApiError(400, "bad_request", msg, details);
export const unauthorized = (msg = "You're not signed in to this trip on this device.") => new ApiError(401, "unauthorized", msg);
export const forbidden = (msg: string) => new ApiError(403, "forbidden", msg);
export const notFound = (msg = "Not found.") => new ApiError(404, "not_found", msg);
export const conflict = (msg: string, details?: unknown) => new ApiError(409, "conflict", msg, details);

/** Wrap a route handler so every error becomes a clean JSON response. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return Response.json({ error: { code: err.code, message: err.message, details: err.details } }, { status: err.status });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const where = first?.path?.length ? `${first.path.join(".")}: ` : "";
    return Response.json(
      { error: { code: "validation", message: `${where}${first?.message ?? "Invalid input."}`, details: err.issues } },
      { status: 400 },
    );
  }
  if (err instanceof SyntaxError) {
    return Response.json({ error: { code: "bad_json", message: "Request body is not valid JSON." } }, { status: 400 });
  }
  console.error("[api] unexpected error", err);
  const msg = String((err as Error)?.message ?? "");
  if (/DATABASE_URL|ECONNREFUSED|ENOTFOUND|timeout|CONNECT/i.test(msg)) {
    return Response.json(
      { error: { code: "db_unavailable", message: "The database is not reachable right now. Please try again in a moment." } },
      { status: 503 },
    );
  }
  return Response.json({ error: { code: "internal", message: "Something went wrong on our side. Please try again." } }, { status: 500 });
}
