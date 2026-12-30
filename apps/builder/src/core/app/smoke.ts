// The smoke run of an html app (build plan §1.10). The app runs twice in a hidden frame, once Empty and once With sample data
// (up to 3 records per `app:` key, from the first save the Empty run sees). In the frame a script stubs the dialogs, fills the text
// fields with "Test" and presses Enter, presses every visible button that is not delete-like (at most 40), checks the layout at
// rest, and reports back. Each run has a 15 s deadline.
//
// This is a quality signal, not a security gate: the report comes from the app's own realm, so the app could fake it. Security
// comes from the CSP, the sandbox and the derived capabilities.
//
// Pure TypeScript: `smokeDoc` only produces the frame's document, and `runSmoke` takes the frame as a callback. The frame itself
// lives in ui/usePreview.ts (`runSmokeInFrame`).
import { buildAppDoc } from "../preview";
import type { FixtureRun, FixtureStep } from "../workshop";
import { syntaxProblem } from "./check";
import type { SmokeProblem } from "./engine";
import { pageLanguage, wordsFor } from "./language";
import { actionWords, saidThere } from "./words";
import { byWeight, EASE_LIMITS, EASE_PASS, type EaseFinding, type EaseMode, type EaseReport, easeLine, easeProblems, easeScript, readEase } from "./ease";
import { AS_IT_OPENS, CLEAR_LIMITS, CLEAR_PASS, clearLine, type ClearMode, type ClearPart, clearParts, clearScript } from "./clear";
import { screenTabs } from "../screens";
import { EVERYDAY_ERROR, EVERYDAY_PASS, OWN_ERROR, type EverydayMode, type EverydayReport, everydayLine, everydayProblems, everydayScript, readEveryday, withKept } from "./flows";
import { jobScript } from "./jobFrame";
import { type JobMode, runJobs } from "./jobRun";
import { type JobResult, type JobTest, testProblems } from "./jobTests";
import { RECORD_PREFIX, SEEDED_KEY, tablesOf } from "./records";
import { MAX_SEEN_BOXES, MAX_SEEN_TEXTS, readSeen, type Seen, type SeenScreens } from "./seen";
import { ownKv } from "../testData";
import { armedEarlier, armedTries } from "./tries";
import { isPreviewNote, UNCAUGHT_MESSAGE } from "./uses";
import { MAX_TRY_STEPS, type TryStep } from "./planread";

export const SMOKE_FIXTURE = "Smoke run";
/**
 * No `allow-modals`: the frame stubs the dialogs itself, and a hidden frame must never block Builder (plan-review item 9).
 * `allow-forms`, as the installed frame has: without it the browser drops a form's submit before the app hears it, so a working
 * Save button looks broken here. Nothing is sent anywhere: the page's CSP keeps `form-action 'none'`.
 */
export const SMOKE_SANDBOX = "allow-scripts allow-forms";
/**
 * How the smoke frame sits in Builder's page. It is laid out (a display:none frame has no layout, so every size would read 0) and
 * inside the viewport with `visibility` left alone, because Chromium throttles the timers of a cross-origin frame (an
 * `allow-scripts` srcdoc frame is one) that is hidden or off screen to about one tick a second: each 40 ms step then takes 1 s, and
 * an app with a few dozen buttons misses the deadline. `opacity:0`, `pointer-events:none` and a negative z-index keep it unseen and
 * out of the way without counting as hidden.
 */
export const SMOKE_FRAME_STYLE =
  "position:fixed;left:0;top:0;width:min(1280px,100vw);height:min(800px,100vh);border:0;opacity:0;pointer-events:none;z-index:-1";
/** The same frame for the look at a narrow window: as narrow as Mini lets an app's window or a side pane get. */
export const SMOKE_NARROW_PX = 390;
/** The largest of the sizes in Settings, General, Text size: the narrow look sees the app with it too (textRoom.ts). */
export const SMOKE_LARGE_TEXT = 1.3;
export const SMOKE_NARROW_STYLE = SMOKE_FRAME_STYLE.replace("width:min(1280px,100vw)", `width:${SMOKE_NARROW_PX}px`);
export const SMOKE_DEADLINE_MS = 15_000;
export const TIMEOUT_MESSAGE = "The app took too long to start.";
export const MAX_PRESSES = 40;
/** Buttons whose words match this are never pressed, so a run does not throw away what the app just saved. */
export const SKIP_PRESS = /delete|remove|clear|reset/i;
/** Smallest height, in px, of a button or field that is easy to press. */
export const MIN_TARGET_PX = 28;
export const SAMPLE_RECORDS = 3;
/** Most characters of the page's text a failed worked example tells. */
export const MAX_SAW_CHARS = 300;
export const PASS_NAMES = { empty: "Empty", sample: "With sample data", fresh: "Started fresh", narrow: "Narrow window" } as const;
/**
 * The "Started fresh" seed: the app is told it already put in its sample content, so it opens on its real empty state
 * (apps seed themselves on first run, and "Clear" is never pressed).
 */
export const FRESH_SEED: Readonly<Record<string, string>> = { "app:seeded": "1" };
/**
 * The theme a pass runs in: the Started fresh pass (exactly `FRESH_SEED`) runs dark, the others light, so every layout
 * check (contrast, clipped labels, empty charts, narrow controls) is measured in both themes with no extra pass.
 */
export function themeOf(seed: Readonly<Record<string, string>>): "light" | "dark" {
  const keys = Object.keys(seed);
  return keys.length === 1 && seed["app:seeded"] === FRESH_SEED["app:seeded"] ? "dark" : "light";
}
/** Most problems of one code in a result; more only repeats the point. */
const MAX_PER_CODE = 5;
/** Longest report payload the frame may send (saved data included). */
export const MAX_REPORT_CHARS = 2_000_000;

export type LayoutCode =
  | "layout.hidden"
  | "layout.small"
  | "layout.overlap"
  | "layout.overflow"
  | "layout.clipped"
  | "layout.contrast"
  | "layout.blank"
  | "layout.plot"
  | "layout.nomarks"
  | "layout.narrow"
  | "layout.squeezed";
const LAYOUT_CODES: ReadonlySet<string> = new Set<LayoutCode>([
  "layout.hidden",
  "layout.small",
  "layout.overlap",
  "layout.overflow",
  "layout.clipped",
  "layout.contrast",
  "layout.blank",
  "layout.plot",
  "layout.nomarks",
  "layout.narrow",
  "layout.squeezed",
]);
/** What the narrow look reports. Colours and sizes are the same there as at desktop width, so only what the width changes counts. */
const NARROW_CODES: ReadonlySet<string> = new Set<LayoutCode>(["layout.overlap", "layout.overflow", "layout.clipped", "layout.squeezed"]);
/** Narrowest a filled text field may be before its value cannot be read, in px. */
export const MIN_FIELD_PX = 56;

