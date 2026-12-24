import { describe, expect, it } from "vitest";
import { MAX_QUOTE } from "../src/comments/anchor";
import { byFile, clearable, countWords, drawn, type Entry, linesWords, lookedAt, MAX_TEXT, nameOf, newId, newNotes, newsWords, OLD_MS, openFile, problemWith, readersOf, readSeen, seenUpTo, threadsOf, usageOf } from "../src/comments/model";
import { holdsSecrets, mayHaveComments, pathKey } from "../src/comments/policy";

const ada = { id: "u-ada", name: "Ada Park" }, sam = { id: "u-sam", name: "Sam Reyes" };
const A = "aaaaaaaa", B = "bbbbbbbb", T0 = 1_700_000_000_000;
const thread = (over: object = {}) => ({ t: "thread", v: 1, path: "src/a.ts", line: 3, to: 3, quote: "let a = 1;", above: ["// top"], below: [], alone: true, text: "Why one?", by: ada, at: T0, ...over });
const reply = (over: object = {}) => ({ t: "reply", on: A, text: "Because.", by: sam, at: T0 + 10, ...over });
const state = (over: object = {}) => ({ t: "state", on: A, resolved: true, by: sam, at: T0 + 20, ...over });
const e = (id: string, value: { by: { id: string }; at: number } | object, over: Partial<Entry> = {}): Entry => ({ id, value, by: (value as { by: { id: string } }).by.id, at: (value as { at: number }).at, ...over });

describe("which files may have comments", () => {
  it("takes clean paths inside the workspace folder", () => {
    for (const p of ["a.ts", "src/deep/é name.md", "Makefile", "src/credentials.ts", "tokens.css"]) expect(mayHaveComments(p), p).toBe(true);
  });
  it("refuses drafts, paths that leave the folder and names that are no names", () => {
    for (const p of ["", "draft:1", "../a", "a/../b", "/etc/passwd", "~/a", "a//b", "./a", "a\nb", "a\u0000", " a", null, 3, "x".repeat(1_001)]) expect(mayHaveComments(p), String(p)).toBe(false);
  });
  it("refuses files that hold secrets, by name or folder", () => {
    for (const p of [".env", "app/.env.local", ".ENV", "keys/server.pem", ".ssh/config", "a/.aws/x", ".npmrc", "id_rsa", ".config/gcloud/x", "secrets.yaml", "credentials", ".git/config"]) { expect(holdsSecrets(p), p).toBe(true); expect(mayHaveComments(p), p).toBe(false); }
  });
  it("knows one name spelt two ways", () => expect(pathKey("cafe\u0301.md")).toBe(pathKey("caf\u00e9.md")));
});

describe("what a value from a teammate must look like", () => {
  it("takes a thread, a reply and a state", () => {
    expect(problemWith(`t.${A}`, thread())).toBeNull();
    expect(problemWith(`t.${A}`, thread({ text: "", gone: true }))).toBeNull();
    expect(problemWith(`r.${A}.${B}`, reply())).toBeNull();
    expect(problemWith(`s.${A}`, state())).toBeNull();
  });
  it.each([
    ["no object", `t.${A}`, "hi"], ["null", `t.${A}`, null], ["an array", `t.${A}`, []],
    ["another kind", `x.${A}`, thread()], ["a short id", "t.a", thread()], ["a longer name", `t.${A}.${B}`, thread()], ["a reply without its own id", `r.${A}`, reply()],
    ["a reply to another thread", `r.${B}.${A}`, reply()], ["a state of another thread", `s.${B}`, state()],
    ["no author", `t.${A}`, thread({ by: null })], ["an endless name", `t.${A}`, thread({ by: { id: "x", name: "n".repeat(500) } })],
    ["a time that is none", `t.${A}`, thread({ at: Number.NaN })], ["an edit time that is none", `t.${A}`, thread({ edited: "now" })],
    ["no words", `t.${A}`, thread({ text: "  " })], ["words on a deleted one", `t.${A}`, thread({ gone: true })], ["too many words", `r.${A}.${B}`, reply({ text: "x".repeat(MAX_TEXT + 1) })],
    ["a path out of the folder", `t.${A}`, thread({ path: "../../etc/passwd" })], ["a secret file", `t.${A}`, thread({ path: ".env" })],
    ["lines the wrong way round", `t.${A}`, thread({ line: 5, to: 4 })], ["line 0", `t.${A}`, thread({ line: 0, to: 0 })], ["half a line", `t.${A}`, thread({ line: 1.5 })],
    ["an endless quote", `t.${A}`, thread({ quote: "q".repeat(MAX_QUOTE + 1) })], ["an empty quote", `t.${A}`, thread({ quote: " " })],
    ["too much around it", `t.${A}`, thread({ above: ["a", "b", "c", "d"] })], ["markup for lines around it", `t.${A}`, thread({ below: [{ html: "x" }] })],
    ["a resolved that is no yes or no", `s.${A}`, state({ resolved: "yes" })],
  ])("refuses %s", (_name, id, value) => expect(problemWith(id, value)).not.toBeNull());
  it("makes ids that fit", () => { const id = newId(); expect(problemWith(`t.${id}`, thread())).toBeNull(); expect(newId()).not.toBe(id); });
});

