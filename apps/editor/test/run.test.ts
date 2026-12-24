import { describe, expect, it } from "vitest";
import {
  aroundError, endWords, errorWords, filterRuns, fixInstruction, type Found, lastLines, linesMoved, names, nextFile, partOf, pickList, readRemembered, readRun, remember, rootOf, type Runnable, statusLine, took, typedRun,
} from "../src/run/model";
import { askIntent, askPrompt } from "../src/ask";

const script = (name: string, folder = ""): Runnable => ({ name, command: `npm run ${name}`, folder, kind: "script" });
const offered = (name: string, folder = "") => ({ ...script(name, folder), id: `${folder}\n${name}`, kind: "script" as const });
const no = async () => false;

describe("the picker's list", () => {
  it("puts what was run last first, and drops what the project no longer offers", () => {
    const before = [...["build", "gone"].map((n) => ({ ...script(n), at: 1 })), { ...typedRun("ls -la") as Runnable, at: 0 }];
    expect(pickList([offered("test"), offered("build")], before).map((r) => r.name)).toEqual(["build", "ls -la", "test"]);
    expect(pickList([offered("test", "web")], [{ ...script("test"), at: 1 }]).map((r) => r.folder)).toEqual(["web"]);
  });
  it("filters by every word, names first", () => {
    const list = [script("lint:test"), script("test"), script("test", "web"), script("build")];
    expect(filterRuns(list, "test").map((r) => `${r.folder}/${r.name}`)).toEqual(["/test", "web/test", "/lint:test"]);
    expect(filterRuns(list, "web run").map((r) => r.folder)).toEqual(["web"]);
    expect(filterRuns(list, " ")).toHaveLength(4);
  });
  it("remembers twelve, once each, and never a line with a secret", () => {
    let list = remember([], script("test"), 1, "pty_1");
    list = remember(list, script("test"), 2);
    expect(list).toEqual([{ ...script("test"), at: 2 }]);
    expect(remember(list, typedRun("API_TOKEN=abc npm test") as Runnable, 3)).toEqual(list);
    for (let i = 0; i < 20; i++) list = remember(list, script(`s${i}`), i);
    expect(list).toHaveLength(12);
  });
  it("keeps a place for only the last three single tests", () => {
    const one = (n: string): Runnable => ({ ...script(n), kind: "test" });
    let list = remember([], script("build"), 0);
    for (const n of ["a", "b", "c", "d"]) list = remember(list, one(n), 1, "pty_1");
    expect(list.map((r) => r.name)).toEqual(["d", "c", "b", "build"]);
    expect(remember(list, script("lint"), 2).map((r) => r.name)).toEqual(["lint", "d", "c", "b", "build"]);
    expect(pickList([offered("build")], readRemembered(list)).map((r) => r.name)).toEqual(["d", "c", "b", "build"]);
  });
  it("reads back only what it wrote", () => {
    const good = { ...script("test"), at: 1, session: "pty_1" };
    expect(readRemembered([good, null, 3, { ...good, command: "a\nb" }, { ...good, kind: "x" }, { ...good, at: "1" }])).toEqual([good]);
    expect(readRemembered("no")).toEqual([]);
  });
});

describe("what a failed run said", () => {
  const ran = { command: "npm test", cwd: "/w/shop", folder: "", exit: 1 };
  it("names the files inside the workspace, and the ones that are not", async () => {
    const f = await readRun("src/a.js:3:5: error: no\n/etc/x.js:1:1: error: out", ran, no);
    expect(f?.files).toEqual([
      { path: "src/a.js", inside: true, errors: [{ id: 0, path: "src/a.js", line: 3, col: 5, kind: "error", message: "no" }] },
      { path: "/etc/x.js", inside: false, errors: [{ id: 1, path: "/etc/x.js", line: 1, col: 1, kind: "error", message: "out" }] }]);
  });
  it("reads paths from the folder the command ran in", async () => {
    const f = await readRun("src/a.js:3:5: error: no\n../lib/b.js:1:1: error: up", { ...ran, cwd: "/w/shop/web", folder: "web" }, no);
    expect(f?.files.map((x) => [x.path, x.inside])).toEqual([["web/src/a.js", true], ["lib/b.js", true]]);
    expect(rootOf("/w/shop/web", "web")).toBe("/w/shop");
    expect(rootOf("/w/other", "web")).toBe("");
  });
  it("finds a file of a workspace that is reached through a link", async () => {
    const f = await readRun("/private/w/shop/src/a.js:3:5: error: no", ran, async (rel) => rel === "src/a.js");
    expect(f?.files[0]).toMatchObject({ path: "src/a.js", inside: true });
  });
  it("says nothing of a command that only shows text, and of one that names no place", async () => {
    expect(await readRun("src/a.js:3:5: error: no", { ...ran, command: "grep -rn error src" }, no)).toBeNull();
    expect(await readRun("it broke", ran, no)).toBeNull();
  });
  it("keeps the end of the output, without the prompt", () => {
    expect(lastLines("a\n\n\nb\npat@mac shop % ")).toEqual(["a", "", "b"]);
    expect(lastLines("x\n".repeat(50))).toHaveLength(12);
    expect(lastLines("done 100%")).toEqual(["done 100%"]);
    expect(lastLines("npm test\nno\n$ ", "npm test")).toEqual(["no"]);
  });
});

