// Which typed words are a path in the workspace, what of a folder is listed, and where its rows go in the launcher's list.
import { describe, expect, it } from "vitest";
import { must } from "../../testSupport";
import type { PaletteGroup } from "./bar";
import { SKILLS_GROUP_KEY } from "./agentSkills";
import { PATH_GROUP_KEY, PATH_ROWS, changedWords, folderNamed, makeHere, matching, pathWords, placeWalk, readEntries, readPath, upWords, walked, type Entry } from "./pathWalk";
import { makeOf } from "./make";

const NOW = new Date(2026, 11, 24, 11, 20).getTime();
const read = (t: string) => { const p = readPath(t); return p && [p.lead, p.folders.join(">"), p.part]; };
const file = (path: string, over: object = {}) => ({ path, name: path.split("/").at(-1), kind: "file", size: 2048, mtime: NOW, hidden: false, blocked: false, ...over });
const dir = (path: string, over: object = {}) => file(path, { kind: "dir", ...over });
const all = () => true;

describe("readPath", () => {
  it("reads the folders gone into and what is typed after the last slash", () => {
    expect(read("/")).toEqual(["/", "", ""]);
    expect(read("./")).toEqual(["./", "", ""]);
    expect(read("plans/")).toEqual(["", "plans", ""]);
    expect(read("docs/no")).toEqual(["", "docs", "no"]);
    expect(read("/docs/My notes/to do")).toEqual(["/", "docs>My notes", "to do"]);
  });
  it("leaves web addresses, other addresses, ways out of the workspace and hidden folders alone", () => {
    for (const t of ["", "plans", "https://a.dev/x", "http://localhost:3000/", "mini://open?app=x", "file:///tmp/a", "notes:a/b", "//server/x", "a//b", "../secret/", "docs/../../x", ".git/", "docs/.ssh/id", "C:\\a/b", "a/b\nc"]) expect(readPath(t), JSON.stringify(t)).toBeNull();
  });
});

describe("a folder's entries", () => {
  it("come folders first and by name, without what Files hides or blocks", () => {
    const got = readEntries({ entries: [file("b10.md"), file("b9.md"), file(".env", { hidden: true, blocked: true }), dir(".git"), dir("tokens", { blocked: true }), { ...file("link"), kind: "other" }, dir("zoo"), dir("Archive"), file("server.pem", { blocked: true }), null, { name: "x" }] });
    expect(got.map((e) => e.name)).toEqual(["Archive", "zoo", "b9.md", "b10.md"]);
    expect(readEntries({ nope: 1 })).toEqual([]);
  });
  it("are found by the start of the name first; a folder in any case", () => {
    const list = readEntries({ entries: [dir("old notes"), file("no.md"), file("notes.md"), dir("notes"), file("cat.png")] });
    expect(matching(list, "no").map((e) => e.name)).toEqual(["notes", "no.md", "notes.md", "old notes"]);
    expect(matching(list, "notes.md").map((e) => e.name)).toEqual(["notes.md"]);
    expect(matching(list, "").length).toBe(5);
    expect(folderNamed(list, "NOTES")?.path).toBe("notes");
    expect(folderNamed(list, "cat.png")).toBeUndefined();
  });
  it("say how big and when", () => {
    expect(changedWords(NOW, NOW)).toBe("Changed today at 11:20 AM");
    expect(changedWords(new Date(2025, 0, 3).getTime(), NOW)).toMatch(/2025/);
  });
});

describe("the field's words", () => {
  it("keep how the path was begun, and go up to the workspace's own folder", () => {
    expect(upWords({ lead: "" }, "docs/notes")).toBe("docs/");
    expect(upWords({ lead: "" }, "docs")).toBe("/");
    expect(upWords({ lead: "./" }, "docs")).toBe("./");
    expect(upWords({ lead: "/" }, "a/b/c")).toBe("/a/b/");
    // "a:b/" alone would read as an address.
    expect(pathWords({ lead: "" }, "a:b")).toBe("/a:b");
  });
});

describe("walked", () => {
  const entries = readEntries({ entries: [dir("docs/notes"), file("docs/a.md")] });
  const go = (typed: string, path: string, list: Entry[] = entries) => walked(must(readPath(typed)), { path, entries: list }, "ws", NOW, all);
  it("gives each entry as the found thing its preview and its actions know", () => {
    const w = must(go("docs/", "docs"));
    expect([w.how, w.title]).toEqual(["folder", "docs"]);
    expect(w.items.map((i) => [i.kind, i.title, i.sub])).toEqual([["folder", "notes", "Changed today at 11:20 AM"], ["file", "a.md", "2.0 KB · Changed today at 11:20 AM"]]);
    expect(w.items[1]?.data).toMatchObject({ kind: "file", appId: "dev.mini.files", ref: "docs/a.md", workspace: "ws" });
  });
  it("offers to make a name the folder has not got, and asks for it first; a word after a bare slash is not one", () => {
    const w = must(go("docs/new.md", "docs"));
    expect([w.how, w.items.map((i) => i.title)]).toEqual(["new", ["New file: docs/new.md", "New folder: docs/new.md"]]);
    expect(makeOf(w.items[0])).toEqual({ make: "file", name: "docs/new.md", ask: true });
    expect(go("/review", "", [])).toBeNull();
    expect(must(go("empty/", "empty", [])).title).toBe("empty, which is empty");
    expect(makeHere("docs", "x", () => false)).toEqual([]);
    expect(makeHere("docs", "..", all)).toEqual([]);
  });
  it("says when a long folder is cut", () => {
    const many = Array.from({ length: PATH_ROWS + 5 }, (_, i): Entry => ({ path: `f${i}`, name: `f${i}`, dir: false, size: 1, changed: null }));
    const w = must(go("/", "", many));
    expect([w.items.length, w.title]).toEqual([PATH_ROWS, `In this workspace's folder: the first ${PATH_ROWS} of ${PATH_ROWS + 5}`]);
  });
});

describe("placeWalk", () => {
  const g = (kind: PaletteGroup["kind"], key: string | undefined, ...titles: string[]): PaletteGroup => ({ kind, ...(key ? { key } : {}), title: key ?? kind, items: titles.map((title) => ({ id: title, kind, title })) });
  const skills = g("agent", SKILLS_GROUP_KEY, "/review", "/plan"), search = [g("app", undefined, "Notes"), g("file", undefined, "deep.md"), g("agent", undefined, "Ask")];
  const entries = readEntries({ entries: [dir("plans"), dir("reviews")] });
  const keys = (typed: string) => { const t = must(readPath(typed)); return placeWalk([skills, ...search], walked(t, { path: "", entries }, "ws", NOW, all), t).map((x) => x.key ?? x.kind); };
  it("stands in for the search, with the Agent's skills after it, or first when one is being named", () => {
    expect(keys("/")).toEqual([PATH_GROUP_KEY, SKILLS_GROUP_KEY]);
    expect(keys("/rev")).toEqual([SKILLS_GROUP_KEY, PATH_GROUP_KEY]);
    expect(keys("./rev")).toEqual([PATH_GROUP_KEY]);
    // Nothing in the folder is called that: the list is as it was.
    expect(keys("/summarise")).toEqual([SKILLS_GROUP_KEY, "app", "file", "agent"]);
  });
  it("a new name comes after a file the search found and before the rest", () => {
    expect(keys("./xyz")).toEqual(["file", PATH_GROUP_KEY, SKILLS_GROUP_KEY, "app", "agent"]);
  });
});