describe("threads", () => {
  it("puts replies in order under their thread and knows whose they are", () => {
    const [t, ...more] = threadsOf([e(`r.${A}.${B}`, reply({ at: T0 + 30 })), e(`t.${A}`, thread()), e(`r.${A}.cccccccc`, reply({ at: T0 + 20, by: ada }))], sam.id);
    expect(more).toEqual([]);
    expect(t?.first).toMatchObject({ text: "Why one?", mine: false });
    expect(t?.replies.map((r) => [r.key, r.mine])).toEqual([[`r.${A}.cccccccc`, false], [`r.${A}.${B}`, true]]);
    expect(t).toMatchObject({ resolved: null, at: T0, last: T0 + 30, path: "src/a.ts" });
  });
  it("says who resolved it, and nothing once it is open again", () => {
    expect(threadsOf([e(`t.${A}`, thread()), e(`s.${A}`, state())], "")[0]?.resolved).toEqual({ by: sam, at: T0 + 20 });
    expect(threadsOf([e(`t.${A}`, thread()), e(`s.${A}`, state({ resolved: false }))], "")[0]?.resolved).toBeNull();
  });
  it("leaves out what is not by the person it names, and what cannot be read, and keeps the rest", () => {
    const list = threadsOf([e(`t.${A}`, thread()), e(`r.${A}.${B}`, reply({ by: ada }), { by: "u-mallory" }), e(`t.${B}`, thread(), { by: "u-mallory" }), e("junk", { by: ada }), e(`s.${A}`, state(), { by: "u-mallory" })], "");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: A, replies: [], resolved: null });
  });
  it("keeps a thread whose first words were deleted while there are replies, and drops it after", () => {
    const gone = e(`t.${A}`, thread({ text: "", gone: true }));
    expect(threadsOf([gone], "")).toEqual([]);
    expect(threadsOf([gone, e(`r.${A}.${B}`, reply())], "")[0]).toMatchObject({ first: null, last: T0 + 10 });
  });
  it("goes by the portal's clock, except for words not sent yet and later edits", () => {
    expect(threadsOf([e(`t.${A}`, thread({ at: T0 + 9e9 }), { at: T0 })], "")[0]?.at).toBe(T0);
    expect(threadsOf([e(`t.${A}`, thread(), { at: 0, pending: true })], "")[0]?.at).toBe(T0);
    expect(threadsOf([e(`t.${A}`, thread({ edited: T0 + 50 }), { at: T0 + 50 })], "")[0]?.first).toMatchObject({ at: T0, edited: true });
  });
  it("groups by file, one file for two spellings", () => {
    const all = threadsOf([e(`t.${A}`, thread({ path: "cafe\u0301.md" })), e(`t.${B}`, thread({ path: "caf\u00e9.md" }))], "");
    expect(byFile(all).get("caf\u00e9.md")).toHaveLength(2);
  });
});

describe("what is new", () => {
  const all = threadsOf([e(`t.${A}`, thread()), e(`r.${A}.${B}`, reply()), e(`r.${A}.cccccccc`, reply({ by: ada, at: T0 + 40 }))], ada.id), t = all[0];
  if (!t) throw new Error("no thread");
  it("counts teammates' words after the last look, never one's own", () => {
    expect(newNotes(t, T0).map((n) => n.key)).toEqual([`r.${A}.${B}`]);
    expect(newNotes(t, T0 + 10)).toEqual([]);
  });
  it("starts a person's first day with nothing new", () => {
    const seen = readSeen(null, T0 + 100);
    expect(newNotes(t, seenUpTo(seen, A))).toEqual([]);
  });
  it("remembers a look, forgets threads that are gone, and reads back only what it can", () => {
    const seen = lookedAt({ v: 1, since: T0 - 5, threads: { bbbbbbbb: 4 } }, t, all);
    expect(seen).toEqual({ v: 1, since: T0 - 5, threads: { [A]: T0 + 40 } });
    expect(readSeen(JSON.parse(JSON.stringify(seen)), 1)).toEqual(seen);
    expect(readSeen({ v: 1, since: T0, threads: { [A]: "x", "../": 3 } }, 1)).toEqual({ v: 1, since: T0, threads: {} });
  });
});

