// Page checks as they are kept on this device, in the Browser's own storage: one entry per check, one for its results, one for the
// last failing picture. Also the file a check is saved to and opened from, and what other apps are told. Everything read back is
// checked field by field, because a file can come from anyone. Pure.
import { clean, keepUrl, mustNotKeep, pageMustNotKeep, safeLine } from "./redact";
import { blanksUsed, cleanStep, isBlankName, STEPS_MAX, type Blank, type Step } from "./steps";
import type { Outcome, StepResult } from "./replay";

export const CHECK_PREFIX = "browser.pageChecks.item.";
export const RUNS_PREFIX = "browser.pageChecks.runs.";
export const PICTURE_PREFIX = "browser.pageChecks.picture.";
export const CHECKS_MAX = 200, RUNS_MAX = 20;
/** The longest side and the most characters of the one picture kept per check. */
export const PICTURE_SIDE = 1200, PICTURE_CHARS = 700_000;

export interface PageCheck { v: 1; id: string; name: string; steps: Step[]; blanks: Blank[]; at: number; /** The page's width when it was recorded, in its own pixels. */ width?: number; /** The project profile it was recorded in: it runs there too. Never in a file. */ profile?: string }
/** One result as a small fact. */
export interface RunFact { ok: boolean; at: number; ms: number; said: string; stopped?: true }
/** The last run in full. */
export interface LastRun extends RunFact { steps: StepResult[]; instead?: string; errors: string[]; /** Null: this engine can't read the console. */ errorsKnown: boolean; url?: string; width?: number; hasPicture: boolean }
export interface CheckRuns { facts: RunFact[]; last?: LastRun }
export interface Picture { at: number; mime: "image/jpeg" | "image/png"; data: string; w: number; h: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, max = Number.MAX_SAFE_INTEGER): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : 0);
export const checkName = (v: unknown): string => clean(v, 80);

/** The blanks a check asks for: every one its steps use, with the default it had. */
export function blanksFor(steps: readonly Step[], had: readonly Blank[]): Blank[] {
  return blanksUsed(steps).slice(0, 30).map((name) => { const d = had.find((b) => b.name === name)?.default; return d === undefined ? { name } : { name, default: d }; });
}
/** A check read from storage or a file. Null when it is not one, or when a step in it is not one Mini could run. */
export function parseCheck(raw: unknown, id?: string): PageCheck | null {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length > STEPS_MAX) return null;
  const own = id ?? (typeof raw.id === "string" && /^[\w-]{1,60}$/.test(raw.id) ? raw.id : "");
  const name = checkName(raw.name);
  if (!own || !name) return null;
  // A step keeps the id it has, so what points at a step (an offer to repair it, an open editor) never slides to its neighbour.
  const taken = new Set<string>();
  const idFor = (s: unknown, i: number): string => {
    const own = isObj(s) && typeof s.id === "string" && /^s\d{1,6}$/.test(s.id) ? s.id : "";
    let id = own && !taken.has(own) ? own : `s${i + 1}`;
    for (let n = 100_000; taken.has(id); n++) id = `s${n + i}`;
    taken.add(id);
    return id;
  };
  const steps = raw.steps.map((s, i) => cleanStep(s, idFor(s, i)));
  if (steps.some((s) => !s)) return null;
  const had = (Array.isArray(raw.blanks) ? raw.blanks : []).filter(isObj).filter((b) => typeof b.name === "string" && isBlankName(b.name)).map((b): Blank => ({ name: b.name as string, ...(typeof b.default === "string" && !mustNotKeep(b.default) ? { default: b.default.slice(0, 2000) } : {}) }));
  const width = num(raw.width, 20_000);
  return { v: 1, id: own, name, steps: steps as Step[], blanks: blanksFor(steps as Step[], had), at: num(raw.at), ...(width ? { width } : {}), ...(typeof raw.profile === "string" && /^project-[\w-]{1,100}$/.test(raw.profile) ? { profile: raw.profile } : {}) };
}
export function parseRuns(raw: unknown): CheckRuns {
  if (!isObj(raw)) return { facts: [] };
  const fact = (f: Record<string, unknown>): RunFact => ({ ok: f.ok === true, at: num(f.at), ms: num(f.ms), said: clean(f.said, 300), ...(f.stopped === true ? { stopped: true as const } : {}) });
  const facts = (Array.isArray(raw.facts) ? raw.facts : []).filter(isObj).map(fact).slice(0, RUNS_MAX);
  const l = raw.last;
  if (!isObj(l) || !Array.isArray(l.steps)) return { facts };
  const steps = l.steps.filter(isObj).slice(0, STEPS_MAX).map((s, i): StepResult => ({ id: `s${i + 1}`, say: clean(s.say, 300), state: s.state === "passed" || s.state === "failed" ? s.state : "skipped", ms: num(s.ms), ...(clean(s.note, 300) ? { note: clean(s.note, 300) } : {}) }));
  const instead = clean(l.instead, 300), url = keepUrl(l.url), width = num(l.width, 20_000);
  return { facts, last: { ...fact(l), steps, ...(instead ? { instead } : {}), errors: (Array.isArray(l.errors) ? l.errors : []).map((e) => clean(e, 320)).filter(Boolean).slice(0, 10), errorsKnown: l.errorsKnown === true, ...(url ? { url } : {}), ...(width ? { width } : {}), hasPicture: l.hasPicture === true } };
}
export function parsePicture(raw: unknown): Picture | null {
  if (!isObj(raw) || (raw.mime !== "image/jpeg" && raw.mime !== "image/png") || typeof raw.data !== "string" || raw.data.length > PICTURE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(raw.data)) return null;
  return { at: num(raw.at), mime: raw.mime, data: raw.data, w: num(raw.w), h: num(raw.h) };
}