/** How the brief's worked example (its TRY steps) went in the first-launch run. */
export interface TryReport {
  /** Steps run before the first that failed, or all of them. */
  done: number;
  total: number;
  /** The first step that failed: `after` is true when a press or fill came before it (the start state was as planned). */
  failed?: {
    step: string; after: boolean; last?: string; saw?: string;
    /** The part that still shows what should be gone. */
    at?: string;
    /** An earlier step added the first record of the person's own, and the examples had gone by then. */
    own?: true;
  };
}
/** What the app had saved on its first launch, before anything was pressed. */
export interface LaunchReport {
  /** Reminders in "app:reminders" that are still to come. */
  reminders: number;
  /** "app:widget" was saved. */
  widget: boolean;
}
export interface SmokeError {
  message: string;
  /** 1-based line in the app's html, when known. */
  line: number | null;
  /** The text of the last button pressed before the error. */
  trigger?: string;
}
/** What one run in the frame reports. */
export interface SmokePass {
  errors: SmokeError[];
  /** The app's script could not be read at all. */
  syntax?: { message: string; line: number | null };
  /** Words on the page that no person should meet, with those around them: "due null". */
  odd?: string[];
  warnings: Array<{ code: LayoutCode; label: string; narrow?: true; larger?: true }>;
  pressed: string[];
  skipped: string[];
  filled: number;
  /** What the app saved first (or, failing that, at the end), keyed as the app names it. */
  saved: Record<string, string>;
  /** The worked example, when the run had TRY steps. */
  tried?: TryReport;
  /** The first launch, in the run that starts with nothing saved. */
  launch?: LaunchReport;
  /** What the first screen shows, in the first launch and the narrow look: for the design review. */
  seen?: Seen;
  /** Everyday use (flows.ts), in the frames that ran it. */
  everyday?: EverydayReport;
  /** Keyboard, screen reader and contrast (ease.ts), in the frame that looked. */
  ease?: EaseReport;
}
export interface SmokeResult {
  run: FixtureRun;
  /** Errors start a repair turn (engine.ts); warnings are shown only. */
  problems: SmokeProblem[];
  /** The "With sample data" seed. */
  sample: Record<string, string>;
  /** The first screen as measured, at desktop width and in a narrow window. */
  seen?: SeenScreens;
  /** What came of using the app as a person does, when that was asked for and finished. */
  everyday?: EverydayReport;
  /** What a person with a keyboard or a screen reader meets, when that was asked for and finished. */
  ease?: EaseReport;
  /** What came of the app's own tests, when it has any and the app started. */
  tests?: JobResult[];
}
/** What a frame is for, when it isn't the ordinary run: using the app as a person does, one of its own tests, or a look in a narrow window, with nothing filled or pressed. */
export type FrameMode = EverydayMode | EaseMode | ClearMode | JobMode | { kind: "narrow" };
/**
 * Runs the app once in a frame with `seed` in its storage: pressing everything, or what `mode` says (hand it to `smokeDoc`; a
 * narrow look also needs `SMOKE_NARROW_STYLE`). Must reject or settle when `signal` aborts.
 */
export type SmokePassRunner = (seed: Record<string, string>, signal: AbortSignal, mode?: FrameMode) => Promise<SmokePass>;
export interface SmokeTiming {
  /** Wait after `load` before the first look, so the app's start-up (preload, ready listeners) is done. */
  settleMs: number;
  /** Wait after each press. */
  stepMs: number;
}
const TIMING: SmokeTiming = { settleMs: 150, stepMs: 40 };
/** Longest an everyday step waits for the page to show its result: a search box may wait a third of a second before it filters. */
const EVERYDAY_SHOW_MS = 600;
/** After a key press: a redraw, and the page's own help (easeHelp.ts), which waits a frame for it. */
const EASE_STEP_MS = 70;
/** After a press or typing in the look at empty and failed screens (clear.ts). */
const CLEAR_STEP_MS = 50;
/** The same for a test's button, field or result: an app may draw a chart or open a page first. */
const JOB_SHOW_MS = 1200;
const MAX_SAVED_VALUE = 256 * 1024;

const examplesEnd = (html: string): string => (html.includes(".examples(") ? SEEDED_KEY : "");
/** The frame's document: the app's preview (§1.9) with the smoke script booted on its store. */
export function smokeDoc(
  html: string,
  seed: Record<string, string>,
  channel: string,
  timing: SmokeTiming = TIMING,
  tries: readonly TryStep[] = Object.keys(seed).length === 0 ? armedTries(html) : [],
  mode?: FrameMode,
): string {
  const narrow = mode?.kind === "narrow";
  if (mode?.kind === "ease") return buildAppDoc(html, { theme: "light", kv: seed, smoke: easeScript({ channel, ...timing, stepMs: Math.max(timing.stepMs, EASE_STEP_MS), ...EASE_LIMITS }, screenTabs.toString()) }, channel);
  if (mode?.kind === "clear") {
    const cfg = { channel, part: mode.part, known: mode.known ?? [], opens: AS_IT_OPENS, ...timing, stepMs: Math.max(timing.stepMs, CLEAR_STEP_MS), showMs: EVERYDAY_SHOW_MS, ...CLEAR_LIMITS };
    return buildAppDoc(html, { theme: "light", kv: seed, smoke: clearScript(cfg, screenTabs.toString()), ...(mode.part === "slow" || mode.part === "look" ? { as: mode.part } : {}) }, channel);
  }
  if (mode?.kind === "job") {
    const code = wordsFor(pageLanguage(html));
    const steps = mode.steps.map((s) => ({ ...s, or: s.kind === "press" ? saidThere(s.name, code) : "text" in s ? saidThere(s.text, code) : undefined }));
    return buildAppDoc(html, { theme: "light", kv: seed, smoke: jobScript({ channel, steps, ...timing, showMs: timing.stepMs === 0 ? 100 : JOB_SHOW_MS, maxValue: MAX_SAVED_VALUE, maxSaw: MAX_SAW_CHARS, seeded: examplesEnd(html) }) }, channel);
  }
  if (mode && mode.kind !== "narrow") {
    const showMs = timing.stepMs === 0 ? 100 : EVERYDAY_SHOW_MS;
    return buildAppDoc(html, { theme: "light", kv: seed, smoke: everydayScript({ channel, mode, ...timing, showMs, maxValue: MAX_SAVED_VALUE, words: actionWords(wordsFor(pageLanguage(html))) }) }, channel);
  }
  const cfg: FrameConfig = {
    channel,
    ...timing,
    max: MAX_PRESSES,
    skip: SKIP_PRESS.source,
    flags: SKIP_PRESS.flags,
    min: MIN_TARGET_PX,
    maxValue: MAX_SAVED_VALUE,
    // Only the Empty run looks for a nearly empty first screen; an empty state is meant to be sparse.
    blank: Object.keys(seed).length === 0 && !narrow,
    narrow,
    large: SMOKE_LARGE_TEXT,
    // The first launch is what the design review looks at: the sample content is there and nothing has been pressed.
    seen: Object.keys(seed).length === 0 ? { texts: MAX_SEEN_TEXTS, boxes: MAX_SEEN_BOXES } : null,
    minField: MIN_FIELD_PX,
    maxSaw: MAX_SAW_CHARS,
    seeded: examplesEnd(html),
    // The worked example runs only on the first launch, where the app has just saved its sample content.
    tries: Object.keys(seed).length === 0 && !narrow ? tries.slice(0, MAX_TRY_STEPS) : [],
  };
  // The helpers go in by key (property names survive minifying; function names may not).
  const helpers = `{${Object.entries(FRAME_HELPERS).map(([key, f]) => `${key}:(${f.toString()})`).join(",")}}`;
  const smoke = `function(w,s){(${smokeInFrame.toString()})(w,s,${JSON.stringify(cfg)},${helpers})}`;
  return buildAppDoc(html, { theme: themeOf(seed), kv: seed, smoke }, channel);
}

/**
 * Runs Empty, then With sample data, then Started fresh and, with `narrow`, a look at a narrow window, each under the deadline, and
 * turns the reports into a `FixtureRun` and problems. With `everyday`, the app is used as a person uses it at the same time
 * (flows.ts), and with `ease` it is looked at with a keyboard and a screen reader in mind (ease.ts), each in frames of its own. `tests` are
 * the app's own (jobTests.ts), run once it is known to start.
 */