describe("room for more", () => {
  const limits = { entries: 100, bytes: 1_000_000 };
  it("says when it is close to full, by number or by size", () => {
    const n = (k: number, text = "x") => Array.from({ length: k }, () => e(`t.${A}`, thread({ text })));
    expect(usageOf(n(10), limits)).toMatchObject({ near: false, full: false });
    expect(usageOf(n(90), limits)).toMatchObject({ near: true, full: false });
    expect(usageOf(n(96), limits).full).toBe(true);
    expect(usageOf(n(80, "é".repeat(4_000)), limits).near).toBe(true);
  });
  it("clears only threads resolved for over a month with nothing said since, and old leavings", () => {
    const now = T0 + OLD_MS * 3, old = now - OLD_MS - 1;
    const entries = [
      e(`t.${A}`, thread()), e(`r.${A}.${B}`, reply()), e(`s.${A}`, state({ at: old })),
      e(`t.${B}`, thread()), e(`s.${B}`, state({ on: B, at: now - 5 })),
      e("t.cccccccc", thread()), e("s.cccccccc", state({ on: "cccccccc", at: old })), e("r.cccccccc.dddddddd", reply({ on: "cccccccc", at: now - 9 })),
      e("t.dddddddd", thread()),
      e(`r.eeeeeeee.${B}`, reply({ on: "eeeeeeee" })), e("s.ffffffff", state({ on: "ffffffff", at: now })),
    ];
    expect(clearable(entries, threadsOf(entries, ""), now)).toEqual({ threads: 1, keys: [`t.${A}`, `r.${A}.${B}`, `s.${A}`, `r.eeeeeeee.${B}`] });
  });
});

describe("words", () => {
  it("counts in words", () => {
    expect(countWords(1, 0)).toBe("1 comment");
    expect(countWords(3, 1)).toBe("3 comments, 1 new");
    expect(linesWords(3, 3)).toBe("Line 3");
    expect(linesWords(3, 5)).toBe("Lines 3–5");
  });
  it("tells news once, however many there are", () => {
    const n = (name: string, reply = false) => ({ name, file: "a.ts", line: 4, reply });
    expect(newsWords([n("Ada")])).toBe("New comment from Ada on line 4 of a.ts");
    expect(newsWords([{ ...n("Ada", true), line: null }])).toBe("New reply from Ada in a.ts");
    expect(newsWords([n("Ada"), n("Sam"), n("Ada")])).toBe("3 new comments from Ada and Sam");
    expect(newsWords([n("Ada"), n("Sam"), n("Lee")])).toBe("3 new comments from 3 people");
    expect(newsWords([])).toBe("");
  });
  it("draws no letter that hides or turns the text around it", () => {
    expect(drawn("a\u202Eb\u200Bc\nd\te")).toBe("abc\nd\te");
    expect(nameOf({ name: "\u202E  " })).toBe("A teammate");
    expect(nameOf({ name: "x".repeat(200) })).toHaveLength(60);
  });
});

describe("who has the file open", () => {
  const threads = threadsOf([e(`t.${A}`, thread()), e(`t.${B}`, thread())], "");
  const p = (id: string, file: unknown, at = 1) => ({ id, name: id, hue: 1, role: "editor", at, live: { file } });
  it("names the file by a comment of it, and only when it has one", () => {
    expect(openFile(threads, 7)).toEqual({ on: A, line: 7 });
    expect(openFile([], 7)).toBeNull();
  });
  it("shows each person in this file once, with their newest line, and never oneself", () => {
    expect(readersOf([p("sam", { on: A, line: 2 }), p("sam", { on: B, line: 9 }, 5), p("me", { on: A, line: 1 }), p("lee", { on: "zzzzzzzz", line: 1 }), p("bad", { on: A, line: "x" }), p("none", null)], threads, "me")).toEqual([{ id: "sam", name: "sam", hue: 1, role: "editor", line: 9 }]);
  });
});
