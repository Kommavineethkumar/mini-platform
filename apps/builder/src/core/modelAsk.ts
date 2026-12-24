// Asking the person's own model for one JSON answer: is it allowed, one streamed reply, and plain words when it says no.
// The theme maker and the board kit maker share it. Pure: the model is reached through HostModel.
import type { HostModel } from "./app/model";

const NOT_ALLOWED = "Mini is not allowed to use your model yet. Allow it in permissions, then try again.";
const ACCESS = new Set(["capability_not_granted", "capability_not_declared", "denied_by_rule"]);

/** Why the model can't be asked now, or null when it can. */
export async function modelRefusal(model: HostModel): Promise<string | null> {
  const status = await model.catalog().catch(() => ({ access: "none" as const }));
  return status.access === "none" ? "Your model is not set up yet." : status.access === "denied" ? NOT_ALLOWED : null;
}

export async function askModel(model: HostModel, system: string, user: string, { maxTokens, temperature = 0.7, signal = new AbortController().signal }: { maxTokens: number; temperature?: number; signal?: AbortSignal }): Promise<string> {
  let text = "";
  for await (const ch of model.complete([{ role: "system", content: system }, { role: "user", content: user }] as never, { maxTokens, signal, temperature, thinking: "off" } as never)) {
    if (ch.type === "text") text += ch.text;
    else if (ch.type === "error") throw new Error(ch.error?.message ?? ch.message ?? "The model could not answer.");
  }
  return text;
}

/** The JSON object in a reply that may have words or a code fence around it, or null. */
export function jsonIn(text: string): unknown {
  const clean = text.replace(/```[a-z]*\s*/gi, "").replace(/```/g, ""), start = clean.indexOf("{"), end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(clean.slice(start, end + 1)); } catch { return null; }
}

/** What to tell the person when asking failed. */
export function askFailed(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && ACCESS.has(code)) return NOT_ALLOWED;
  const msg = (e as Error | null)?.message?.trim();
  return msg ? `Your model could not answer: ${msg}` : "Your model could not answer. Try again in a moment.";
}

/**
 * Asks, reads the answer, and sends its mistakes back up to `again` times. `read` gives the value, or what is wrong with it in
 * sentences the model can act on.
 */
export async function askFor<T>(model: HostModel, ask: { system: string; user: string; maxTokens: number; again?: number; signal?: AbortSignal; read: (json: unknown) => { value: T } | { wrong: string[] } }): Promise<{ ok: true; value: T } | { ok: false; error?: string }> {
  const no = await modelRefusal(model);
  if (no) return { ok: false, error: no };
  try {
    let user = ask.user;
    for (let left = ask.again ?? 2; ; left--) {
      const json = jsonIn(await askModel(model, ask.system, user, ask));
      const got = json === null ? { wrong: ["The reply was not one JSON object."] } : ask.read(json);
      if ("value" in got) return { ok: true, value: got.value };
      if (left <= 0) return { ok: false };
      user = `${ask.user}\n\nYour last answer had problems. Fix them and reply with only the JSON object:\n- ${got.wrong.slice(0, 12).join("\n- ")}${json === null ? "" : `\n\nYour last answer:\n${JSON.stringify(json).slice(0, 12000)}`}`;
    }
  } catch (e) { return { ok: false, error: askFailed(e) }; }
}
