// One check, from what was read to what is told: the only place that decides that a watch matched, failed or ends. Pure, so every case
// is a test. watch/worker.ts reads the page, asks the model when `look` says so, and saves what `settle` answers.
import type { Power } from "../../core/backgroundLimits";
import { nextAfterFail, nextCheck } from "./cadence";
import { lasting, muchLess, readingProblem, stillThere } from "./health";
import { overdue } from "./trouble";
import { cut, hostName } from "./page";
import { diffDetails } from "./pageDetails";
import { partDiff } from "./part";
import { diffLines, goesOn, judge, told, type Diff, type Verdict } from "./rule";
import { isShopRule, judgeShop, nextShop, pointOf, shopNow, type ShopNow } from "./shop";
import { AGAIN_MS, DAY, TITLE_MAX, TROUBLE_AFTER, type Check, type Memory, type PricePoint, type ProblemCode, type Reading, type Watch, type WatchEvent } from "./types";

export type EventDraft = Omit<WatchEvent, "seq">;
export interface Settled {
  watch: Watch;
  check: Check;
  /** What to remember of the page. Absent: keep what is there. */
  memory?: Memory;
  /** The price and whether it could be bought, for the history. */
  point?: PricePoint;
  events: EventDraft[];
}

export const about = (w: Watch): WatchEvent["watch"] => ({ id: w.id, url: w.url, title: w.title, ask: w.ask, ...(w.ref ? { ref: w.ref } : {}), ...(w.part?.name || w.table?.name ? { part: w.part?.name || w.table?.name } : {}), ...(w.owner.appId ? { appId: w.owner.appId } : {}) });
export const due = (w: Watch, at: number): number | null => (w.status === "on" ? at : null);

/** The page could not be read, or not be judged. Nothing it said is remembered, so nothing that happened meanwhile is lost. */
export function failed(w: Watch, code: ProblemCode, o: { now: number; ms: number; retryAfter?: number; to?: string; power?: Power }): Settled {
  // No connection says nothing about the page, so it is no failure of the page's.
  const fails = w.fails + (code === "no_connection" ? 0 : 1), same = w.problem?.code === code ? w.problem : undefined, n = (same?.n ?? 0) + 1;
  const tell = code !== "no_connection" && !w.problem?.told && fails >= (lasting(code) ? TROUBLE_AFTER - 1 : TROUBLE_AFTER);
  const watch: Watch = {
    ...w, fails, lastAt: o.now, nextAt: due(w, nextAfterFail(w, fails, code, o.now, { retryAfter: o.retryAfter, n, since: w.problem?.first, power: o.power })),
    problem: { code, since: same?.since ?? o.now, n, first: w.problem?.first ?? o.now, at: o.now, ...(o.to ? { to: o.to } : {}), ...(tell || w.problem?.told ? { told: true as const } : {}) },
  };
  return { watch, check: { at: o.now, result: "failed", problem: code, ms: o.ms }, events: tell && w.tell !== "off" ? [{ kind: "trouble", at: o.now, watch: about(w), problem: code }] : [] };
}

export interface Look {
  problem?: ProblemCode;
  /** `moved`: where to. */
  to?: string;
  /** Where the page is at home: the address it had when it was first this page, however often the site has renamed it since. */
  home?: string;
  /** Against the check before; absent at the first, and when the page was read in another way than then. */
  diff?: Diff;
  /** Only a second look can tell. */
  less?: true;
  /** The verdict, unless the model has to give it. */
  verdict?: Verdict;
  /** For a watch of a price or of stock: what the shop says now. */
  shop?: ShopNow;
}

/** What a reading comes to before any model is asked. */
export function look(w: Watch, memory: Memory | undefined, now: Reading): Look {
  // Of one part only the part is here: whether the page itself came was asked where it was read (load.ts).
  if (now.part) return judged(w, memory, now);
  const problem = readingProblem(now, w.url, memory);
  if (problem) return { problem, ...(problem === "moved" ? { to: now.url } : {}) };
  const seen = judged(w, memory, now);
  return { ...seen, home: memory?.url && memory.via === now.via && stillThere(memory.lines, now.lines) >= 0.5 ? memory.url : now.url };
}
function judged(w: Watch, memory: Memory | undefined, now: Reading): Look {
  const less = muchLess(memory, now);
  if (less && w.confirm?.why !== "less") return { less: true };
  const diff = memory && memory.via === now.via ? (w.rule.kind === "details" ? diffDetails : now.part ? partDiff : diffLines)(memory.lines, now.lines) : undefined;
  if (w.rule.kind === "answer") return diff ? { diff } : {}; // what it says is read by pageAnswer/read.ts
  if (isShopRule(w.rule)) {
    const shop = shopNow(now, w.rule, w.shop);
    return shop.problem ? { problem: shop.problem } : { ...(diff ? { diff } : {}), shop, verdict: judgeShop(w.rule, shop, w.shop) };
  }
  if (w.rule.kind !== "meaning") return { ...(diff ? { diff } : {}), verdict: judge(w.rule, now, diff) };
  // Nothing to ask about when nothing is different: the last answer still holds.
  if (w.met !== undefined && diff && !diff.added.length && !diff.gone.length) return { diff, verdict: { met: w.met } };
  return diff ? { diff } : {};
}

