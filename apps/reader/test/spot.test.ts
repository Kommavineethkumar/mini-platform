// The line each PDF was left at (spot.ts): what is stored, whose it is, and what a damaged list gives.
import { expect, it } from "vitest";
import type { PlaceKv } from "../src/filePlace";
import type { ViewShelf } from "../src/ownView";
import { keepSpot, MAX_SPOTS, readSpot, readSpots, sameSpot, spotOf, spotsKey } from "../src/spot";

const id = (n: number) => n.toString(16).padStart(32, "0");
function shelf() {
  const store = new Map<string, unknown>();
  const kv: PlaceKv = {
    get: async (k, ws) => structuredClone(store.get(`${ws}|${k}`)), set: async () => {},
    compareExchange: async (k, was, next, ws) => { if (JSON.stringify(store.get(`${ws}|${k}`)) !== JSON.stringify(was)) return false; store.set(`${ws}|${k}`, structuredClone(next)); return true; },
  };
  return { store, at: { kv, workspace: "ws", account: "ana", id: id(1) } satisfies ViewShelf };
}

it("is how far down the page in the page view, and the paragraph in the reading view", () => {
  expect(spotOf({ page: 3, at: { page: 3, y: 0.41237, x: 0.2 } })).toEqual({ page: 3, y: 0.412 });
  expect(spotOf({ page: 3, at: { page: 3, y: 0 } })).toEqual({ page: 3 });
  expect(spotOf({ page: 3, block: "bp3-1" })).toEqual({ page: 3, block: "bp3-1" });
  expect(sameSpot({ page: 3, y: 0.4 }, { page: 3, y: 0.4 })).toBe(true);
  expect(sameSpot({ page: 3 }, null)).toBe(false);
});

it("gives a PDF back its place, and another PDF, person or workspace none", async () => {
  const { at } = shelf();
  await keepSpot(at, { page: 31, block: "b" });
  await keepSpot(at, { page: 32, y: 0.5 });
  expect(await readSpot(at)).toEqual({ page: 32, y: 0.5 });
  expect(await readSpot({ ...at, id: id(2) })).toBeNull();
  expect(await readSpot({ ...at, account: "ben" })).toBeNull();
  expect(await readSpot({ ...at, workspace: "other" })).toBeNull();
});

it("keeps one line for a PDF, over what another window kept, and forgets the ones read longest ago", async () => {
  const { at, store } = shelf();
  let raced = false;
  const kv: PlaceKv = { ...at.kv, get: async (k, ws) => { const v = await at.kv.get(k, ws); if (!raced) { raced = true; await keepSpot({ ...at, id: id(7) }, { page: 7 }, 7); } return v; } };
  await keepSpot({ ...at, kv }, { page: 1 }, 1);
  expect(await readSpot({ ...at, id: id(7) })).toEqual({ page: 7 });
  for (let i = 10; i < MAX_SPOTS + 10; i++) await keepSpot({ ...at, id: id(i) }, { page: i }, i);
  const kept = readSpots(store.get(`ws|${spotsKey("ana")}`));
  expect(kept).toHaveLength(MAX_SPOTS);
  expect(kept.some((k) => k.id === id(1))).toBe(false);
});

it("reads a damaged list as what is left of it", () => {
  expect(readSpots("no")).toEqual([]);
  expect(readSpots([null, { id: "x", at: 1, page: 1 }, { id: id(1), at: 1, page: 0 }, { id: id(2), at: 3, page: 4, y: 7, block: 9 }])).toEqual([{ id: id(2), at: 3, page: 4 }]);
});