export async function runSmoke(runPass: SmokePassRunner, options: { signal: AbortSignal; deadlineMs?: number; narrow?: boolean; everyday?: boolean; ease?: boolean; /** The app's page, to look at its empty, waiting and failed screens too. */ clear?: string; tests?: readonly JobTest[] }): Promise<SmokeResult> {
  const { signal } = options;
  const deadlineMs = options.deadlineMs ?? SMOKE_DEADLINE_MS;
  const steps: FixtureStep[] = [];
  const problems: SmokeProblem[] = [];
  const warnings: SmokePass["warnings"] = [];

  const using = options.everyday ? useEveryday(runPass, signal, deadlineMs) : undefined;
  using?.catch(() => undefined);
  const easing = options.ease ? timed((seed, passSignal) => runPass(seed, passSignal, { kind: "ease" }), {}, signal, deadlineMs) : undefined;
  easing?.catch(() => undefined);
  const own = options.everyday && options.clear !== undefined ? ownRecords(options.clear) : null;
  const owning = own ? timed(runPass, own.kv, signal, deadlineMs) : undefined;
  owning?.catch(() => undefined);
  const parts = options.clear === undefined ? [] : clearParts(options.clear);
  const clearing = lookClear(parts, (seed, mode) => timed((s, passSignal) => runPass(s, passSignal, mode), seed, signal, deadlineMs));
  clearing.catch(() => undefined);
  const empty = await timed(runPass, {}, signal, deadlineMs);
  record(PASS_NAMES.empty, empty, steps, problems, warnings);
  const testing = options.tests?.length && empty !== "timeout" && !empty.syntax ? runJobs(runPass, options.tests, { signal, deadlineMs }) : undefined;
  testing?.catch(() => undefined);
  let sample: Record<string, string> = {};
  if (empty !== "timeout" && !empty.syntax) {
    sample = sampleOf(empty.saved);
    if (Object.keys(sample).length === 0) {
      steps.push({ action: `${PASS_NAMES.sample}: skipped`, ok: true, output: "The app saved nothing in the Empty run, so there was no sample data." });
    } else {
      record(PASS_NAMES.sample, await timed(runPass, sample, signal, deadlineMs), steps, problems, warnings);
    }
    record(PASS_NAMES.fresh, await timed(runPass, { ...FRESH_SEED }, signal, deadlineMs), steps, problems, warnings);
  }
  const seen: SeenScreens = {};
  if (empty !== "timeout" && empty.seen) seen.wide = empty.seen;
  if (options.narrow && empty !== "timeout" && !empty.syntax) {
    // Only a look: an app that starts at desktop width starts here too, so a slow or failed look says nothing about the app.
    const narrow = await timed((seed, passSignal) => runPass(seed, passSignal, { kind: "narrow" }), {}, signal, deadlineMs);
    if (narrow !== "timeout") {
      if (narrow.seen) seen.narrow = narrow.seen;
      const known = new Set(warnings.map((w) => `${w.code}\n${w.label}`));
      const only = narrow.warnings.filter((w) => NARROW_CODES.has(w.code) && !known.has(`${w.code}\n${w.label}`));
      warnings.push(...only.map((w) => ({ ...w, narrow: true as const })));
      steps.push({ action: PASS_NAMES.narrow, ok: true, output: only.length === 0 ? `Everything fits at ${SMOKE_NARROW_PX} px, with larger text too.` : only.map((w) => layoutMessage({ ...w, narrow: true })).join(" ") });
    }
  }

  const layout = capPerCode(dedupe(warnings, (w) => `${w.code}\n${w.label}`));
  steps.push({
    action: "Layout",
    ok: true,
    output: layout.length === 0 ? "Every button and field can be seen and pressed." : layout.map(layoutMessage).join(" "),
  });
  for (const w of layout) problems.push({ code: w.code, severity: "warn", message: layoutMessage(w) });

  const used = empty !== "timeout" && !empty.syntax ? await using : undefined;
  if (used) {
    steps.push({ action: EVERYDAY_PASS, ok: used.errors.length === 0, ...(used.errors.length ? { error: used.errors[0].message } : { output: everydayLine(used.report) }) });
    // Warnings like the other faults: an app that starts and runs stays one that can be kept, shared and published while they are fixed.
    const known = new Set(problems.map((p) => p.message));
    for (const e of used.errors) if (!known.has(e.message)) problems.push({ ...e, code: EVERYDAY_ERROR, severity: "warn" });
    problems.push(...everydayProblems(used.report));
  }

  const owned = empty !== "timeout" && !empty.syntax ? await owning : undefined;
  if (own && owned && owned !== "timeout" && !owned.syntax) {
    // Only what the app does not do without them: the rest is told already.
    const known = new Set(problems.map((p) => p.message)), found: Omit<SmokeProblem, "code">[] = owned.errors.map(errorProblem).filter((p) => !known.has(p.message));
    const odd = (owned.odd ?? []).filter((t) => !(empty as SmokePass).odd?.includes(t) && !(own.shaped && t.includes("Invalid Date")));
    if (odd.length > 0) found.push({ message: `The page shows ${odd.slice(0, 3).map((t) => `"${t}"`).join(" and ")}, where it should say in everyday words that there is nothing, or leave it out.` });
    steps.push({ action: OWN_PASS, ok: found.length === 0, ...(found[0] ? { error: found[0].message } : { output: "It works with what somebody put in, also where they left a field empty." }) });
    if (found[0]) problems.push({ ...found[0], code: OWN_ERROR, severity: "warn", message: `With records of the person's own in it, ${own.missing}: ${found[0].message}` });
  }

  const eased = empty !== "timeout" && !empty.syntax ? await easing : undefined;
  let ease = eased === "timeout" ? undefined : eased?.ease;
  if (ease) {
    steps.push({ action: EASE_PASS, ok: true, output: easeLine(ease) });
    problems.push(...easeProblems(ease));
  }
  const cleared = empty !== "timeout" && !empty.syntax ? await clearing : undefined;
  if (cleared?.done.length) {
    const { findings, done } = cleared;
    steps.push({ action: CLEAR_PASS, ok: true, output: clearLine(findings, done) });
    problems.push(...easeProblems({ findings }));
    // Put right in the same turn (engine.ts `makeEasy`), which goes by the look with a keyboard: without that one nothing is.
    if (ease) ease = { ...ease, findings: [...ease.findings, ...findings] };
  }

  const tests = await testing;
  if (tests && options.tests) {
    for (const t of tests) steps.push({ action: t.job, ok: t.state !== "broken", ...(t.state === "broken" ? { error: "Did not come out as expected." } : { output: t.state === "works" ? "Works." : "Not finished in time." }) });
    problems.push(...testProblems(options.tests, tests));
  }

  const found = capPerCode(dedupe(problems, (p) => `${p.code}\n${p.line ?? ""}\n${p.message}`));
  return { run: { fixture: SMOKE_FIXTURE, passed: !found.some((p) => p.severity !== "warn"), steps }, problems: found, sample, ...(seen.wide || seen.narrow ? { seen } : {}), ...(used ? { everyday: used.report } : {}), ...(ease ? { ease } : {}), ...(tests ? { tests } : {}) };
}

/**
 * Opens the app in each situation of `parts` (clear.ts), at the same time but for the empty one: that is compared with the words of the
 * one with sample records. A frame that did not finish says nothing.
 */
export async function lookClear(parts: readonly ClearPart[], frame: (seed: Record<string, string>, mode: ClearMode) => Promise<SmokePass | "timeout">): Promise<{ findings: EaseFinding[]; done: ClearPart[] }> {
  const open = async (part: ClearPart, known?: readonly string[]) => {
    const r = await frame(part === "fresh" || part === "look" ? { ...FRESH_SEED } : {}, { kind: "clear", part, ...(known?.length ? { known } : {}) });
    return r === "timeout" ? undefined : r.ease;
  };
  const search = parts.includes("search") ? open("search") : undefined;
  const all = await Promise.all(parts.map(async (part) => ({ part, ease: await (part === "search" ? search : part === "fresh" ? open(part, (await search)?.said) : open(part)) })));
  return { findings: byWeight(dedupe(all.flatMap((x) => x.ease?.findings ?? []), (f) => `${f.kind}\n${f.where}\n${f.what}`)), done: all.filter((x) => x.ease).map((x) => x.part) };
}

/** Uses the app from its first launch, then opens it again with what was saved. Undefined when the first frame did not finish. */
async function useEveryday(runPass: SmokePassRunner, signal: AbortSignal, deadlineMs: number): Promise<{ report: EverydayReport; errors: SmokeProblem[] } | undefined> {
  const frame = (seed: Record<string, string>, mode: EverydayMode) => timed((s, passSignal) => runPass(s, passSignal, mode), seed, signal, deadlineMs);
  const use = await frame({}, { kind: "use" });
  if (use === "timeout" || !use.everyday) return undefined;
  const { mark } = use.everyday;
  const kept = mark ? await frame(use.saved, { kind: "kept", mark }) : undefined;
  return { report: withKept(use.everyday, kept === "timeout" ? undefined : kept?.everyday), errors: use.errors.map(errorProblem) };
}