describe("lines", () => {
  it("follows a line through edits around it", () => {
    const was = ["a", "b", "c", "d", "e"];
    expect([1, 2, 3, 4, 5].map(linesMoved(was, ["new", "a", "b", "c!", "e"]))).toEqual([2, 3, 4, 4, 5]);
    expect([1, 3, 5].map(linesMoved(was, ["a", "b", "e"]))).toEqual([1, null, 3]);
    expect(linesMoved(was, was)(3)).toBe(3);
  });
  it("marks the word at the column, or the whole line", () => {
    const at = (text: string, col?: number) => { const p = partOf(text, col); return text.slice(p.from, p.to); };
    expect(at("  const total = 1;", 9)).toBe("total");
    expect(at("  const total = 1;  ")).toBe("const total = 1;");
    expect(at("  a;", 4)).toBe(";");
    expect(at("  a b", 4)).toBe("a b");
    expect(at("  a", 90)).toBe("a");
    expect(partOf("", 1)).toEqual({ from: 0, to: 0 });
  });
});

it("steps through the files that can be opened, round and round", () => {
  const files = [["a", true], ["/out", false], ["b", true]].map(([path, inside], id) => ({ path: path as string, inside: inside as boolean, errors: [{ id, path: "", line: 1, kind: "error" as const, message: "" }] }));
  expect(nextFile(files, "a", 1)).toBe("b");
  expect(nextFile(files, "b", 1)).toBe("a");
  expect(nextFile(files, "a", -1)).toBe("b");
  expect([nextFile(files, "other", 1), nextFile(files, null, -1), nextFile([], "a", 1)]).toEqual(["a", "b", null]);
});

it("says how it goes in words", () => {
  const t = { what: script("test"), ms: 12_000, found: null as Found | null, exit: null };
  expect(statusLine({ ...t, phase: "running" })).toBe("Running “test”, 12 s");
  expect(statusLine({ ...t, phase: "passed", ms: 72_000 })).toBe("Passed, 1 min 12 s");
  const found: Found = { files: [], errors: 3, warnings: 1, more: false };
  expect(statusLine({ ...t, phase: "failed", found })).toBe("Failed: 3 errors");
  expect(endWords({ ...t, phase: "failed", found })).toBe("“test” failed: 3 errors");
  expect(errorWords({ errors: 0, warnings: 1, more: false })).toBe("1 warning");
  expect([took(400), took(60_000), took(3_900_000)]).toEqual(["0 s", "1 min", "1 h 5 min"]);
  expect([names(["a"]), names(["a", "b"]), names(["a", "b", "c"]), names(["a", "b", "c", "d"])]).toEqual(["a", "a and b", "a, b and c", "a, b and 2 more"]);
});

it("hands an error to the agent with its lines, the message as an attachment of its own", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  const s = { ...aroundError("a.js", lines, 20, "js"), about: { ask: fixInstruction("npm test", "a.js", 20), said: { title: "What npm test said", text: "a.js:20\n```\nboom\n```" } } };
  expect([s.startLine, s.endLine]).toEqual([8, 32]);
  const { data } = askIntent("fix", s);
  expect(data.prompt).toBe("Fix the error that `npm test` reports at line 20 of `a.js`. Say what was wrong, then make the smallest change that corrects it and leave the rest as it is.");
  expect(data.attachments.map((a) => a.title)).toEqual(["a.js:8–32", "What npm test said"]);
  expect(askPrompt("fix", s)).toContain("boom");
  expect(aroundError("a.js", ["x"], 9)).toMatchObject({ startLine: 1, endLine: 1, code: "x" });
});
