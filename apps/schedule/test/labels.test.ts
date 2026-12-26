// The person's labels: what is kept, what a change does, and that nothing stored is lost.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COLOR_IDS, LABELLED_MAX, LABELS_MAX, LABEL_COLORS, NO_LABELS, SHOW_ALL, addLabel, changeLabel, countLabels, follow, labelNamed, labelOf, nameProblem, nextColor, onlySaid, passes, putBack, readLabels, relabel, removeLabel, setLabel, stillThere, toggled, writeLabels, type Kept } from "../src/labels";

const work = { id: "w", name: "Work", color: "blue" as const }, home = { id: "h", name: "Home", color: "pink" as const };
const two: Kept = { labels: [work, home], on: new Map([["a", "w"], ["b", "h"], ["c", "gone"]]) };

describe("labels", () => {
  it("adds, renames and recolours one, and refuses a name that is there or too long", () => {
    const k = addLabel(NO_LABELS, { ...work, name: "  Work \n" });
    expect(k.labels).toEqual([work]);
    expect(() => addLabel(k, { id: "x", name: "work", color: "red" })).toThrow("already have a label called Work");
    expect(changeLabel(two, "h", { name: "Family", color: "red" }).labels[1]).toEqual({ id: "h", name: "Family", color: "red" });
    expect(changeLabel(two, "h", { name: "HOME" }).labels[1]?.name).toBe("HOME");
    expect([nameProblem(two, " "), nameProblem(two, "x".repeat(33)), nameProblem(two, "x".repeat(32))]).toEqual(["Give the label a name.", "Keep the name under 33 characters.", null]);
    const full = Array.from({ length: LABELS_MAX }, (_, i) => i).reduce((l, i) => addLabel(l, { id: `${i}`, name: `L${i}`, color: nextColor(l) }), NO_LABELS);
    expect(new Set(full.labels.slice(0, COLOR_IDS.length).map((l) => l.color)).size).toBe(COLOR_IDS.length);
    expect(() => addLabel(full, work)).toThrow("Delete one first");
  });
  it("deletes one and puts it back in its place, on the events it was on", () => {
    const gone = removeLabel(two, "w");
    expect([labelOf(gone, "a"), labelOf(gone, "b")?.name]).toEqual([undefined, "Home"]);
    const back = putBack(gone, work, 0);
    expect([back.labels.map((l) => l.id), labelOf(back, "a")?.name]).toEqual([["w", "h"], "Work"]);
    expect(putBack(addLabel(gone, { id: "n", name: "work", color: "red" }), work, 0).labels[0]?.name).toBe("Work 2");
  });
  it("labels events, takes labels off, lets them follow, and puts back what was", () => {
    const k = setLabel(two, ["b", "d"], "w");
    expect(["b", "d"].map((e) => labelOf(k, e)?.name)).toEqual(["Work", "Work"]);
    expect(["b", "d"].map((e) => labelOf(relabel(k, two, ["b", "d"]), e)?.name)).toEqual(["Home", undefined]);
    expect(labelOf(setLabel(two, ["a"], null), "a")).toBeUndefined();
    expect(labelOf(follow(two, [["a", "z"], ["none", "y"]]), "z")?.name).toBe("Work");
    expect(labelNamed(two, " HOME ")?.id).toBe("h");
  });
  it("keeps what this version cannot read, and writes over nothing it cannot read at all", () => {
    const stored = { v: 1, later: 1, labels: [{ ...work, color: "gold", shape: "star" }, { id: 7 }, home], on: { a: "w" } };
    const k = readLabels(stored);
    expect(k.labels.map((l) => l.color)).toEqual(["grey", "pink"]);
    expect(writeLabels(changeLabel(k, "w", { name: "Job" }), stored)).toEqual({ v: 1, later: 1, labels: [{ id: "w", name: "Job", color: "gold", shape: "star" }, home, { id: 7 }], on: { a: "w" } });
    expect(readLabels({ v: 2, labels: [work] })).toEqual(NO_LABELS);
    expect(() => writeLabels(two, { v: 2 })).toThrow("could not be read");
    expect(readLabels(writeLabels(two))).toEqual(two);
  });
  it("forgets events of deleted labels first when there are too many", () => {
    const on = new Map([["old", "w"], ...Array.from({ length: LABELLED_MAX }, (_, i) => [`e${i}`, i < 5 ? "gone" : "h"] as [string, string])]);
    const kept = readLabels(writeLabels({ ...two, on }));
    expect([kept.on.size, kept.on.get("old"), kept.on.has("e0")]).toEqual([LABELLED_MAX, "w", false]);
  });
  it("shows only the chosen ones, counts them, and never hides everything for one that is gone", () => {
    const only = toggled(toggled(SHOW_ALL, "w"), "");
    expect(["a", "b", "c", "x"].map((e) => passes(two, only, e))).toEqual([true, false, true, true]);
    expect(onlySaid(two, only)).toBe("Work and events without a label");
    expect(countLabels(two, ["a", "a", "b", "c"]).map((c) => c.count)).toEqual([2, 1, 1]);
    expect(stillThere(removeLabel(two, "w"), toggled(SHOW_ALL, "w")).size).toBe(0);
  });
  it("has colours that are seen on the light and the dark ground", () => {
    const lum = (hex: string) => { const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => { const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    for (const { name, hex } of Object.values(LABEL_COLORS)) for (const ground of ["#fafafa", "#1c1c1e"]) expect(ratio(hex, ground), `${name} on ${ground}`).toBeGreaterThanOrEqual(3);
  });
  it("is never a field of an event", () => {
    expect(readFileSync(new URL("../src/model.ts", import.meta.url), "utf8")).not.toMatch(/^ {2}label/m);
  });
});