/** Checks and trims a report from the frame. It comes from the app's realm, so nothing in it is trusted. */
export function readSmokePass(data: unknown): SmokePass | null {
  if (!isRecord(data) || data.type !== "smoke-report") return null;
  const text = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
  const line = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []);
  const errors = list(data.errors, 20)
    .filter(isRecord)
    .map((e): SmokeError => ({ message: text(e.message) || "Unknown error", line: line(e.line), ...(text(e.trigger, 60) ? { trigger: text(e.trigger, 60) } : {}) }));
  const warnings = list(data.warnings, 100)
    .filter(isRecord)
    .filter((w) => typeof w.code === "string" && LAYOUT_CODES.has(w.code))
    .map((w) => ({ code: w.code as LayoutCode, label: text(w.label, 80), ...(w.larger === true ? { larger: true as const } : {}) }));
  const saved: Record<string, string> = {};
  if (isRecord(data.saved)) {
    for (const [k, v] of Object.entries(data.saved).slice(0, 200)) saved[k] = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  }
  const everyday = readEveryday(data.everyday), ease = readEase(data.ease);
  return {
    errors,
    ...(everyday ? { everyday } : {}),
    ...(ease ? { ease } : {}),
    ...(isRecord(data.syntax) ? { syntax: { message: text(data.syntax.message), line: line(data.syntax.line) } } : {}),
    warnings,
    pressed: list(data.pressed, 100).map((v) => text(v, 60)),
    skipped: list(data.skipped, 100).map((v) => text(v, 60)),
    filled: typeof data.filled === "number" && Number.isFinite(data.filled) ? Math.max(0, Math.floor(data.filled)) : 0,
    saved,
    ...(Array.isArray(data.odd) ? { odd: data.odd.filter((t): t is string => typeof t === "string").slice(0, 5).map((t) => t.slice(0, 80)) } : {}),
    ...(isRecord(data.tried) ? { tried: readTried(data.tried) } : {}),
    ...(isRecord(data.launch) ? { launch: { reminders: count0(data.launch.reminders), widget: data.launch.widget === true } } : {}),
    ...(isRecord(data.seen) ? { seen: readSeen(data.seen) } : {}),
  };
}

const count0 = (v: unknown, max = 1000) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
function readTried(t: Record<string, unknown>): TryReport {
  const total = count0(t.total, MAX_TRY_STEPS);
  const failed = isRecord(t.failed) && typeof t.failed.step === "string" ? {
    step: t.failed.step.slice(0, 120),
    after: t.failed.after === true,
    ...(typeof t.failed.last === "string" && t.failed.last ? { last: t.failed.last.slice(0, 120) } : {}),
    ...(typeof t.failed.saw === "string" && t.failed.saw ? { saw: t.failed.saw.slice(0, MAX_SAW_CHARS) } : {}),
    ...(typeof t.failed.at === "string" && t.failed.at ? { at: t.failed.at.slice(0, 120) } : {}),
    ...(t.failed.own === true ? { own: true as const } : {}),
  } : undefined;
  return { done: Math.min(count0(t.done, MAX_TRY_STEPS), total), total, ...(failed ? { failed } : {}) };
}

const OWN_PASS = "With records of one's own";
/** Records as people have them, which the examples do not show: with only what must be given and, after a change, with nothing in a field that came with it. */
function ownRecords(html: string): { kv: Record<string, string>; missing: string; /** A text that must be given may be a week or a month the app itself writes. */ shaped: boolean } | null {
  const now = tablesOf(html), was = armedEarlier(html), kv = ownKv(was ?? now);
  if (!kv) return null;
  const fresh = was ? now.flatMap((t) => { const old = was.find((o) => o.name === t.name); return old ? t.fields.filter((f) => !f.works && !f.moved && !old.fields.some((o) => o.name === f.name)).map((f) => `${t.name}.${f.name}`) : []; }) : [];
  return { kv, shaped: now.some((t) => t.fields.some((f) => f.type === "text" && f.required && f.name !== t.title)), missing: `one of them with only the fields that must be given${fresh.length ? `, and all saved before this change, so with nothing in ${fresh.slice(0, 6).join(", ")}` : ""} (an empty one is "", null or [])` };
}

