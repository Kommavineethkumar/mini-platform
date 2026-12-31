// Pure rules for the Platform tools worker: what an agent may ask for, and how answers are cut to size. No I/O.
import { dayKept, readDays, readRepeats, wallAt, type InZone, type Repeats } from "@mini/types/reminderDays";
import { canonicalZone } from "@mini/types/zones";

export const COMMANDS = ["git", "node", "npm", "pnpm", "python3", "cargo", "make", "ls", "cat", "grep", "rg", "wc", "head", "tail", "date", "uname", "which"] as const;
/** Longest text one shorten call takes, as the host's condense capability sets it. */
export const MAX_SHORTEN_CHARS = 100_000;
export const SHORTEN_LEVELS = ["short", "line"] as const;
export const SHORTEN_KINDS = ["reply", "article", "mail", "message", "trace", "text"] as const;
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
export const MAX_TEXT = 200_000;
export const MAX_VALUE_BYTES = 100_000;
export const MAX_TIMEOUT_MS = 600_000;
export const STORE_PREFIX = "agent:";
export const REMINDER_PREFIX = "reminder:";
export const REMINDER_ACTION = "platform.reminder.fire.v1";

export type Coded = Error & { code: "invalid_input" | "not_found" | "forbidden" | "conflict" };
export const coded = (code: Coded["code"], message: string): Coded => Object.assign(new Error(message), { code });
const invalid = (message: string) => coded("invalid_input", message);

/** Text cut to `max` characters, saying whether anything was dropped. */
export function clip(text: string, max = MAX_TEXT): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

// http or https, a host with no sign-in part (user@), then an optional path, query or fragment; no spaces or control characters.
// Checked by pattern, not with `URL`: the worker runtime (QuickJS) has no `URL`, so constructing one throws there for every address.
const WEB_ADDRESS = /^https?:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i;
const hasControl = (text: string) => { for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c < 0x20 || c === 0x7f) return true; } return false; };

/** A checked http(s) request for net.fetch. The host decides which addresses may be reached (private ones are refused there). */
export function webRequest(input: { method?: string; url?: unknown; headers?: unknown; body?: unknown }): { method: string; url: string; headers?: Record<string, string>; body?: string } {
  const method = String(input.method ?? "GET").toUpperCase();
  if (!(METHODS as readonly string[]).includes(method)) throw invalid(`The method must be one of ${METHODS.join(", ")}.`);
  if (typeof input.url !== "string" || !input.url.trim()) throw invalid("Give the full address, starting with https://.");
  const url = input.url.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme && scheme !== "https" && scheme !== "http") throw invalid("Only http and https addresses can be fetched.");
  if (!WEB_ADDRESS.test(url) || hasControl(url)) throw invalid("That is not a full web address. It should start with https://, name a host, and have no spaces or sign-in part.");
  const out: ReturnType<typeof webRequest> = { method, url };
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

// ---- An app as a project folder (docs/design/advanced-apps.md)

/** Programs a project may run, held to its folder with no network (`host.process` `confined`). `mini` checks and packs. */
export const PROJECT_COMMANDS = ["node", "npm", "python3", "mini"] as const;
export const STACKS = ["react-python", "react-node", "react-web"] as const;
const PROJECT = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;
/** npm's own rule for a name, with an optional version: never an address, a path or an option. */
const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[\^~]?[0-9a-z][0-9a-z.+-]*)?$/;

const projectFolder = (v: unknown): string => {
  if (typeof v !== "string" || !PROJECT.test(v)) throw invalid("The project is one folder in the workspace: 3 to 40 lowercase letters, digits and dashes.");
  return v;
};

export function newProject(input: { name?: unknown; title?: unknown; stack?: unknown }): { name: string; title: string; stack: string } {
  const name = projectFolder(input.name);
  if (!(STACKS as readonly unknown[]).includes(input.stack)) throw invalid(`The stack must be one of: ${STACKS.join(", ")}.`);
  const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 40) : name;
  return { name, title, stack: input.stack as string };
}

export function projectRun(input: { folder?: unknown; command?: unknown; args?: unknown; timeoutMs?: unknown }) {
  const cwd = projectFolder(input.folder);
  if (!(PROJECT_COMMANDS as readonly unknown[]).includes(input.command)) throw invalid(`Use one of: ${PROJECT_COMMANDS.join(", ")}. There is no shell: pass arguments one by one.`);
  const args = input.args ?? [];
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw invalid("Arguments must be a list of text values.");
  const t = Number(input.timeoutMs ?? 120_000);
  if (!Number.isFinite(t) || t < 1) throw invalid("The timeout must be a positive number of milliseconds.");
  return { command: input.command as string, args: args as string[], cwd, timeoutMs: Math.min(Math.floor(t), MAX_TIMEOUT_MS) };
}

