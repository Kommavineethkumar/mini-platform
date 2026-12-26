import { describe, expect, it } from "vitest";
import { activeSpace, addFolder, addSpace, appsOf, bringApp, editFolder, firstSpace, folderNameFor, goTo, inUse, moveSpace, nextSpace, parseSpaces, placeApp, placeFolder, reconcile, removeSpace, sendApp, sendFolder, SPACE_ICONS, stepItem, ungroup, withPins, type Folder, type SpaceItem, type SpacesState, keepTabs, tabHere } from "./spacesModel";
import { ICONS } from "@mini/kit";

const F = (id: string, ...apps: string[]): Folder => ({ id, name: id, color: "blue", apps });
const shape = (items: readonly SpaceItem[]) => items.map((i) => (typeof i === "string" ? i : `${i.id}(${i.apps.join(" ")})`)).join(" ");
const two = (): SpacesState => ({ v: 1, active: "a", spaces: [{ id: "a", name: "A", icon: "star", color: "blue", items: ["n", F("f", "b", "c"), "t"] }, { id: "b", name: "B", icon: "sun", color: "red", items: ["n", "x"] }] });

describe("placing an app", () => {
  const items: SpaceItem[] = ["n", F("f", "b", "c"), "t"];
  it("goes beside a tile, into a folder, out of one, and makes one with another app", () => {
    expect(shape(placeApp(items, "t", { kind: "place", before: "n" }))).toBe("t n f(b c)");
    expect(shape(placeApp(items, "b", { kind: "place", before: null }))).toBe("n f(c) t b");
    expect(shape(placeApp(items, "t", { kind: "folder", folder: "f", before: "c" }))).toBe("n f(b t c)");
    expect(shape(placeApp(items, "t", { kind: "make", with: "n" }, F("new")))).toBe("new(n t) f(b c)");
    expect(shape(placeApp(items, "new", { kind: "place", before: "t" }))).toBe("n f(b c) new t");
  });
  it("changes nothing when it is there already, and a folder goes with its last app", () => {
    expect(placeApp(items, "n", { kind: "place", before: "f" })).toBe(items);
    expect(placeApp(items, "c", { kind: "folder", folder: "f", before: null })).toBe(items);
    expect(placeApp(items, "n", { kind: "make", with: "n" })).toBe(items);
    const one: SpaceItem[] = [F("f", "b"), "t"];
    expect(shape(placeApp(one, "b", { kind: "place", before: null }))).toBe("t b");
    expect(shape(placeApp(one, "b", { kind: "place", before: "f" }))).toBe("b t");
  });
  it("steps by key, in and out of a folder's ends", () => {
    expect(shape(stepItem(items, "f", -1))).toBe("f(b c) n t");
    expect(shape(stepItem(items, "b", 1))).toBe("n f(c b) t");
    expect(shape(stepItem(items, "c", 1))).toBe("n f(b) c t");
    expect(shape(stepItem(items, "b", -1))).toBe("n b f(c) t");
    expect(stepItem(items, "t", 1)).toBe(items);
  });
});

describe("folders", () => {
  it("are made where their first app stood, edited, moved and taken apart", () => {
    expect(shape(addFolder(["a", "b", "c"], F("f", "c", "b")))).toBe("a f(c b)");
    expect(shape(addFolder(["a"], F("f", "z")))).toBe("a f(z)");
    expect(shape(editFolder(["a", F("f", "b", "c")], "f", { apps: ["a", "b"], name: " New  name " }))).toBe("f(a b) c");
    expect(shape(editFolder([F("f", "b", "c")], "f", { apps: [] }))).toBe("b c");
    expect(shape(placeFolder(["a", F("f", "b")], "f", "a"))).toBe("f(b) a");
    expect(shape(ungroup(["a", F("f", "b", "c")], "f"))).toBe("a b c");
  });
  it("get a name from what their apps share", () => {
    expect(folderNameFor(["developer", "developer"], [])).toBe("Coding");
    expect(folderNameFor(["productivity", "productivity"], ["Folder"])).toBe("Folder 2");
  });
});

