import "server-only";

/**
 * Structured-output call to Google Gemini, used only for suggestions (stop guide, bill scan),
 * never for money maths. Several models are asked in parallel and the first answer that passes
 * `accept` wins; the rest are cancelled. The free tier often answers 503 "high demand" after a
 * long wait, so asking one model after another used to run out the clock.
 *
 * Returns null when no key is set, every model failed, or the deadline passed: callers must
 * always have a fallback.
 */
const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-flash-lite-latest"];

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export async function geminiJson<T>(
  parts: unknown[],
  responseSchema: object,
  accept: (raw: unknown) => T | null,
  opts: { deadlineMs?: number; temperature?: number } = {},
): Promise<T | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const body = JSON.stringify({
    contents: [{ parts }],
    generationConfig: {
      temperature: opts.temperature ?? 0.4,
      thinkingConfig: { thinkingLevel: "low" },
      responseMimeType: "application/json",
      responseSchema,
    },
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.deadlineMs ?? 9000);
  try {
    return await Promise.any(
      MODELS.map(async (model) => {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body,
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`${model}: ${res.status}`); // overloaded or retired model
        const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
        if (!text) throw new Error(`${model}: empty`);
        const ok = accept(JSON.parse(text));
        if (ok === null) throw new Error(`${model}: bad shape`);
        return ok;
      }),
    );
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // cancel the slower requests
  }
}
