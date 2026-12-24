// "Suggest a change" (comments/suggest.ts): what may be sent, and whether it can go into a copy that is not the writer's.
import { describe, expect, it } from "vitest";
import { capture, MAX_QUOTE } from "../src/comments/anchor";
import { appliedKey, appliedWords, type Entry, problemWith, threadsOf } from "../src/comments/model";
import { changeFor, cleaned, fitOf, fitsEntry, hides, isSuggestion, MAX_SUGGEST_BYTES, noteOn, rowsOf, toSend } from "../src/comments/suggest";
import { textHash } from "../src/undo";

const doc = (text: string) => { const l = text.split("\n"); return { count: l.length, at: (n: number) => l[n - 1] ?? "" }; };
/** Written on lines `from` to `to` of `theirs`, applied at `line` of `mine`. */
const tried = (theirs: string, from: number, to: number, suggest: string, mine = theirs, line = from, upTo = line + to - from, reading = false) => {
  const a = capture(theirs.split("\n"), from, to);
  if (!a) throw new Error("nothing to quote");
  return fitOf(doc(mine), { line, to: upTo }, a, suggest, reading);
};
const why = (f: ReturnType<typeof tried>) => (f.can ? "can" : f.why);

describe("what may be sent", () => {
  it("takes other lines, and none at all", () => {
    expect(isSuggestion("let a = 2;", { quote: "let a = 1;" })).toBe(true);
    expect(isSuggestion("", { quote: "let a = 1;" })).toBe(true);
    expect(isSuggestion("\n", { quote: "let a = 1;" })).toBe(true);
  });
  it.each([
    ["the same lines", "a", {}], ["lines for a quote that was cut", "b", { cut: true }], ["201 lines", "x\n".repeat(200), {}], ["over 8 KB", "x".repeat(MAX_SUGGEST_BYTES + 1), {}],
    ["over 8 KB in wide letters", "é".repeat(MAX_SUGGEST_BYTES / 2 + 1), {}], ["another line break", "b\r\nc", {}], ["markup", { html: "x" }, {}], ["null", null, {}], ["a number", 3, {}],
  ])("refuses %s", (_name, x, over) => expect(isSuggestion(x, { quote: "a", ...over as { cut?: true } })).toBe(false));
  it("goes up to its limits, and the entry still fits", () => {
    expect(isSuggestion("x\n".repeat(199), { quote: "a" })).toBe(true);
    const full = { t: "thread", v: 1, path: "é".repeat(1_000), line: 1, to: 2, quote: "é".repeat(MAX_QUOTE), above: ["é".repeat(80)], below: [], alone: true, text: "語".repeat(4_000), by: { id: "u", name: "é".repeat(200) }, at: 1, suggest: "x".repeat(MAX_SUGGEST_BYTES) };
    expect(fitsEntry(full)).toBe(true);
    // Quotes and backslashes take twice the room: that is measured, not guessed.
    expect(fitsEntry({ ...full, suggest: '"'.repeat(MAX_SUGGEST_BYTES) })).toBe(false);
  });
  it("says what is wrong with it, and what stops it", () => {
    expect(noteOn("b", { quote: "a" })).toBeNull();
    expect(noteOn("a", { quote: "a" })).toMatchObject({ stops: false });
    expect(noteOn("", { quote: "a" })).toEqual({ words: "Whoever applies this deletes the lines.", stops: false });
    expect(noteOn("x\n".repeat(200), { quote: "a" })).toMatchObject({ stops: true });
    expect(noteOn("b", { quote: "a", cut: true })).toMatchObject({ stops: true });
    expect([toSend(null, "a"), toSend("a", "a"), toSend("", "a")]).toEqual([undefined, undefined, ""]);
  });
  it("keeps no letters that hide or turn the text round, except those the lines had", () => {
    expect(cleaned("a\r\nb\u202E;\u200B", "a")).toBe("a\nb;");
    expect(cleaned("one\u200F two", "one\u200F")).toBe("one\u200F two");
    expect([hides("a\u202E", "a"), hides("ab", "a\u200F"), hides("b\u200F", "a\u200F")]).toEqual([true, false, false]);
  });
});

