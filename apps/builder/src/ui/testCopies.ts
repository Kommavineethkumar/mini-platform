// Runs a test of an app (core/testRun.ts): copies of it out of sight, one size at a time or two, each opening every screen in light
// and dark, and one that starts with nothing in it. The copies can keep nothing, send nothing and open no dialog. What was found is
// kept for the last few versions, so opening Test again, Undo and Redo show it at once.
import { isPreviewNote } from "../core/app/uses";
import { checkApp } from "../core/app/check";
import { tablesOf } from "../core/app/records";
import type { JobResult } from "../core/app/jobTests";
import { FRESH_SEED, type SmokeResult } from "../core/app/smoke";
import { fillKv, type MadeFill } from "../core/testData";
import { buildAppDoc } from "../core/preview";
import { type AppError, findingsOf, type Finding, MAX_SEEN, MIN_TAP, type PassSeen, problemFindings, readAppError, readReport, type SizeId, SIZES, together, TOUCH_UNDER } from "../core/testRun";

/** Scripts, and the submit of the app's own forms. No dialogs, no downloads, no origin, and the page's CSP lets nothing out. */
export const COPY_SANDBOX = "allow-scripts allow-forms";
const DEADLINE_MS = 15_000;
const TIMING = { settle: 260, wait: 110 };
const KEPT = 12;
/** At once: more would slow the app on the stage. */
const SIDE_BY_SIDE = 2;

export interface TestResult {
  findings: Finding[];
  screens: string[];
  /** It was also tried with made-up records (testData.ts). */
  full?: boolean;
  /** The dragged width it covers. */
  own?: number;
  parts: number;
  forms: number;
  /** The smoke run was part of this test. */
  tried?: boolean;
  /** What came of the app's own tests (core/app/jobTests.ts). */
  jobs?: readonly JobResult[];
  /** Copies that gave no answer. */
  missed: number;
}

interface Pass { size: SizeId; px: number; tall: number; empty: boolean; press?: boolean; fill?: MadeFill }
export const channelOf = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

