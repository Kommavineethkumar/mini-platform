// @vitest-environment happy-dom
// Everyday use of the list and of New item: finding one login among many that look alike, and adding one without losing the way.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { filterItems, sameLogin, withUsername, type Item } from "../src/core";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({ items: [] as { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; updatedAt?: number }[], create: vi.fn(), reads: 0 }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: () => () => {},
  ui: { setTitle: () => {} },
  vault: { listStatus: () => { mock.reads++; return Promise.resolve({ items: mock.items, locked: false }); }, create: (...args: unknown[]) => mock.create(...args) },
} }));

const host = document.createElement("div");
document.body.append(host);
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
const need = <T,>(value: T | null | undefined, what: string): T => { if (!value) throw new Error(`no ${what}`); return value; };
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=menuitemcheckbox]")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const pressNamed = (name: string) => press(need(find(name), name));
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const field = (name: string) => need([...host.querySelectorAll<HTMLLabelElement>("form label.field")].find(l => l.firstChild?.textContent === name)?.querySelector<HTMLInputElement>("input,textarea"), name);
const search = (words: string) => type(need(host.querySelector<HTMLInputElement>(".search input"), "search"), words);
const rows = () => [...host.querySelectorAll<HTMLElement>(".item")];
const lines = () => rows().map(row => row.querySelector("small")?.textContent);
const open = async () => { await act(async () => render(<App />, host)); await settle(); };
const DAY = 86_400_000;

beforeEach(() => {
  mock.reads = 0;
  localStorage.clear();
  mock.items = [
    { id: "cafe", kind: "login", name: "Café club", site: "https://cafe.example", username: "ava", hasTotp: false, updatedAt: Date.now() - 21 * DAY },
    { id: "home", kind: "login", name: "GitHub", site: "https://github.com", username: "ava", hasTotp: false, updatedAt: Date.now() - 500 * DAY },
    { id: "work", kind: "login", name: "GitHub", site: "https://github.com", username: "ava@work.example", hasTotp: false, updatedAt: Date.now() },
    { id: "wifi", kind: "note", name: "Wi-Fi Home", hasTotp: false, updatedAt: Date.now() - 3 * DAY },
  ];
  mock.create.mockReset();
  mock.create.mockImplementation(async (item: { kind: string; name: string; site?: string; username?: string }) => { const made = { id: "made", kind: item.kind, name: item.name, site: item.site, username: item.username, hasTotp: false }; mock.items = [...mock.items, made]; return made; });
});
afterEach(() => { act(() => { render(null, host); }); });

it("finds an item by several words, and without its accents or hyphens", () => {
  const items = mock.items as Item[], ids = (query: string) => filterItems(items, query, "all").map(item => item.id);
  expect(ids("github work")).toEqual(["work"]);
  expect(ids("work git")).toEqual(["work"]);
  expect(ids("cafe")).toEqual(["cafe"]);
  expect(ids("CAFÉ")).toEqual(["cafe"]);
  expect(ids("wifi")).toEqual(["wifi"]);
  expect(ids("wi-fi home")).toEqual(["wifi"]);
  expect(ids("github cafe")).toEqual([]);
  expect(ids("  ")).toHaveLength(4);
});

it("tells two logins of one site apart, and shows the username a search found", async () => {
  await open();
  expect(lines()).toEqual(["cafe.example", "github.com · ava", "github.com · ava@work.example", "Secure note"]);
  await search("ava");
  expect(lines()).toEqual(["cafe.example · ava", "github.com · ava", "github.com · ava@work.example"]);
  // Said once where the line is the username already.
  const alone: Item[] = [{ id: "a", kind: "login", name: "site.example", site: "https://site.example", username: "ava", hasTotp: false }];
  expect(withUsername(alone, "ava").size).toBe(0);
});

it("says when each item was changed while the list is ordered by that", async () => {
  await open();
  await pressNamed("More"); await pressNamed("Sort: recently changed");
  expect(lines()).toEqual(["github.com · ava@work.example · changed today", "Secure note · changed 3 days ago", "cafe.example · changed 3 weeks ago", "github.com · ava · changed 16 months ago"]);
  await pressNamed("More"); await pressNamed("Sort: name");
  expect(lines()[0]).toBe("cafe.example");
  await press(need(rows().length ? [...host.querySelectorAll<HTMLElement>(".chip")].find(c => c.textContent?.includes("Not changed in a year")) : null, "filter"));
  expect(lines()).toEqual(["github.com · changed 16 months ago"]);
});

