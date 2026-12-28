// What Test and fix knows and does (docs/design/builder-test.md), for the button under the app and the test view: the last test of
// the app as it is, the errors met while the person tried it, and the fixes. A fix that needs no model is tried on a copy first and
// kept only when the next test no longer finds the problem and nothing else broke. One is made at a time, and each is a version.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { frameHidden } from "@mini/kit";
import { readTests, TESTS_ASK, testAskFor, withTests } from "../core/app/jobTests";
import type { SmokeResult } from "../core/app/smoke";
import { isPreviewNote } from "../core/app/uses";
import { askFor, fixTitle, mayFixAlone, nextStep, quickFixes } from "../core/testFix";
import { type AppError, brought, errorFindings, type Finding, readAppError, stillThere, together, toFix } from "../core/testRun";
import { keepTest, lastTest, testApp, type TestResult } from "./testCopies";

/** What the working screen lends. */
export interface TestHost {
  smoke: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Keeps a changed page as a version. The page that is now kept, or null when it was not. */
  onKeep: (html: string, ask: string, say: string) => Promise<string | null>;
  /** One change by Builder. The page it made, null when nothing came of it, or false when the person stopped it. */
  onAsk: (ask: string) => Promise<string | null | false>;
  onUndo: () => void;
  onStop: () => void;
  /** The test view came on show, or went. */
  onShow?: (on: boolean) => void;
  /** There is a model to make changes with. */
  model: boolean;
  /** A change is running, one of these or another. */
  busy: boolean;
}

export type FixState = "fixing" | "testing" | "fixed" | "changed" | "still" | "failed" | "waiting";
export interface Fix {
  finding: Finding; state: FixState;
  /** What was done, or what to do next. */
  note?: string;
  /** The page right after it, so Undo is offered only while that is the one on show. */
  after?: string;
  tried?: "alone" | "model";
}

export interface Tester {
  /** Null until the first test of this page is done. */
  result: TestResult | null;
  findings: readonly Finding[];
  /** For the number on the button. */
  count: number;
  testing: { part: number; said: string } | null;
  trouble: string | null;
  fixes: ReadonlyMap<string, Fix>;
  /** Being put right now. */
  now: string | null;
  all: boolean;
  /** A fix may be pressed. */
  free: boolean;
  model: boolean;
  own: number | null;
  setOwn: (px: number | null) => void;
  canFix: (f: Finding) => boolean;
  fix: (f: Finding) => void;
  fixAll: () => void;
  stop: () => void;
  undo: (key: string) => void;
  again: () => void;
  /** The app's own tests (core/app/jobTests.ts): takes one away, or has Builder write one from the person's words, or the first ones. */
  dropJob: (job: string) => void;
  writeJobs: (words?: string) => Promise<boolean>;
  /** An error a copy of the app ran into while the person used it. */
  met: (e: AppError) => void;
}

/** How long the app is left alone after a change before it is tested unseen. */
const QUIET_MS = 1800;
/** Errors met while trying a page, by page, so going back to a version shows its own. */
const metBy = new Map<string, AppError[]>();
const MET_PAGES = 12, MET_MAX = 10;
const TROUBLE = "The test did not finish. Try it again.";
/** What only a test with the buttons pressed finds. It holds for a page that got another colour or size. */
const PRESSED: ReadonlySet<Finding["kind"]> = new Set(["error", "start", "check", "chart", "example", "job"]);