function runPass(html: string, kv: Record<string, string> | undefined, pass: Pass, signal: AbortSignal, quiet = false): Promise<PassSeen> {
  const start = pass.empty ? { ...FRESH_SEED } : (pass.fill && fillKv(html, pass.fill, kv)) || kv || {};
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const channel = channelOf();
    const frame = document.createElement("iframe");
    frame.title = "Test copy";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", COPY_SANDBOX);
    // In view but unseen, so the browser does not slow its timers (as the smoke run's frame is).
    frame.style.cssText = `position:fixed;left:0;top:0;width:${pass.px}px;height:${pass.tall}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
    const errors: AppError[] = [];
    const end = (report: PassSeen["report"]) => { close(); resolve({ size: pass.size, px: pass.px, report, errors, ...(pass.fill ? { fill: pass.fill } : {}) }); };
    const hear = (e: MessageEvent<unknown>) => {
      if (!e.source || e.source !== frame.contentWindow || e.origin !== "null") return;
      const error = readAppError(e.data);
      if (error) { if (errors.length < 10 && !isPreviewNote(error.message)) errors.push(error); return; }
      const env = e.data as Record<string, unknown> | null;
      if (!env || typeof env !== "object" || env.miniPreview !== 1 || env.channel !== channel || typeof env.payload !== "string" || env.payload.length > 1_000_000) return;
      let said: unknown;
      try { said = JSON.parse(env.payload); } catch { return; }
      const report = readReport(said);
      if (report) end(report);
    };
    const stop = () => { close(); reject(signal.reason); };
    const timer = setTimeout(() => end(null), DEADLINE_MS);
    const close = () => { clearTimeout(timer); window.removeEventListener("message", hear); signal.removeEventListener("abort", stop); frame.remove(); };
    window.addEventListener("message", hear);
    signal.addEventListener("abort", stop, { once: true });
    frame.srcdoc = buildAppDoc(html, {
      theme: "light", kv: start,
      test: { run: { ...(pass.press ? { press: true } : {}), touch: pass.px < TOUCH_UNDER, empty: pass.empty, forms: !pass.empty && !pass.fill && !quiet, themes: pass.empty || pass.fill ? ["light"] : ["light", "dark"], minTap: MIN_TAP, maxSeen: MAX_SEEN, ...TIMING } },
    }, channel);
    document.body.append(frame);
  });
}

export interface TestAsk {
  kv?: Record<string, string>;
  /** A width the person dragged to, tested as well. */
  own?: number;
  signal: AbortSignal;
  /** One copy at a time: for a test nobody is waiting for. */
  quiet?: boolean;
  /** Presses every button and fills every field. Absent: only the looks are tested. */
  smoke?: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** How far it is: 0 to 1. */
  onStep?: (part: number, said: string) => void;
}

const kept = new Map<string, TestResult>();
const keyOf = (html: string, o: { kv?: Record<string, string>; own?: number }) => `${o.own ?? ""}|${o.kv ? JSON.stringify(o.kv) : ""}|${html}`;
/** The last test of this page as it is, if there was one. */
export const lastTest = (html: string, o: { kv?: Record<string, string>; own?: number }): TestResult | undefined => kept.get(keyOf(html, o));

export async function testApp(html: string, o: TestAsk): Promise<TestResult> {
  const passes: Pass[] = [
    ...SIZES.map((s) => ({ size: s.id as SizeId, px: s.px, tall: s.tall, empty: false })),
    ...(o.own ? [{ size: "own" as const, px: o.own, tall: 800, empty: false }] : []),
    { size: "phone", px: 390, tall: 800, empty: true },
    // Long names show where there is least room and where there is most, a lot where it takes longest to scroll.
    ...(o.quiet || !tablesOf(html).length ? [] : [{ size: "phone" as const, px: 390, tall: 800, empty: false, fill: "awkward" as const }, { size: "wide" as const, px: 1280, tall: 800, empty: false, fill: "awkward" as const },
      { size: "phone" as const, px: 390, tall: 800, empty: false, fill: "lot" as const }]),
    ...(o.quiet ? [] : [{ size: "wide" as const, px: 1280, tall: 800, empty: false, press: true }]),
  ];
  const total = passes.length + (o.smoke ? 2 : 0);
  let done = 0;
  const seen: PassSeen[] = [];
  const say = (what: string) => o.onStep?.(done / total, what);
  const waiting = [...passes];
  say("Opening every screen");
  const lane = async () => {
    for (let p = waiting.shift(); p; p = waiting.shift()) {
      seen.push(await runPass(html, o.kv, p, o.signal, o.quiet));
      done += 1;
      say(p.press ? "Pressed the buttons of every screen" : p.fill === "lot" ? "Tried it with a lot in it" : p.fill ? "Tried it with long names and odd numbers" : p.empty ? "Looking at it with nothing in it" : p.size === "own" ? `Tested at ${p.px} px wide` : `Tested on a ${p.size === "wide" ? "wide screen" : p.size}`);
    }
  };
  await Promise.all(Array.from({ length: o.quiet ? 1 : SIDE_BY_SIDE }, lane));
  let more: Finding[] = [], jobs: readonly JobResult[] | undefined;
  if (o.smoke) {
    say("Pressing the buttons");
    const smoke = await o.smoke(html, o.signal);
    o.signal.throwIfAborted();
    jobs = smoke.tests;
    more = problemFindings([...smoke.problems, ...checkApp(html, { icon: "" }).filter((p) => p.severity === "error")]);
  }
  const answered = seen.filter((p) => p.report);
  const result: TestResult = {
    findings: together(more, findingsOf(seen)),
    screens: answered[0]?.report?.screens ?? [],
    parts: Math.max(0, ...answered.map((p) => p.report?.parts ?? 0)),
    forms: Math.max(0, ...answered.map((p) => p.report?.forms ?? 0)),
    missed: seen.length - answered.length,
    ...(o.own ? { own: o.own } : {}),
    ...(o.smoke ? { tried: true } : {}),
    ...(jobs?.length ? { jobs } : {}),
    ...(answered.some((p) => p.fill) ? { full: true } : {}),
  };
  const key = keyOf(html, o);
  // A quiet test after a full one adds nothing to it.
  if (o.smoke || !kept.get(key)?.tried) {
    kept.delete(key);
    kept.set(key, result);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value as string);
  }
  return result;
}

/** A result for a page that differs only in its looks: what pressing the buttons found on the page before still holds. */
export function keepTest(html: string, o: { kv?: Record<string, string>; own?: number }, result: TestResult): void { kept.set(keyOf(html, o), result); }