/** A trial: the built app in a throwaway Mini that holds nothing else, held to the project's folder with no network. */
export function projectTry(input: { folder?: unknown; keep?: unknown }) {
  return { command: "mini", args: ["app", "try", ".", ...(input.keep === true ? ["--keep"] : [])], cwd: projectFolder(input.folder), timeoutMs: 7_200_000 };
}
/** What `mini app try` says once the app can be opened; null while it starts. */
export function trialReady(output: string): { url: string; version: string } | null {
  for (const line of output.split("\n")) {
    const at = line.indexOf('{"');
    if (at < 0 || !line.includes('"ready":true')) continue;
    try {
      const r = JSON.parse(line.slice(at)) as { url?: unknown; version?: unknown };
      if (typeof r.url === "string" && /^http:\/\/127\.0\.0\.1:\d+\//.test(r.url)) return { url: r.url, version: String(r.version ?? "") };
    } catch { /* a line cut in the middle: the next read has the rest */ }
  }
  return null;
}

/** npm install with the network on. Packages' own install scripts never run. */
export function projectPackages(input: { folder?: unknown; packages?: unknown }) {
  const cwd = projectFolder(input.folder);
  const packages = input.packages ?? [];
  if (!Array.isArray(packages) || packages.length > 20 || packages.some((p) => typeof p !== "string" || !PACKAGE.test(p))) throw invalid("Packages are at most 20 npm names, such as react or react@19.");
  return { command: "npm", args: ["install", "--ignore-scripts", "--git=git", "--no-audit", "--no-fund", "--", ...(packages as string[])], cwd, network: true, timeoutMs: 300_000 };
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
  if (id == null || id === "") return `r${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`; // two may be set in the same moment
  if (typeof id !== "string" || !ID_RE.test(id)) throw invalid("A reminder id is 1 to 40 letters, digits, dots, dashes or underscores.");
  return id;
}

/** The schedule a reminder asks for: exactly one of `every` ("15m", "2h", "1d") or `daily` ("HH:MM"), which `days` may narrow. */
export function reminderWhen(input: { every?: unknown; daily?: unknown; days?: unknown; tzOffsetMinutes?: unknown }): { every?: string; daily?: string; days?: number[]; tzOffsetMinutes?: number } {
  const hasEvery = input.every != null && input.every !== "", hasDaily = input.daily != null && input.daily !== "";
  if (hasEvery === hasDaily) throw invalid('Say when: every (like "30m" or "2h"), daily (a time like "09:00") or at (a date and time), only one of them.');
  const out: ReturnType<typeof reminderWhen> = {};
  if (hasEvery) {
    if (typeof input.every !== "string" || !/^\d{1,4}[mhd]$/.test(input.every)) throw invalid('every is a number and a unit: "15m", "2h" or "1d".');
    out.every = input.every;
  } else {
    if (typeof input.daily !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.daily)) throw invalid('daily is a 24-hour time such as "09:00".');
    out.daily = input.daily;
  }
  if (input.days != null) {
    if (!Array.isArray(input.days) || !input.days.length || !input.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw invalid("days are whole numbers from 0 (Sunday) to 6 (Saturday), such as [1, 4] for Monday and Thursday.");
    if (!hasDaily) throw invalid("days go with daily, the time on those days.");
    const days = readDays(input.days);
    if (days) out.days = days;
  }
  if (input.tzOffsetMinutes != null) {
    const tz = Number(input.tzOffsetMinutes);
    if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) throw invalid("tzOffsetMinutes is the minutes ahead of UTC, between -840 and 840.");
    out.tzOffsetMinutes = tz;
  }
  return out;
}

/** The host's timer wakes a worker every so many minutes and has no "once", so a one-time reminder is an entry that is taken off when it has
 *  shown. A day further than the host's longest wait is reached in steps. */