export function useTestFix({ html, kv, open, host, frame }: { html: string; kv: Record<string, string> | undefined; open: boolean; host: TestHost | undefined; frame: RefObject<HTMLIFrameElement> }): Tester {
  const kvKey = kv ? JSON.stringify(kv) : "";
  const [own, setOwn] = useState<number | null>(null);
  const [got, setGot] = useState<{ of: string; result: TestResult } | null>(null);
  const [testing, setTesting] = useState<Tester["testing"]>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [fixes, setFixes] = useState<ReadonlyMap<string, Fix>>(new Map());
  const [now, setNow] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [round, setRound] = useState(0);
  const [, seenMore] = useState(0);
  const latest = useRef({ html, kv, host, own });
  latest.current = { html, kv, host, own };
  const working = useRef<AbortController | null>(null);
  const of = `${own ?? ""}|${kvKey}|${html}`;
  const data = (at = latest.current) => ({ ...(at.kv ? { kv: at.kv } : {}), ...(at.own ? { own: at.own } : {}) });
  const busy = host?.busy === true;

  const met = useCallback((e: AppError) => {
    if (isPreviewNote(e.message)) return;
    const page = latest.current.html, had = metBy.get(page) ?? [];
    if (had.length >= MET_MAX || had.some((x) => x.message === e.message)) return;
    metBy.set(page, [...had, e]);
    while (metBy.size > MET_PAGES) metBy.delete(metBy.keys().next().value as string);
    seenMore((n) => n + 1);
  }, []);
  // The app on the stage says when its own code fails (app/runtime.ts). Only that frame is heard.
  useEffect(() => {
    if (!host) return;
    const hear = (e: MessageEvent<unknown>) => {
      if (!e.source || e.source !== frame.current?.contentWindow || e.origin !== "null") return;
      const error = readAppError(e.data);
      if (error) met(error);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [Boolean(host), met]);

  // The test: at once for the person who opened it, with every button pressed; unseen and one copy at a time otherwise.
  useEffect(() => {
    if (!host || !html || now !== null || busy) return;
    const had = lastTest(html, data());
    if (had) setGot({ of, result: had });
    if (had && (had.tried || !open) && round === 0) { setTesting(null); return; }
    const ctl = new AbortController();
    const go = async () => {
      if (!open && frameHidden()) return;
      if (open) setTesting({ part: 0, said: "Opening every screen" });
      setTrouble(null);
      try {
        const result = await testApp(html, { ...data(), signal: ctl.signal, ...(open ? { smoke: host.smoke, onStep: (part: number, said: string) => { if (!ctl.signal.aborted) setTesting({ part, said }); } } : { quiet: true }) });
        if (ctl.signal.aborted) return;
        setGot({ of, result });
        if (round) setRound(0);
        if (open && result.missed > 0 && !result.parts) setTrouble(TROUBLE);
      } catch {
        if (!ctl.signal.aborted && open) setTrouble(TROUBLE);
      } finally {
        if (!ctl.signal.aborted) setTesting(null);
      }
    };
    const timer = setTimeout(() => { void go(); }, open ? 0 : QUIET_MS);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [of, open, round > 0, now !== null, busy, Boolean(host)]);
  useEffect(() => () => working.current?.abort(), []);
  useEffect(() => { if (!open) return; const tell = latest.current.host?.onShow; tell?.(true); return () => tell?.(false); }, [open]);

  const result = got && got.of === of ? got.result : null;
  // While the next version is tested, what is known of the last one stays on show.
  const shown = result ?? (testing || now ? got?.result ?? null : null);
  const live = metBy.get(html);
  const findings = useMemo(() => together(shown?.findings ?? [], errorFindings(live ?? [], true)), [shown, live]);

  const put = (f: Finding, fix: Omit<Fix, "finding">) => setFixes((m) => new Map(m).set(f.key, { finding: f, ...fix }));

  /** Puts one right. True when the next test no longer finds it. */
  const one = async (asked: Finding, ctl: AbortController): Promise<boolean> => {
    let f = asked;
    const h = latest.current.host;
    if (!h) return false;
    const had = fixes.get(f.key), again = had?.state === "still";
    setNow(f.key);
    // Pressed before the test of this page and width was done: what the fix must hold for is measured first.
    let known = lastTest(latest.current.html, data());
    if (!known) {
      put(f, { state: "testing" });
      known = await testApp(latest.current.html, { ...data(), signal: ctl.signal });
      const same = known.findings.find((x) => x.key === asked.key);
      if (same) f = same;
    }
    const before = together(known.findings, findings.filter((x) => PRESSED.has(x.kind)));
    if (!(again && had?.tried)) {
      for (const quick of quickFixes(latest.current.html, f)) {
        put(f, { state: "testing" });
        const page = latest.current.html;
        const next = await testApp(quick.html, { ...data(), signal: ctl.signal });
        if (stillThere(f, next.findings) || brought(before, next.findings).length || next.missed || latest.current.html !== page) continue;
        const after = await h.onKeep(quick.html, fixTitle(f), quick.say);
        if (after === null) break;
        const whole: TestResult = { ...next, findings: together(before.filter((x) => PRESSED.has(x.kind)), next.findings), tried: true };
        if (after === quick.html) { keepTest(after, data(), whole); setGot({ of: `${latest.current.own ?? ""}|${latest.current.kv ? JSON.stringify(latest.current.kv) : ""}|${after}`, result: whole }); }
        put(f, { state: "fixed", note: quick.say, after, tried: "alone" });
        return true;
      }
    }
    if (!h.model) { put(f, { state: "still", note: nextStep({ model: false, tried: "alone" }), tried: "alone" }); return false; }
    put(f, { state: "fixing", tried: "model" });
    const after = await h.onAsk(askFor(f, again));
    if (after === false) ctl.abort();
    if (after === false || ctl.signal.aborted) { put(f, { state: "failed", note: "Stopped. Your app is as it was.", tried: "model" }); return false; }
    if (after === null) { put(f, { state: "failed", note: "Builder made no change. “Chat and versions” says why.", tried: "model" }); return false; }
    put(f, { state: "testing", tried: "model" });
    const next = await testApp(after, { ...data(), signal: ctl.signal, smoke: h.smoke });
    setGot({ of: `${latest.current.own ?? ""}|${latest.current.kv ? JSON.stringify(latest.current.kv) : ""}|${after}`, result: next });
    const still = stillThere(f, next.findings);
    put(f, still ? { state: "still", note: nextStep({ model: true, tried: "model" }), after, tried: "model" }
      : f.live ? { state: "changed", note: "Changed. It came up while you used the app, so do the same again to be sure.", after, tried: "model" }
      : { state: "fixed", note: "Changed by Builder, and the test no longer finds it.", after, tried: "model" });
    return !still;
  };
  const run = async (list: readonly Finding[]) => {
    if (working.current || latest.current.host?.busy) return;
    const ctl = new AbortController();
    working.current = ctl;
    setTesting(null);
    setAll(list.length > 1);
    if (list.length > 1) for (const f of list) put(f, { state: "waiting" });
    try {
      for (const f of list) {
        if (ctl.signal.aborted) break;
        // An earlier fix may have taken this one along.
        const known = lastTest(latest.current.html, data());
        if (list.length > 1 && known && !f.live && !stillThere(f, known.findings)) { put(f, { state: "fixed", note: "Put right along with another one." }); continue; }
        try { await one(f, ctl); } catch { put(f, ctl.signal.aborted ? { state: "failed", note: "Stopped. Nothing was changed for this one." } : { state: "failed", note: TROUBLE }); }
      }
    } finally {
      working.current = null;
      setFixes((m) => new Map([...m].filter(([, x]) => x.state !== "waiting")));
      setNow(null);
      setAll(false);
    }
  };
  const canFix = useCallback((f: Finding) => (host?.model ?? false) || mayFixAlone(html, f), [host?.model, html]);
  const free = now === null && !busy;
  return {
    result: shown, findings, count: host ? toFix(findings) : 0, testing, trouble, fixes, now, all, free, model: host?.model ?? false, own, setOwn, canFix, met,
    fix: (f) => { if (free) void run([f]); },
    fixAll: () => { if (free) void run(findings.filter(canFix)); },
    stop: () => { const at = now ? fixes.get(now) : undefined; working.current?.abort(); if (at?.state === "fixing") host?.onStop(); },
    undo: (key) => { if (!free || fixes.get(key)?.after !== html) return; host?.onUndo(); setFixes((m) => { const n = new Map(m); n.delete(key); return n; }); },
    dropJob: (job) => {
      const tests = readTests(html), rest = tests.filter((x) => x.job !== job);
      if (free && rest.length < tests.length) void host?.onKeep(withTests(html, rest), `Remove the test: ${job}`, `Builder no longer tests “${job}”.`);
    },
    writeJobs: async (words) => (free && host ? Boolean(await host.onAsk(words ? testAskFor(words) : TESTS_ASK)) : false),
    again: () => { if (free) { setFixes(new Map()); setRound((n) => n + 1); } },
  };
}
