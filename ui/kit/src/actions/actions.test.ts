import { expect, it } from "vitest";
import { type Action, type ActionGroup, keyRows, menuRows } from "./model";
import { byGroup, labsFor, match, oneOff, readUses, search, usedMuch, usedOnce, USES_KEPT } from "./search";
import { keepUses } from "./uses";

const run = () => {};
const GROUPS: ActionGroup[] = [{ id: "open", name: "Find and open" }, { id: "file", name: "This file", menu: "This file…" }, { id: "text", name: "Edit the text", menu: "Edit the text…" }];
const LIST: Action[] = [
  { id: "files", group: "open", name: "Find in files", menu: "first", words: "search grep project", keys: "Mod+Shift+F", run },
  { id: "rename", group: "file", name: "Rename file", menu: true, words: "move name", keys: "F2", run },
  { id: "copy", group: "file", name: "Copy path", menu: true, words: "clipboard location", run },
  { id: "pin", group: "file", name: "Pin this file", words: "sidebar favourite", on: true, run },
  { id: "format", group: "text", name: "Format document", menu: true, words: "prettier beautify tidy", why: "Only JSON can be formatted", run },
  { id: "up", group: "text", name: "Move the line up", pair: "Move the line up or down", keys: "Alt+Up", run },
  { id: "down", group: "text", name: "Move the line down", pair: "Move the line up or down", keys: "Alt+Down", run },
  { id: "names", group: "text", name: "Rename this name everywhere", words: "rename symbol refactor", run },
  { id: "esc", group: "text", name: "Back to one place", keys: "Esc" },
];
const find = (q: string, uses = {}) => search(LIST, GROUPS, q, uses, 0).map((h) => h.action.id);

