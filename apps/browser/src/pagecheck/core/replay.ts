// Running a page check (Labs, `labsPageChecks`): the order of things, with no model anywhere. Each step waits for what it needs
// (there, seen, usable, still), never a fixed time; tries the best way to find its element first and a lower one only once the page
// has settled; and says what it found instead when it fails. The page is reached through a `Driver`, so all of this runs in tests
// against a pretend page. Pure.
import { cleanTarget, foundBy, insteadLine, kindOf, longNameFor, nameFor, nearest, pickMatch, quoted, type Match } from "./locate";
import { clean, keepUrl, mustNotKeep } from "./redact";
import { blanksIn, blanksNamed, fillBlanks, stepLine, type Must, type SecretKind, type Step } from "./steps";
import type { Box, Facts, LookReply, NearName, Target } from "./wire";

export const STEP_LIMIT_MS = 10_000;
export const RUN_LIMIT_MS = 280_000;
/** The page is taken to have drawn what it will draw after this long without a change, or after `SETTLE_MAX_MS` whatever it does. */
const QUIET_MS = 500, SETTLE_MIN_MS = 700, SETTLE_MAX_MS = 4_000;
const LOOK_MS = 120, STILL_MS = 60;
/** An engine may tell of an answer nobody read only a second later. */
const CALLS_QUIET_MS = 1_500;

export type PersonAsk = { why: "secret"; what: SecretKind; field: string } | { why: "took" } | { why: "question"; says: string };
export interface Aim { x?: number; y?: number; over?: string; box?: Box; lost?: boolean }

/** What a run needs from a page. Every call may reject while the page is changing; the run looks again. */
export interface Driver {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Go to an address in the run's tab. Rejects with a sentence when it can't be opened. */
  open(url: string): Promise<void>;
  where(): Promise<{ url: string; doc: string; loading: boolean }>;
  look(t: Target): Promise<LookReply>;
  on<T>(key: number, what: string, args?: Record<string, unknown>): Promise<T>;
  /** Press at a point, with the engine's own input where it has it. `key` is the element, for an engine without it. */
  press(at: { x: number; y: number }, key: number, twice: boolean): Promise<void>;
  key(name: string, key: number): Promise<void>;
  /** Type into the field that has focus as a person would. False when this engine can't. */
  typeText(text: string): Promise<boolean>;
  has(text: string): Promise<boolean>;
  near(role: string): Promise<NearName[]>;
  mark(key: number | null, label: string, bad?: boolean): Promise<void>;
  /** The calls to a server that failed since the run began, as short lines. `next` moves on with every call. Null: can't be asked now. */
  calls?(): Promise<{ known: boolean; next: number; failed: string[] } | null>;
  question(): { says: string } | null;
  answer(yes: boolean, text?: string): Promise<void>;
  /** Hand over to the person and wait. "stop" ends the run; "late" is nobody answering. */
  person(ask: PersonAsk): Promise<"go" | "stop" | "late">;
  stopped(): boolean;
  /** Keep a picture of the page as it is, the failing place marked. Best effort. */
  picture(): Promise<void>;
}

export type StepState = "waiting" | "running" | "passed" | "failed" | "skipped";
export interface StepResult { id: string; say: string; state: StepState; ms: number; note?: string }
/** A better way to find a step's element, offered to the person: never taken over by itself. */
export interface Repair { stepId: string; target: Target; say: string; /** The step failed, and this is what stood in its place. */ instead?: true }
export interface Outcome { ok: boolean; stopped?: true; said: string; ms: number; steps: StepResult[]; failed?: number; instead?: string; repairs: Repair[]; kept: Record<string, string> }

const addressLine = (url: string): string | undefined => { if (!url) return undefined; const kept = keepUrl(url)?.replace(/\?.*$/, ""); return kept ? `The address is ${kept}.` : "The address now is one Mini doesn't keep."; };

