// `coding.checks` v1 (docs/INTEGRATION.md): how the commands a chat waits for went. A chat of the Agent was asked about a command
// that failed, changed files and offered to run that command again; Terminal says here what came of it. A frame link relayed by the
// shell: Terminal provides, the Agent consumes.
//
// It holds only commands the Agent itself named, each beside the chat id the Agent gave with it: nothing else that ran is told.
// Nothing runs and nothing is sent by it. `result` answers with the text a person's press on "Add the result" puts in the message
// box of that chat, what looks like a secret covered, as with "Ask the Agent" in Terminal.

export const CHECKS_LINK = "coding.checks";
export const CHECKS_VERSION = "1.0.0";
export const CHECKS_RANGE = "^1.0.0";
/** Tell how this command goes in this session from now on (`CheckFollow`). */
export const CHECKS_FOLLOW = "follow";
/** The words and the attachment about the last run (`{ chat }`, answered with `CheckResult`). */
export const CHECKS_RESULT = "result";
export const CHECKS_LIMITS = { checks: 8, command: 2000, path: 4096, id: 200, count: 9999, prompt: 200, title: 80, text: 40_000 } as const;

export interface CodingCheck {
  /** The chat it is for, as the Agent named it. */
  chat: string;
  command: string;
  /** The folder it ran in, "" when that is not known. */
  folder: string;
  running: boolean;
  /** Unix ms. When the last run that ended began and ended, and with what. Null: none has ended yet. */
  last: { startedAt: number; endedAt: number; exit: number; /** The errors it named, null when none were read. */ errors: number | null } | null;
}
export interface CheckFollow { chat: string; command: string; cwd?: string; session: string; /** Unix ms: only a run that began after this counts. */ since: number }
export type CheckResult = { ok: true; prompt: string; attachment: { kind: "terminal"; title: string; text: string; ran?: unknown } } | { ok: false; say: string };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** One line with nothing a person could not see, or null. */
const line = (v: unknown, max: number): string | null => (typeof v === "string" && v && v.length <= max && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v) ? v : null);
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null);
const MAX = Number.MAX_SAFE_INTEGER;
/** An id the Agent makes: opaque to Terminal, and never shown. */
export const checkId = (v: unknown): string | null => (typeof v === "string" && /^[\x21-\x7e]{1,200}$/.test(v) ? v : null);

/** A provider's state as a consumer reads it. Never throws: an entry that is not whole is dropped. */
export function parseChecks(v: unknown): CodingCheck[] {
  const s = rec(v);
  if (s?.v !== 1 || !Array.isArray(s.checks)) return [];
  return s.checks.slice(0, CHECKS_LIMITS.checks).flatMap((x): CodingCheck[] => {
    const c = rec(x), chat = checkId(c?.chat), command = line(c?.command, CHECKS_LIMITS.command), l = rec(c?.last);
    if (!c || !chat || !command) return [];
    const startedAt = whole(l?.startedAt, 0, MAX), endedAt = whole(l?.endedAt, 0, MAX), exit = whole(l?.exit, 0, 255);
    return [{
      chat, command, folder: line(c.folder, CHECKS_LIMITS.path) ?? "", running: c.running === true,
      last: startedAt === null || endedAt === null || exit === null ? null : { startedAt, endedAt, exit, errors: whole(l?.errors, 1, CHECKS_LIMITS.count) },
    }];
  });
}

/** What a consumer asks to follow, as the provider reads it; null when any of it is malformed. */
export function parseFollow(v: unknown): CheckFollow | null {
  const f = rec(v), chat = checkId(f?.chat), command = line(f?.command, CHECKS_LIMITS.command), session = checkId(f?.session), since = whole(f?.since, 0, MAX);
  const cwd = f?.cwd === undefined ? "" : line(f.cwd, CHECKS_LIMITS.path);
  return chat && command && session && since !== null && cwd !== null ? { chat, command, session, since, ...(cwd ? { cwd } : {}) } : null;
}

export function parseCheckResult(v: unknown): CheckResult {
  const r = rec(v), a = rec(r?.attachment);
  if (r?.ok === true && typeof r.prompt === "string" && typeof a?.text === "string" && typeof a.title === "string") {
    return { ok: true, prompt: r.prompt.slice(0, CHECKS_LIMITS.prompt), attachment: { kind: "terminal", title: a.title.slice(0, CHECKS_LIMITS.title), text: a.text.slice(0, CHECKS_LIMITS.text), ...(a.ran === undefined ? {} : { ran: a.ran }) } };
  }
  return { ok: false, say: typeof r?.say === "string" && r.say ? r.say.slice(0, 300) : "Terminal could not say how it went. Look there" };
}
