// @vitest-environment happy-dom
// Bringing back what can be read in the copies of what Mini could not read (keepDamaged.ts): snippets, layouts and rooms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSnippets, saveSnippets, SNIPPETS_KEY } from "../frame/palette/content";
import { damagedCopies, hasDamaged } from "./keepDamaged";
import { bringBackCopy, copyAsFile, deleteCopy, keptCopies } from "./keptCopies";
import { __resetRoomsForTests, addRooms, flushRooms, roomsKey, roomsState, saveAsRoom } from "./roomsStore";
import { SAVED_LAYOUTS_KEY, saveCurrentLayout, savedLayouts } from "./savedLayouts";
import { apps, layout, toasts } from "./store";

const snippet = (id: string, title = id) => ({ id, title, text: `text of ${id}` });
const copyKey = (key: string, n = 1) => `mini.damaged.${key}.${n}`;
const keep = (key: string, value: unknown, n = 1) => localStorage.setItem(copyKey(key, n), typeof value === "string" ? value : JSON.stringify(value));
const everything = () => JSON.stringify(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "").sort().map((k) => [k, localStorage.getItem(k)]));
/** Storage that takes nothing more. */
function full() {
  const real = localStorage;
  vi.stubGlobal("localStorage", { get length() { return real.length; }, key: (i: number) => real.key(i), getItem: (k: string) => real.getItem(k), removeItem: (k: string) => real.removeItem(k), setItem: () => { throw new Error("QuotaExceededError"); } });
}