describe("whether it can go into this copy", () => {
  const theirs = "top\nlet a = 1;\nlet b = 2;\nend";
  it("can where the lines stand word for word, wherever that is", () => {
    expect(tried(theirs, 2, 3, "let ab = 3;")).toEqual({ can: true, before: ["let a = 1;", "let b = 2;"], after: ["let ab = 3;"] });
    expect(why(tried(theirs, 2, 3, "x", `new\n${theirs}`, 3))).toBe("can");
    expect(tried(theirs, 2, 2, "")).toMatchObject({ can: true, after: [] });
  });
  it("cannot where they are gone, say something else, or are fewer or more", () => {
    const a = capture(theirs.split("\n"), 2, 3);
    expect(a && fitOf(doc(theirs), null, a, "x")).toEqual({ can: false, why: "missing" });
    expect(why(tried(theirs, 2, 3, "x", "top\nlet a = 1;\nlet b = 9;\nend"))).toBe("changed");
    expect(why(tried(theirs, 2, 3, "x", theirs, 2, 2))).toBe("changed");
    expect(why(tried(theirs, 2, 3, "x", theirs, 2, 4))).toBe("changed");
  });
  it("cannot in a file that is only read, nor with letters that do not show", () => {
    expect(why(tried(theirs, 2, 2, "x", theirs, 2, 2, true))).toBe("reading");
    expect(why(tried(theirs, 2, 2, "x\u202E"))).toBe("hidden");
  });
  it("follows an indent that differs in one way", () => {
    const one = "if (a) {\n  b();\n}";
    expect(tried(one, 1, 3, "if (a) {\n  if (c) {\n    b();\n  }\n\n}", "    if (a) {\n      b();\n    }")).toMatchObject({ can: true, after: ["    if (a) {", "      if (c) {", "        b();", "      }", "", "    }"] });
    expect(tried("  a\n    b", 1, 2, "  c\n    d", "a\n  b")).toMatchObject({ can: true, after: ["c", "  d"] });
    expect(tried("a {\n  b\n}", 1, 3, "a {\n  c\n}", "a {\n\tb\n}")).toMatchObject({ can: true, after: ["a {", "\tc", "}"] });
  });
  it("does not guess an indent it cannot follow", () => {
    expect(why(tried("a {\n  b\n}", 1, 3, "a {\n   c\n}", "a {\n\tb\n}"))).toBe("indent");
    expect(why(tried("  a", 1, 1, "b", "a"))).toBe("indent");
    expect(why(tried("a", 1, 1, "  a", "    a"))).toBe("indent");
  });
  it("knows when the change is there already, so it never goes in twice", () => {
    expect(why(tried(theirs, 2, 2, "let a = 2;", "top\nlet a = 2;\nlet b = 2;\nend"))).toBe("there");
    expect(why(tried("  a", 1, 1, "a", "a"))).toBe("there");
    expect(why(tried("a", 1, 1, "  a", "  a"))).toBe("there");
    // Closed and opened again: the quoted line stands there still, with the new one before or after it.
    expect(why(tried(theirs, 2, 2, "// why\nlet a = 1;", "top\n// why\nlet a = 1;\nlet b = 2;\nend", 3))).toBe("there");
    expect(why(tried(theirs, 2, 2, "let a = 1;\nlet c = 3;", "top\nlet a = 1;\nlet c = 3;\nlet b = 2;\nend"))).toBe("there");
  });
  it("still offers a line that repeats one that was there when it was written", () => {
    expect(why(tried("f(\n}\n}\nend", 2, 2, "}\n}"))).toBe("can");
    expect(why(tried("a\na", 1, 1, "a\na"))).toBe("can");
  });
});

describe("the edit and the comparison", () => {
  const run = (text: string, from: number, to: number, after: string[]) => { const c = changeFor(from, to, text.length, after); return text.slice(0, c.from) + c.insert + text.slice(c.to); };
  it("takes a line break with lines that are deleted, wherever they are", () => {
    expect(run("a\nb\nc", 2, 3, ["x", "y"])).toBe("a\nx\ny\nc");
    expect(run("a\nb\nc", 2, 3, [])).toBe("a\nc");
    expect(run("a\nb\nc", 4, 5, [])).toBe("a\nb");
    expect(run("a", 0, 1, [])).toBe("");
    expect(run("a\nb", 2, 3, [""])).toBe("a\n");
  });
  it("shows removed and added lines, and only removed ones for a deletion", () => {
    expect(rowsOf(["a", "b"], ["a", "c"]).map((r) => r.kind + r.text)).toEqual(["ctxa", "delb", "addc"]);
    expect(rowsOf(["a", "b"], []).map((r) => r.kind + r.text)).toEqual(["dela", "delb"]);
  });
});

