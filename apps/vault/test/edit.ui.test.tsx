// @vitest-environment happy-dom
// Editing an item in place: only what changed is sent, a saved secret is never shown, and typed words are not lost without a question.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";
import { changesOf, draftOf } from "../src/EditItem";
import type { Item } from "../src/core";

type Row = { id: string; name: string; [k: string]: unknown };
const mock = vi.hoisted(() => ({ items: [] as Row[], calls: [] as unknown[][], fail: "", locked: false, see: undefined as ((shown: boolean) => void) | undefined, stored: undefined as ((e: { key: string }) => void) | undefined }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, fn: (v: never) => void) => { if (name === "visibility") mock.see = fn as never; if (name === "storage.changed") mock.stored = fn as never; return () => {}; }, ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.calls.push(["open", ...a]) }, cap: async () => ({}), kv: { get: async () => null, set: async () => {} },
  vault: {
    listStatus: async () => ({ locked: mock.locked, items: mock.locked ? [] : mock.items }), health: async () => ({ locked: false, logins: mock.items.filter(i => i.kind === "login").map(i => ({ id: i.id, score: 4 })), reused: [] }), status: async () => ({ locked: false }), create: async () => ({}), delete: async () => ({}),
    update: async (id: string, change: Record<string, unknown>, opts: unknown) => {
      mock.calls.push(["update", id, change, opts]);
      if (mock.fail) throw Object.assign(new Error("no"), { code: mock.fail });
      const { provider, password: _p, notes, text: _t, key: _k, ...rest } = change;
      mock.items = mock.items.map(i => i.id === id ? { ...i, ...rest, ...(provider ? { site: provider } : {}), ...(notes !== undefined ? { hasNotes: !!notes } : {}), updatedAt: 2000 } : i);
      return mock.items.find(i => i.id === id);
    },
  },
} }));
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = async () => { for (let n = 0; n < 3; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const open = async (name: string) => { await act(async () => must([...host.querySelectorAll<HTMLElement>(".item-list .item")].find(r => r.querySelector("strong")?.textContent === name), name).click()); await flush(); };
const box = (field: string) => must(host.querySelector<HTMLInputElement>(`[data-field="${field}"] :is(input,textarea)`), field);
const type = async (field: string, text: string) => { await act(async () => { const el = box(field); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const save = async () => { await act(async () => { must(host.querySelector(".edit-item"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
const updates = () => mock.calls.filter(c => c[0] === "update").map(c => c.slice(1));
const start = async () => { await act(async () => render(<App />, host)); await flush(); };

beforeEach(() => {
  localStorage.clear(); mock.calls = []; mock.fail = ""; mock.locked = false;
  mock.items = [
    { id: "m", kind: "login", name: "Mail", site: "http://mail.example", username: "ava", hasTotp: false, hasNotes: true, updatedAt: 1000 },
    { id: "k", kind: "api_key", name: "Key", site: "OpenAI", updatedAt: 1000 }, { id: "n", kind: "note", name: "Door", updatedAt: 1000 },
    { id: "g", kind: "login", name: "Gap", site: "https://gap.example", username: "", hasTotp: false, updatedAt: 1000 },
  ];
});
afterEach(() => { render(null, host); });

it("sends only what differs", () => {
  const item = { id: "a", kind: "login", name: "mail.example", site: "https://mail.example", username: "ava", hasTotp: false } as Item, draft = draftOf(item);
  expect(changesOf(item, draft)).toEqual({});
  expect(changesOf(item, { ...draft, site: "shop.example", name: "" })).toEqual({ site: "https://shop.example", name: "shop.example" });
  expect(changesOf(item, { ...draft, secrets: { password: "", notes: "" } })).toEqual({});
  expect(changesOf({ ...item, hasNotes: true }, { ...draft, secrets: { notes: "" } })).toEqual({});
  expect(changesOf({ ...item, hasNotes: true }, { ...draft, username: "", secrets: {}, withoutNotes: true })).toEqual({ username: "", notes: "" });
});

it("edits a login in place and says that it is saved", async () => {
  await start(); await open("Mail"); await press("Edit");
  expect([box("name").value, box("site").value, box("username").value]).toEqual(["Mail", "http://mail.example", "ava"]);
  expect(host.querySelector(".edit-item")?.textContent).toContain("Saved, and hidden");
  await press("Use https"); await type("username", "ava@mail.example"); await press("Replace password"); await type("password", "Tq8-vRmz-41Lp"); await press("Remove notes");
  await save();
  expect(updates()).toEqual([["m", { site: "https://mail.example", username: "ava@mail.example", password: "Tq8-vRmz-41Lp", notes: "" }, { ifUpdatedAt: 1000 }]]);
  expect(host.querySelector(".detail-title")?.textContent).toContain("Saved");
  expect([host.querySelector(".edit-item"), host.innerHTML.includes("Tq8-vRmz")]).toEqual([null, false]);
});

it("replaces a key and a note's text without the old one, and refuses an empty one", async () => {
  await start(); await open("Key"); await press("Edit"); await press("Replace key"); await save();
  expect(host.querySelector(".edit-item [role=alert]")?.textContent).toContain("Type the new key");
  await type("key", "sk-2"); await type("site", "Anthropic"); await save();
  await open("Door"); await press("Edit"); await press("Replace text"); await type("text", "new"); await press("Keep the saved text"); await type("name", ""); await save();
  expect(host.querySelector(".edit-item [role=alert]")?.textContent).toBe("Give it a name.");
  await type("name", "Front door"); await save();
  expect(updates().map(u => u[1])).toEqual([{ provider: "Anthropic", key: "sk-2" }, { name: "Front door" }]);
});

it("asks before typed words are lost, and keeps them while Vault is hidden but not once it is locked", async () => {
  await start(); await open("Mail"); await press("Edit"); await press("Cancel");
  expect(host.querySelector(".edit-item")).toBeNull();
  await press("Edit"); await type("name", "Post"); await open("Gap");
  expect([box("name").value, !!find("Discard it")]).toEqual(["Post", true]);
  await press("Keep writing");
  await act(async () => { mock.see?.(false); }); await flush(); await act(async () => { mock.see?.(true); }); await flush();
  expect(box("name").value).toBe("Post");
  mock.locked = true; await act(async () => { mock.see?.(false); }); await flush(); await act(async () => { mock.see?.(true); }); await flush();
  mock.locked = false; await press("Refresh"); await open("Mail"); await press("Edit");
  expect(box("name").value).toBe("Mail");
  await type("name", "Post"); await press("Close item details"); await press("Discard it");
  expect([host.querySelector(".edit-item"), updates()]).toEqual([null, []]);
});

it("says that what was typed is gone when the vault was locked before it was saved, and not when nothing was typed", async () => {
  const hide = async () => { await act(async () => { mock.see?.(false); }); await flush(); await act(async () => { mock.see?.(true); }); await flush(); };
  await start(); await open("Mail"); await press("Edit"); await type("name", "Post");
  mock.locked = true; await hide();
  expect(host.textContent).toContain("What you changed on Mail was not saved and is gone: the vault was locked.");
  mock.locked = false; await press("Refresh"); await open("Mail"); await press("Edit");
  mock.locked = true; await hide();
  expect(host.textContent).not.toContain("is gone");
  // Locked while it is in view: the save finds out.
  mock.locked = false; await press("Refresh"); await open("Mail"); await press("Edit"); await type("name", "Post");
  mock.locked = true; mock.fail = "forbidden"; await save();
  expect(host.textContent).toContain("What you changed on Mail was not saved and is gone: the vault was locked.");
});

it("tells Mini of unsaved words while Vault is hidden too", async () => {
  const told: unknown[] = [], parent = Object.getOwnPropertyDescriptor(window, "parent");
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type?: string; on?: boolean }) => { if (m.type === "unsaved") told.push(m.on); } } });
  try {
    await start(); await open("Mail"); await press("Edit"); await type("name", "Post");
    expect(told).toEqual([true]);
    await act(async () => { mock.see?.(false); }); await flush();
    expect(told).toEqual([true]);
  } finally { if (parent) Object.defineProperty(window, "parent", parent); }
});

it("keeps what is typed when it was changed elsewhere or refused", async () => {
  await start(); await open("Mail"); await press("Edit"); await type("name", "Post"); mock.fail = "conflict";
  mock.items = mock.items.map(i => i.id === "m" ? { ...i, username: "eva", updatedAt: 1500 } : i);
  await save();
  expect(host.querySelector(".edit-item [role=alert]")?.textContent).toContain("changed somewhere else");
  expect([box("name").value, box("username").value]).toEqual(["Post", "eva"]);
  mock.fail = ""; await save();
  expect(updates()[1]).toEqual(["m", { name: "Post" }, { ifUpdatedAt: 1500 }]);
});

it("shows the open login as it is after the Browser saved it, so an edit begins from that", async () => {
  await start(); await open("Mail");
  mock.items = mock.items.map(i => i.id === "m" ? { ...i, username: "ava@mail.example", updatedAt: 1500 } : i);
  await act(async () => { mock.stored?.({ key: "login-saved" }); }); await flush();
  expect(host.querySelector(".detail")?.textContent).toContain("ava@mail.example");
  await press("Edit"); await type("name", "Post"); await save();
  expect(updates()).toEqual([["m", { name: "Post" }, { ifUpdatedAt: 1500 }]]);
});

it("says so when the item being edited was deleted somewhere else, and does not wait for it for ever", async () => {
  await start(); await open("Mail"); await press("Edit"); await type("name", "Post"); mock.fail = "not_found";
  await save();
  expect(host.querySelector(".edit-item [role=alert]")?.textContent).toContain("deleted somewhere else");
  expect(box("name").value).toBe("Post");
  // Away and back, as on the way to Settings: the item is not there, so what was typed for it goes, and that is said.
  await act(async () => { mock.see?.(false); }); await flush();
  mock.items = mock.items.filter(i => i.id !== "m");
  await act(async () => { mock.see?.(true); }); await flush();
  expect(host.querySelector(".edit-item")).toBeNull();
  expect(host.querySelector(".mini-banner")?.textContent).toContain("What you changed on Mail was not saved");
});

it("closes the details of an item that was deleted while its edit was open, and asks nothing at quitting then", async () => {
  const told: unknown[] = [], parent = Object.getOwnPropertyDescriptor(window, "parent");
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type?: string; on?: boolean }) => { if (m.type === "unsaved") told.push(m.on); } } });
  try {
    await start(); await open("Mail"); await press("Edit"); await type("name", "Post");
    mock.fail = "not_found"; mock.items = mock.items.filter(i => i.id !== "m");
    await save(); await press("Cancel"); await press("Discard it");
    expect([host.querySelector(".detail"), told.at(-1)]).toEqual([null, false]);
    await open("Gap"); await press("Edit"); await type("name", "Hole"); expect(told.at(-1)).toBe(true);
    await act(async () => { mock.see?.(false); }); await flush();
    mock.items = mock.items.filter(i => i.id !== "g");
    await act(async () => { mock.see?.(true); }); await flush();
    expect(told.at(-1)).toBe(false);
  } finally { if (parent) Object.defineProperty(window, "parent", parent); }
});

it("opens from a gap that Password health lists, and goes back there", async () => {
  await start();   await act(async () => must(host.querySelector<HTMLElement>(".health-strip"), "strip").click()); await flush();
  await press("Edit: Gap"); await type("username", "ava"); await save();
  expect(updates()).toEqual([["g", { username: "ava" }, { ifUpdatedAt: 1000 }]]);
  expect(host.querySelector("#tidy-title")?.textContent).toBe("Password health");
});
