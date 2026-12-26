// A collection that runs by itself (Labs, `labsWatchTests`): what may not, one run of it, and the only two things worth telling a
// person: it started failing, or it works again. Mini's own schedule calls the worker; no agent and no model is part of it.
import { labelOf, ownNetwork, splitUrl } from "./address";
import { changesData } from "./compare";
import { build } from "./request";
import { type Deps, type Outcome, type RunResult, heldBack, list, runAll, troubleOf } from "./run";
import { scrubCollection, scrubSet, scrubText } from "./secrets";
import type { Collection, Req, ValueSet, Wire } from "./types";
import { lookIn } from "./values";

export const EVERY: readonly { minutes: number; label: string }[] = [{ minutes: 15, label: "Every 15 minutes" }, { minutes: 60, label: "Every hour" }, { minutes: 360, label: "Every 6 hours" }, { minutes: 1440, label: "Once a day" }];
export const everyWords = (minutes: number): string => EVERY.find((e) => e.minutes === minutes)?.label ?? `Every ${minutes} minutes`;

/** What is kept about it: no answer, no address beyond the servers it was tried with, and nothing a check expected. */
export interface Watch {
  every: number;
  /** The set of values it runs with, whichever is in use in the view. */
  set?: string;
  /** What was seen to need no question: a server on the person's own network, or a saved key and its server. */
  quiet: string[];
  last: { at: number; ok: boolean; passed: number; total: number };
  /** The newest time says nothing about the server: Vault was locked, or nothing at all answered. */
  held?: { at: number; why: string; offline?: true };
  /** Two runs in a row that waited for an answer from the person end it. */
  asked?: number;
  stopped?: { at: number; why: string };
}
export const PAGE_WHY = "it needs the Browser open, and a run by itself does not open it";

const sent = (c: Collection): Collection => ({ ...c, requests: c.requests.filter((r) => !r.page) });
export interface Blocker { id: string; name: string; why: string; changes?: true }
/** Everything that would keep it from running with nobody there, from what is saved: a secret that is only in memory is gone by then. */
export function blockers(live: Collection, liveSet: ValueSet | undefined): Blocker[] {
  const c = scrubCollection(live), set = liveSet && scrubSet(liveSet), kept: Record<string, string> = {}, out: Blocker[] = [];
  for (const r of c.requests) {
    if (r.page) continue;
    const say = (why: string, changes?: true) => out.push({ id: r.id, name: labelOf(r), why, ...(changes ? { changes } : {}) });
    if (changesData(r)) say(`changes data on the server (${r.method})`, true);
    else {
      const b = build(r, lookIn(set, kept));
      if (!b.ok) say(b.problem ? b.problem.replace(/\.$/, "") : b.missing.length ? `${list(b.missing)} ${b.missing.length === 1 ? "has" : "have"} no saved value${set?.name ? ` in ${set.name}` : ""}` : `${list(b.lost)} is not saved. Keep it in Vault, and it can be used`);
    }
    for (const k of r.keeps) kept[k.name] = "1";
  }
  return out;
}

// ---------------------------------------------------------------- does Mini ask anything on the way?

/** The one thing Mini would ask about before this is sent, or nothing: a server on the own network, a saved key to a server. */
export function askKey(w: Wire): string | undefined {
  if (!w.attach && !ownNetwork(w.url)) return undefined;
  const { scheme, authority } = splitUrl(w.url);
  return `${scheme}://${authority.toLowerCase()}${w.attach ? `#${w.attach.itemId}` : ""}`;
}
const sayAsk = (w: Wire): string => { const { authority } = splitUrl(w.url); return w.attach ? `it sends your saved key to ${authority}` : `it reaches ${authority} on your own network`; };
/** Nobody reads a question and answers it in less than this. A call that spent less outside the network was asked nothing. */
export const ASK_MS = 400;
/** A wait this long outside the network was one for the person, or the computer slept. */
const WAITED_MS = 1500;

type Heard = "quiet" | "asked" | "unsure";
interface Ears { deps: Deps; heard: Map<string, { how: Heard; words: string }>; waited: () => boolean; refused: () => string | undefined }
/** Sends as `deps` does, and notes for each thing Mini could ask about whether it did. With `only`, nothing else that would ask is sent. */
function listening(deps: Deps, only?: readonly string[]): Ears {
  const heard: Ears["heard"] = new Map();
  let waited = false, refused: string | undefined;
  const send: Deps["send"] = async (w) => {
    const key = askKey(w), words = sayAsk(w), from = deps.now(), note = (how: Heard) => { if (key && heard.get(key)?.how !== "asked") heard.set(key, { how, words }); };
    if (key && only && !only.includes(key)) { refused ??= `Mini would ask you before ${words}`; throw Object.assign(new Error("Not sent"), { code: "request_expired" }); }
    try {
      const a = await deps.send(w), spare = a.elapsedMs === undefined ? Number.POSITIVE_INFINITY : deps.now() - from - a.elapsedMs;
      if (spare > WAITED_MS && Number.isFinite(spare)) waited = true;
      note(spare < ASK_MS ? "quiet" : Number.isFinite(spare) ? "asked" : "unsure");
      return a;
    } catch (e) {
      const { kind } = troubleOf(e);
      if (kind === "saidNo" || kind === "noReply") { refused ??= `Mini asked you before ${words}, and got no yes`; note("asked"); } else note(deps.now() - from < ASK_MS ? "quiet" : "unsure");
      throw e;
    }
  };
  return { deps: { ...deps, send, page: undefined }, heard, waited: () => waited, refused: () => refused };
}

