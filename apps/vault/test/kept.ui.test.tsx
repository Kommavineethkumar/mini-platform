// @vitest-environment happy-dom
// Recently deleted, and the passwords a login had before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";
import { goesIn, readDeleted } from "../src/Bin";

const DAY = 86_400_000;
const mock = vi.hoisted(() => ({ items: [] as Record<string, unknown>[], bin: [] as Record<string, unknown>[], earlier: [] as { since?: number; until: number }[], calls: [] as unknown[][], fail: "" }));
vi.mock("@mini/sdk", () => {
  const op = (name: string, run: (...a: never[]) => unknown) => async (...a: unknown[]) => { mock.calls.push([name, ...a]); if (mock.fail === name) throw new Error("no"); return run(...a as never[]); };
  return { mini: {
    ready: () => Promise.resolve(), on: () => () => {}, ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.calls.push(["open", ...a]) }, cap: async () => ({}),
    vault: {
      listStatus: async () => ({ locked: false, items: mock.items }), health: async () => ({ locked: false, logins: mock.items.map(i => ({ id: i.id, score: 4 })), reused: [] }), status: async () => ({ locked: false }), create: async () => ({}),
      delete: op("delete", (id: string) => { mock.bin = [{ ...mock.items.find(i => i.id === id), deletedAt: Date.now(), goesAt: Date.now() + 30 * 86_400_000 }, ...mock.bin]; mock.items = mock.items.filter(i => i.id !== id); }),
      deleted: op("deleted", () => ({ locked: false, keepDays: 30, items: mock.bin })),
      restore: op("restore", (id: string) => { if (!mock.bin.some(i => i.id === id)) throw Object.assign(new Error("this item is not in Recently deleted"), { code: "not_found" }); mock.items = [...mock.items, ...mock.bin.filter(i => i.id === id)]; mock.bin = mock.bin.filter(i => i.id !== id); }),
      purge: op("purge", (what: { id?: string }) => { mock.bin = what.id ? mock.bin.filter(i => i.id !== what.id) : []; }),
      earlier: op("earlier", () => ({ earlier: mock.earlier })),
      putBack: op("putBack", () => { mock.items = mock.items.map(i => ({ ...i, updatedAt: Date.now() })); }), forgetEarlier: op("forgetEarlier", () => { mock.earlier = []; mock.items = mock.items.map(i => ({ ...i, earlierPasswords: 0 })); }),
    },
  } };
});
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = async () => { for (let n = 0; n < 2; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const made = (name: string) => mock.calls.filter(c => c[0] === name).map(c => c.slice(1));
const start = async () => { await act(async () => render(<App />, host)); await flush(); };
const names = () => [...host.querySelectorAll(".bin-row strong")].map(s => s.textContent);

beforeEach(() => {
  localStorage.clear(); mock.calls = []; mock.fail = ""; mock.earlier = [];
  mock.items = [{ id: "a", kind: "login", name: "Mail", site: "https://mail.example", username: "ava", hasTotp: false, updatedAt: Date.now() - DAY, passwordChangedAt: Date.now() - DAY }];
  mock.bin = [{ id: "x", kind: "login", name: "Shop", site: "https://shop.example", username: "ava", deletedAt: Date.now() - 28 * DAY, goesAt: Date.now() + 2 * DAY }, { id: "y", kind: "note", name: "Code", deletedAt: Date.now() - DAY, goesAt: Date.now() + 29 * DAY }];
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("says when something goes, and never sooner than it does", () => {
  const now = 1_800_000_000_000;
  expect([goesIn(now + 29.2 * DAY, now), goesIn(now + 2 * DAY, now), goesIn(now + DAY / 2, now), goesIn(now - 5, now)]).toEqual(["in 30 days", "in 2 days", "within a day", "today"]);
  expect([readDeleted({ locked: true, items: [] }), readDeleted(null), readDeleted({ locked: false, items: [{ id: "a" }, null] as never })]).toEqual([null, null, []]);
});

it("lists what was deleted, brings one back, and takes one away only after a question", async () => {
  await start(); await press("More"); await press("Recently deleted");
  expect(names()).toEqual(["Shop", "Code"]);
  expect(host.querySelector(".bin-row")?.textContent).toContain("Goes for good in 2 days");
  await press("Bring back Shop");
  expect(made("restore")).toEqual([["x"]]);
  expect(names()).toEqual(["Code"]);
  await press("Delete Code for good");
  expect(made("purge")).toEqual([]);
  await press("Cancel"); await press("Delete Code for good"); await press("Delete for good");
  expect(made("purge")).toEqual([[{ id: "y" }]]);
  expect(host.textContent).toContain("Nothing here");
  await press("Close recently deleted");
  expect([...host.querySelectorAll(".item strong")].map(s => s.textContent)).toContain("Shop");
});

it("empties all of it after a question, and says when Mini could not", async () => {
  await start(); await press("More"); await press("Recently deleted");
  await press("Empty recently deleted");
  expect(host.textContent).toContain("Take all 2 items away for good? They cannot be brought back.");
  mock.fail = "purge"; await press("Empty it");
  expect(host.textContent).toContain("Nothing was taken away.");
  mock.fail = ""; await press("Empty it");
  expect(made("purge").at(-1)).toEqual([{ all: true }]);
  expect(names()).toEqual([]);
});

it("shows the list as it is now when an item was brought back somewhere else first", async () => {
  await start(); await press("More"); await press("Recently deleted");
  mock.items = [...mock.items, ...mock.bin.filter(i => i.id === "x")]; mock.bin = mock.bin.filter(i => i.id !== "x");
  await press("Bring back Shop");
  expect(names()).toEqual(["Code"]);
  expect(host.querySelector(".bin-card .mini-banner")?.textContent).toContain("Shop is not in Recently deleted any more.");
  await press("Close recently deleted");
  expect([...host.querySelectorAll(".item strong")].map(s => s.textContent)).toContain("Shop");
});

it("says where a deleted item goes", async () => {
  await start();
  await act(async () => must(host.querySelector<HTMLElement>(".item")).click()); await flush();
  await press("Delete");
  expect(host.textContent).toContain("Delete this item? It stays in Recently deleted for 30 days.");
  await press("Confirm delete"); await press("Delete now");
  expect(made("delete")).toEqual([["a"]]);
  expect(host.textContent).toContain("Mail is in Recently deleted.");
});

it("shows an item in the list again when it was deleted and brought back while Vault stays open", async () => {
  await start();
  await act(async () => must(host.querySelector<HTMLElement>(".item")).click()); await flush();
  await press("Delete"); await press("Confirm delete"); await press("Delete now");
  await press("More"); await press("Recently deleted"); await press("Bring back Mail");
  expect(made("restore")).toEqual([["a"]]);
  await press("Close recently deleted");
  expect([...host.querySelectorAll(".item strong")].map(s => s.textContent)).toContain("Mail");
});

it("shows a login's earlier passwords by date only, and puts one back or forgets it after a question", async () => {
  mock.items = mock.items.map(i => ({ ...i, earlierPasswords: 1 })); mock.earlier = [{ since: Date.now() - 900 * DAY, until: Date.now() - 3 * DAY }];
  await start();
  await act(async () => must(host.querySelector<HTMLElement>(".item")).click()); await flush();
  expect(made("earlier")).toEqual([]); // not before it is unfolded
  await act(async () => must(document.getElementById("vault-past-btn") ?? host.querySelector<HTMLElement>(".past button")).click()); await flush();
  expect(host.querySelectorAll(".past-row")).toHaveLength(2);
  expect(host.querySelector(".past")?.textContent).toContain("replaced 3 days ago");
  await press("Put back"); await press("Put it back");
  expect(made("putBack")).toEqual([["a", mock.earlier[0]?.until]]);
  await press("Forget"); await press("Forget it");
  expect(made("forgetEarlier")).toHaveLength(1);
  expect(host.querySelector(".past")).toBeNull();
});