describe("the pins and the tiles", () => {
  it("follow a change of the pins made elsewhere, and keep the folders", () => {
    const items: SpaceItem[] = ["n", F("f", "b", "c"), "t"];
    expect(reconcile(items, ["n", "b", "c", "t"])).toBe(items);
    expect(shape(reconcile(items, ["n", "c", "t"]))).toBe("n f(c) t");
    expect(shape(reconcile(items, ["n", "t"]))).toBe("n t");
    expect(shape(reconcile(items, ["z", "t", "c", "b", "n"]))).toBe("z t f(c b) n");
    expect(appsOf(activeSpace(withPins(two(), ["n", "q"])).items)).toEqual(["n", "q"]);
  });
  it("are a plain row until there is a folder or a second space", () => {
    const s = firstSpace(["a", "b"]);
    expect(inUse(null)).toBe(false);
    expect(inUse(s)).toBe(false);
    expect(inUse({ ...s, spaces: [{ ...s.spaces[0], items: [F("f", "a")] }] })).toBe(true);
    expect(inUse(two())).toBe(true);
  });
});

describe("spaces", () => {
  it("are switched, moved, removed, and never fewer than one", () => {
    const s = two();
    expect(nextSpace(s, 1).id).toBe("b");
    expect(nextSpace(s, -1).id).toBe("b");
    expect(goTo(s, "a")).toBe(s);
    expect(goTo(s, "gone")).toBe(s);
    expect(moveSpace(s, "b", "a").spaces.map((x) => x.id)).toEqual(["b", "a"]);
    const left = removeSpace(s, "a");
    expect([left.active, left.spaces.length]).toEqual(["b", 1]);
    expect(removeSpace(left, "b")).toBe(left);
    expect(addSpace(s, { ...s.spaces[1], id: "c" }).active).toBe("c");
  });
  it("take an app or a folder from another one, without a second copy", () => {
    const s = two();
    expect(sendApp(s, "b", "b").spaces.map((x) => shape(x.items))).toEqual(["n f(c) t", "n x b"]);
    expect(sendApp(s, "n", "b").spaces.map((x) => shape(x.items))).toEqual(["f(b c) t", "n x"]);
    expect(sendFolder(s, "f", "b").spaces.map((x) => shape(x.items))).toEqual(["n t", "n x f(b c)"]);
    expect(bringApp(goTo(s, "b"), "t", "a", { kind: "place", before: "x" }).spaces.map((x) => shape(x.items))).toEqual(["n f(b c)", "n t x"]);
  });
});

describe("what is stored", () => {
  it("comes back as it was", () => { expect(parseSpaces(JSON.parse(JSON.stringify(two())))).toEqual(two()); });
  it("is put right when it is odd", () => {
    expect(parseSpaces(null)).toBeNull();
    expect(parseSpaces({ spaces: [] })).toBeNull();
    const s = parseSpaces({ active: "?", spaces: [{ id: "a", name: "  ", icon: "nope", color: "#fff", items: ["n", "n", 4, { id: "f", apps: ["n"] }, { id: "g", apps: ["b", 1, "b"] }] }, { id: "a" }, 7] });
    expect(s?.spaces.map((x) => [x.name, x.icon, x.color, shape(x.items)])).toEqual([["Space", "star", "blue", "n g(b)"]]);
    expect(s?.active).toBe("a");
  });
  it("offers only icons there are", () => { for (const i of SPACE_ICONS) expect(ICONS).toHaveProperty(i.id); });
});

describe("pinned tabs of a space", () => {
  const two = parseSpaces({ v: 1, active: "a", spaces: [{ id: "a", items: ["n"] }, { id: "b", items: [] }], tabs: { "w/1": "b", "w/2": "gone", "w/3": 4 } })!;
  it("reads the ones whose space is there, and no others", () => { expect(two.tabs).toEqual({ "w/1": "b" }); });
  it("shows one where it is kept, and any other everywhere", () => {
    expect([tabHere(two, "w/1"), tabHere(two, "w/9"), tabHere({ ...two, active: "b" }, "w/1")]).toEqual([false, true, true]);
  });
  it("moves, frees and lets go with the space", () => {
    expect(keepTabs(two, ["w/1", "w/2"], "a").tabs).toEqual({ "w/1": "a", "w/2": "a" });
    expect("tabs" in keepTabs(two, ["w/1"], null)).toBe(false);
    expect(keepTabs(two, ["w/1"], "b")).toBe(two);
    expect(keepTabs(two, ["w/1"], "nowhere")).toBe(two);
    expect("tabs" in removeSpace(two, "b")).toBe(false);
  });
});