/** The same line several times is one line that says so. */
const grouped = (lines: readonly string[]): string[] => [...new Set(lines)].map((l) => { const n = lines.filter((x) => x === l).length; return n > 1 ? `${l} (${n} times)` : l; });
/** The results with one more run in front, the oldest beyond `RUNS_MAX` dropped. */
export function addRun(runs: CheckRuns, o: Outcome, more: { at: number; errors: readonly unknown[] | null; url?: string; width?: number; hasPicture: boolean }): CheckRuns {
  const fact: RunFact = { ok: o.ok, at: more.at, ms: Math.round(o.ms), said: o.said, ...(o.stopped ? { stopped: true as const } : {}) };
  const url = keepUrl(more.url)?.replace(/\?.*$/, "");
  return {
    facts: [fact, ...runs.facts].slice(0, RUNS_MAX),
    last: { ...fact, steps: o.steps.map((s) => ({ ...s, ms: Math.round(s.ms) })), ...(o.instead ? { instead: o.instead } : {}), errors: grouped((more.errors ?? []).map((e) => safeLine(e)).filter(Boolean)).slice(0, 10), errorsKnown: more.errors !== null, ...(url ? { url } : {}), ...(more.width ? { width: Math.round(more.width) } : {}), hasPicture: more.hasPicture },
  };
}

/** Where a check starts: the site its first page is on. */
export function startHost(c: Pick<PageCheck, "steps">): string {
  const first = c.steps.find((s) => s.do === "open");
  try { return first?.do === "open" ? new URL(first.url).host : ""; } catch { return ""; }
}
/** A name to offer for a new check: what the page is called, else its site. */
export const suggestName = (title: string, host: string): string => { const t = clean(title, 60); return t && !pageMustNotKeep(t) ? t : host || "Page check"; };

/** The values of a run: each blank's own default under what was given. Values for blanks it does not have are left out. */
export function valuesFor(c: Pick<PageCheck, "blanks">, given: unknown): Record<string, string> {
  const g = isObj(given) ? given : {}, out: Record<string, string> = {};
  for (const b of c.blanks) {
    const v = Object.hasOwn(g, b.name) && typeof g[b.name] === "string" ? (g[b.name] as string) : b.default;
    if (v !== undefined) out[b.name] = v.slice(0, 2000);
  }
  return out;
}

export interface ListedCheck { id: string; name: string; startHost: string; steps: number; inputs: Blank[]; last?: RunFact }
/**
 * What the list says of a stored check, for the worker, whose engine has no `URL`: the few fields it tells, each checked, and
 * nothing of the steps but how many there are. Null when it is not a check.
 */
