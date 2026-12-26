import { expect, it } from "vitest";
import { readiness } from "../src/core";
import { inTheWay } from "../src/inTheWay";
import { asSignoffs, checklistOf, LINE_MAX, newLineKey, notShared, oneLine, outdated, REMOVED_MS, saidKey, saidWords, signedWhen, signProblem, WHY_MAX, type LineValue, type SaidValue, type SignEntry } from "../src/signoffs";

const DAY = 86_400_000, NOW = new Date(2026, 11, 10, 16, 0).getTime();
const NAMES: Record<string, string> = { asha: "Asha", ben: "Ben" };
let seq = 0;
const line = (id: string, title: string, at = NOW - DAY, by = "asha", more: Partial<LineValue> = {}, on = "m1"): SignEntry => ({ id: `l:${on}:${id}`, value: { kind: "line", on, title, name: "Kept", ...more }, seq: ++seq, by, at });
const said = (id: string, by: string, words: string, more: Partial<SaidValue> = {}, at = NOW - 3600_000, on = "m1"): SignEntry =>
  ({ id: saidKey(`l:${on}:${id}`, by), value: { kind: "said", on, line: `l:${on}:${id}`, words, name: "Kept", say: "signed", ...more }, seq: ++seq, by, at });
const list = (entries: SignEntry[], me = "me") => checklistOf(entries, "m1", me, id => NAMES[id], NOW);

it("keeps only values that make sense, whatever another copy of the app writes", () => {
  const l = line("a", "QA"), s = said("a", "asha", "QA");
  expect([signProblem(l.id, l.value), signProblem(s.id, s.value)]).toEqual([null, null]);
  expect(signProblem(newLineKey("m1", NOW), l.value)).toBeNull();
  const bad: [string, unknown][] = [[l.id, null], [l.id, 3], [l.id, {}], ["l:m2:a", l.value], ["x", l.value], [l.id, { ...l.value, title: " " }], [l.id, { ...l.value, title: "x".repeat(LINE_MAX + 1) }], [l.id, { ...l.value, gone: "yes" }],
    [l.id, { ...l.value, on: "" }], [l.id, { ...l.value, name: 4 }], ["s:l:m1:b~asha", s.value], [s.id, { ...s.value, say: "maybe" }], [s.id, { ...s.value, words: "" }], [s.id, { ...s.value, line: "l:m2:a" }],
    [s.id, { ...s.value, why: "because" }], [s.id, { ...s.value, say: "not_ready", why: "x".repeat(WHY_MAX + 1) }]];
  for (const [id, v] of bad) expect(signProblem(id, v), JSON.stringify([id, v]).slice(0, 90)).toBeTruthy();
});

it("lists lines in the order they were added, each with who signed it, by the id the Portal recorded", () => {
  const ids = [newLineKey("m1", 5, "z"), newLineKey("m1", NOW, "a")];
  expect([...ids].sort()).toEqual(ids);
  const { lines } = list([line("b", "Docs"), said("a", "ben", "QA", {}, NOW - 60_000), line("a", "QA"), said("a", "asha", "QA"), line("a", "Elsewhere", NOW, "asha", {}, "m2")]);
  expect(lines.map(l => [l.title, l.state, l.said.map(s => s.name)])).toEqual([["QA", "signed", ["Asha", "Ben"]], ["Docs", "open", []]]);
});

it("takes no sign-off that was written in someone else's name", () => {
  const forged = { ...said("a", "asha", "QA"), by: "ben" };
  expect(list([line("a", "QA"), forged]).lines[0]).toMatchObject({ state: "open", said: [] });
});

it("does not count a word given for other words, says so, and counts it again when the words are back", () => {
  const word = said("a", "asha", "QA pass");
  const [changed] = list([line("a", "QA and load test"), word]).lines;
  expect(changed).toMatchObject({ state: "open", said: [{ counts: false }] });
  expect(changed?.said.map(saidWords)).toEqual(["Asha signed when it read “QA pass”"]);
  expect(asSignoffs(changed ? [changed] : [])).toEqual([{ id: "l:m1:a", title: "QA and load test", reviewedAt: null, waits: "Its words changed, so it needs a new sign-off" }]);
  expect(list([line("a", " QA  pass "), word]).lines[0]?.state).toBe("signed");
});