/** The "With sample data" seed: up to 3 records of each `app:` key (every key, if the app used no `app:` prefix) and of each table. */
export function sampleOf(saved: Record<string, string>): Record<string, string> {
  const keys = Object.keys(saved);
  const own = keys.filter((k) => k.startsWith("app:"));
  const out: Record<string, string> = {};
  // Records are kept one to a key (records.ts), so the first few of each table are keys, not items of a list.
  const perTable = new Map<string, number>();
  for (const key of keys.filter((k) => k.startsWith(RECORD_PREFIX))) {
    const table = key.slice(0, key.indexOf(":", RECORD_PREFIX.length));
    const n = perTable.get(table) ?? 0;
    if (n < SAMPLE_RECORDS) out[key] = saved[key] ?? "";
    perTable.set(table, n + 1);
  }
  for (const key of own.length > 0 ? own : keys.filter((k) => !k.startsWith(RECORD_PREFIX))) {
    const raw = saved[key] ?? "";
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      out[key] = raw;
      continue;
    }
    out[key] = Array.isArray(value) ? JSON.stringify(value.slice(0, SAMPLE_RECORDS)) : raw;
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function timed(runPass: SmokePassRunner, seed: Record<string, string>, signal: AbortSignal, ms: number): Promise<SmokePass | "timeout"> {
  signal.throwIfAborted();
  const pass = new AbortController();
  const stop = () => pass.abort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  const aborted = new Promise<never>((_, reject) => {
    pass.signal.addEventListener("abort", () => reject(pass.signal.reason), { once: true });
  });
  aborted.catch(() => undefined);
  try {
    const result = await Promise.race([runPass(seed, pass.signal), deadline, aborted]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    // Ends the frame of a run that missed the deadline.
    if (!pass.signal.aborted) pass.abort(new Error(TIMEOUT_MESSAGE));
  }
}

function errorProblem(e: SmokeError): SmokeProblem {
  return {
    code: "js.error",
    severity: "error",
    // The preview refuses calls that reach outside the app; one the app let go uncaught is the app's to fix.
    message: isPreviewNote(e.message) ? UNCAUGHT_MESSAGE : `The app hit an error: ${e.message.replace(/\.$/, "")}.`,
    ...(e.line === null ? {} : { line: e.line }),
    ...(e.trigger ? { after: e.trigger } : {}),
  };
}

function record(name: string, pass: SmokePass | "timeout", steps: FixtureStep[], problems: SmokeProblem[], warnings: SmokePass["warnings"]) {
  const start = `${name}: start`;
  if (pass === "timeout") {
    steps.push({ action: start, ok: false, error: TIMEOUT_MESSAGE });
    problems.push({ code: "app.timeout", severity: "error", message: TIMEOUT_MESSAGE });
    return;
  }
  // The dark pass (Started fresh, the last) adds only what the light passes did not find, and says so, so a polish turn
  // fixes the right theme.
  const seen = new Set(warnings.map((w) => `${w.code}\n${w.label}`));
  const dark = (w: SmokePass["warnings"][number]) => (seen.has(`${w.code}\n${w.label}`) ? w : { ...w, label: `${w.label} (dark theme)` });
  warnings.push(...(name === PASS_NAMES.fresh ? pass.warnings.map(dark) : pass.warnings));
  if (pass.syntax) {
    const problem = syntaxProblem(pass.syntax.message, pass.syntax.line ?? undefined);
    steps.push({ action: start, ok: false, error: problem.message });
    problems.push(problem);
    return;
  }
  steps.push({ action: start, ok: true });
  const errors = pass.errors.map(errorProblem);
  problems.push(...errors);
  const skipped = [...new Set(pass.skipped)];
  const did = `Pressed ${count(pass.pressed.length, "button")} and filled ${count(pass.filled, "field")}.${skipped.length > 0 ? ` Skipped ${skipped.slice(0, 5).join(", ")}.` : ""}`;
  steps.push({
    action: `${name}: press buttons and fill fields`,
    ok: errors.length === 0,
    ...(errors.length === 0 ? { output: did } : { error: errors.map((e) => (e.after ? `${e.message} (after "${e.after}")` : e.message)).slice(0, 3).join(" ") }),
  });
  if (pass.tried) {
    const problem = tryProblem(pass.tried);
    steps.push({
      action: `${name}: worked example`,
      ok: !problem,
      ...(problem ? { error: problem.message } : { output: `All ${count(pass.tried.total, "step")} came out as planned.` }),
    });
    if (problem) problems.push(problem);
  }
  if (pass.launch && (pass.launch.reminders > 0 || pass.launch.widget)) {
    const what = [pass.launch.reminders > 0 ? count(pass.launch.reminders, "upcoming reminder") : "", pass.launch.widget ? "a home widget" : ""].filter(Boolean).join(" and ");
    problems.push({
      code: "data.sample",
      severity: "warn",
      message: `On its first launch the app saved ${what} before the person added anything. Keep sample records out of "app:reminders" and "app:widget".`,
    });
  }
}

/** Why a count or a total of the examples does not come out after something was added: said wherever that happened. */
export const OWN_FIRST = "The examples had gone by then, as they should: a first record of the person's own ends them, and only what it is linked to stays. A plan that still counts them is wrong, and the app is right. ";

/**
 * A worked example that did not come out as planned. Always a warning: the brief's expected text may differ from a working
 * app's wording, so it goes to the review turn (engine.ts), which reads the code, rather than to a repair that must change it.
 */
export function tryProblem(tried: TryReport): SmokeProblem | null {
  if (!tried.failed) return null;
  const { step, after, last, saw, own } = tried.failed;
  // What the page read at that moment, so whoever fixes it starts from what happened and not from a guess.
  const seen = saw ? ` The page then read: "${saw}".` : "";
  return after
    ? {
        code: "try.failed",
        severity: "warn",
        message: `The worked example went wrong: after ${last ?? "the steps before it"}, ${step} did not hold.${seen} ${own ? OWN_FIRST : ""}Trace the click handler, the calculation and the render, and fix the code, not the expected result${own ? ", unless that is all there is to it" : ""}.`,
      }
    : { code: "try.missing", severity: "warn", message: `The worked example could not go on: ${step} did not hold${last ? ` after ${last}` : " on the first screen"}.${seen}` };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
function layoutMessage(w: { code: LayoutCode; label: string; narrow?: boolean; larger?: boolean }): string {
  const where = w.larger ? `In a narrow window (${SMOKE_NARROW_PX} px) with the text size set to Largest` : `In a narrow window (${SMOKE_NARROW_PX} px)`;
  if (w.narrow) return w.code === "layout.overflow" ? `${where} the page scrolls sideways. Let rows wrap, and stack columns in a media query.` : `${w.larger ? where : "In a narrow window"}: ${layoutMessage({ code: w.code, label: w.label })}`;
  switch (w.code) {
    case "layout.hidden":
      return `"${w.label}" cannot be seen until something happens. Keep buttons and fields visible.`;
    case "layout.small":
      return `"${w.label}" is smaller than ${MIN_TARGET_PX} px, so it is hard to press.`;
    case "layout.overlap":
      return `Text overlaps other text: ${w.label}. Give each label its own space (grid or flex with a gap; SVG labels outside the shapes).`;
    case "layout.overflow":
      return "The page scrolls sideways at desktop width. Let wide parts wrap or shrink (min-width:0, flex-wrap, max-width:100%).";
    case "layout.clipped":
      return `Text is cut off: "${w.label}". Let it wrap, or end it with an ellipsis.`;
    case "layout.contrast":
      return `Text is hard to read: ${w.label}. Use var(--text) or var(--muted) on var(--page) or var(--card), and var(--on-accent) on accent fills.`;
    case "layout.blank":
      return "The first screen is nearly empty. On first run, save the brief's SAMPLE content so the app opens full.";
    case "layout.plot":
      return `Chart labels outside the plot: ${w.label}. Fit all groups inside the viewBox. Reserve one slot per group, then divide its width among series.`;
    case "layout.nomarks":
      return `The chart "${w.label}" has labels but no visible bars, lines or dots. Draw every value as a mark at its final size on load.`;
    case "layout.squeezed":
      return `Text is squeezed into a column a few letters wide: "${w.label}". Let the row wrap (flex-wrap, and a flex-basis of about 9em on its text).`;
    case "layout.narrow":
      return `"${w.label}" is under ${MIN_FIELD_PX}px wide. Put the slider or other actions on a second row.`;
  }
}

function dedupe<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function capPerCode<T extends { code: string }>(items: readonly T[]): T[] {
  const per = new Map<string, number>();
  return items.filter((item) => {
    const n = (per.get(item.code) ?? 0) + 1;
    per.set(item.code, n);
    return n <= MAX_PER_CODE;
  });
}

interface FrameConfig extends SmokeTiming {
  channel: string;
  max: number;
  skip: string;
  flags: string;
  min: number;
  /** Saved values longer than this are left out of the report. */
  maxValue: number;
  /** Look for a nearly empty first screen: only in the Empty run. */
  blank: boolean;
  /** Narrowest a filled text field may be, in px. */
  minField: number;
  /** Most characters of the page's text told when a worked example fails. */
  maxSaw: number;
  /** For an app with examples: the key that says a first record of the person's own ended them (records.ts). Else "". */
  seeded: string;
  /** The brief's worked example: only in the Empty run (the first launch). */
  tries: readonly TryStep[];
  /** Only look, press nothing: the narrow window. */
  narrow: boolean;
  /** The text size of the narrow look's second time round. */
  large: number;
  /** Measure what the first screen shows, at most this many of each. */
  seen: { texts: number; boxes: number } | null;
}

/**
 * A chart's labels say there is no data yet: it shows numbers and every one is zero (an empty dashboard), so drawing no
 * marks is right. Runs in the frame (`FRAME_HELPERS`).
 */
export function noDataYet(labels: readonly string[]): boolean {
  const numbers = labels.map((t) => t.trim()).filter((t) => /^[^\d-]{0,3}-?\d[\d,]*(?:\.\d+)?\s*[^\d\s]{0,3}$/.test(t));
  return numbers.length > 0 && numbers.every((t) => Number.parseFloat(t.replace(/[^\d.-]/g, "")) === 0);
}

/**
 * The first screen is nearly empty: under three things or 20 characters of text, unless it is mostly a picture or controls,
 * as a calculator, a timer or a small game is (a drawing area 120px each way, large text beside a control, or four
 * controls or more). Runs in the frame (`FRAME_HELPERS`).
 */
export function nearlyEmpty(first: { things: number; chars: number; controls: number; drawing: boolean; big: boolean }): boolean {
  if (first.drawing || first.controls >= 4 || (first.big && first.controls >= 1)) return false;
  return first.things < 3 || first.chars < 20;
}

/** Pure helpers `smokeInFrame` calls, passed into the frame with it. Each uses nothing from outside itself. */
const FRAME_HELPERS = { noDataYet, nearlyEmpty } as const;

/**
 * Serialised into the frame (via `AppPreviewOptions.smoke`): runs in the app's realm, after the runtime and before the app's
 * script, so it sees a parse error in that script. It uses nothing from this module; `FRAME_HELPERS` come in as `helpers`.
 */
function smokeInFrame(
  win: Window & typeof globalThis & { __mb?: unknown },
  store: { dump(): Record<string, unknown> },
  cfg: FrameConfig,
  helpers: typeof FRAME_HELPERS,
) {
  const doc = win.document;
  const mb = win.__mb as { flush(): Promise<void>; errors: Array<{ message: string; line: number | null; trigger?: string }> };
  // The frame has no allow-modals: a confirm() guarding an action says yes, and nothing waits on a dialog.
  win.confirm = () => true;
  win.alert = () => undefined;
  win.prompt = () => null;
  // A press on Print goes through as if the person had printed (print.ts), with no window.
  win.print = () => {
    win.dispatchEvent(new Event("beforeprint"));
    win.dispatchEvent(new Event("afterprint"));
  };
  const skip = new RegExp(cfg.skip, cfg.flags);

  // A parse error in the app's script: a SyntaxError while the page is still loading (not a JSON.parse failure). Its line is
  // in the document; the wrapped script ends with the map to the app's html.
  let syntax: { message: string; line: number | null } | undefined;
  let syntaxEntry: unknown;
  const appLine = (line: number) => {
    for (const s of Array.from(doc.scripts)) {
      const m = /\},\{at:(\d+),from:(\d+)\}\)\s*$/.exec(s.textContent ?? "");
      if (!m) continue;
      // A page with scheduled jobs has several of these: the one whose lines hold this one.
      const at = Number(m[1]);
      if (line >= at && line < at + (s.textContent ?? "").split("\n").length) return line - at + Number(m[2]);
      if (line < at) return null;
    }
    return line > 0 ? line : null;
  };
  win.addEventListener("error", (e: ErrorEvent) => {
    const err = e.error as { name?: unknown; message?: unknown } | null;
    const message = String(err?.message ?? e.message ?? "");
    if (syntax || err?.name !== "SyntaxError" || doc.readyState !== "loading" || /JSON/i.test(message)) return;
    syntaxEntry = mb.errors[mb.errors.length - 1];
    syntax = { message, line: appLine(e.lineno) };
  });

  const wait = (ms: number) => new Promise<void>((resolve) => win.setTimeout(resolve, ms));
  const loaded = new Promise<void>((resolve) => {
    if (doc.readyState === "complete") resolve();
    else win.addEventListener("load", () => resolve(), { once: true });
  });
  const shown = (el: Element) => {
    // The panel Mini draws for scheduled jobs (jobs.ts) is not the app's own: the jobs are run on their own, below.
    if (el.closest("[data-mini-jobs]")) return false;
    for (let n: Element | null = el; n; n = n.parentElement) {
      if ((n as HTMLElement).hidden || win.getComputedStyle(n).display === "none") return false;
    }
    return win.getComputedStyle(el).visibility !== "hidden";
  };
  const faded = (el: Element) => {
    for (let n: Element | null = el; n; n = n.parentElement) if (Number.parseFloat(win.getComputedStyle(n).opacity) === 0) return true;
    return false;
  };
  const tidy = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 60);
  const label = (el: Element) =>
    tidy(el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || (el as HTMLInputElement).value || el.getAttribute("placeholder") || el.tagName.toLowerCase());
  const words = (el: Element) => [el.textContent, el.getAttribute("aria-label"), el.getAttribute("title"), (el as HTMLInputElement).value].join(" ");
  const disabled = (el: Element) => (el as HTMLButtonElement).disabled === true;

  // A checkbox or radio inside its label is a custom control: the label is what a person sees and presses.
  const boxed = (el: Element) => (el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") : null);
  const lint = () => {
    const out: Array<{ code: string; label: string }> = [];
    for (const el of Array.from(doc.querySelectorAll("button, input, select, textarea, a[href], [role=button]"))) {
      if ((el as HTMLInputElement).type === "hidden" || !shown(el)) continue;
      const box = boxed(el);
      if (faded(el)) {
        if (!box) out.push({ code: "layout.hidden", label: label(el) });
        continue;
      }
      if (!el.matches("button, input")) continue;
      const target = box ?? el;
      // The kit's tick boxes answer a press 5px around them (kit.ts).
      const around = !box && el.matches("input[type=checkbox], input[type=radio]") ? 10 : 0;
      if (target.clientHeight + around < cfg.min) out.push({ code: "layout.small", label: label(target) });
    }
    return out;
  };

  type SeenNow = { width: number; height: number; texts: unknown[]; boxes: unknown[]; fields: number; nested: number; bottom: number };
  let seen: SeenNow | undefined;

  // How the first screen looks at desktop size: text on text, sideways scrolling, cut-off text, hard-to-read text and a nearly
  // empty first screen. Warnings only; they may start one polish turn.
  const look = () => {
    const out: Array<{ code: string; label: string }> = [];
    const short = (t: string) => t.trim().replace(/\s+/g, " ").slice(0, 30);
    type Box = { el: Element; text: string; left: number; top: number; right: number; bottom: number };
    const boxes: Box[] = [];
    const all = Array.from(doc.body ? doc.body.querySelectorAll("*") : []);
    for (const el of all) {
      if (boxes.length >= 400) break;
      if (el.closest("dialog:not([open])") || el.closest("script, style, template, noscript")) continue;
      const svgText = el.tagName.toLowerCase() === "text" || el.tagName.toLowerCase() === "tspan";
      let text = "";
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      if (svgText) {
        if (el.tagName.toLowerCase() === "text" && el.querySelector("tspan")) continue;
        text = el.textContent ?? "";
        const r = el.getBoundingClientRect();
        ({ left, top, right, bottom } = r);
      } else {
        for (const node of Array.from(el.childNodes)) {
          if (node.nodeType !== 3 || !(node.textContent ?? "").trim()) continue;
          text += node.textContent;
          const range = doc.createRange();
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          left = Math.min(left, r.left);
          top = Math.min(top, r.top);
          right = Math.max(right, r.right);
          bottom = Math.max(bottom, r.bottom);
        }
      }
      if (!text.trim() || right - left < 4 || bottom - top < 4) continue;
      if (!shown(el) || faded(el)) continue;
      // Words for a screen reader alone sit in a box of one pixel: nobody sees them cut.
      if (!svgText && el.clientWidth === 1 && el.clientHeight === 1) continue;
      boxes.push({ el, text, left, top, right, bottom });
    }

    // What the design review looks at: the text in its places, the boxes and drawings, the open fields and where it all ends.
    if (cfg.seen) {
      const high = win.innerHeight;
      const rect = (el: Element) => el.getBoundingClientRect();
      const up = (el: Element) => {
        const r = rect(el);
        return shown(el) && !faded(el) && r.width > 0 && r.height > 0 && r.top < high;
      };
      const panels = Array.from(doc.querySelectorAll(".panel")).filter(up);
      const drawings = Array.from(doc.querySelectorAll("svg, canvas")).filter((el) => up(el) && !el.parentElement?.closest("svg") && rect(el).width >= 40 && rect(el).height >= 40);
      const open = Array.from(doc.querySelectorAll("input, select, textarea")).filter((el) => !["hidden", "checkbox", "radio", "search", "range"].includes((el as HTMLInputElement).type) && !el.closest("dialog") && up(el));
      const name = (el: Element) => (el.matches(".panel") ? "panel" : `drawing${el.getAttribute("aria-label") ? ` "${short(el.getAttribute("aria-label") ?? "")}"` : ""}`);
      const ends = boxes.map((b) => b.bottom).concat([...panels, ...drawings, ...open].map((el) => rect(el).bottom));
      seen = {
        width: win.innerWidth,
        height: high,
        texts: boxes.filter((b) => b.top < high && !b.el.closest("option, select")).slice(0, cfg.seen.texts).map((b) => {
          const cs = win.getComputedStyle(b.el);
          return { text: short(b.text), x: b.left, y: b.top, size: Number.parseFloat(cs.fontSize), weight: Number(cs.fontWeight) };
        }),
        boxes: [...panels, ...drawings].slice(0, cfg.seen.boxes).map((el) => {
          const r = rect(el);
          return { name: name(el), x: r.left, y: r.top, w: r.width, h: r.height };
        }),
        fields: open.length,
        nested: panels.filter((el) => el.parentElement?.closest(".panel")).length,
        bottom: ends.reduce((a, b) => Math.max(a, b), 0),
      };
    }

    // Text on text: two boxes, neither inside the other, that share a good part of the smaller one.
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w <= 0 || h <= 0) continue;
        const area = w * h;
        const smaller = Math.min((a.right - a.left) * (a.bottom - a.top), (b.right - b.left) * (b.bottom - b.top));
        if (area > 0.3 * smaller && area > 40) out.push({ code: "layout.overlap", label: `"${short(a.text)}" and "${short(b.text)}"` });
      }
    }

    // A name beside buttons that leave it no room: four lines or more, in a column of a few letters.
    if (cfg.narrow) {
      for (const b of boxes) {
        const size = b.el instanceof win.HTMLElement && b.text.trim().length >= 12 ? Number.parseFloat(win.getComputedStyle(b.el).fontSize) : 0;
        if (size && b.right - b.left < 4.5 * size && b.bottom - b.top > 4.4 * size) out.push({ code: "layout.squeezed", label: short(b.text) });
      }
    }

    const page = doc.scrollingElement;
    if (page && page.scrollWidth > win.innerWidth + 1) out.push({ code: "layout.overflow", label: "page" });

    for (const { el, text } of boxes) {
      if (!(el instanceof win.HTMLElement)) continue;
      const cs = win.getComputedStyle(el);
      const cut = (v: string) => v === "hidden" || v === "clip";
      const clamp = cs.getPropertyValue("-webkit-line-clamp").trim();
      if (
        ((cut(cs.overflowX) && el.scrollWidth > el.clientWidth + 2) || (cut(cs.overflowY) && el.scrollHeight > el.clientHeight + 2)) &&
        cs.textOverflow !== "ellipsis" &&
        (clamp === "" || clamp === "none")
      ) {
        out.push({ code: "layout.clipped", label: short(text) });
      }
    }

    // rgb(), rgba() and color(srgb r g b / a), the last as Chrome writes color-mix(); anything else is skipped.
    const parse = (v: string): [number, number, number, number] | null => {
      let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v.trim());
      if (m) {
        const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
        return [Number(m[1]), Number(m[2]), Number(m[3]), a];
      }
      m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(v.trim());
      if (m) {
        const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
        return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, a];
      }
      return null;
    };
    const lum = (c: readonly number[]) => {
      const ch = (x: number) => {
        const s = x / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
    };
    for (const { el, text } of boxes) {
      if (!(el instanceof win.HTMLElement)) continue;
      const cs = win.getComputedStyle(el);
      const fg = parse(cs.color);
      if (!fg) continue;
      let bg: [number, number, number, number] | null = null;
      let pictured = false;
      for (let n: Element | null = el; n; n = n.parentElement) {
        const ns = win.getComputedStyle(n);
        if (ns.backgroundImage && ns.backgroundImage !== "none") {
          pictured = true;
          break;
        }
        const c = parse(ns.backgroundColor);
        if (c && c[3] >= 0.5) {
          bg = c;
          break;
        }
      }
      if (pictured) continue;
      if (!bg) {
        for (const n of [doc.body, doc.documentElement]) {
          const c = n ? parse(win.getComputedStyle(n).backgroundColor) : null;
          if (c && c[3] >= 0.5) {
            bg = c;
            break;
          }
        }
      }
      const back = bg ?? [255, 255, 255, 1];
      const lf = lum(fg);
      const lb = lum(back);
      const ratio = (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
      const size = Number.parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) out.push({ code: "layout.contrast", label: `"${short(text)}" (${ratio.toFixed(1)}:1)` });
    }

    // Charts: labels pushed outside the plot, and a chart with labels but no visible marks (bars drawn at zero, or drawn later
    // than the first frame). The whole page, below the fold too, with or without a viewBox. Small pictures (icons, empty
    // states) are skipped. A chart whose every number is zero has nothing to draw yet, so no marks is right there.
    const inside = (el: Element) => !el.closest("defs, clipPath, mask, symbol, marker, pattern");
    for (const svg of Array.from(doc.querySelectorAll("svg")).slice(0, 80)) {
      const box = svg.getBoundingClientRect();
      if (box.width < 120 || box.height < 48 || !shown(svg) || svg.parentElement?.closest("svg")) continue;
      const name = short(svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "chart");
      const texts = Array.from(svg.querySelectorAll("text")).filter((t) => inside(t) && shown(t) && (t.textContent ?? "").trim() !== "");
      const labels = texts.map((t) => t.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      if (labels.length >= 2 && !helpers.noDataYet(texts.map((t) => t.textContent ?? ""))) {
        const marks = Array.from(svg.querySelectorAll("rect, circle, ellipse, polyline, polygon, path"))
          .filter((m) => inside(m) && shown(m))
          .map((m) => m.getBoundingClientRect())
          // A background rect that fills the plot is not a mark.
          .filter((r) => Math.max(r.width, r.height) >= 2 && !(r.width >= box.width * 0.9 && r.height >= box.height * 0.9));
        if (marks.length === 0) out.push({ code: "layout.nomarks", label: name });
      }
      if (labels.length < 3) continue;
      // A chart that clips loses labels past its own edge; one that does not (the kit's .plot) spills them over what is
      // around it, so its edge is the box it sits in.
      const cs = win.getComputedStyle(svg);
      const clips = cs.overflowX !== "visible" || cs.overflowY !== "visible";
      const edge = clips ? box : svg.parentElement?.getBoundingClientRect() ?? box;
      const lost = labels.filter((r) => r.right > edge.right + 4 || r.left < edge.left - 4 || r.bottom > edge.bottom + 4 || r.top < edge.top - 4);
      if (lost.length > 0) out.push({ code: "layout.plot", label: `${lost.length} of ${labels.length} labels in "${name}"` });
    }

    // A text field too narrow to read what is in it. One-character fields (a keypad, a code) and fields given a small size are meant to be narrow.
    for (const el of Array.from(doc.querySelectorAll("input")).slice(0, 100)) {
      const f = el as HTMLInputElement;
      if (!["text", "search"].includes(f.type) || !shown(f) || faded(f)) continue;
      if (!(f.value.trim() || f.placeholder.trim()) || f.maxLength === 1 || (f.hasAttribute("size") && f.size < 5)) continue;
      const width = f.getBoundingClientRect().width;
      if (width > 0 && width < cfg.minField) out.push({ code: "layout.narrow", label: label(f) });
    }

    if (cfg.blank) {
      // Button text counts; what else keeps a first screen from being empty is in `nearlyEmpty`.
      const first = boxes.filter((b) => b.top < win.innerHeight);
      const chars = first.reduce((n, b) => n + b.text.trim().length, 0);
      const onFirst = (el: Element) => {
        const r = el.getBoundingClientRect();
        return shown(el) && r.top < win.innerHeight && r.bottom > 0 && r.width > 0 && r.height > 0;
      };
      const controls = Array.from(doc.querySelectorAll("button, input:not([type=hidden]), select, textarea")).filter(onFirst).length;
      const drawing = Array.from(doc.querySelectorAll("canvas, svg")).some((el) => {
        const r = el.getBoundingClientRect();
        return onFirst(el) && r.width >= 120 && r.height >= 120;
      });
      const big = first.some((b) => b.text.trim() !== "" && Number.parseFloat(win.getComputedStyle(b.el).fontSize) >= 32);
      if (helpers.nearlyEmpty({ things: first.length, chars, controls, drawing, big })) out.push({ code: "layout.blank", label: "first screen" });
    }
    return out;
  };

  const TEXT = ["text", "search", "email", "url", "tel", "password", "number"];
  const fields = () =>
    Array.from(doc.querySelectorAll("input, textarea")).filter((el) => {
      const f = el as HTMLInputElement;
      return (el.tagName === "TEXTAREA" || TEXT.includes(f.type)) && !f.disabled && !f.readOnly && shown(el);
    }) as Array<HTMLInputElement | HTMLTextAreaElement>;
  const fill = (el: HTMLInputElement | HTMLTextAreaElement) => {
    if (el.value !== "") return false;
    el.value = el.type === "number" ? "3" : "Test";
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
    return true;
  };
  // Synthetic keys have no default action, so Enter in a form also sends the form's submit event (the app's handler runs).
  const enter = (el: HTMLInputElement) => {
    const init = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new win.KeyboardEvent("keydown", init));
    el.dispatchEvent(new win.KeyboardEvent("keyup", init));
    if (go && el.form) el.form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  };

  let firstSave: Record<string, unknown> | undefined;
  const observe = async () => {
    if (firstSave) return;
    await mb.flush();
    const now = store.dump();
    if (Object.keys(now).length > 0) firstSave = now;
  };
  const pressed: string[] = [];
  const skipped: string[] = [];
  let filled = 0;
  let warnings: ReturnType<typeof lint> = [];
  const send = () => {
    const saved: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(firstSave ?? store.dump())) {
      const value = typeof v === "string" ? v : JSON.stringify(v);
      if (typeof value === "string" && value.length <= cfg.maxValue) saved[k] = value;
    }
    const report = { type: "smoke-report", errors: mb.errors.filter((e) => e !== syntaxEntry), syntax, warnings, pressed, skipped, filled, saved, tried, launch, seen, odd };
    try {
      win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(report) }, "*");
    } catch {
      // A detached frame has nobody to tell.
    }
  };

  // The first launch, before anything is pressed: sample content must not reach the person's notifications or home screen.
  let launch: { reminders: number; widget: boolean } | undefined;
  const inspectLaunch = () => {
    const now = store.dump();
    let reminders = 0;
    try {
      const raw = now["app:reminders"];
      const list: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(list)) reminders = list.filter((r) => r && typeof r.at === "number" && r.at > Date.now()).length;
    } catch {
      // Not a list: Mini ignores it too.
    }
    const widget = now["app:widget"];
    launch = { reminders, widget: widget !== undefined && widget !== null && widget !== "" };
  };

  // The brief's worked example (TRY): press and fill by visible name, then look for text on the page. Stops at the first
  // step that does not hold; a missing control or a start state that differs is told apart from a wrong result.
  const norm = (t: string) => t.replace(/[\s\u00a0\u202f]+/g, " ").trim().toLowerCase();
  // biome-ignore lint/performance/useDomNodeTextContent: the example checks text a person can see, which textContent would not prove
  const pageText = () => norm(((doc.body as HTMLElement | null)?.innerText ?? doc.body?.textContent ?? "").toString());
  const pick = <E extends Element>(all: E[], names: (el: E) => string[], want: string) =>
    all.find((el) => names(el).includes(want)) ?? all.find((el) => names(el).some((n) => n.includes(want))) ?? null;
  const control = (name: string) =>
    pick(
      Array.from(doc.querySelectorAll("button, [role=button], [role=tab], input[type=button], input[type=submit], a[href]")).filter(
        (el) => shown(el) && !faded(el) && !disabled(el),
      ),
      (el) => [el.getAttribute("aria-label"), el.textContent, (el as HTMLInputElement).value, el.getAttribute("title")].filter((v): v is string => Boolean(v)).map(norm),
      norm(name),
    );
  const field = (name: string) =>
    pick(
      (Array.from(doc.querySelectorAll("input, textarea, select")) as HTMLInputElement[]).filter((el) => shown(el) && !el.disabled),
      (el) =>
        [el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("name"), ...Array.from(el.labels ?? []).map((l) => l.textContent)]
          .filter((v): v is string => Boolean(v))
          .map(norm),
      norm(name),
    );
  // The words nearest to what the last step did: an open dialog, else the page. Kept as written, not lower-cased.
  const saw = () => {
    const el = (doc.querySelector("dialog[open]") ?? doc.body) as HTMLElement | null;
    // biome-ignore lint/performance/useDomNodeTextContent: only text a person can see is worth telling
    const read = (e: HTMLElement | null) => String(e?.innerText ?? e?.textContent ?? "");
    // Of a list to choose from, only the words that are chosen.
    return Array.from(el?.querySelectorAll("select") ?? []).reduce((t, s) => t.replace(read(s) || "\n", () => s.selectedOptions[0]?.text ?? ""), read(el)).replace(/\s+/g, " ").trim().slice(0, cfg.maxSaw);
  };
  /** What the last press brought may still be fading in: an Undo in a message, a dialog. */
  const soon = async <E extends Element>(find: () => E | null): Promise<E | null> => {
    for (let i = 0; i < 8; i++) {
      const el = find();
      if (el) return el;
      await wait(50);
    }
    return find();
  };
  let tried: TryReport | undefined;
  const runTries = async () => {
    const total = cfg.tries.length;
    let acted = false;
    let done = 0;
    let last = "";
    const ended = () => cfg.seeded !== "" && String(store.dump()[cfg.seeded] ?? "") === "1", before = ended();
    for (const step of cfg.tries) {
      let ok = false;
      let said = "";
      if (step.kind === "press") {
        said = `pressing "${step.name}"`;
        const el = await soon(() => control(step.name));
        if (el) {
          (el as HTMLElement).click();
          ok = true;
        }
      } else if (step.kind === "fill") {
        said = `filling "${step.name}"`;
        const el = await soon(() => field(step.name));
        if (el) {
          // A choice is named by the words a person sees; its value may be anything.
          const choice = el.tagName === "SELECT" ? Array.from((el as unknown as HTMLSelectElement).options).find((o) => norm(o.text) === norm(step.value)) : undefined;
          el.value = choice ? choice.value : step.value;
          el.dispatchEvent(new win.Event("input", { bubbles: true }));
          el.dispatchEvent(new win.Event("change", { bubbles: true }));
          ok = true;
        }
      } else {
        said = step.kind === "expect" ? `the text "${step.text}" showing` : `the text "${step.text}" gone`;
        // In an app in another language "1,234.50" and "1.234,50" are one number: the plan may have written it either way.
        const figures = (t: string) => t.replace(/\d+(?:[.,'’ ]\d{3})*(?:[.,]\d{1,2})?(?!\d)/g, (n) => {
          const rest = /[.,](\d{1,2})$/.exec(n);
          return (rest ? n.slice(0, -rest[0].length) : n).replace(/\D/g, "") + (rest ? `.${rest[1]}` : "");
        });
        const other = !/^(?:en\b|$)/i.test(doc.documentElement.lang);
        const want = norm(step.text);
        for (let i = 0; i < 6 && !ok; i++) {
          ok = (pageText().includes(want) || (other && step.kind === "expect" && /\d/.test(want) && figures(pageText()).includes(figures(want)))) === (step.kind === "expect");
          if (!ok) await wait(50);
        }
      }
      if (!ok) {
        // A control that cannot be found is a missing target, not a wrong result.
        tried = { done, total, failed: { step: said, after: acted && step.kind !== "press" && step.kind !== "fill", ...(last ? { last } : {}), saw: saw(), ...(!before && ended() ? { own: true } : {}) } };
        return;
      }
      if (step.kind === "press" || step.kind === "fill") {
        acted = true;
        last = said;
        await wait(cfg.stepMs);
        await mb.flush();
      }
      done += 1;
    }
    tried = { done, total };
  };

  /** What JavaScript writes for nothing at all, where it stands on the page now. */
  const odd: string[] = [];
  const noteOdd = () => {
    const ODD = /(?:^|[^\w-])(?:null|undefined|NaN|Invalid Date)(?![\w-])/;
    if (odd.length >= 5 || !ODD.test(doc.body?.textContent ?? "")) return;
    for (const el of Array.from(doc.querySelectorAll("body *"))) {
      if (odd.length >= 5 || el.closest("script, style, template, [data-mini-jobs]") || Array.from(el.children).some((c) => ODD.test(c.textContent ?? "")) || !ODD.test(el.textContent ?? "") || !shown(el)) continue;
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!odd.includes(text)) odd.push(text);
    }
  };
  const run = async () => {
    await loaded;
    await wait(cfg.settleMs);
    noteOdd();
    warnings = lint().concat(look());
    if (cfg.narrow) {
      // The same screen once more with the largest text. The kit follows it by itself; what the app sizes its own way may not.
      const known = new Set(warnings.map((w) => `${w.code}\n${w.label}`));
      doc.documentElement.style.setProperty("--text-scale", String(cfg.large));
      await wait(cfg.settleMs);
      warnings = warnings.concat(look().filter((w) => !known.has(`${w.code}\n${w.label}`)).map((w) => ({ ...w, larger: true as const })));
      return;
    }
    if (cfg.blank) {
      await mb.flush();
      inspectLaunch();
    }
    await observe();
    if (cfg.tries.length > 0) await runTries();
    for (const el of fields()) {
      if (!fill(el)) continue;
      filled += 1;
      if (el.tagName === "INPUT") enter(el as HTMLInputElement);
      await wait(cfg.stepMs);
      await observe();
    }
    const done = new WeakSet<Element>();
    while (pressed.length < cfg.max) {
      const next = Array.from(doc.querySelectorAll("button, input[type=button], input[type=submit], [role=button]")).find(
        (el) => !done.has(el) && !disabled(el) && shown(el) && !faded(el),
      );
      if (!next) break;
      done.add(next);
      if (skip.test(words(next))) {
        if (skipped.length < 20) skipped.push(label(next));
        continue;
      }
      for (const el of fields()) if (fill(el)) filled += 1;
      pressed.push(label(next));
      (next as HTMLElement).click();
      await wait(cfg.stepMs);
      noteOdd();
      await observe();
    }
    await wait(cfg.stepMs);
    await (win as { __mbRunTools?: () => Promise<void> }).__mbRunTools?.();
    // The app's scheduled jobs (jobs.ts), each once, with what the app holds by now.
    await (win as { __mbRunJobs?: () => Promise<void> }).__mbRunJobs?.();
    await mb.flush();
    warnings = warnings.concat(lint());
  };
  run().then(send, send);
}
