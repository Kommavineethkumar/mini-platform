// "It worked before": the files that changed since a command last passed, as Terminal hands them to the Editor (`show.changes` with
// `since`, CONTRACT § 3.8), and as it answers the Editor about a run of the Editor's own (`coding.lastrun`, `ended`). For each file
// it says how it was at that run: its text when Terminal kept it, else git's own id of it (the Editor asks git, and shows a text only
// when it has that id), or why it is not known. Plain data in and out; what comes from outside is never trusted.

export const SINCE_LIMITS = { files: 200, path: 4096, command: 2000, text: 256 * 1024, texts: 1024 * 1024, failed: 40_000, title: 80 } as const;

/** Why how it was is not known: it may hold passwords or keys, it was too large (or there were too many), or it is not text. */
export type WhyNot = "secret" | "large" | "nottext";
export type Was =
  | { text: string }
  /** As git has it under this id: in `commit`, or staged. */
  | { blob: string }
  /** It was not there. */
  | { none: true }
  | { why: WhyNot };
export interface SinceFile { /** From the top of the workspace folder. */ path: string; was: Was; /** It is not there now. */ gone?: true }
export interface SincePass {
  command: string;
  /** Unix ms. */
  passedAt: number;
  /** The folder of the project inside the workspace folder, "" for that folder itself, and the commit it was on. */
  top: string;
  commit: string | null;
  files: SinceFile[];
  /** Changed files that are not listed. */
  more?: number;
  /** What failed now, as "Ask the Agent" hands it over: what looks like a secret is covered. */
  failed?: { title: string; text: string; ran?: unknown };
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const id = (v: unknown): string | null => (typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v) ? v : null);
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null);
const MAX = Number.MAX_SAFE_INTEGER;
/** A path inside the workspace folder, never out of it. */
const inside = (v: unknown, top = false): string | null =>
  (typeof v === "string" && (top || v) && v.length <= SINCE_LIMITS.path && !/\p{Cc}|\\/u.test(v) && !v.startsWith("/") && (!v || v.split("/").every((p) => p && p !== "." && p !== "..")) ? v : null);

function wasOf(v: unknown): Was | null {
  const w = rec(v), blob = id(w?.blob);
  if (typeof w?.text === "string") return w.text.length <= SINCE_LIMITS.text ? { text: w.text } : { why: "large" };
  if (blob) return { blob };
  if (w?.none === true) return { none: true };
  return w?.why === "secret" || w?.why === "large" || w?.why === "nottext" ? { why: w.why } : null;
}

/** What a hand-off or an answer says, or undefined when any part that matters is malformed. A file that can't be read is left out. */
export function parseSincePass(v: unknown): SincePass | undefined {
  const s = rec(v), top = inside(s?.top, true), f = rec(s?.failed);
  if (!s || top === null || typeof s.command !== "string" || !s.command.trim() || s.command.length > SINCE_LIMITS.command) return undefined;
  if (typeof s.passedAt !== "number" || !Number.isFinite(s.passedAt) || s.passedAt <= 0 || !Array.isArray(s.files)) return undefined;
  let room: number = SINCE_LIMITS.texts;
  const seen = new Set<string>(), files = s.files.slice(0, SINCE_LIMITS.files).flatMap((x): SinceFile[] => {
    const r = rec(x), path = inside(r?.path);
    let was = wasOf(r?.was);
    if (!path || !was || seen.has(path)) return [];
    if ("text" in was) { room -= was.text.length; if (room < 0) was = { why: "large" }; }
    seen.add(path);
    return [{ path, was, ...(r?.gone === true ? { gone: true as const } : {}) }];
  });
  if (!files.length) return undefined;
  const more = typeof s.more === "number" && Number.isSafeInteger(s.more) && s.more > 0 ? s.more : 0;
  return {
    command: s.command, passedAt: s.passedAt, top, commit: id(s.commit), files, ...(more ? { more } : {}),
    ...(typeof f?.text === "string" && f.text ? { failed: { title: typeof f.title === "string" && f.title ? f.title.slice(0, SINCE_LIMITS.title) : "Terminal", text: f.text.slice(0, SINCE_LIMITS.failed), ...(f.ran === undefined ? {} : { ran: f.ran }) } } : {}),
  };
}

// ------------------------------------------------------------------ a run of the Editor's own (`coding.lastrun`, `ended`)

export interface RunEnded { command: string; cwd: string; exit: number; endedAt: number }
/** `passedAt`: when it last passed. `changed`: how many files are different since, null when that is not known. `since`: those files, when there are some. */
export interface RunSince { passedAt: number; changed: number | null; since?: SincePass }
/** What the Editor tells, as Terminal reads it; null when any of it is malformed. */
export function parseRunEnded(v: unknown): RunEnded | null {
  const r = rec(v), exit = whole(r?.exit, 0, 255), endedAt = whole(r?.endedAt, 1, MAX);
  return exit !== null && endedAt !== null && typeof r?.command === "string" && r.command.trim() !== "" && r.command.length <= 2000 && !/\p{Cc}/u.test(r.command) && typeof r.cwd === "string" && r.cwd.length <= 4096 && !/\p{Cc}/u.test(r.cwd)
    ? { command: r.command, cwd: r.cwd, exit, endedAt } : null;
}
/** What `ended` answers, as the Editor reads it: null when there is nothing to say. */
export function parseRunSince(v: unknown): RunSince | null {
  const r = rec(v), passedAt = whole(r?.passedAt, 1, MAX), since = parseSincePass(r?.since);
  return passedAt === null ? null : { passedAt, changed: whole(r?.changed, 0, MAX), ...(since ? { since } : {}) };
}

/** "20 minutes ago", for a time that is known to the minute. */
export function agoWords(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000), of = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  return min < 1 ? "just now" : min < 60 ? of(min, "minute") : min < 48 * 60 ? of(Math.floor(min / 60), "hour") : of(Math.floor(min / 1440), "day");
}
/** `changed`: how many files, null when that is not known. */
export function sinceWords(at: number, now: number, changed: number | null): string {
  const passed = `Passed ${agoWords(at, now)}.`;
  return changed === null ? `${passed} Which files changed since can't be told.` : `${passed} ${changed === 0 ? "No file of the project" : `${changed.toLocaleString("en-US")} ${changed === 1 ? "file" : "files"}`} changed since.`;
}
