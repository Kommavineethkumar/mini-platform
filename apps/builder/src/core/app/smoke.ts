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
import { isPreviewNote, UNCAUGHT_MESSAGE } from "./uses";

export const SMOKE_FIXTURE = "Smoke run";
/** No `allow-modals`: the frame stubs the dialogs itself, and a hidden frame must never block Builder (plan-review item 9). */
export const SMOKE_SANDBOX = "allow-scripts";
/**
 * How the smoke frame sits in Builder's page. It is laid out (a display:none frame has no layout, so every size would read 0) and
 * inside the viewport with `visibility` left alone, because Chromium throttles the timers of a cross-origin frame (an
 * `allow-scripts` srcdoc frame is one) that is hidden or off screen to about one tick a second: each 40 ms step then takes 1 s, and
 * an app with a few dozen buttons misses the deadline. `opacity:0`, `pointer-events:none` and a negative z-index keep it unseen and
 * out of the way without counting as hidden.
 */
export const SMOKE_FRAME_STYLE =
  "position:fixed;left:0;top:0;width:480px;height:720px;border:0;opacity:0;pointer-events:none;z-index:-1";
export const SMOKE_DEADLINE_MS = 15_000;
export const TIMEOUT_MESSAGE = "The app took too long to start.";
export const MAX_PRESSES = 40;
/** Buttons whose words match this are never pressed, so a run does not throw away what the app just saved. */
export const SKIP_PRESS = /delete|remove|clear|reset/i;
/** Smallest height, in px, of a button or field that is easy to press. */
export const MIN_TARGET_PX = 28;
export const SAMPLE_RECORDS = 3;
export const PASS_NAMES = { empty: "Empty", sample: "With sample data" } as const;
/** Most problems of one code in a result; more only repeats the point. */
const MAX_PER_CODE = 5;
/** Longest report payload the frame may send (saved data included). */
export const MAX_REPORT_CHARS = 2_000_000;

export type LayoutCode = "layout.hidden" | "layout.small";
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
  warnings: Array<{ code: LayoutCode; label: string }>;
  pressed: string[];
  skipped: string[];
  filled: number;
  /** What the app saved first (or, failing that, at the end), keyed as the app names it. */
  saved: Record<string, string>;
}
export interface SmokeResult {
  run: FixtureRun;
  /** Errors start a repair turn (engine.ts); warnings are shown only. */
  problems: SmokeProblem[];
  /** The "With sample data" seed. */
  sample: Record<string, string>;
}
/** Runs the app once in a frame with `seed` in its storage. Must reject or settle when `signal` aborts. */
export type SmokePassRunner = (seed: Record<string, string>, signal: AbortSignal) => Promise<SmokePass>;
export interface SmokeTiming {
  /** Wait after `load` before the first look, so the app's start-up (preload, ready listeners) is done. */
  settleMs: number;
  /** Wait after each press. */
  stepMs: number;
}
const TIMING: SmokeTiming = { settleMs: 150, stepMs: 40 };

/** The frame's document: the app's preview (§1.9) with the smoke script booted on its store. */
export function smokeDoc(html: string, seed: Record<string, string>, channel: string, timing: SmokeTiming = TIMING): string {
  const cfg: FrameConfig = {
    channel,
    ...timing,
    max: MAX_PRESSES,
    skip: SKIP_PRESS.source,
    flags: SKIP_PRESS.flags,
    min: MIN_TARGET_PX,
    maxValue: 256 * 1024,
  };
  const smoke = `function(w,s){(${smokeInFrame.toString()})(w,s,${JSON.stringify(cfg)})}`;
  return buildAppDoc(html, { theme: "light", kv: seed, smoke }, channel);
}

/** Runs Empty, then With sample data, each under the deadline, and turns the reports into a `FixtureRun` and problems. */
export async function runSmoke(runPass: SmokePassRunner, options: { signal: AbortSignal; deadlineMs?: number }): Promise<SmokeResult> {
  const { signal } = options;
  const deadlineMs = options.deadlineMs ?? SMOKE_DEADLINE_MS;
  const steps: FixtureStep[] = [];
  const problems: SmokeProblem[] = [];
  const warnings: SmokePass["warnings"] = [];

  const empty = await timed(runPass, {}, signal, deadlineMs);
  record(PASS_NAMES.empty, empty, steps, problems, warnings);
  let sample: Record<string, string> = {};
  if (empty !== "timeout" && !empty.syntax) {
    sample = sampleOf(empty.saved);
    if (Object.keys(sample).length === 0) {
      steps.push({ action: `${PASS_NAMES.sample}: skipped`, ok: true, output: "The app saved nothing in the Empty run, so there was no sample data." });
    } else {
      record(PASS_NAMES.sample, await timed(runPass, sample, signal, deadlineMs), steps, problems, warnings);
    }
  }

  const layout = capPerCode(dedupe(warnings, (w) => `${w.code}\n${w.label}`));
  steps.push({
    action: "Layout",
    ok: true,
    output: layout.length === 0 ? "Every button and field can be seen and pressed." : layout.map(layoutMessage).join(" "),
  });
  for (const w of layout) problems.push({ code: w.code, severity: "warn", message: layoutMessage(w) });

  const found = capPerCode(dedupe(problems, (p) => `${p.code}\n${p.line ?? ""}\n${p.message}`));
  return { run: { fixture: SMOKE_FIXTURE, passed: !found.some((p) => p.severity !== "warn"), steps }, problems: found, sample };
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
    .filter((w) => w.code === "layout.hidden" || w.code === "layout.small")
    .map((w) => ({ code: w.code as LayoutCode, label: text(w.label, 60) }));
  const saved: Record<string, string> = {};
  if (isRecord(data.saved)) {
    for (const [k, v] of Object.entries(data.saved).slice(0, 200)) saved[k] = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  }
  return {
    errors,
    ...(isRecord(data.syntax) ? { syntax: { message: text(data.syntax.message), line: line(data.syntax.line) } } : {}),
    warnings,
    pressed: list(data.pressed, 100).map((v) => text(v, 60)),
    skipped: list(data.skipped, 100).map((v) => text(v, 60)),
    filled: typeof data.filled === "number" && Number.isFinite(data.filled) ? Math.max(0, Math.floor(data.filled)) : 0,
    saved,
  };
}

