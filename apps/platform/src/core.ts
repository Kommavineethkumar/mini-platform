// Pure rules for the Platform tools worker: what an agent may ask for, and how answers are cut to size. No I/O.

export const COMMANDS = ["git", "node", "npm", "pnpm", "npx", "python3", "cargo", "make", "ls", "cat", "grep", "rg", "find", "wc", "head", "tail", "date", "uname", "which"] as const;
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
export const MAX_TEXT = 200_000;
export const MAX_VALUE_BYTES = 100_000;
export const MAX_TIMEOUT_MS = 600_000;
export const STORE_PREFIX = "agent:";
export const REMINDER_PREFIX = "reminder:";
export const REMINDER_ACTION = "platform.reminder.fire.v1";

export type Coded = Error & { code: "invalid_input" | "not_found" };
export const coded = (code: Coded["code"], message: string): Coded => Object.assign(new Error(message), { code });
const invalid = (message: string) => coded("invalid_input", message);

/** Text cut to `max` characters, saying whether anything was dropped. */
export function clip(text: string, max = MAX_TEXT): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

/** A checked http(s) request for net.fetch. */
export function webRequest(input: { method?: string; url?: unknown; headers?: unknown; body?: unknown }): { method: string; url: string; headers?: Record<string, string>; body?: string } {
  const method = String(input.method ?? "GET").toUpperCase();
  if (!(METHODS as readonly string[]).includes(method)) throw invalid(`The method must be one of ${METHODS.join(", ")}.`);
  if (typeof input.url !== "string" || !input.url) throw invalid("Give the full address, starting with https://.");
  let url: URL;
  try { url = new URL(input.url); } catch { throw invalid("That is not a full web address. It should start with https://."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("Only http and https addresses can be fetched.");
  const out: ReturnType<typeof webRequest> = { method, url: url.toString() };
  if (input.headers != null) {
    if (typeof input.headers !== "object" || Array.isArray(input.headers)) throw invalid("Headers must be an object of text values.");
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.headers as Record<string, unknown>)) {
      if (typeof v !== "string") throw invalid(`The header ${k} must be text.`);
      headers[k] = v;
    }
    out.headers = headers;
  }
  if (input.body != null) {
    if (typeof input.body !== "string") throw invalid("The body must be text. Send JSON as a string.");
    if (method === "GET" || method === "HEAD") throw invalid(`A ${method} request cannot carry a body.`);
    out.body = input.body;
  }
  return out;
}

/** A checked program run for host.process: an allow-listed program, text arguments, a bounded timeout. Never a shell. */
export function commandRun(input: { command?: unknown; args?: unknown; cwd?: unknown; timeoutMs?: unknown }): { command: string; args: string[]; cwd?: string; timeoutMs?: number } {
  if (typeof input.command !== "string" || !(COMMANDS as readonly string[]).includes(input.command)) {
    throw invalid(`That program is not on the list. Use one of: ${COMMANDS.join(", ")}. There is no shell: pass arguments one by one.`);
  }
  const args = input.args ?? [];
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw invalid("Arguments must be a list of text values.");
  const out: ReturnType<typeof commandRun> = { command: input.command, args: args as string[] };
  if (input.cwd != null) {
    if (typeof input.cwd !== "string") throw invalid("The folder must be text.");
    out.cwd = input.cwd;
  }
  if (input.timeoutMs != null) {
    const t = Number(input.timeoutMs);
    if (!Number.isFinite(t) || t < 1) throw invalid("The timeout must be a positive number of milliseconds.");
    out.timeoutMs = Math.min(Math.floor(t), MAX_TIMEOUT_MS);
  }
  return out;
}

/** The storage key behind an agent's key: always under `agent:`, so it cannot reach this app's own records. */
export function storeKey(key: unknown): string {
  if (typeof key !== "string" || !key.trim() || key.length > 200) throw invalid("The key must be 1 to 200 characters of text.");
  return STORE_PREFIX + key;
}
export const bareKey = (stored: string) => (stored.startsWith(STORE_PREFIX) ? stored.slice(STORE_PREFIX.length) : stored);

/** Refuses a value that is missing or larger than 100 KB as JSON. */
export function storeValue(value: unknown): unknown {
  if (value === undefined) throw invalid("Give a value to keep.");
  const size = new TextEncoder().encode(JSON.stringify(value)).length;
  if (size > MAX_VALUE_BYTES) throw invalid(`The value is ${size} bytes; the most one key holds is ${MAX_VALUE_BYTES}. Keep large content in a file or a note instead.`);
  return value;
}

/** A whole number between `min` and `max`, or `fallback` when none is given. */
export function bounded(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return value == null || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, Math.floor(n)));
}

const ID_RE = /^[A-Za-z0-9._-]{1,40}$/;
/** A reminder id: the one given, or a new one from the clock. */
export function reminderId(id: unknown, now: number): string {
  if (id == null || id === "") return `r${now.toString(36)}`;
  if (typeof id !== "string" || !ID_RE.test(id)) throw invalid("A reminder id is 1 to 40 letters, digits, dots, dashes or underscores.");
  return id;
}

/** The schedule a reminder asks for: exactly one of `every` ("15m", "2h", "1d") or `daily` ("HH:MM"). */
export function reminderWhen(input: { every?: unknown; daily?: unknown; tzOffsetMinutes?: unknown }): { every?: string; daily?: string; tzOffsetMinutes?: number } {
  const hasEvery = input.every != null && input.every !== "", hasDaily = input.daily != null && input.daily !== "";
  if (hasEvery === hasDaily) throw invalid('Say when: either every (like "30m" or "2h") or daily (a time like "09:00"), not both.');
  const out: ReturnType<typeof reminderWhen> = {};
  if (hasEvery) {
    if (typeof input.every !== "string" || !/^\d{1,4}[mhd]$/.test(input.every)) throw invalid('every is a number and a unit: "15m", "2h" or "1d".');
    out.every = input.every;
  } else {
    if (typeof input.daily !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.daily)) throw invalid('daily is a 24-hour time such as "09:00".');
    out.daily = input.daily;
  }
  if (input.tzOffsetMinutes != null) {
    const tz = Number(input.tzOffsetMinutes);
    if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) throw invalid("tzOffsetMinutes is the minutes ahead of UTC, between -840 and 840.");
    out.tzOffsetMinutes = tz;
  }
  return out;
}

/** The answer text from a worker model call: the chunks' text joined; an `error` chunk is thrown as written. */
export function modelAnswer(chunks: unknown): string {
  const list = Array.isArray(chunks) ? (chunks as { type?: string; text?: string; message?: string }[]) : [];
  const failed = list.find((c) => c?.type === "error");
  if (failed) throw new Error(failed.message ?? "The model could not answer.");
  return list.filter((c) => c?.type === "text").map((c) => c.text ?? "").join("");
}
