// @vitest-environment happy-dom
// The list in Password health, with a Mini that cannot rate passwords yet: what it lists, and what each press does. health.ui.test.tsx has the score.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Any = Record<string, unknown>;
const mock = vi.hoisted(() => ({ items: [] as Record<string, unknown>[], calls: [] as string[], remove: vi.fn(), create: vi.fn(), open: vi.fn(), handlers: {} as Record<string, (v?: unknown) => void> }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, cb: (v?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.open(...a) },
  cap: async (cap: string, op: string) => { mock.calls.push(`${cap}/${op}`); return {}; },
  vault: {
    listStatus: async () => { mock.calls.push("list"); return { locked: false, items: mock.items }; },
    status: async () => { mock.calls.push("status"); return { locked: false }; },
    create: (item: Any) => mock.create(item), delete: (id: string) => mock.remove(id),
  },
} }));

const DAY = 86_400_000;
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const card = () => host.querySelector<HTMLElement>(".tidy-card");
const groups = () => [...host.querySelectorAll(".tidy-group")].map(g => [g.querySelector("h3 > span")?.textContent, ...[...g.querySelectorAll(".tidy-row strong")].map(s => s.textContent)]);
const count = () => card()?.querySelector(':scope > [role="status"]')?.textContent;
const start = async () => { await act(async () => render(<App />, host)); await flush(); await openHealth(); };
const openHealth = async () => { await act(async () => must(host.querySelector<HTMLElement>(".health-strip"), "the line on the page").click()); await flush(); };
const pressEscape = async (at: Element) => { await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush(); };

beforeEach(() => {
  localStorage.clear(); mock.calls = []; mock.open.mockReset(); mock.create.mockReset(); mock.remove.mockReset();
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(i => i.id !== id); return {}; });
  mock.create.mockImplementation(async (item: Any) => { const made = { id: `n${mock.items.length}`, kind: item.kind, name: item.name, site: item.site, username: item.username, hasTotp: false, updatedAt: Date.now() }; mock.items = [...mock.items, made]; return made; });
  mock.items = [
    { id: "v1", kind: "login", name: "Bank", site: "https://bank.example", username: "ava", hasTotp: true, updatedAt: Date.now() - DAY },
    { id: "v2", kind: "login", name: "Old bank", site: "https://bank.example/login", username: "ava", hasTotp: false, updatedAt: Date.now() - 500 * DAY },
    { id: "v3", kind: "login", name: "Shop", site: "http://shop.example", username: "ava", hasTotp: false, updatedAt: Date.now() - DAY },
    { id: "v4", kind: "login", name: "Forum", site: "https://forum.example", hasTotp: false, updatedAt: Date.now() - DAY },
    { id: "v5", kind: "note", name: "Wi-Fi Home", hasTotp: false, updatedAt: Date.now() - 900 * DAY },
  ];
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("lists what is worth a look and asks Mini for nothing to do it", async () => {
  await act(async () => render(<App />, host)); await flush();
  const before = [...mock.calls];
  await openHealth();
  expect(mock.calls).toEqual(before);
  expect(count()).toBe("4 things are worth a look.");
  expect(groups()).toEqual([["Not changed in over a year", "Old bank"], ["Same site and username", "Bank and Old bank"], ["No site or no username", "Forum"], ["Sites saved with http", "Shop"]]);
  expect(card()?.textContent).toContain("The passwords could not be checked");
  expect(card()?.textContent).not.toMatch(/weak|risk|danger|of 100/i); // nothing is said that is not known
});

it("compares two logins and deletes one, with the question and the ten seconds of Undo", async () => {
  vi.useFakeTimers();
  await start();
  await press("Compare: Bank and Old bank");
  expect(card()?.querySelector("h2")?.textContent).toBe("Compare");
  expect([...host.querySelectorAll(".tidy-one h3")].map(h => h.textContent)).toEqual(["Bank", "Old bank"]);
  expect(card()?.textContent).toContain("Vault cannot see whether their passwords are the same.");
  await press("Delete this one: Bank, changed 1 day ago");
  expect(card()?.textContent).toContain("Delete Bank permanently? It is the one with 2FA codes, and they go with it.");
  await press("Cancel");
  await press("Delete this one: Old bank, changed 16 months ago");
  await press("Confirm delete");
  expect(mock.remove).not.toHaveBeenCalled();
  expect(groups().flat()).not.toContain("Old bank");
  await press("Undo");
  expect(card()?.querySelector("h2")?.textContent).toBe("Compare"); // back where the choice was
  await press("Delete this one: Old bank, changed 16 months ago");
  await press("Confirm delete");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); }); await flush();
  expect(mock.remove.mock.calls).toEqual([["v2"]]);
  expect(count()).toBe("2 things are worth a look.");
});

