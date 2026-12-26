// Page checks recorded in the Browser, as rows of a collection. The Browser keeps the steps and does the work; this says what is
// typed in the blanks, asks for the run, and reads what comes back. Everything the Browser answers is checked field by field.
import { secretValue } from "./secrets";
import type { Blank, PageRef, Req } from "./types";
import { newReq } from "./request";
import { type Lookup, fill, validName } from "./values";

export const LIST = "browser.checks.list.v1", RUN = "browser.checks.run.v1", BROWSER = "dev.mini.browser";
export type Invoke = (action: string, input: unknown) => Promise<unknown>;

/** A page check as the Browser lists it. */
export interface PageCheck { id: string; name: string; host: string; steps: number; blanks: { name: string; preset?: string }[]; last?: { ok: boolean; at: number; ms: number; said: string } }
export interface PageStep { say: string; state: "passed" | "failed" | "skipped"; ms: number; note?: string }
export interface PageAnswer { ok: boolean; ms: number; said: string; steps: PageStep[]; kept: Record<string, string>; picture: boolean }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const text = (v: unknown, max = 300): string => (typeof v === "string" ? v.slice(0, max) : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const arr = (v: unknown, max = 300): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);

export function readList(raw: unknown): PageCheck[] {
  return arr(obj(raw).checks).flatMap((c): PageCheck[] => {
    const id = text(c.id, 80), name = text(c.name, 120), last = obj(c.last);
    return id && name ? [{
      id, name, host: text(c.startHost, 255), steps: count(c.steps), blanks: arr(c.inputs, 30).flatMap((b) => { const n = text(b.name, 60); return validName(n) ? [{ name: n, ...(typeof b.default === "string" ? { preset: text(b.default, 2000) } : {}) }] : []; }),
      ...(c.last ? { last: { ok: last.ok === true, at: count(last.at), ms: count(last.ms), said: text(last.said) } } : {}),
    }] : [];
  });
}
function readAnswer(raw: unknown): PageAnswer {
  const o = obj(raw), kept = obj(o.kept);
  return {
    ok: o.ok === true, ms: count(o.ms), said: text(o.said), picture: o.hasPicture === true,
    steps: arr(o.steps, 500).map((s): PageStep => ({ say: text(s.say), state: s.state === "passed" || s.state === "failed" ? s.state : "skipped", ms: count(s.ms), ...(s.note ? { note: text(s.note) } : {}) })),
    kept: Object.fromEntries(Object.entries(kept).filter((k): k is [string, string] => typeof k[1] === "string" && validName(k[0])).slice(0, 50)),
  };
}

const POLL_MS = 1500, WAIT_MS = 10 * 60_000, START_MS = 15_000;
/** A Browser that was not open is started for this, and for a moment does not know its own actions or its own checks yet. */
const starting = (e: unknown): boolean => obj(e).code === "not_found" && /does not handle|no page check with that id/i.test(text(obj(e).message));
/**
 * Runs one page check. Mini waits 30 seconds for an app's view, and a check that signs in waits for the person for longer than
 * that. The Browser goes on meanwhile, so its list is asked for the result; the steps and what was kept do not come that way.
 */
export function pageRunner(invoke: Invoke, clock: { now: () => number; wait: (ms: number) => Promise<unknown> }) {
  return async (check: string, values: Record<string, string>, stopped: () => boolean = () => false): Promise<PageAnswer> => {
    const from = clock.now();
    for (;;) try { return readAnswer(await invoke(RUN, { id: check, values })); } catch (e) {
      if (starting(e) && !stopped() && clock.now() - from < START_MS) {
        // The list is answered without an open Browser, so it knows which of the two it is: gone for good, or not read yet.
        if (/page check/i.test(text(obj(e).message)) && !readList(await invoke(LIST, {})).some((c) => c.id === check)) throw e;
        await clock.wait(300);
        continue;
      }
      if (obj(e).code !== "timeout") throw e;
      while (!stopped() && clock.now() - from < WAIT_MS) {
        await clock.wait(POLL_MS);
        const last = readList(await invoke(LIST, {})).find((c) => c.id === check)?.last;
        if (last && last.at >= from) return { ok: last.ok, ms: last.ms, said: last.said, steps: [], kept: {}, picture: !last.ok };
      }
      throw e;
    }
  };
}

/** Why a page check did not run at all, as the end of a sentence. */
export function whyNotRun(e: unknown): string {
  const x = obj(e), said = text(x.message), reason = obj(x.detail).reason;
  if (reason === "labs_off" || /turn on page checks/i.test(said)) return "page checks are switched off in the Browser";
  if (/no page check with that id/i.test(said)) return "it is no longer in the Browser";
  if (x.code === "timeout" || /did not start in time|view closed|does not handle/i.test(said)) return "the Browser did not answer";
  if (/another page check is running/i.test(said)) return "the Browser is busy with another page check";
  if (x.code === "not_found" || x.code === "capability_not_granted" || x.code === "capability_not_declared") return "the Browser is not available here";
  return said ? said.replace(/\.$/, "").replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : "the Browser could not start it";
}

// ---------------------------------------------------------------- in a collection

/** The row for a page check. */
export const pageReq = (c: PageCheck): Req => newReq({ name: c.name, page: { check: c.id, host: c.host, steps: c.steps, blanks: c.blanks.map((b) => ({ name: b.name, value: "", ...(b.preset !== undefined ? { has: true } : {}) })) } });
/** The row's page check as the Browser has it now: it may have been changed there since. */
export function freshRef(p: PageRef, now: PageCheck | undefined): PageRef {
  if (!now) return p;
  return { ...p, host: now.host, steps: now.steps, blanks: now.blanks.map((b): Blank => ({ name: b.name, value: p.blanks.find((x) => x.name === b.name)?.value ?? "", ...(b.preset !== undefined ? { has: true } : {}) })) };
}
export const sayPage = (p: PageRef): string => `${p.steps} ${p.steps === 1 ? "step" : "steps"}${p.host ? ` on ${p.host}` : ""}`;

/** What is typed in each blank. One that nothing fills is left out where the Browser has what was recorded, and named otherwise. */
export function fillBlanks(p: PageRef, look: Lookup): { values: Record<string, string>; missing: string[]; secret: string[] } {
  const values: Record<string, string> = {}, missing: string[] = [], secret: string[] = [];
  for (const b of p.blanks) {
    const v = b.value ? fill(b.value, look, missing) : look(b.name);
    if (!b.value && !v && look.empty?.(b.name)) values[b.name] = ""; else if (v) { if (secretValue(b.name, v)) secret.push(b.name); else values[b.name] = v; } else if (!b.value && !b.has) missing.push(b.name);
  }
  return { values, missing: [...new Set(missing)], secret };
}