describe("in the shared entries", () => {
  const ada = { id: "u-ada", name: "Ada Park" }, sam = { id: "u-sam", name: "Sam Reyes" }, lee = { id: "u-lee", name: "Lee Cho" };
  const A = "aaaaaaaa", T0 = 1_700_000_000_000;
  const thread = (over: object = {}) => ({ t: "thread", v: 1, path: "src/a.ts", line: 3, to: 3, quote: "let a = 1;", above: [], below: [], alone: true, text: "Why?", by: ada, at: T0, suggest: "let a = 2;", ...over });
  const applied = (over: object = {}) => ({ t: "applied", on: A, of: textHash("let a = 2;"), by: sam, at: T0 + 5, ...over });
  const e = (id: string, value: { by: { id: string }; at: number }, over: Partial<Entry> = {}): Entry => ({ id, value, by: value.by.id, at: value.at, ...over });
  it("reads a suggestion and who applied it", () => {
    expect(problemWith(`t.${A}`, thread())).toBeNull();
    expect(problemWith(`t.${A}`, thread({ suggest: "" }))).toBeNull();
    expect(problemWith(appliedKey(A, "bbbbbbbb"), applied())).toBeNull();
  });
  it.each([
    ["a suggestion that is no text", `t.${A}`, thread({ suggest: ["x"] })], ["one that changes nothing", `t.${A}`, thread({ suggest: "let a = 1;" })], ["one for lines that were cut", `t.${A}`, thread({ cut: true })],
    ["an endless one", `t.${A}`, thread({ suggest: "x".repeat(MAX_SUGGEST_BYTES + 1) })], ["a comment with no words at all", `t.${A}`, thread({ text: "" })],
    ["applied without its own name", `a.${A}`, applied()], ["applied to another comment", "a.cccccccc.bbbbbbbb", applied()], ["applied, but not to what", `a.${A}.bbbbbbbb`, applied({ of: "<b>" })], ["a reply in its place", `a.${A}.bbbbbbbb`, { t: "reply", on: A, text: "x", by: sam, at: T0 }],
  ])("refuses %s", (_n, id, value) => expect(problemWith(id, value)).not.toBeNull());
  it("lists each person once, and says who applied it before it was changed", () => {
    const of = (me: string) => threadsOf([
      e(`t.${A}`, thread()), e(`a.${A}.bbbbbbb1`, applied()), e(`a.${A}.bbbbbbb2`, applied({ at: T0 + 9 })), e(`a.${A}.bbbbbbb3`, applied({ by: lee, of: textHash("before"), at: T0 + 1 })),
      e(`a.${A}.bbbbbbb4`, applied({ by: ada }), { by: "u-mallory" }), e(`a.${A}.bbbbbbb5`, applied({ by: ada, at: T0 + 20 })),
    ], me)[0];
    const words = (me: string) => appliedWords(of(me)?.applied ?? []);
    expect(of("")?.applied.map((a) => a.key.slice(-1))).toEqual(["3", "2", "5"]);
    expect(words("")).toEqual(["Applied by Sam Reyes and Ada Park", "Applied by Lee Cho before it was changed"]);
    expect(words(sam.id)[0]).toBe("Applied by Ada Park and you");
    expect(appliedWords([])).toEqual([]);
  });
  it("shows no one's while nothing is suggested, and nothing suggested by a deleted comment", () => {
    const { suggest: _, ...plain } = thread();
    expect(threadsOf([e(`t.${A}`, plain), e(`a.${A}.bbbbbbbb`, applied())], "")[0]).toMatchObject({ suggest: null, applied: [] });
    expect(threadsOf([e(`t.${A}`, thread({ text: "", gone: true })), e(`r.${A}.bbbbbbbb`, { t: "reply", on: A, text: "x", by: sam, at: T0 } as never)], "")[0]).toMatchObject({ suggest: null, first: null });
  });
});
