import { describe, expect, it } from "vitest";
import { checkGroup, cleanGroup, groupOf, idFor, leftOver, named, sortOut } from "../src/shelf/groups";
import type { Row, SharedFile } from "../src/shelf/shelf";

const id = (letter: string) => letter.repeat(20), NOW = 1_800_000_000_000, OLD = NOW - 3_600_000;
const file = (letter: string) => ({ id: id(letter), name: `${letter}.txt` }) as SharedFile;
let seq = 0;
const group = (letter: string, name: string, at = OLD): Row => ({ id: id(letter), value: { v: 1, kind: "group", id: id(letter), name }, by: "u", at, seq: ++seq });
const place = (letter: string, to: string, at = OLD): Row => ({ id: id(letter), value: { v: 1, kind: "in", id: id(letter), group: id(to) }, by: "u", at, seq: ++seq });
const read = (rows: Row[], files: SharedFile[]) => { const out = sortOut(rows, files); return [out.loose.map((f) => f.name[0]).join(""), ...out.groups.map((g) => `${g.name}: ${g.files.map((f) => f.name[0]).join("")}`)]; };

describe("groups of shared files", () => {
  it("takes nothing out of the room that is not a group or a place in one", () => {
    const at = id("a"), good = { v: 1, kind: "group", id: at, name: "Press kit" };
    expect(checkGroup(at, good)).toBeNull();
    // A later Files may say more.
    expect(checkGroup(at, { ...good, colour: "red" })).toBeNull();
    expect(checkGroup(at, { v: 1, kind: "in", id: at, group: id("b") })).toBeNull();
    for (const bad of [null, "x", [], { ...good, v: 2 }, { ...good, id: id("b") }, { ...good, name: "" }, { ...good, name: " Press" }, { ...good, name: "a\nb" }, { ...good, name: "x".repeat(61) }, { ...good, name: "exe\u202etxt" },
      { ...good, kind: "folder" }, { v: 1, kind: "in", id: at }, { v: 1, kind: "in", id: at, group: "../x" }]) expect(checkGroup(at, bad)).not.toBeNull();
    expect(checkGroup("Press", { ...good, id: "Press" })).not.toBeNull();
    expect(cleanGroup("  Press\n\u202e  kit ")).toBe("Press kit");
  });

  it("puts files with no group first, then the groups by name, and shows no empty one", () => {
    const files = ["e", "f", "g", "h", "i"].map(file), rows = [group("a", "Part 10"), group("b", "Part 9"), group("c", "Empty"), place("e", "a"), place("f", "b"), place("g", "z"), place("i", "b")];
    expect(read(rows, files)).toEqual(["gh", "Part 9: fi", "Part 10: e"]);
    expect(groupOf(sortOut(rows, files).groups, id("e"))?.name).toBe("Part 10");
  });

  it("shows two groups of one name as one, the same for everybody", () => {
    const files = ["e", "f"].map(file), rows = [group("b", "press kit"), group("a", "Press kit"), place("e", "a"), place("f", "b")];
    expect(read(rows, files)).toEqual(["", "Press kit: ef"]);
    expect(read([...rows].reverse(), files)).toEqual(["", "Press kit: ef"]);
    const [one] = sortOut(rows, files).groups;
    expect(one?.ids).toEqual([id("a"), id("b")]);
    expect(named(sortOut(rows, files).groups, " PRESS kit")).toMatchObject({ id: id("a") });
  });

  it("uses a group again only while a file is in it", () => {
    const rows = [group("a", "Press kit"), group("b", "PRESS KIT"), place("e", "b")];
    expect(idFor(rows, "Press Kit")).toBe(id("b"));
    expect(idFor(rows.slice(0, 2), "Press kit")).toBeUndefined();
  });

  it("clears what nothing needs, and nothing that may still be on its way", () => {
    const files = ["e", "f"].map(file);
    const rows = [group("a", "Used"), place("e", "a"), group("b", "Empty"), group("c", "Only a file that is gone"), place("x", "c"), place("f", "z"), group("d", "Just made", NOW - 1000), place("y", "a", NOW - 1000), { ...group("g", "Going out"), pending: true as const }];
    expect(leftOver(rows, files, NOW).map((r) => r.id[0])).toEqual(["b", "c", "x", "f"]);
    expect(leftOver(rows, files, NOW).every((r) => r.seq > 0)).toBe(true);
  });

  it("holds 200 files, and the most a list can hold, without a long wait", () => {
    const token = (n: number) => String(n).padStart(20, "0"), files = Array.from({ length: 1900 }, (_, n) => ({ id: token(n), name: `${n}` }) as SharedFile);
    const rows: Row[] = [...Array.from({ length: 100 }, (_, n): Row => ({ id: token(5000 + n), value: { v: 1, kind: "group", id: token(5000 + n), name: `Group ${n}` }, by: "u", at: 1, seq: 1 })),
      ...files.map((f, n): Row => ({ id: f.id, value: { v: 1, kind: "in", id: f.id, group: token(5000 + n % 100) }, by: "u", at: 1, seq: 1 }))];
    const out = sortOut(rows, files);
    expect([out.loose.length, out.groups.length, out.groups[0]?.files.length]).toEqual([0, 100, 19]);
    // Well under the 4 MB one room holds.
    expect(JSON.stringify(rows).length).toBeLessThan(512 * 1024);
  });
});
