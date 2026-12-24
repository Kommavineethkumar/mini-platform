// The view kept for each PDF (ownView.ts): what is stored, whose it is, and what a damaged list gives.
import { expect, it } from "vitest";
import { DEFAULT_PREFS } from "../src/core";
import type { PlaceKv } from "../src/filePlace";
import { keepOwn, MAX_VIEWS, readOwn, readViews, touchesOwn, viewsKey, type ViewShelf } from "../src/ownView";

const id = (n: number) => n.toString(16).padStart(32, "0");
function shelf(over: Partial<ViewShelf> = {}) {
  const store = new Map<string, unknown>();
  const kv: PlaceKv = {
    get: async (k, ws) => structuredClone(store.get(`${ws}|${k}`)), set: async () => {},
    compareExchange: async (k, was, next, ws) => { if (JSON.stringify(store.get(`${ws}|${k}`)) !== JSON.stringify(was)) return false; store.set(`${ws}|${k}`, structuredClone(next)); return true; },
  };
  return { store, at: { kv, workspace: "ws", account: "ana", id: id(1), ...over } satisfies ViewShelf };
}
const big = { fit: "actual", zoom: 2, view: "page" } as const;

it("gives a PDF back the view it was left in, and another PDF, person or workspace none", async () => {
  const { at } = shelf();
  await keepOwn(at, big);
  expect(await readOwn(at)).toEqual(big);
  expect(await readOwn({ ...at, id: id(2) })).toBeNull();
  expect(await readOwn({ ...at, account: "ben" })).toBeNull();
  expect(await readOwn({ ...at, workspace: "other" })).toBeNull();
});

it("keeps one line for a PDF, the newest, and forgets the ones changed longest ago", async () => {
  const { at, store } = shelf();
  for (let i = 0; i < MAX_VIEWS + 2; i++) await keepOwn({ ...at, id: id(i) }, big, i);
  await keepOwn({ ...at, id: id(5) }, { ...big, zoom: 1 }, 9999);
  const kept = readViews(store.get(`ws|${viewsKey("ana")}`));
  expect(kept).toHaveLength(MAX_VIEWS);
  expect(kept[0]).toMatchObject({ id: id(5), zoom: 1 });
  expect(kept.some((k) => k.id === id(0))).toBe(false);
});

it("keeps over what another window kept meanwhile", async () => {
  const { at } = shelf();
  let raced = false;
  const kv: PlaceKv = { ...at.kv, get: async (k, ws) => { const v = await at.kv.get(k, ws); if (!raced) { raced = true; await keepOwn({ ...at, id: id(7) }, big); } return v; } };
  await keepOwn({ ...at, kv }, { ...big, zoom: 3 });
  expect(await readOwn(at)).toMatchObject({ zoom: 3 });
  expect(await readOwn({ ...at, id: id(7) })).toEqual(big);
});

it("reads a damaged list as what is left of it, inside the sizes there are", () => {
  expect(readViews("no")).toEqual([]);
  expect(readViews([null, { id: "x", at: 1 }, { id: id(1) }, { id: id(2), at: 3, zoom: 99, fit: "huge", view: 4 }]))
    .toEqual([{ id: id(2), at: 3, zoom: 4, fit: DEFAULT_PREFS.fit, view: DEFAULT_PREFS.view }]);
});

it("is about size and view alone, not colours or text size", () => {
  expect(touchesOwn({ zoom: 2 })).toBe(true);
  expect(touchesOwn({ view: "reflow" })).toBe(true);
  expect(touchesOwn({ mode: "dark", fontPx: 21 })).toBe(false);
});