const skipped = (r: Req, at: number): Outcome => ({ id: r.id, state: "notrun", at, checks: [], kept: [], unkept: [], why: PAGE_WHY });
/** The run with the page checks put back in their places, as not run. */
const withPages = (c: Collection, res: RunResult): RunResult => ({ ...res, outcomes: c.requests.flatMap((r) => { const o = res.outcomes.find((x) => x.id === r.id); return o ? [o] : r.page ? [skipped(r, res.at)] : []; }) });
const good = (res: RunResult, c: Collection): boolean => sent(c).requests.every((r) => res.outcomes.some((o) => o.id === r.id && o.state === "passed"));
const lastOf = (res: RunResult, c: Collection): Watch["last"] => ({ at: res.at, ok: good(res, c), passed: res.outcomes.filter((o) => o.state === "passed").length, total: sent(c).requests.length });

export type Trial = { ok: true; watch: Watch; result: RunResult } | { ok: false; why: string[] };
/**
 * Run with the person there, before it is turned on: whatever Mini has to ask, it asks now. A second time shows whether the yes was
 * for good. Only what then went out without a question may go out with nobody there.
 */
export async function tryOut(c: Collection, set: ValueSet | undefined, every: number, deps: Deps, stopped?: () => boolean): Promise<Trial> {
  const once = async () => { const ears = listening(deps), res = await runAll({ ...sent(c), stopOnFail: false }, set, ears.deps, { stopped }); return { ears, res }; };
  let { ears, res } = await once();
  const quiet = new Set([...ears.heard].filter(([, h]) => h.how === "quiet").map(([k]) => k));
  if ([...ears.heard.keys()].some((k) => !quiet.has(k)) && !stopped?.()) { ({ ears, res } = await once()); for (const [k, h] of ears.heard) if (h.how === "quiet") quiet.add(k); else quiet.delete(k); }
  const why = [...ears.heard].filter(([k]) => !quiet.has(k)).map(([, h]) => (h.how === "asked" ? `Mini asks you each time before ${h.words}. Choose Always allow when it asks.` : `It could not be seen whether Mini asks you before ${h.words}. Try again when that server answers.`));
  if (why.length) return { ok: false, why };
  const held = res.outcomes.find(heldBack);
  if (held) return { ok: false, why: [`${labelOf(c.requests.find((r) => r.id === held.id) ?? { name: "A request", url: "" })}: ${held.why}.`] };
  const result = withPages(c, res);
  return { ok: true, result, watch: { every, ...(set ? { set: set.id } : {}), quiet: [...quiet], last: lastOf(res, c) } };
}

// ---------------------------------------------------------------- one run with nobody there

/** How long after a failure it is tried once more, before anybody is told. */
export const AGAIN_MS = 5000;
export interface Notice { text: string; bad: boolean }
/** `changed`: this result is worth a place among the past runs. */
export interface Watched { watch: Watch; result?: RunResult; changed?: boolean; notice?: Notice }

export async function runWatch(c: Collection, set: ValueSet | undefined, w: Watch, deps: Deps, wait: (ms: number) => Promise<unknown>): Promise<Watched> {
  const at = deps.now(), stop = (why: string): Watched => { const { held: _held, ...rest } = w; return { watch: { ...rest, stopped: { at, why } }, notice: { bad: true, text: tidy(`${c.name} no longer runs by itself. ${why}.`) } }; };
  if (w.set && !set) return stop("Its set of values is gone");
  const block = blockers(c, set)[0];
  if (block) return stop(`${block.name}: ${block.why}`);
  if (!sent(c).requests.length) return stop("There is nothing left in it to send");
  const once = async () => { const ears = listening(deps, w.quiet), res = await runAll(sent(c), set, ears.deps); return { ears, res }; };
  let { ears, res } = await once();
  if (!good(res, c) && w.last.ok && !ears.refused() && !res.outcomes.some(heldBack)) { await wait(AGAIN_MS); ({ ears, res } = await once()); }
  const refused = ears.refused(), { held: _old, asked: before = 0, ...rest } = w, asked = ears.waited() ? before + 1 : 0;
  if (refused) return stop(refused);
  if (asked >= 2) return stop("Mini asks you something each time. Turn it on again, and choose Always allow");
  const next: Watch = { ...rest, ...(asked ? { asked } : {}) }, held = res.outcomes.find(heldBack);
  if (held) return { watch: { ...next, held: { at, why: tidy(`${labelOf(c.requests.find((r) => r.id === held.id) ?? { name: "A request", url: "" })}: ${held.why}`) } } };
  // Every request unanswered may be this computer's own connection: that is said only when it is so twice.
  const silent = res.outcomes.every((o) => o.state === "error" && (o.error?.kind === "unknownSite" || o.error?.kind === "other"));
  if (silent && w.last.ok && !w.held?.offline) return { watch: { ...next, held: { at, why: "Nothing answered, which may be this computer's own connection. It is tried again next time", offline: true } } };
  const last = lastOf(res, c), changed = last.ok !== w.last.ok, result = withPages(c, res), bad = res.outcomes.find((o) => o.state !== "passed");
  return { watch: { ...next, last }, result, changed, ...(changed ? { notice: last.ok ? { bad: false, text: tidy(`${c.name} works again. ${last.total === 1 ? "The one request passed." : `All ${last.total} requests passed.`}`) } : { bad: true, text: tidy(`${c.name} started failing. ${labelOf(c.requests.find((r) => r.id === bad?.id) ?? { name: "A request", url: "" })}: ${bad?.why ?? "it did not pass"}.`) } } : {}) };
}
/** One line for a notice, with nothing secret in it. */
const tidy = (s: string): string => { const t = scrubText(s).replace(/\s+/g, " ").trim(); return t.length > 220 ? `${t.slice(0, 219)}…` : t; };
