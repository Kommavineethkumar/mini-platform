// One look of an answer on a schedule, from what the page said to whether the person is told. Pure. The watcher's own rules hold for
// everything else: a page that cannot be read, half a page, when the next look is (watch/core/step.ts).
import { nextCheck } from "../../watch/core/cadence";
import { cut, hostName } from "../../watch/core/page";
import { about, due, type EventDraft, type Look, type Settled } from "../../watch/core/step";
import { AGAIN_MS, MINUTE, TITLE_MAX, type Check, type Reading, type Watch } from "../../watch/core/types";
import { sameAnswer } from "./answer";
import type { PageAnswer } from "./types";

/** A first answer this long after it was asked for is news: the person is no longer looking at the card. */
const WHILE_THERE = 3 * MINUTE;

/** The page was read and `got` is what it says. `now` is what is remembered of it. */
export function settleAnswer(w: Watch, seen: Pick<Look, "diff">, now: Reading, got: PageAnswer, o: { now: number; ms: number }): Settled {
  const was = w.answer, each = w.rule.kind === "answer" && w.rule.speak === "each";
  const { confirm: _c, problem, ...rest } = w;
  // An answer that went away is also what half a page looks like, and one nobody could tell is no news: a second look decides.
  if (was?.says === "found" && got.says !== "found" && w.confirm?.why !== "gone") {
    return {
      watch: { ...rest, ...(problem ? { problem } : {}), lastAt: o.now, nextAt: due(w, o.now + AGAIN_MS), via: now.via, confirm: { why: "gone", at: o.now } },
      check: { at: o.now, result: "again", via: now.via, ms: o.ms }, events: [], notice: false,
    };
  }
  // Not being sure is not another answer: the last one stands until there is one.
  const lost = got.says === "unsure" && !!was && !each, answer = lost ? was : got;
  const different = !!was && !lost && !sameAnswer(was, got), late = !was && o.now - w.createdAt > WHILE_THERE;
  const tell = late || (!!was && (each || different));
  const quote = got.parts[0] ? { quote: got.parts[0].line } : {};
  const watch: Watch = {
    ...rest, title: w.title || cut(now.title, TITLE_MAX) || hostName(w.url), fails: 0, lastAt: o.now, lastOkAt: o.now, via: now.via,
    matches: w.matches + (tell ? 1 : 0), met: answer.says === "found", answer, nextAt: due(w, nextCheck(w, o.now)),
    ...(different ? { lastChangeAt: o.now } : {}), ...(tell ? { lastMatch: { at: o.now, ...quote } } : {}),
  };
  const events: EventDraft[] = [];
  if (problem?.told) events.push({ kind: "recovered", at: o.now, watch: about(watch), problem: problem.code });
  if (tell) events.push({ kind: "match", at: o.now, watch: about(watch), ...quote, answer: got, ...(different && was ? { was } : {}) });
  const result: Check["result"] = tell ? "match" : got.says === "unsure" ? "unsure" : !was ? "first" : got.says === "found" ? "true" : "no";
  return { watch, check: { at: o.now, result, via: now.via, ms: o.ms, ...quote }, memory: { lines: now.lines, at: o.now, via: now.via }, events, notice: tell && w.tell === "notice" };
}