class Fail extends Error { constructor(message: string, readonly place?: Facts, readonly instead?: string) { super(message); } }
class Stop extends Error {}

const still = (a: Box | undefined, b: Box | undefined) => !!a && !!b && Math.abs(a.x - b.x) < 1.5 && Math.abs(a.y - b.y) < 1.5 && Math.abs(a.w - b.w) < 1.5 && Math.abs(a.h - b.h) < 1.5;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
export const secs = (ms: number): string => (ms < 950 ? "under a second" : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const stepsSaid = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

export interface RunOptions { limitMs?: number; onChange?: (steps: readonly StepResult[]) => void }

export async function runSteps(steps: readonly Step[], given: Readonly<Record<string, string>>, d: Driver, opts: RunOptions = {}): Promise<Outcome> {
  const limit = opts.limitMs ?? STEP_LIMIT_MS, began = d.now();
  const values: Record<string, string> = { ...given }, kept: Record<string, string> = {}, repairs: Repair[] = [];
  const results: StepResult[] = steps.map((s) => ({ id: s.id, say: stepLine(s), state: "waiting", ms: 0 }));
  let waited = 0, index = 0;
  const change = (i: number, patch: Partial<StepResult>) => { const was = results[i]; if (!was) return; results[i] = { ...was, ...patch }; opts.onChange?.(results.map((r) => ({ ...r }))); };

  const alive = () => {
    if (d.stopped()) throw new Stop();
    if (d.now() - began - waited > RUN_LIMIT_MS) throw new Fail(`the check took longer than ${secs(RUN_LIMIT_MS)}`);
  };
  const hand = async (ask: PersonAsk) => {
    const at = d.now();
    const r = await d.person(ask);
    waited += d.now() - at;
    if (r === "stop") throw new Stop();
    if (r === "late") throw new Fail(ask.why === "secret" ? "nobody filled in the field that only you can fill in" : ask.why === "question" ? `the page asked ${quoted(ask.says || "a question")} and nobody answered` : "you took over the page and did not come back");
  };
  /** A question the check did not expect holds the page: it is the person's to answer. */
  const noQuestion = async () => { const q = d.question(); if (q) await hand({ why: "question", says: clean(q.says, 120) }); };
  const fill = (s: string) => { const r = fillBlanks(s, values); if (r.missing) throw new Fail(`there is no value for ${quoted(r.missing.replace(/_/g, " "))}`); return r.text; };

  /** Look until `ready` answers something, or the step's time is up and `why` says what was missing. */
  async function until<T>(t: Target, ready: (m: Match, settle: boolean) => Promise<T | undefined>, why: (m: Match) => Fail): Promise<T> {
    let from = d.now(), last: Match = { state: "missing" };
    for (;;) {
      alive();
      const before = waited;
      await noQuestion();
      try {
        const r = await d.look(t);
        if (r.person) await hand({ why: "took" });
        const spent = d.now() - from, settle = (r.ready && r.quiet >= QUIET_MS && spent >= SETTLE_MIN_MS) || spent >= Math.min(SETTLE_MAX_MS, limit * 0.6);
        last = pickMatch(t, r.hits, settle);
        const got = await ready(last, settle);
        if (got !== undefined) return got;
      } catch (e) {
        if (e instanceof Fail || e instanceof Stop) throw e;
        // The page is between two documents, or a question holds it: look again.
      }
      from += waited - before;
      if (d.now() - from >= limit) throw why(last);
      await d.sleep(LOOK_MS);
    }
  }
  const notFound = (t: Target) => (m: Match): Fail =>
    m.state === "hidden" ? new Fail(`${nameFor(t)} is on the page but hidden`)
    : m.state === "many" ? new Fail(`found ${m.count} of ${nameFor(t)} and could not tell which one was meant`)
    : new Fail(`could not find ${longNameFor(t)}`, m.state === "missing" ? m.place : undefined);

  /** The step's element: there, seen, not switched off, and no longer moving. `point` also asks where to press it. */
  async function element(i: number, t: Target, want: { point?: boolean; use?: boolean } = {}): Promise<{ at: Facts; x: number; y: number }> {
    let box: Box | undefined, block = "";
    const got = await until<{ m: Extract<Match, { state: "found" }>; x: number; y: number }>(t, async (m) => {
      if (m.state !== "found") { box = undefined; return undefined; }
      if (want.use && (m.at.off || m.at.readonly)) { block = `${nameFor(t)} is there but can't be used: it is ${m.at.off ? "switched off" : "read-only"}`; return undefined; }
      block = "";
      const aim = await d.on<Aim>(m.at.key, "aim");
      if (aim.lost || !still(box, aim.box)) {
        box = aim.box;
        await d.sleep(STILL_MS);
        if (aim.lost) return undefined;
        const again = await d.on<Aim>(m.at.key, "aim");
        if (again.lost || !still(box, again.box)) { box = again.box; return undefined; }
        Object.assign(aim, { x: undefined, y: undefined, over: undefined }, again);
      }
      if (want.point && aim.over !== undefined) { block = `${nameFor(t)} is covered by ${quoted(clean(aim.over, 60))}`; return undefined; }
      return { m, x: aim.x ?? 0, y: aim.y ?? 0 };
    }, (m) => (block ? new Fail(block, m.state === "found" ? m.at : undefined) : notFound(t)(m)));
    const { m } = got;
    if (m.moved) {
      const kind = kindOf(t), step = steps[i], say = m.renamed && m.at.name ? `The ${kind} is now called ${quoted(m.at.name)}, still found by ${foundBy(m.via.by)}` : `The ${kind} moved, still found by ${foundBy(m.via.by)}`;
      change(i, { note: say });
      const fresh = await describe(m.at.key);
      if (fresh && step) repairs.push({ stepId: step.id, target: fresh, say: m.renamed && m.at.name
        ? `${nameFor(t)} is now called ${quoted(m.at.name)}. Look for that name from now on?`
        : `${t.name ? quoted(t.name) : `The ${kind}`} was only found by ${foundBy(m.via.by)} this time. Remember where it is now?` });
    }
    await d.mark(m.at.key, results[i]?.say ?? "").catch(() => {});
    return { at: m.at, x: got.x, y: got.y };
  }
  const describe = async (key: number): Promise<Target | null> => { try { return cleanTarget((await d.on<{ t?: unknown }>(key, "describe")).t); } catch { return null; } };

  /** After a press that led to another page when it was recorded: wait for the page to move on, so the next step is not done here. */
  async function moved(i: number, before: { url: string; doc: string }) {
    const from = d.now();
    while (d.now() - from < limit) {
      alive();
      if (d.question()) return;
      const w = await d.where().catch(() => null);
      if (w && (w.url !== before.url || w.doc !== before.doc)) return;
      await d.sleep(LOOK_MS);
    }
    change(i, { note: "The page did not move on this time" });
  }

  /** The wanted text as a result may say it: a value given for this run is named, never printed. */
  const wanted = (raw: string, filled: string) => (blanksIn(raw).length ? quoted(blanksNamed(raw)) : quoted(filled));

  /** The answers may still be on their way: only once none came for a moment is it said that none failed. */
  async function noCallFailed(): Promise<undefined> {
    const from = d.now();
    let next = -1, since = from, asked = false;
    for (;;) {
      alive();
      await noQuestion();
      const r = d.calls ? await d.calls().catch(() => null) : null;
      if (r && !r.known) throw new Fail("this browser engine doesn't tell whether a call failed");
      if (r?.failed.length) throw new Fail(`${r.failed.length === 1 ? "1 call" : `${r.failed.length} calls`} failed: ${r.failed[0]}`, undefined, r.failed.length > 1 ? `Also ${r.failed.slice(1, 6).join("; ")}.` : undefined);
      if (r) { asked = true; if (r.next !== next) { next = r.next; since = d.now(); } else if (d.now() - since >= CALLS_QUIET_MS) return undefined; }
      if (d.now() - from >= limit) { if (asked) return undefined; throw new Fail("the page's calls could not be read"); }
      await d.sleep(LOOK_MS);
    }
  }

  async function must(m: Must): Promise<string | undefined> {
    if (m.is === "url") {
      const want = fill(m.text), from = d.now();
      let url = "";
      for (;;) {
        alive();
        await noQuestion();
        url = (await d.where().catch(() => null))?.url ?? url;
        let plain = url;
        try { plain = decodeURI(url); } catch { /* as it is */ }
        if (url.includes(want) || plain.includes(want)) return undefined;
        if (d.now() - from >= limit) throw new Fail(`the page address does not contain ${wanted(m.text, want)}`, undefined, addressLine(url));
        await d.sleep(LOOK_MS);
      }
    }
    if (m.is === "calls") return noCallFailed();
    const t = m.target;
    if (m.is === "gone") {
      await until(t, async (match, settle) => (settle && (match.state === "missing" || match.state === "hidden") ? true : undefined), () => new Fail(`${nameFor(t)} is still there`));
      return undefined;
    }
    if (m.is === "visible") { await until(t, async (match) => (match.state === "found" ? true : undefined), notFound(t)); return undefined; }
    if (m.is === "text") {
      const want = norm(fill(m.text));
      // Where the text was, found by anything but the text itself: its words are what is being checked.
      const ways = t.locators.filter((l) => l.by !== "role" && l.by !== "text" && l.by !== "row");
      const place: Target = ways.length ? { ...t, locators: ways } : t;
      let says = "", at: Facts | undefined;
      return until<{ note?: string }>(place, async (match, settle) => {
        at = match.state === "found" ? match.at : match.state === "missing" ? match.place : undefined;
        says = at ? norm((await d.on<{ v?: string }>(at.key, "text")).v ?? "") : "";
        if (at && says.includes(want)) { await d.mark(at.key, results[index]?.say ?? "").catch(() => {}); return {}; }
        return settle && (await d.has(want)) ? { note: "The text is on the page, in another place than before" } : undefined;
      }, () => new Fail(`the page does not show ${wanted(m.text, want)}`, at, says && !mustNotKeep(says) ? `That place says ${quoted(says, 120)}.` : undefined)).then((r) => r.note);
    }
    if (m.is === "count") {
      let n = -1, at: Facts | undefined;
      await until(t, async (match, settle) => {
        at = match.state === "found" ? match.at : undefined;
        if (at) n = (await d.on<{ n?: number }>(at.key, "rows", { tag: m.tag })).n ?? -1;
        else if (settle && match.state === "missing") n = 0;
        return n === m.n ? true : undefined;
      }, () => new Fail(n < 0 ? `could not find the list` : `there ${n === 1 ? "is 1 row" : `are ${n} rows`}, not ${m.n}`, at));
      return undefined;
    }
    let has = "", at: Facts | undefined;
    const want = m.is === "value" ? norm(fill(m.text)) : "";
    await until(t, async (match) => {
      if (match.state !== "found") return undefined;
      at = match.at;
      if (m.is === "ticked") return (await d.on<{ on?: boolean }>(at.key, "ticked")).on === m.on ? true : undefined;
      const r = await d.on<{ v?: string; secret?: boolean }>(at.key, "value");
      if (r.secret) throw new Fail(`${nameFor(t)} is a private field now, so its value can't be checked`, at);
      has = norm(r.v ?? "");
      return has === want ? true : undefined;
    }, (match) => (match.state !== "found" ? notFound(t)(match) : m.is === "ticked" ? new Fail(`${nameFor(t)} is ${m.on ? "not ticked" : "ticked"}`, at) : new Fail(`${nameFor(t)} does not hold ${m.is === "value" ? wanted(m.text, want) : ""}`, at, has && !mustNotKeep(has) ? `It holds ${quoted(has, 120)}.` : "It is empty.")));
    return undefined;
  }

  async function typeInto(at: Facts, value: string) {
    // As a person would, where the engine can; a field that did not take it that way (or one with a picker of its own) is set.
    const plain = value.length <= 300 && !/[\n\t]/.test(value) && value !== "" && !(at.tag === "input" && /^(slider|spinbutton)$/.test(at.role) && value.length > 20);
    if (plain) {
      const f = await d.on<{ on?: boolean }>(at.key, "focus");
      if (f.on && (await d.typeText(value).catch(() => false))) {
        const r = await d.on<{ v?: string; secret?: boolean }>(at.key, "value").catch(() => ({ v: value }) as { v?: string; secret?: boolean });
        // The page may write it its own way (spaces in a number): anything that took the letters counts.
        const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
        if (r.secret || (r.v ?? "") === value || (letters(value) !== "" && letters(r.v ?? "") === letters(value))) return;
      }
    }
    await d.on(at.key, "fill", { v: value });
  }

  async function one(i: number, s: Step): Promise<string | undefined> {
    switch (s.do) {
      case "blind": return undefined;
      case "open": {
        const url = keepUrl(fill(s.url));
        if (!url) throw new Fail("the address to open is not a web address");
        try { await d.open(url); } catch (e) { if (d.stopped()) throw new Stop(); throw new Fail(clean((e as Error)?.message, 200) || "the page did not open"); }
        return undefined;
      }
      case "click": case "press": {
        const e = await element(i, s.target, s.do === "click" ? { point: true, use: true } : {});
        const before = s.moves ? await d.where() : null;
        if (s.do === "click") await d.press({ x: e.x, y: e.y }, e.at.key, s.twice === true);
        else { await d.on(e.at.key, "focus"); await d.key(s.key, e.at.key); }
        if (before) await moved(i, before);
        return undefined;
      }
      case "type": {
        const value = fill(s.value), e = await element(i, s.target, { use: true });
        await typeInto(e.at, value);
        return undefined;
      }
      case "choose": {
        const want = s.values.map(fill), e = await element(i, s.target, { use: true });
        const from = d.now();
        // The options may arrive a little after the list does.
        for (;;) {
          const r = await d.on<{ ok?: boolean; missing?: string; have?: string[] }>(e.at.key, "choose", { v: want });
          if (r.ok) return undefined;
          if (d.now() - from >= limit) throw new Fail(`${s.target.name || "the list"} has no option ${wanted(s.values.find((v) => fill(v) === r.missing) ?? s.values[0] ?? "", clean(r.missing ?? want[0] ?? "", 80))}`, e.at, r.have?.length ? `It offers ${r.have.map((h) => quoted(clean(h, 40))).join(", ")}.` : undefined);
          alive();
          await d.sleep(LOOK_MS);
        }
      }
      case "tick": {
        const e = await element(i, s.target, { point: true, use: true });
        const now = async () => (await d.on<{ on?: boolean }>(e.at.key, "ticked")).on === s.on;
        if (await now()) return undefined;
        await d.press({ x: e.x, y: e.y }, e.at.key, false);
        if (!(await now().catch(() => true))) { await d.on(e.at.key, "click"); if (!(await now().catch(() => true))) throw new Fail(`${nameFor(s.target)} did not stay ${s.on ? "ticked" : "unticked"}`, e.at); }
        return undefined;
      }
      case "secret": {
        const e = await element(i, s.target, {});
        // The page side takes it for a private field from here on, whatever it is called: covered in a picture, never read.
        await d.on(e.at.key, "private").catch(() => {});
        await d.on(e.at.key, "focus").catch(() => {});
        await hand({ why: "secret", what: s.what, field: s.target.name });
        const r = await d.on<{ on?: boolean }>(e.at.key, "filled").catch(() => null);
        return r && r.on === false ? "The field was left empty" : undefined;
      }
      case "answer": {
        const from = d.now();
        while (!d.question()) {
          alive();
          if (d.now() - from >= limit) throw new Fail(`the page did not ask ${s.says ? quoted(s.says) : "its question"}`);
          await d.sleep(LOOK_MS);
        }
        await d.answer(s.yes, s.value === undefined ? undefined : fill(s.value));
        return undefined;
      }
      case "keep": {
        const e = await element(i, s.target);
        const text = clean((await d.on<{ v?: string }>(e.at.key, "text")).v || (await d.on<{ v?: string }>(e.at.key, "value")).v, 300);
        if (!text) throw new Fail(`${nameFor(s.target)} has no text to remember`, e.at);
        if (mustNotKeep(text)) throw new Fail(`the text of ${nameFor(s.target)} looks like a card number or a key, which is never kept`);
        values[s.name] = text; kept[s.name] = text;
        return undefined;
      }
      case "check": return must(s.must);
    }
  }

  const end = (o: Pick<Outcome, "ok" | "said"> & Partial<Outcome>): Outcome => ({ ms: d.now() - began - waited, steps: results.map((r) => (r.state === "waiting" || r.state === "running" ? { ...r, state: "skipped" } : r)), repairs, kept, ...o });
  for (; index < steps.length; index++) {
    const s = steps[index], at = d.now(), paused = waited;
    if (!s) break;
    if (s.do === "blind") { change(index, { state: "skipped", note: "Passed over" }); continue; }
    change(index, { state: "running" });
    const spent = () => Math.max(0, d.now() - at - (waited - paused));
    try {
      alive();
      const note = await one(index, s);
      change(index, { state: "passed", ms: spent(), ...(note ? { note } : {}) });
    } catch (e) {
      if (e instanceof Stop || d.stopped()) { change(index, { state: "skipped", ms: spent() }); await d.mark(null, "").catch(() => {}); return end({ ok: false, stopped: true, said: `Stopped at step ${index + 1}` }); }
      const why = e instanceof Fail ? e : new Fail(clean((e as Error)?.message, 200).replace(/\.$/, "") || "the page could not be used");
      const target = "target" in s ? s.target : s.do === "check" && "target" in s.must ? s.must.target : undefined;
      let instead = why.instead ?? "";
      if (target && !instead && why.message.startsWith("could not find")) {
        const near = await d.near(target.role).then((n) => nearest(target, n), () => []);
        // What stands in its place says more than a name that is only alike.
        const there = why.place?.name && !mustNotKeep(why.place.name) ? [{ role: why.place.role, name: why.place.name }] : [];
        instead = insteadLine([...there, ...near.filter((n) => n.name !== why.place?.name)].slice(0, 3));
      }
      if (why.place && target && why.message.startsWith("could not find")) {
        const fresh = await describe(why.place.key);
        if (fresh?.name) repairs.push({ stepId: s.id, target: fresh, say: target.name && target.name !== fresh.name ? `${quoted(target.name)} is gone. ${quoted(fresh.name)} is in the same place: use it from now on?` : `The page changed around ${quoted(fresh.name)}. Use this one from now on?`, instead: true });
      }
      await d.mark(why.place?.key ?? null, "This step failed here", true).catch(() => {});
      await d.picture().catch(() => {});
      await d.mark(null, "").catch(() => {});
      change(index, { state: "failed", ms: spent(), note: instead || undefined });
      return end({ ok: false, failed: index, said: `Failed at step ${index + 1}: ${why.message}`, ...(instead ? { instead } : {}) });
    }
  }
  await d.mark(null, "").catch(() => {});
  const ms = d.now() - began - waited;
  return end({ ok: true, said: `Passed in ${secs(ms)}, ${stepsSaid(results.filter((r) => r.state === "passed").length)}`, ms });
}