/** The page was read. `verdict` is the look's own, or the model's; `null` when the model may not be asked again today. */
export function settle(w: Watch, seen: Look, now: Reading, verdict: Verdict | null, o: { now: number; ms: number; tomorrow?: number; power?: Power }): Settled {
  const again = (why: "less" | "gone" | "price" | null, at: number): Settled => {
    const { confirm: _c, ...rest } = w;
    return {
      watch: { ...rest, lastAt: o.now, nextAt: due(w, at), via: now.via, ...(why ? { confirm: { why, at: o.now } } : {}) },
      check: { at: o.now, result: "again", via: now.via, ms: o.ms }, events: [],
    };
  };
  if (seen.less) return again("less", o.now + AGAIN_MS);
  if (!verdict) return again(null, o.tomorrow ?? o.now + DAY);
  const first = w.met === undefined, change = goesOn(w.rule);
  // "No longer says" is also what half a page looks like: it counts when a second look agrees.
  if (w.rule.kind === "says" && w.rule.not && verdict.met && w.met === false && w.confirm?.why !== "gone") return again("gone", o.now + AGAIN_MS);
  if (verdict.doubt && !first && w.met !== true && w.confirm?.why !== "price") return again("price", o.now + AGAIN_MS);

  const matched = !first && verdict.met === true && (w.met === false || verdict.fresh === true);
  const diff = seen.diff, added = told(diff?.added ?? []), gone = told(diff?.gone ?? []);
  const lines = { ...(added.length ? { added } : {}), ...(gone.length ? { gone } : {}) };
  const quote = matched && verdict.quote ? { quote: verdict.quote } : {};
  const price = matched && verdict.price ? { price: verdict.price } : {};
  const { confirm: _c, problem, noticed: _n, gap: _g, ...rest } = w;
  const title = w.title || cut(now.title, TITLE_MAX) || hostName(w.url);
  const done = matched && w.once && w.status === "on";
  const watch: Watch = {
    ...rest, title, fails: 0, lastAt: o.now, lastOkAt: o.now, via: now.via, matches: w.matches + (matched ? 1 : 0),
    // "Anything changes" is a thing that happens, not a state: the next change is news again.
    met: change ? false : verdict.met ?? w.met ?? false,
    status: done ? "done" : w.status, nextAt: done ? null : due(w, nextCheck(w, o.now, o.power)),
    ...(diff?.worth ? { lastChangeAt: o.now } : {}), ...(matched ? { lastMatch: { at: o.now, ...quote, ...price } } : {}),
    ...looksOver(w, o.now),
    ...(seen.shop ? { shop: nextShop(w.shop, seen.shop, matched) } : {}),
  };
  const cost = verdict.price ?? seen.shop?.price, costs = { ...(cost ? { price: cost } : {}), ...(seen.shop?.out ? { out: true as const } : {}) };
  const events: EventDraft[] = [];
  if (problem?.told) events.push({ kind: "recovered", at: o.now, watch: about(watch), problem: problem.code });
  if (matched) events.push({ kind: "match", at: o.now, watch: about(watch), ...quote, ...price, ...lines });
  const result: Check["result"] = matched ? "match" : verdict.met === null ? "unsure" : first && !verdict.met ? "first" : verdict.met ? "true" : "no";
  return {
    watch, check: { at: o.now, result, via: now.via, ms: o.ms, ...lines, ...(verdict.met && verdict.quote ? { quote: verdict.quote } : {}), ...costs },
    ...(seen.shop ? { point: pointOf(seen.shop, o.now) } : {}),
    memory: { lines: now.lines, at: o.now, via: now.via, url: seen.home ?? now.url }, events: w.tell === "off" ? [] : events,
  };
}

/** What a good look leaves of the looks that were missed and the trouble that was told of. */
export function looksOver(w: Watch, now: number): Pick<Watch, "gap" | "noticed"> {
  const gap = w.lastOkAt !== undefined && overdue(w, now) ? { from: w.lastOkAt, to: now } : w.gap && now - w.gap.to < DAY ? w.gap : undefined;
  return { ...(gap ? { gap } : {}), ...(w.noticed && now - w.noticed.at < DAY ? { noticed: { ...w.noticed, over: true as const } } : {}) };
}

/** The last day of a watch has passed. */
export function ended(w: Watch, now: number): { watch: Watch; event: EventDraft } {
  return { watch: { ...w, status: "ended", nextAt: null, updatedAt: now }, event: { kind: "ended", at: now, watch: about(w) } };
}