/** The "With sample data" seed: up to 3 records of each `app:` key (every key, if the app used no `app:` prefix). */
export function sampleOf(saved: Record<string, string>): Record<string, string> {
  const keys = Object.keys(saved);
  const own = keys.filter((k) => k.startsWith("app:"));
  const out: Record<string, string> = {};
  for (const key of own.length > 0 ? own : keys) {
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

function record(name: string, pass: SmokePass | "timeout", steps: FixtureStep[], problems: SmokeProblem[], warnings: SmokePass["warnings"]) {
  const start = `${name}: start`;
  if (pass === "timeout") {
    steps.push({ action: start, ok: false, error: TIMEOUT_MESSAGE });
    problems.push({ code: "app.timeout", severity: "error", message: TIMEOUT_MESSAGE });
    return;
  }
  warnings.push(...pass.warnings);
  if (pass.syntax) {
    const problem = syntaxProblem(pass.syntax.message, pass.syntax.line ?? undefined);
    steps.push({ action: start, ok: false, error: problem.message });
    problems.push(problem);
    return;
  }
  steps.push({ action: start, ok: true });
  const errors = pass.errors.map(
    (e): SmokeProblem => ({
      code: "js.error",
      severity: "error",
      // The preview refuses calls that reach outside the app; one the app let go uncaught is the app's to fix.
      message: isPreviewNote(e.message) ? UNCAUGHT_MESSAGE : `The app hit an error: ${e.message.replace(/\.$/, "")}.`,
      ...(e.line === null ? {} : { line: e.line }),
      ...(e.trigger ? { after: e.trigger } : {}),
    }),
  );
  problems.push(...errors);
  const skipped = [...new Set(pass.skipped)];
  const did = `Pressed ${count(pass.pressed.length, "button")} and filled ${count(pass.filled, "field")}.${skipped.length > 0 ? ` Skipped ${skipped.slice(0, 5).join(", ")}.` : ""}`;
  steps.push({
    action: `${name}: press buttons and fill fields`,
    ok: errors.length === 0,
    ...(errors.length === 0 ? { output: did } : { error: errors.map((e) => (e.after ? `${e.message} (after "${e.after}")` : e.message)).slice(0, 3).join(" ") }),
  });
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const layoutMessage = (w: { code: LayoutCode; label: string }) =>
  w.code === "layout.hidden"
    ? `"${w.label}" cannot be seen until something happens. Keep buttons and fields visible.`
    : `"${w.label}" is smaller than ${MIN_TARGET_PX} px, so it is hard to press.`;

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
}

/**
 * Serialised into the frame (via `AppPreviewOptions.smoke`): runs in the app's realm, after the runtime and before the app's
 * script, so it sees a parse error in that script. It uses nothing from this module.
 */
function smokeInFrame(win: Window & typeof globalThis & { __mb?: unknown }, store: { dump(): Record<string, unknown> }, cfg: FrameConfig) {
  const doc = win.document;
  const mb = win.__mb as { flush(): Promise<void>; errors: Array<{ message: string; line: number | null; trigger?: string }> };
  // The frame has no allow-modals: a confirm() guarding an action says yes, and nothing waits on a dialog.
  win.confirm = () => true;
  win.alert = () => undefined;
  win.prompt = () => null;
  const skip = new RegExp(cfg.skip, cfg.flags);

  // A parse error in the app's script: a SyntaxError while the page is still loading (not a JSON.parse failure). Its line is
  // in the document; the wrapped script ends with the map to the app's html.
  let syntax: { message: string; line: number | null } | undefined;
  let syntaxEntry: unknown;
  const appLine = (line: number) => {
    for (const s of Array.from(doc.scripts)) {
      const m = /\},\{at:(\d+),from:(\d+)\}\)\s*$/.exec(s.textContent ?? "");
      if (m) return line >= Number(m[1]) ? line - Number(m[1]) + Number(m[2]) : null;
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
    const out: Array<{ code: "layout.hidden" | "layout.small"; label: string }> = [];
    for (const el of Array.from(doc.querySelectorAll("button, input, select, textarea, a[href], [role=button]"))) {
      if ((el as HTMLInputElement).type === "hidden" || !shown(el)) continue;
      const box = boxed(el);
      if (faded(el)) {
        if (!box) out.push({ code: "layout.hidden", label: label(el) });
        continue;
      }
      if (!el.matches("button, input")) continue;
      const target = box ?? el;
      if (target.clientHeight < cfg.min) out.push({ code: "layout.small", label: label(target) });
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
    const report = { type: "smoke-report", errors: mb.errors.filter((e) => e !== syntaxEntry), syntax, warnings, pressed, skipped, filled, saved };
    try {
      win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(report) }, "*");
    } catch {
      // A detached frame has nobody to tell.
    }
  };

  const run = async () => {
    await loaded;
    await wait(cfg.settleMs);
    warnings = lint();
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
      await observe();
    }
    await wait(cfg.stepMs);
    await mb.flush();
    warnings = warnings.concat(lint());
  };
  run().then(send, send);
}