beforeEach(() => {
  localStorage.clear(); toasts.value = [];
  __resetRoomsForTests("");
  savedLayouts.value = [];
  apps.value = [{ id: "notes", enabled: true, manifest: { name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never];
  layout.value = { mode: 1, items: [{ id: "n", appId: "notes", viewId: "main", slot: "pane" }] };
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("has none until something could not be read", () => {
  saveSnippets([snippet("a")]);
  expect([hasDamaged(), keptCopies()]).toEqual([false, []]);
});

describe("snippets", () => {
  it("lists a copy an earlier version made, which has no time, and one made now with its time, the newest first", () => {
    keep(SNIPPETS_KEY, [snippet("a"), snippet("b"), { id: "c" }]);
    localStorage.setItem(SNIPPETS_KEY, '[{"id":"s1","title":"Addre');
    const before = Date.now();
    readSnippets();
    const [now, old] = keptCopies();
    expect(now).toMatchObject({ id: copyKey(SNIPPETS_KEY, 2), what: "Your saved snippets", back: 0, says: "This version of Mini cannot read it. A later one may." });
    expect(now?.at).toBeGreaterThanOrEqual(before);
    expect(old).toEqual({ id: copyKey(SNIPPETS_KEY), what: "Your saved snippets", back: 2, says: "2 snippets can come back. 1 more cannot be read." });
  });
  it("come back beside newer ones, which stay as they are, and a second time adds none", () => {
    saveSnippets([snippet("a", "Changed since"), snippet("n", "B")]);
    keep(SNIPPETS_KEY, [snippet("a", "A"), snippet("b", "b"), snippet("d", "D"), 5]);
    expect(bringBackCopy(copyKey(SNIPPETS_KEY))).toBe("Brought back 2 snippets. 1 more cannot be read.");
    expect(readSnippets().map((s) => s.title)).toEqual(["Changed since", "B", "b (earlier)", "D"]);
    const after = everything();
    expect(bringBackCopy(copyKey(SNIPPETS_KEY))).toBe("What can be read in it is here already. 1 more cannot be read.");
    expect(everything()).toBe(after);
    expect(damagedCopies()).toHaveLength(1);
  });
  it("change nothing when they cannot be read, and are a file as they were", () => {
    saveSnippets([snippet("a")]);
    keep(SNIPPETS_KEY, '[{"id":"s1","ti');
    const before = everything();
    expect(bringBackCopy(copyKey(SNIPPETS_KEY))).toBe("This version of Mini cannot read it. A later one may.");
    expect(everything()).toBe(before);
    expect(copyAsFile(copyKey(SNIPPETS_KEY))).toEqual({ name: "saved-snippets-copy.json", text: '[{"id":"s1","ti' });
  });
  it("change nothing when there is no room", () => {
    saveSnippets([snippet("a")]);
    keep(SNIPPETS_KEY, [snippet("b")]);
    const before = everything();
    full();
    expect(() => bringBackCopy(copyKey(SNIPPETS_KEY))).toThrow("Mini could not save it, so nothing was brought back. The copy is still here.");
    vi.unstubAllGlobals();
    expect(everything()).toBe(before);
  });
  it("do not come up again once their copy is deleted, also when nothing was saved since", () => {
    localStorage.setItem(SNIPPETS_KEY, JSON.stringify([snippet("a"), 5]));
    expect(readSnippets()).toHaveLength(1);
    deleteCopy(copyKey(SNIPPETS_KEY));
    expect(readSnippets().map((s) => s.id)).toEqual(["a"]);
    expect([hasDamaged(), localStorage.getItem("mini.damagedAt")]).toEqual([false, "{}"]);
  });
});

it("a layout comes back after the ones here, up to the most Mini keeps", () => {
  const mine = saveCurrentLayout({ name: "Mornings" }), old = { ...mine, id: "lay_old" };
  keep(SAVED_LAYOUTS_KEY, [mine, old, { id: "x" }]);
  expect(keptCopies()[0]).toMatchObject({ what: "Your saved layouts", back: 1, says: "1 layout can come back. 1 more cannot be read." });
  expect(bringBackCopy(copyKey(SAVED_LAYOUTS_KEY))).toBe("Brought back 1 layout. 1 more cannot be read.");
  expect(savedLayouts.value.map((s) => `${s.id} ${s.name}`)).toEqual([`${mine.id} Mornings`, "lay_old Mornings (earlier)"]);
  expect(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY) ?? "null")).toEqual(savedLayouts.value);
  keep(SAVED_LAYOUTS_KEY, Array.from({ length: 40 }, (_, i) => ({ ...mine, id: `lay_${i}` })), 2);
  const before = everything();
  expect(() => bringBackCopy(copyKey(SAVED_LAYOUTS_KEY, 2))).toThrow("Mini keeps up to 40 layouts. Delete 2 to bring these back.");
  expect(everything()).toBe(before);
});

it("a layout that cannot be saved is not shown as if it were", () => {
  const mine = saveCurrentLayout({ name: "Mornings" });
  keep(SAVED_LAYOUTS_KEY, [{ ...mine, id: "lay_old" }]);
  full();
  expect(() => bringBackCopy(copyKey(SAVED_LAYOUTS_KEY))).toThrow("nothing was brought back");
  expect(savedLayouts.value).toEqual([mine]);
});

describe("rooms", () => {
  /** Two rooms of the open workspace, saved. */
  function two() {
    vi.useFakeTimers();
    const a = saveAsRoom({ name: "Write" }), b = saveAsRoom({ name: "Read" });
    if (!a || !b) throw new Error("no rooms");
    flushRooms();
    return { a, b };
  }
  it("come back into the open workspace beside the ones here, and what those hold stays theirs", () => {
    const { a, b } = two(), held = { appId: "notes", id: "note:1" }, free = { appId: "notes", id: "note:2" };
    roomsState.value = { ...roomsState.value, rooms: [{ ...b, members: [held] }] };
    keep(roomsKey(""), { v: 1, seen: {}, dismissed: [], rooms: [{ ...a, members: [held, free] }, { ...b, name: "Old name" }, { id: "rm_x" }] });
    expect(keptCopies()[0]).toMatchObject({ what: "Your saved rooms", workspace: "default", back: 1 });
    expect(bringBackCopy(copyKey(roomsKey("")))).toBe("Brought back 1 room. 1 more cannot be read.");
    expect(roomsState.value.rooms.map((r) => [r.name, r.members.map((m) => m.id)])).toEqual([["Read", ["note:1"]], ["Write", ["note:2"]]]);
    expect(JSON.parse(localStorage.getItem(roomsKey("")) ?? "null").rooms).toHaveLength(2);
    expect(bringBackCopy(copyKey(roomsKey("")))).toBe("What can be read in it is here already. 1 more cannot be read.");
  });
  it("of another workspace come back there and not here", () => {
    const { a, b } = two();
    addRooms("other", [b]);
    keep(roomsKey("other"), { v: 1, seen: {}, dismissed: [], rooms: [a] });
    expect(bringBackCopy(copyKey(roomsKey("other")))).toBe("Brought back 1 room.");
    expect(JSON.parse(localStorage.getItem(roomsKey("other")) ?? "null").rooms.map((r: { name: string }) => r.name)).toEqual(["Read", "Write"]);
    expect(roomsState.value.rooms).toHaveLength(2);
  });
  it("change nothing when there is no room", () => {
    const { a, b } = two();
    keep(roomsKey(""), { v: 1, seen: {}, dismissed: [], rooms: [{ ...a, id: "rm_old00001" }] });
    const before = everything();
    full();
    expect(() => bringBackCopy(copyKey(roomsKey("")))).toThrow("nothing was brought back");
    vi.unstubAllGlobals();
    expect([everything(), roomsState.value.rooms.map((r) => r.id).sort()]).toEqual([before, [a.id, b.id].sort()]);
  });
});
