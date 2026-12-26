// @vitest-environment happy-dom
// What the person saved and Mini cannot read any more (cut short by a crash, or another version's shape) is never written over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSnippets, saveSnippets } from "../frame/palette/content";
import { SAVE_DELAY, __resetRoomsForTests, flushRooms, roomsKey, saveAsRoom } from "./roomsStore";
import { SAVED_LAYOUTS_KEY, saveCurrentLayout } from "./savedLayouts";
import { apps, layout, route, toasts } from "./store";

const SNIPPETS = "mini.palette.snippets.v1";
const all = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i) ?? ""));
const said = async () => { await vi.dynamicImportSettled(); return toasts.value.map((t) => t.text).join("\n"); };

beforeEach(() => { localStorage.clear(); toasts.value = []; });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("saved snippets that do not read", () => {
  const cut = '[{"id":"s1","title":"Address","text":"12 Lake Ro';

  it("stay on this device after the next save, and the person is told", async () => {
    localStorage.setItem(SNIPPETS, cut);
    const now = readSnippets();
    expect(await said()).toMatch(/could not read.*snippets/);
    const [notice] = toasts.value;
    expect(notice?.action).toBe("See copies");
    notice?.onAction?.();
    expect(route.value).toBe("settings/privacy");
    saveSnippets([...now, { id: "s2", title: "New", text: "hello" }]);
    expect(readSnippets().map((s) => s.id)).toEqual(["s2"]);
    expect(all()).toContain(cut);
  });

  it("keep one copy however often they are read, and a second damaged list does not replace the first", () => {
    localStorage.setItem(SNIPPETS, cut);
    readSnippets(); readSnippets();
    expect(all().filter((v) => v === cut)).toHaveLength(2);
    const odd = JSON.stringify([{ id: "s1", title: "Address", body: "12 Lake Road" }]);
    localStorage.setItem(SNIPPETS, odd);
    saveSnippets(readSnippets());
    expect(all()).toEqual(expect.arrayContaining([cut, odd]));
  });

  it("are not written over when there is no room for the copy", () => {
    localStorage.setItem(SNIPPETS, cut);
    const real = localStorage;
    vi.stubGlobal("localStorage", { getItem: (k: string) => real.getItem(k), setItem: (k: string, v: string) => { if (k !== SNIPPETS) throw new Error("full"); real.setItem(k, v); } });
    expect(() => saveSnippets([{ id: "s2", title: "New", text: "hello" }])).toThrow();
    expect(localStorage.getItem(SNIPPETS)).toBe(cut);
  });
});

it("rooms that do not read are kept when the next room is saved", async () => {
  vi.useFakeTimers();
  const key = roomsKey(""), cut = '{"v":1,"rooms":[{"id":"r1","name":"Deep wo';
  localStorage.setItem(key, cut);
  __resetRoomsForTests("");
  apps.value = [{ id: "notes", enabled: true, manifest: { name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never];
  layout.value = { mode: 1, items: [{ id: "n", appId: "notes", viewId: "main", slot: "pane" }] };
  saveAsRoom({ name: "Write" });
  vi.advanceTimersByTime(SAVE_DELAY);
  flushRooms();
  expect(JSON.parse(localStorage.getItem(key) ?? "null").rooms).toHaveLength(1);
  expect(all()).toContain(cut);
  expect(await said()).toMatch(/could not read.*rooms/);
});

it("saved layouts that do not read are kept when the next one is saved", async () => {
  const cut = '[{"id":"lay_1","name":"Mornings","kind":"struct';
  localStorage.setItem(SAVED_LAYOUTS_KEY, cut);
  window.dispatchEvent(new StorageEvent("storage", { key: SAVED_LAYOUTS_KEY }));
  layout.value = { mode: 1, items: [] };
  saveCurrentLayout({ name: "New" });
  expect(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY) ?? "null")).toHaveLength(1);
  expect(all()).toContain(cut);
  expect(await said()).toMatch(/could not read.*layouts/);
});