it("leaves a thing as it is for as long as Vault is open, and can show it again", async () => {
  await start();
  for (const what of ["Bank and Old bank", "Forum", "Shop", "Old bank"]) await press(`Leave it as it is: ${what}`);
  expect(count()).toBe("Nothing is left to look at.");
  await press("Close password health"); await openHealth();
  expect(count()).toBe("Nothing is left to look at.");
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/v[1-5]|Bank/);
  await press("Show it again");
  expect(count()).toBe("4 things are worth a look.");
});

it("says in one line that there is nothing", async () => {
  mock.items = mock.items.filter(i => i.id === "v1" || i.id === "v5");
  await start();
  expect(count()).toBe("Nothing here needs a look.");
  expect(card()?.querySelector(".tidy-row")).toBeNull();
});

it("opens Change password and comes back to the list after it", async () => {
  await start();
  await press("Change password: Old bank");
  expect(card()).toBeNull();
  expect(host.querySelector(".detail")?.getAttribute("aria-label")).toBe("Item details: Old bank");
  expect(host.querySelector(".change-card")).not.toBeNull();
  await pressEscape(must(host.querySelector(".change-card")));
  expect(count()).toBe("4 things are worth a look.");
  // Opened from the list itself, a login closes to the list.
  await press("Close password health");
  await act(async () => must(host.querySelector<HTMLElement>(".item")).click()); await flush();
  await press("Close item details");
  expect(card()).toBeNull();
});

it("edits a site in place, and is still there on the way back", async () => {
  await start();
  await press("Edit: Shop");
  expect(host.querySelector<HTMLInputElement>('[data-field="site"] input')?.value).toBe("http://shop.example");
  await press("Cancel");
  expect(count()).toBe("4 things are worth a look.");
  await act(async () => mock.handlers.visibility?.(false)); await flush();
  expect(host.textContent).not.toContain("Shop");
  mock.items = mock.items.map(i => i.id === "v3" ? { ...i, site: "https://shop.example" } : i);
  await act(async () => mock.handlers.visibility?.(true)); await flush();
  expect(count()).toBe("3 things are worth a look.");
});

it("leads to a login with an unfinished password change, and leaving it also answers the line above the list", async () => {
  mock.items = [mock.items[0] as Any, { id: "k", kind: "note", name: "Bank (ava): new password, not saved on the login yet", hasTotp: false, updatedAt: Date.now() }];
  await start();
  expect(groups()).toEqual([["Password changes not finished", "Bank"]]);
  await press("Show how: Bank");
  expect(host.querySelector(".kept-note")).not.toBeNull();
  await press("Go to the copy");
  await press("Close item details");
  expect(count()).toBe("1 thing is worth a look.");
  await press("Leave it as it is: Bank");
  await press("Close password health");
  expect(host.textContent).not.toContain("Vault kept a copy.");
});

it("names logins found to share a password while Vault is open", async () => {
  mock.items = [];
  await act(async () => render(<App />, host)); await flush();
  for (const name of ["Mail", "Notes"]) {
    await press("New item");
    const fields = [...host.querySelectorAll<HTMLInputElement>("form label.field input")];
    for (const [i, value] of [`${name.toLowerCase()}.example`, "ava", "blue kettle 9", name].entries()) await act(async () => { const f = must(fields[i]); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(host.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush();
  }
  await openHealth();
  expect(groups()).toEqual([["Used more than once", "Mail", "Notes"]]);
  expect(card()?.textContent).toContain("Uses the same password as Notes.");
  expect(document.documentElement.innerHTML).not.toContain("blue kettle");
});

it("shows five of a long group and the rest on a press", async () => {
  mock.items = Array.from({ length: 8 }, (_, i) => ({ id: `o${i}`, kind: "login", name: `Old ${i}`, site: `https://o${i}.example`, username: "ava", hasTotp: false, updatedAt: Date.now() - 500 * DAY }));
  await start();
  expect(host.querySelectorAll(".tidy-row")).toHaveLength(5);
  await press("Show 3 more");
  expect(host.querySelectorAll(".tidy-row")).toHaveLength(8);
});

it("keeps the keyboard in the card as rows go, and gives it back on Escape", async () => {
  await start();
  await act(async () => { await new Promise(done => setTimeout(done, 5)); });
  expect(document.activeElement).toBe(card());
  const leave = must(find("Leave it as it is: Forum"));
  leave.focus();
  await press("Leave it as it is: Forum");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit: Shop");
  await pressEscape(must(card()));
  expect(card()).toBeNull();
  await act(async () => { await new Promise(done => setTimeout(done, 5)); });
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
});