it("is not ready while someone says so, whoever else signed, and names them", () => {
  const { lines } = list([line("a", "QA"), said("a", "asha", "QA"), said("a", "ben", "QA", { say: "not_ready", why: "it crashes on start" })]);
  expect(lines[0]?.state).toBe("not_ready");
  const signs = asSignoffs(lines), done = [{ id: "t", title: "Ship", column: "done" }];
  expect(readiness(done, signs)).toMatchObject({ ready: false, unsigned: 1 });
  expect(inTheWay(done, signs, "done", "2026-12-10").main).toMatchObject([{ title: "QA", reasons: ["Ben says it is not ready: it crashes on start"] }]);
  expect(readiness(done, asSignoffs(list([line("a", "QA"), said("a", "asha", "QA"), said("a", "ben", "QA")]).lines)).ready).toBe(true);
  expect(asSignoffs(list([line("a", "QA"), said("a", "asha", "QA"), said("a", "ben", "QA")]).lines)[0]?.reviewer).toBe("Asha and Ben");
});

it("does not count my own word until the Portal has it, and names me, not You, in what others read", () => {
  const mine = { ...said("a", "me", "QA"), pending: true as const };
  const [l] = list([line("a", "QA"), mine]).lines;
  expect(l).toMatchObject({ state: "open", said: [{ mine: true, waiting: true }] });
  expect(l?.said.map(saidWords)).toEqual(["You signed"]);
  expect(asSignoffs(list([line("a", "QA"), said("a", "me", "QA")]).lines)[0]?.reviewer).toBe("Kept");
});

it("keeps a removed line for a week, with who removed it and what was signed", () => {
  const gone = line("a", "QA", NOW - DAY, "ben", { gone: true }), old = line("b", "Docs", NOW - REMOVED_MS - 1, "ben", { gone: true });
  expect(list([gone, old, said("a", "asha", "QA")])).toMatchObject({ lines: [], removed: [{ title: "QA", name: "Ben", mine: false }] });
  expect(list([line("a", "QA"), said("a", "asha", "QA")]).lines[0]?.state).toBe("signed");
});

it("says when in words", () => {
  expect(signedWhen(NOW - 60_000, NOW)).toBe(new Date(NOW - 60_000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  expect(signedWhen(NOW - DAY, NOW)).toMatch(/^yesterday \d/);
  expect(signedWhen(NOW - 40 * DAY, NOW)).not.toMatch(/:/);
});

it("offers only the private lines the shared list does not have, each once", () => {
  expect(notShared([{ title: "QA " }, { title: "Docs" }, { title: "docs" }, { title: "" }, {}, { title: "x".repeat(400) }], [{ title: "qa" }])).toEqual(["Docs", "x".repeat(LINE_MAX)]);
  expect(oneLine("a\n b\t c ")).toBe("a b c");
  expect(oneLine("ab😀", 3)).toBe("ab");
});

it("tidies only my own entries that no page shows, and closed milestones when the room is nearly full", () => {
  const entries = [line("live", "QA", NOW - 400 * DAY, "me"), said("live", "me", "QA", {}, NOW - 400 * DAY), line("g", "Gone", NOW - 8 * DAY, "me", { gone: true }), line("g2", "Gone", NOW - 8 * DAY, "ben", { gone: true }),
    line("g3", "Gone", NOW - 6 * DAY, "me", { gone: true }), said("lost", "me", "x", {}, NOW - 2 * DAY), said("lost", "ben", "x", {}, NOW - 2 * DAY), said("fresh", "me", "x", {}, NOW - 1000), line("shut", "Old", NOW - 40 * DAY, "me", {}, "m0")];
  expect(outdated(entries, "me", ["m1"], NOW, 2000).map(o => o.id)).toEqual(["l:m1:g", "s:l:m1:lost~me"]);
  expect(outdated(entries, "me", ["m1"], NOW, 10).map(o => o.id)).toEqual(["l:m1:g", "l:m1:g3", "s:l:m1:lost~me", "l:m0:shut"]);
  expect(outdated(entries, "me", null, NOW, 10).map(o => o.id)).not.toContain("l:m0:shut");
});