it("finds an action by its name, by the old and technical words for it, and by its initials", () => {
  expect(find("rename")[0]).toBe("rename");
  expect(find("prettier")).toEqual(["format"]);
  expect(find("rename symbol")).toEqual(["names"]);
  expect(find("grep")).toEqual(["files"]);
  expect(find("fif")).toEqual(["files"]);
  expect(find("FIND the file")).toContain("files");
  expect(find("path")).toEqual(["copy"]);
  expect(find("move line")).toEqual(["up", "down"]);
});
it("forgives one wrong letter in a word long enough, and matches nothing by chance", () => {
  expect(find("renmae")[0]).toBe("rename");
  expect(find("formt")).toEqual(["format"]);
  expect(find("pretier")).toEqual(["format"]);
  expect(find("zzz")).toEqual([]);
  expect(find("xo")).toEqual([]);
  expect(oneOff("cat", "act")).toBe(true); expect(oneOff("cat", "dog")).toBe(false); expect(oneOff("abcd", "abd")).toBe(true); expect(oneOff("ab", "abcd")).toBe(false);
});
it("marks the letters that matched where they stand in the name, accents and long letters included", () => {
  const marked = (name: string, q: string) => match({ name }, "", q)?.marks.map((m) => name.slice(m.from, m.to));
  expect(marked("Find in files", "fi")).toEqual(["Fi"]);
  expect(marked("Find in files", "fif")).toEqual(["Fi", "f"]);
  expect(marked("Résumé des clés", "cles")).toEqual(["clés"]);
  expect(marked("İstanbul file", "file")).toEqual(["file"]);
  expect(match({ name: "Copy path", words: "clipboard" }, "", "clipboard")?.marks).toEqual([]);
});
it("puts what can be done now before what can't, and leaves out a key that is only listed", () => {
  expect(find("back")).toEqual([]);
  const two: Action[] = [{ id: "a", group: "file", name: "Close file", why: "Open a file first", run }, { id: "b", group: "file", name: "Close pane", run }];
  expect(search(two, GROUPS, "close", {}, 0).map((h) => h.action.id)).toEqual(["b", "a"]);
});
it("with nothing typed, starts with what is used most, then every group in its order", () => {
  const day = 86_400_000;
  let uses = usedOnce({}, "copy", 0);
  uses = usedOnce(uses, "up", 0); uses = usedOnce(uses, "up", 1);
  uses = usedOnce(uses, "format", 1); // can't be done now: not among the used
  const s = byGroup(LIST, GROUPS, uses, 2);
  expect(s.map((x) => [x.name, x.hits.map((h) => h.action.id)])).toEqual([["Used most", ["up", "copy"]], ["Find and open", ["files"]], ["This file", ["rename", "pin"]], ["Edit the text", ["down", "names", "format"]]]);
  expect(byGroup(LIST, GROUPS, {}, 0)[0]?.name).toBe("Find and open");
  // Fades by half each week, so what was done daily long ago makes room.
  expect(usedMuch({ copy: [8, 0] }, "copy", 21 * day)).toBe(1);
  expect(find("rename", { names: [40, 0] })[0]).toBe("names");
});
it("reads what storage holds without trusting it, and keeps a bounded list", () => {
  expect(readUses(null)).toEqual({}); expect(readUses([1])).toEqual({}); expect(readUses({ a: [1, 2], b: "x", c: [1], d: [Number.NaN, 1], e: [-1, 2] })).toEqual({ a: [1, 2] });
  let uses = {};
  for (let i = 0; i < USES_KEPT + 10; i++) uses = usedOnce(uses, `a${i}`, i);
  expect(Object.keys(uses)).toHaveLength(USES_KEPT); expect(uses).toHaveProperty(`a${USES_KEPT + 9}`); expect(uses).not.toHaveProperty("a0");
});
it("goes on remembering while the app is open when its storage is out of reach", async () => {
  const kept = keepUses(() => ({ get: async () => { throw new Error("taken back"); }, set: async () => { throw new Error("taken back"); } }));
  expect(await kept.read()).toEqual({});
  kept.keep({ a: [1, 2] });
  expect(await kept.read()).toEqual({ a: [1, 2] });
});
it("offers a lab that is off only for its own words", () => {
  const labs = [{ key: "a", name: "Settle a conflict", about: "When a merge stops at a conflict, git's marks are gone." }, { key: "b", name: "Tables as a grid", about: "Opens .csv files as a table." }];
  expect(labsFor(labs, "conflict").map((l) => l.key)).toEqual(["a"]);
  expect(labsFor(labs, "merge").map((l) => l.key)).toEqual(["a"]);
  expect(labsFor(labs, "csv").map((l) => l.key)).toEqual(["b"]);
  expect(labsFor(labs, "me")).toEqual([]); expect(labsFor(labs, "")).toEqual([]); expect(labsFor(labs, "rename file")).toEqual([]);
});
it("More: what comes first, then one row per group; one thing alone is itself; what can't be done now is left out unless it soon can", () => {
  const say = (list: Action[]) => menuRows(list, GROUPS).map((r) => ("group" in r ? `${r.group.menu} ${r.actions.length}` : r.action.name));
  expect(say(LIST)).toEqual(["Find in files", "This file… 2"]);
  expect(say([{ id: "x", group: "file", name: "Rename file", menu: true, run }])).toEqual(["Rename file"]);
  expect(say([{ id: "x", group: "file", name: "Split right", menu: "first", why: "A terminal is starting", soon: true, run }])).toEqual(["Split right"]);
});
it("lists every key once, those that belong together on one row", () => {
  expect(keyRows(LIST, GROUPS)).toEqual([
    { name: "Find and open", rows: [{ does: "Find in files", keys: ["Mod+Shift+F"] }] }, { name: "This file", rows: [{ does: "Rename file", keys: ["F2"] }] },
    { name: "Edit the text", rows: [{ does: "Move the line up or down", keys: ["Alt+Up", "Alt+Down"] }, { does: "Back to one place", keys: ["Esc"] }] },
  ]);
});