export function listedFrom(raw: unknown, id: string, runs: CheckRuns): ListedCheck | null {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.steps) || !raw.steps.length || !/^[\w-]{1,60}$/.test(id)) return null;
  const name = checkName(raw.name), steps = raw.steps.filter(isObj), f = runs.facts[0];
  if (!name) return null;
  const opens = steps.find((s) => s.do === "open")?.url;
  const host = typeof opens === "string" ? /^https?:\/\/([^/?#@\s]{1,255})(?:[/?#]|$)/i.exec(opens)?.[1]?.toLowerCase() ?? "" : "";
  const inputs = (Array.isArray(raw.blanks) ? raw.blanks : []).filter(isObj).filter((b) => typeof b.name === "string" && isBlankName(b.name)).slice(0, 30)
    .map((b): Blank => ({ name: b.name as string, ...(typeof b.default === "string" && !mustNotKeep(b.default) ? { default: b.default.slice(0, 2000) } : {}) }));
  return { id, name, startHost: host.includes("{{") ? "" : host, steps: steps.filter((s) => s.do !== "blind").length, inputs, ...(f ? { last: { ok: f.ok, at: f.at, ms: f.ms, said: f.said } } : {}) };
}

// ------------------------------------------------------------------ files

export const FILE_KIND = "mini.pagecheck", FILE_CHARS_MAX = 600_000;
export const fileName = (c: Pick<PageCheck, "name">): string => `${c.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "page-check"}.pagecheck.json`;
export const toFile = (c: PageCheck): string => `${JSON.stringify({ kind: FILE_KIND, v: 1, name: c.name, steps: c.steps.map(({ id: _, ...s }) => s), blanks: c.blanks, ...(c.width ? { width: c.width } : {}) }, null, 2)}\n`;
export function fromFile(text: string, id: string, now: number): PageCheck | "too_big" | "not_ours" | "not_whole" {
  if (text.length > FILE_CHARS_MAX) return "too_big";
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return "not_ours"; }
  if (!isObj(raw) || raw.kind !== FILE_KIND) return "not_ours";
  const c = parseCheck({ ...raw, at: now, profile: undefined }, id);
  return c ?? "not_whole";
}
export const FILE_SAY = {
  too_big: "That file is too big to be a page check.",
  not_ours: "That file isn't a page check saved from Mini.",
  not_whole: "That page check has steps this Mini doesn't know, so it wasn't opened.",
} as const;

// ------------------------------------------------------------------ the report

const MARK: Record<StepResult["state"], string> = { passed: "Passed", failed: "FAILED", skipped: "Not run", waiting: "Not run", running: "Not run" };
/** The steps of a run as the report numbers them: one text per step, with its note on a line of its own. */
export const stepLines = (steps: readonly StepResult[]): string[] =>
  steps.map((s, i) => `${i + 1}. ${s.say} (${MARK[s.state]}${s.state === "passed" || s.state === "failed" ? `, ${s.ms} ms` : ""})${s.note ? `\n   ${s.note}` : ""}`);
/**
 * The last run as plain text for a bug ticket: what was done, where it stopped, what was there, and the page's own errors. `other`:
 * its steps cut to fit somewhere, what to say of the picture there ("" for nothing), and the calls to a server that failed.
 */
export function reportText(name: string, r: LastRun, when: string, other: { steps?: readonly string[]; picture?: string; calls?: readonly string[] } = {}): string {
  const out = [`${r.said}`, "", `Page check: ${name}`, `When: ${when}`];
  if (r.url) out.push(`Page at the end: ${r.url}`);
  if (r.width) out.push(`Page width: ${r.width} px`);
  out.push("", "Steps", ...(other.steps ?? stepLines(r.steps)));
  out.push("", r.errorsKnown ? (r.errors.length ? "Errors the page reported" : "The page reported no errors.") : "This browser engine can't list the page's errors.");
  r.errors.forEach((e) => { out.push(`- ${e}`); });
  if (other.calls?.length) out.push("", "Calls to a server that failed during the run", ...other.calls.map((c) => `- ${c}`));
  const picture = other.picture ?? (r.hasPicture ? "A picture of the failing step is kept in Mini." : "");
  if (picture) out.push("", picture);
  return `${out.join("\n")}\n`;
}

// ------------------------------------------------------------------ who may ask

/** The caller of an action, as the host verified it. */
export interface Caller { actor?: { kind?: string; appId?: string } | null; task?: string | null }
/**
 * Page checks belong to the person: their names, addresses and values are the person's, and a run presses and types on sites they
 * are signed in to. So the person may ask, and Mini's own apps for them (the Tests app), with no agent run behind the call. An
 * agent, an outside assistant and every other app are refused, for the list as well.
 */
export function mayUseChecks(c: Caller | undefined): boolean {
  if (!c) return false;
  if (c.task) return false;
  const a = c.actor;
  return a?.kind === "user" || (a?.kind === "app" && /^dev\.mini\.[a-z0-9.-]+$/.test(a.appId ?? "") && a.appId !== "dev.mini.agent");
}
export const REFUSED = "Page checks are the person's own. An agent can't list, run or record them.";
export const TURNED_OFF = "Turn on Page checks in Labs first.";
