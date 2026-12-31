// @vitest-environment happy-dom
// Vault open twice, as in the main area and the side panel: what is done in one shows in the other. Made-up logins only.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Row = { id: string; name: string; [k: string]: unknown };
const mock = vi.hoisted(() => ({ items: [] as Row[], heard: [] as ((e: { key: string }) => void)[], written: [] as [string, unknown][], reads: 0 }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, fn: (e: never) => void) => { if (name === "storage.changed") mock.heard.push(fn as never); return () => {}; }, ui: { setTitle: () => {}, openView: () => {} }, cap: async () => ({}),
  // As Mini does: every view of the app hears of a key that changed, the one that wrote it too.
  kv: { get: async () => null, set: async (key: string, value: unknown) => { mock.written.push([key, value]); for (const fn of mock.heard) fn({ key }); } },
  vault: {
    listStatus: async () => { mock.reads++; return { locked: false, items: mock.items }; }, health: async () => ({ locked: false, logins: [], reused: [] }), status: async () => ({ locked: false }),
    create: async (item: Record<string, unknown>) => { const made = { id: "new", kind: item.kind, name: item.name as string, site: item.site, username: item.username, hasTotp: false }; mock.items = [...mock.items, made]; return made; },
    update: async (id: string, change: Record<string, unknown>) => { mock.items = mock.items.map(i => i.id === id ? { ...i, name: String(change.name ?? i.name), updatedAt: 2000 } : i); return mock.items.find(i => i.id === id); },
    delete: async (id: string) => { mock.items = mock.items.filter(i => i.id !== id); },
    organise: async (ids: string[], c: { favourite?: boolean }) => { mock.items = mock.items.map(i => ids.includes(i.id) ? { ...i, favourite: c.favourite } : i); return { items: mock.items.filter(i => ids.includes(i.id)) }; },
  },
} }));
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const one = document.createElement("div"), two = document.createElement("div"); document.body.append(one, two);
const flush = async () => { for (let n = 0; n < 3; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const names = (host: Element) => [...host.querySelectorAll(".item-list .item strong")].map(s => s.textContent);
const press = async (name: string) => { await act(async () => must([...one.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name), name).click()); await flush(); };
const open = async (host: Element, name: string) => { await act(async () => must([...host.querySelectorAll<HTMLElement>(".item-list .item")].find(r => r.querySelector("strong")?.textContent === name), name).click()); await flush(); };
const type = async (selector: string, text: string) => { await act(async () => { const el = must(one.querySelector<HTMLInputElement>(selector), selector); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

beforeEach(async () => {
  localStorage.clear(); mock.heard = []; mock.written = [];
  mock.items = ["Bank", "Mail", "Shop"].map(name => ({ id: name, kind: "login", name, site: `https://${name.toLowerCase()}.example`, username: "ava", hasTotp: false, updatedAt: 1000 }));
  await act(async () => { render(<App />, one); render(<App />, two); }); await flush();
});
afterEach(() => { render(null, one); render(null, two); });

it("shows a new name, a favourite and a delete in the other view, and reads once for each", async () => {
  await open(two, "Mail"); await open(one, "Mail");
  let before = mock.reads;
  await press("Edit"); await type('[data-field="name"] input', "Post"); await press("Save login");
  expect([names(two), two.querySelector(".detail h3")?.textContent]).toEqual([["Bank", "Post", "Shop"], "Post"]);
  // The view that made the change shows it from Mini's answer and does not read again.
  expect(mock.reads - before).toBe(1);
  await press("Favourite");
  expect(names(two)).toEqual(["Post", "Bank", "Shop"]);
  before = mock.reads;
  await press("Delete"); await press("Confirm delete"); await press("Delete now");
  expect([names(two), two.querySelector(".detail"), mock.reads - before]).toEqual([["Bank", "Shop"], null, 1]);
});

it("shows a new item in the other view, and tells it only that something changed", async () => {
  await press("New item");
  await type(".site-field input", "forum.example"); await type('[autocomplete="username"]', "ava"); await type('[autocomplete="new-password"]', "Tq8-vRmz-41Lp");
  await press("Save item");
  expect(names(two)).toContain("forum.example");
  expect(mock.written.map(([key, value]) => [key, typeof value])).toEqual([["login-saved", "number"]]);
});
