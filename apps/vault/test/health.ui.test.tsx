// @vitest-environment happy-dom
// Password health with a Mini that rates passwords: the line on the page, the score, what a fix does to it, the mark on a login, and the
// states around it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Any = Record<string, unknown>;
const mock = vi.hoisted(() => ({ locked: false, items: [] as Record<string, unknown>[], health: vi.fn(), open: vi.fn(), handlers: {} as Record<string, (v?: unknown) => void>, params: undefined as unknown }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, cb: (v?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  get view() { return { params: mock.params }; },
  ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.open(...a) },
  cap: async () => ({}),
  vault: {
    listStatus: async () => ({ locked: mock.locked, items: mock.locked ? [] : mock.items }), status: async () => ({ locked: mock.locked }),
    health: () => mock.health(), create: async () => ({}), delete: async () => ({}),
  },
} }));

const DAY = 86_400_000;
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
// Twice: reading the list draws the page, and what is drawn then asks for the ratings.
const flush = async () => { for (let n = 0; n < 2; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const strip = () => host.querySelector<HTMLElement>(".health-strip");
const openHealth = async () => { await act(async () => must(strip(), "the line").click()); await flush(); };
const score = () => host.querySelector(".health-score")?.textContent;
const groups = () => [...host.querySelectorAll(".tidy-group")].map(g => [g.querySelector("h3 > span")?.textContent, ...[...g.querySelectorAll(".tidy-row strong")].map(s => s.textContent)]).filter(g => g[0]);
const start = async () => { await act(async () => render(<App />, host)); await flush(); };
const again = async () => { await act(async () => { mock.handlers.visibility?.(false); mock.handlers.visibility?.(true); }); await flush(); };
const item = (id: string, name: string, over: Any = {}) => ({ id, kind: "login", name, site: `https://${id}.example`, username: "ava", hasTotp: false, updatedAt: Date.now() - DAY, ...over });
const answer = (scores: Record<string, [number, string?]>, reused: string[][] = []) => ({ locked: false, logins: Object.entries(scores).map(([id, [s, why]]) => ({ id, score: s, ...(why ? { why } : {}) })), reused });

beforeEach(() => {
  localStorage.clear(); mock.locked = false; mock.params = undefined; mock.open.mockReset(); mock.health.mockReset();
  mock.items = [item("bank", "Bank"), item("mail", "Mail"), item("shop", "Shop"), item("music", "Music")];
  mock.health.mockResolvedValue(answer({ bank: [0, "own"], mail: [4], shop: [4], music: [4] }, [["mail", "shop"]]));
});
afterEach(() => { render(null, host); });

it("says on the page how things stand, and opens the whole of it", async () => {
  await start();
  expect(strip()?.textContent).toContain("1 weak and 2 used more than once");
  expect([...host.querySelectorAll(".item-marks")].map(m => m.textContent)).toEqual(["Weak password", "Reused password", "Reused password"]);
  await openHealth();
  expect(host.querySelector(".health-head h3")?.textContent).toMatch(/^3 passwords are worth changing\. Score: \d+ of 100\.$/);
  expect(groups()).toEqual([["Weak", "Bank"], ["Used more than once", "Mail", "Shop"]]);
  expect(host.textContent).toContain("Very weak. Made from the site or your name there.");
  await press("Fine (1)Nothing to change");
  expect(host.querySelector(".health-fine li")?.textContent).toContain("Music");
});

it("goes up as things are fixed, and is calm when all is well", async () => {
  await start(); await openHealth();
  const before = Number(score());
  mock.items = mock.items.map(i => i.id === "bank" ? { ...i, updatedAt: Date.now() } : i);
  mock.health.mockResolvedValue(answer({ bank: [4], mail: [4], shop: [4], music: [4] }, [["mail", "shop"]]));
  await again();
  expect(Number(score())).toBeGreaterThan(before);
  expect(host.textContent).toContain(`Up ${Number(score()) - before} since you opened Vault`);
  mock.items = mock.items.map(i => i.id === "mail" ? { ...i, updatedAt: Date.now() } : i);
  mock.health.mockResolvedValue(answer({ bank: [4], mail: [4], shop: [4], music: [3] }));
  await again();
  expect(score()).toBe("100");
  expect(host.querySelector(".health-head")?.textContent).toContain("Your passwords are in good shape");
  expect(groups()).toEqual([]);
  await press("Close password health");
  expect(strip()?.textContent).toContain("4 logins checked, nothing to change");
});

it("marks a login's strength beside its hidden password, and why", async () => {
  await start();
  await act(async () => must(host.querySelector<HTMLElement>(".item")).click()); await flush();
  expect(host.querySelector(".detail .strength-mark")?.textContent).toBe("Password strength: Very weak");
  expect(host.querySelector(".detail")?.textContent).toContain("Easy to guess: made from the site or your name there.");
});

it("comes back to the page from Change password", async () => {
  await start(); await openHealth();
  await press("Change password: Bank");
  expect(host.querySelector(".change-card")).not.toBeNull();
  await press("Cancel");
  expect(score()).toBeDefined();
});

it("stays in its place while the vault is locked, and says what to do", async () => {
  mock.locked = true; mock.params = { startWith: "health" };
  await start();
  expect(host.querySelector(".health-head")?.textContent).toContain("Your vault is locked");
  expect(host.querySelector(".mini-banner")).toBeNull();
  expect(mock.health).not.toHaveBeenCalled();
  mock.locked = false;
  await press("Refresh");
  expect(score()).toBeDefined();
});

it("offers a first login where there is none", async () => {
  mock.items = [{ id: "n", kind: "note", name: "Wi-Fi", hasTotp: false, updatedAt: Date.now() }];
  await start();
  expect(strip()).toBeNull();
  await press("More"); await press("Password health");
  expect(host.textContent).toContain("No logins to check yet");
  expect(mock.health).not.toHaveBeenCalled();
});

it("does not ask again by itself after a no, and does on a press", async () => {
  mock.health.mockRejectedValue(Object.assign(new Error("no"), { code: "request_denied" }));
  await start(); await openHealth(); await again();
  expect(mock.health).toHaveBeenCalledTimes(1);
  expect(host.querySelector(".health-head")?.textContent).toContain("The passwords could not be checked");
  mock.health.mockResolvedValue(answer({ bank: [4], mail: [4], shop: [4], music: [4] }));
  await press("Check again");
  expect(score()).toBe("100");
});

it("draws a long list a part at a time", async () => {
  mock.items = Array.from({ length: 300 }, (_, i) => item(`s${i}`, `Site ${i}`));
  mock.health.mockResolvedValue(answer(Object.fromEntries(mock.items.map((it, i) => [it.id as string, i < 120 ? [0, "short"] as [number, string] : [4] as [number]]))));
  await start(); await openHealth();
  expect(host.querySelectorAll(".tidy-row")).toHaveLength(5);
  await press("Show 50 more");
  expect(host.querySelectorAll(".tidy-row")).toHaveLength(55);
  await act(async () => must(host.querySelector<HTMLElement>('.health-parts [data-part="fine"]')).click()); await flush();
  expect(host.querySelectorAll(".health-fine li")).toHaveLength(50);
});