const ONCE_MAX_MINUTES = 7 * 24 * 60;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
/** The moment a one-time reminder is for (unix ms), or null when it repeats. It has to say its offset, so no time zone is guessed. */
/** `yearly`: it comes on that date each year, and 29 February can be four years off (eight around 2100). */
export function reminderAt(at: unknown, now: number, yearly = false): number | null {
  if (at == null || at === "") return null;
  const t = typeof at === "string" && AT_RE.test(at) ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(t)) throw invalid('at is a date and time with its offset, such as "2026-03-14T17:00+05:30".');
  if (t <= now - MINUTE_MS) throw invalid("That time has already passed. Pick a later one.");
  if (t > now + (yearly ? 8 : 1) * 366 * 24 * 60 * MINUTE_MS) throw invalid("Pick a time within a year.");
  return t;
}
/** How a reminder for a moment comes again: by the month or the year, on which day of the month, at which minute of the day, and where. */
export interface Again { repeats: Repeats; day: number; minute: number; zone: InZone }
export function reminderAgain(input: { at?: unknown; repeats?: unknown; day?: unknown; timeZone?: unknown }, at: number | null): Again | null {
  if (input.repeats == null || input.repeats === "") return null;
  const repeats = readRepeats(input.repeats);
  if (!repeats) throw invalid('repeats is "month" or "year".');
  if (at === null || typeof input.at !== "string") throw invalid("repeats goes with at, the first time it shows.");
  if (input.day != null && !(Number.isInteger(input.day) && Number(input.day) >= 1 && Number(input.day) <= 31)) throw invalid("day is a day of the month, from 1 to 31.");
  const named = input.timeZone == null || input.timeZone === "" ? undefined : typeof input.timeZone === "string" ? canonicalZone(input.timeZone) : null;
  if (named === null) throw invalid('timeZone is a time zone such as "Asia/Kolkata".');
  const [, sign, h, m] = /([+-])(\d{2}):(\d{2})$/.exec(input.at) ?? [];
  const zone = named ?? (sign ? (Number(h) * 60 + Number(m)) * (sign === "-" ? -1 : 1) : 0), wall = wallAt(at, zone);
  return { repeats, day: dayKept(wall, input.day == null ? undefined : Number(input.day)), minute: wall.minute, zone };
}
/** How many minutes the timer waits: to the moment itself, or as far towards it as one wait goes. The host counts from the start of this minute. */
export const reminderWait = (at: number, now: number): number => Math.max(1, Math.min(ONCE_MAX_MINUTES, Math.ceil(at / MINUTE_MS) - Math.floor(now / MINUTE_MS)));
/** Its time has come, as closely as a timer that looks once a minute can tell. */
export const reminderDue = (at: number, now: number): boolean => at - now < MINUTE_MS;

/** One time left out of a reminder that repeats: the moment that is not shown, and the one after it, which is (unix ms). */
export interface Skip { at: number; next: number }
const EVERY_MS: Record<string, number> = { m: MINUTE_MS, h: 60 * MINUTE_MS, d: DAY_MS };
/** Leaves out `at`, the next time the host gave. The one after it is counted the way the host counts: by the clock, that many minutes ahead of UTC. */
export function skipOf(when: { every?: string; daily?: string; days?: number[] }, at: number, ahead: number): Skip {
  if (when.every) return { at, next: at + Number.parseInt(when.every, 10) * (EVERY_MS[when.every.slice(-1)] ?? MINUTE_MS) };
  let next = at + DAY_MS;
  while (when.days?.length && !when.days.includes(new Date(next + ahead * MINUTE_MS).getUTCDay())) next += DAY_MS;
  return { at, next };
}
/** True until the one after the skipped one is due. The host counts "every" from the minute it woke in, so that one can come a little early. */
export const stillSkipping = (skip: Skip | undefined, at: number): skip is Skip => !!skip && at < skip.next - Math.min(1.5 * MINUTE_MS, (skip.next - skip.at) / 2);

/** The answer text from a worker model call: the chunks' text joined; an `error` chunk is thrown as written. */
export function modelAnswer(chunks: unknown): string {
  const list = Array.isArray(chunks) ? (chunks as { type?: string; text?: string; message?: string }[]) : [];
  const failed = list.find((c) => c?.type === "error");
  if (failed) throw new Error(failed.message ?? "The model could not answer.");
  return list.filter((c) => c?.type === "text").map((c) => c.text ?? "").join("");
}

/** A checked request for condense: the text, a level (short unless given) and what kind of text it is (text unless given). */
export function shortenRequest(input: { text?: unknown; level?: unknown; kind?: unknown }): { text: string; level: (typeof SHORTEN_LEVELS)[number]; kind: (typeof SHORTEN_KINDS)[number] } {
  if (typeof input.text !== "string" || !input.text.trim()) throw invalid("Give the text to shorten.");
  if (input.text.length > MAX_SHORTEN_CHARS) throw invalid(`Shorten at most ${MAX_SHORTEN_CHARS} characters at a time. Send the first part of a longer text.`);
  const level = SHORTEN_LEVELS.find((l) => l === (input.level ?? "short"));
  if (!level) throw invalid(`level is one of: ${SHORTEN_LEVELS.join(", ")}.`);
  const kind = SHORTEN_KINDS.find((k) => k === (input.kind ?? "text"));
  if (!kind) throw invalid(`kind is one of: ${SHORTEN_KINDS.join(", ")}.`);
  return { text: input.text, level, kind };
}