it("starts a new item as the kind the list shows, and shows what was saved wherever the list was", async () => {
  await open();
  await press(need([...host.querySelectorAll<HTMLElement>(".chip")].find(c => c.textContent?.startsWith("Secure notes")), "filter"));
  await pressNamed("New item");
  expect(find("Secure note")?.getAttribute("aria-pressed")).toBe("true");
  await pressNamed("Login");
  await type(field("Site"), "bank.example"); await type(field("Username"), "ava"); await type(field("Password"), "a-long-made-up-one-9");
  await pressNamed("Save item");
  expect(rows()).toHaveLength(5);
  // In its place by name, and from the answer to the save: the vault is not read again, which could ask the person once more.
  expect(rows().map(row => row.querySelector("strong")?.textContent)).toEqual(["bank.example", "Café club", "GitHub", "GitHub", "Wi-Fi Home"]);
  expect(mock.reads).toBe(1);
  expect(host.querySelector('.item[aria-current="true"] strong')?.textContent).toBe("bank.example");
});

it("keeps a search that shows the new item", async () => {
  await open();
  await search("bank.example");
  await pressNamed("New login for bank.example");
  expect(field("Site").value).toBe("bank.example");
  expect(document.activeElement).toBe(field("Username"));
  await type(field("Username"), "ava"); await type(field("Password"), "a-long-made-up-one-9");
  await pressNamed("Save item");
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ site: "https://bank.example", username: "ava" }));
  expect(host.querySelector<HTMLInputElement>(".search input")?.value).toBe("bank.example");
  expect(rows()).toHaveLength(1);
});

it("offers the words of an empty search as the name, and drops them without a question", async () => {
  await open();
  await search("Allotment");
  await pressNamed("New item with this name");
  expect(field("Name").value).toBe("Allotment");
  expect(host.querySelector("#vault-more-details, [aria-labelledby='vault-more-details-btn']")?.hasAttribute("hidden")).toBe(false);
  await act(async () => { field("Site").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(host.querySelector(".create-card")).toBeNull();
  // Something is found under another filter: the chips say so, and nothing new is offered.
  await search("wifi");
  await press(need([...host.querySelectorAll<HTMLElement>(".chip")].find(c => c.textContent?.startsWith("Logins")), "filter"));
  expect(find("New item with this name")).toBeUndefined();
});

it("says that a login is there already, and goes to it", async () => {
  await open();
  await pressNamed("New item");
  await type(field("Site"), "www.github.com"); await type(field("Username"), "someone");
  expect(host.querySelector(".same-note")?.textContent).toBe("");
  await type(field("Username"), "Ava@work.example");
  expect(host.querySelector(".same-note")?.textContent).toContain("This login is in Vault already.");
  await pressNamed("Show it");
  expect(host.querySelector(".create-card")).toBeNull();
  expect(host.querySelector('.item[aria-current="true"] small')?.textContent).toContain("ava@work.example");
  expect(document.activeElement).toBe(host.querySelector('.item[aria-current="true"]'));
  // A password that was typed is asked about first.
  await pressNamed("New item");
  await type(field("Site"), "github.com"); await type(field("Username"), "ava"); await type(field("Password"), "typed-and-not-saved");
  await pressNamed("Show it");
  expect(host.textContent).toContain("What you typed is not saved.");
  await pressNamed("Discard it");
  expect(host.querySelector('.item[aria-current="true"] small')?.textContent).toBe("github.com · ava");
  expect(sameLogin("github.com", "", mock.items as Item[])).toBeUndefined();
});

it("leaves the keyboard on New item after the first item of an empty vault is saved", async () => {
  mock.items = [];
  await open();
  await pressNamed("New item");
  await type(field("Site"), "bank.example"); await type(field("Username"), "ava"); await type(field("Password"), "a-long-made-up-one-9");
  await pressNamed("Save item");
  expect(document.activeElement).toBe(host.querySelector(".new-item"));
});

it("saves from a box of several lines with the send key, and a plain Enter stays a new line", async () => {
  await open();
  await pressNamed("New item"); await pressNamed("Secure note");
  await type(field("Name"), "Recovery"); await type(field("Secure note"), "one\ntwo");
  const send = (init: KeyboardEventInit) => act(async () => { field("Secure note").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); });
  await send({}); await settle();
  expect(mock.create).not.toHaveBeenCalled();
  await send({ ctrlKey: true, metaKey: true }); await settle();
  expect(mock.create).toHaveBeenCalledWith({ kind: "note", name: "Recovery", text: "one\ntwo" });
});
