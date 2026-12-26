import { describe, expect, it } from "vitest";
import { READY, RULES_MAX, addRules, blank, compile, duplicateRule, hits, moveRule, readRule, readRules, readyLeft, spansOf, wordsOf, writeRules, type Rule } from "../src/highlights/model";

const rule = (p: Partial<Rule>): Rule => ({ ...blank(), name: "R", ...p });
const found = (p: Partial<Rule>, line: string) => { const c = compile(rule(p)); if (!c.ok) throw new Error(c.why); return hits(c.matcher, line).map(([a, z]) => line.slice(a, z)); };
const readyHits = (id: string, line: string) => { const r = READY.flatMap((s) => s.rules).find((x) => x.id === id)!; return found(r, line); };

describe("words", () => {
  it("are split at commas, once each, and quotes keep a comma", () => { expect(wordsOf(' error , "a, b",error,, x ')).toEqual(["error", "a, b", "x"]); });
  it("match whole and in any case unless told otherwise", () => {
    expect(found({ find: "error" }, "Error errors ERROR my_error")).toEqual(["Error", "ERROR"]);
    expect(found({ find: "error", wholeWord: false, matchCase: true }, "Error errors")).toEqual(["error"]);
    expect(found({ find: "straße" }, "die Straße, straßen")).toEqual(["Straße"]);
  });
  it("are never read as a pattern", () => {
    expect(found({ find: "a.c, [x]+, (a+)+$, a-b", wholeWord: false }, "abc a.c [x]+ (a+)+$ a-b")).toEqual(["a.c", "[x]+", "(a+)+$", "a-b"]);
    expect(found({ find: "--force, C++" }, "git push --force C++ x")).toEqual(["--force", "C++"]);
  });
  it("prefer the longer word", () => { expect(found({ find: "not, not found" }, "file not found")).toEqual(["not found"]); });
});
describe("a pattern", () => {
  it("is refused with a reason when it could freeze Terminal", () => { const c = compile(rule({ kind: "pattern", find: "(a+)+$" })); expect(c.ok ? "" : c.why).toMatch(/can take too long/); });
  it("that matches nothing at all ends", () => { expect(found({ kind: "pattern", find: "x*" }, "a😀xxb")).toEqual(["xx"]); });
  it("looks at the start of an endless line only", () => { expect(found({ kind: "pattern", find: "z" }, `${"a".repeat(5000)}z`)).toEqual([]); });
});
describe("ready-made", () => {
  it("can all be used", () => { for (const s of READY) for (const r of s.rules) { expect(compile(r)).toMatchObject({ ok: true }); expect(readRule(r)).toEqual(r); } });
  it("errors and warnings", () => {
    expect(readyHits("ready-errors", "TypeError: x; npm ERR! 2 errors, tests failed, 0 errors, no failures; terror errorless permission denied")).toEqual(["TypeError", "ERR!", "errors", "failed", "terror", "denied"]);
    expect(readyHits("ready-warnings", "DeprecationWarning: old. 0 warnings, 3 warnings. warned")).toEqual(["DeprecationWarning", "warnings"]);
  });
  it("addresses", () => {
    expect(readyHits("ready-web", "see https://a.example/x?y=1 (http://localhost:3000/). ws://h")).toEqual(["https://a.example/x?y=1", "http://localhost:3000/", "ws://h"]);
    expect(readyHits("ready-ip", "10.0.0.1:80, 192.168.1.20. v1.2.3.4.5 999.1.1.1 2001:db8:0:0:0:0:0:1 12:30:01")).toEqual(["10.0.0.1:80", "192.168.1.20", "2001:db8:0:0:0:0:0:1"]);
  });
  it("offers only what is not in the list", () => { expect(readyLeft([READY[0]!.rules[0]!]).map((s) => s.id)).toEqual(["warnings", "addresses"]); });
});
describe("who colours what", () => {
  const a = rule({ look: "text" }), b = rule({ look: "background" }), l = rule({ look: "line" });
  const say = (s: ReturnType<typeof spansOf>) => s.map((x) => [x.from, x.to, x.rule === a ? "a" : x.rule === b ? "b" : "l", x.ground ? "on l" : ""].join(" ").trim());
  it("the first rule keeps a stretch, the next has what is left", () => {
    expect(say(spansOf([{ rule: a, ranges: [[2, 5]] }, { rule: b, ranges: [[0, 8]] }], 10))).toEqual(["0 2 b", "2 5 a", "5 8 b"]);
    expect(say(spansOf([{ rule: a, ranges: [[2, 5], [7, 8]] }, { rule: b, ranges: [[3, 4]] }], 10))).toEqual(["2 5 a", "7 8 a"]);
  });
  it("a whole line goes on under earlier words", () => {
    expect(say(spansOf([{ rule: a, ranges: [[2, 5]] }, { rule: l, ranges: [[6, 7]] }], 10))).toEqual(["0 2 l", "2 5 a on l", "5 10 l"]);
    expect(say(spansOf([{ rule: l, ranges: [[6, 7]] }, { rule: a, ranges: [[2, 5]] }], 10))).toEqual(["0 10 l"]);
  });
});
describe("the list", () => {
  const list = ["a", "b", "c"].map((id) => rule({ id, name: id }));
  it("moves, and stops at the ends", () => { expect(moveRule(list, "c", -1).map((r) => r.id).join("")).toBe("acb"); expect(moveRule(list, "a", -1).map((r) => r.id).join("")).toBe("abc"); });
  it("puts a copy after the one it is of", () => { expect(duplicateRule(duplicateRule(list, "a"), "a").map((r) => r.name)).toEqual(["a", "a copy 2", "a copy", "b", "c"]); });
  it("is bounded", () => { const many = Array.from({ length: RULES_MAX }, () => rule({})); expect(() => addRules(many, [rule({})])).toThrow(/up to/); expect(() => duplicateRule(many, many[0]!.id)).toThrow(/up to/); });
});
describe("a file", () => {
  it("comes back the same, but never with alerts, an id or profiles", () => {
    const mine = rule({ name: "Mine", find: "deploy", tell: true, profiles: ["p1"] }), text = writeRules([mine]);
    expect(text).not.toContain("p1");
    const r = readRules(text, []);
    if (!r.ok) throw new Error(r.why);
    expect(r.found[0]).toMatchObject({ known: false, rule: { name: "Mine", find: "deploy", tell: false, profiles: [] } });
    expect(r.found[0]!.rule.id).not.toBe(mine.id);
    expect(readRules(text, [mine])).toMatchObject({ found: [{ known: true }] });
  });
  it("shows a dangerous pattern as one that can't be used", () => { expect(readRules(writeRules([rule({ kind: "pattern", find: "(a|a)*b" })]), [])).toMatchObject({ ok: true, found: [{ why: expect.stringMatching(/too long/) }] }); });
  it("is refused in words when it is something else, and bounded", () => {
    for (const bad of ["", "{}", "[]", '{"kind":"x","highlights":[]}', '{"kind":"mini-terminal-highlights","highlights":[1,{"find":""}]}', "x".repeat(300_000)]) expect(readRules(bad, []).ok).toBe(false);
    expect(readRules(writeRules(Array.from({ length: 70 }, () => rule({ find: "x" }))), [])).toMatchObject({ over: 10, found: { length: 60 } });
    expect(readRules('{"kind":"mini-terminal-highlights","highlights":[{"kind":"words","find":"ok","color":"url(x)","look":"<b>","name":"a\\u0000b"},4]}', [])).toMatchObject({ unread: 1, found: [{ rule: { color: "yellow", look: "text", name: "a b" } }] });
  });
});
