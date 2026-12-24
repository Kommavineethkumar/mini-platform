// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { besideParams, loginFromParams } from "../src/beside";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({ slot: "full-page", params: undefined as unknown, items: [] as { id: string; kind: string; name: string; site?: string; username?: string; hasTotp?: boolean }[], send: vi.fn(), openView: vi.fn(), create: vi.fn(), handlers: {} as Record<string, (value?: unknown) => void> }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  get view() { return { id: "main", slot: mock.slot, params: mock.params }; },
  ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.openView(...a) },
  intents: { send: (...a: unknown[]) => mock.send(...a) },
  vault: {
    listStatus: async () => ({ locked: false, items: mock.items }),
    create: (...a: unknown[]) => mock.create(...a),
    totpCode: async () => ({ code: "123456", digits: 6, period: 30, secondsRemaining: 20 }),
  },
} }));

const host = document.body.appendChild(document.createElement("div"));
const must = <T,>(value: T | null | undefined, what = "element"): T => { if (value == null) throw new Error(`no ${what}`); return value; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(done => setTimeout(done, 0)); }); };
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { await act(async () => must(button(name), name).click()); await flush(); };
const open = async (name: string) => { await act(async () => must([...host.querySelectorAll<HTMLButtonElement>(".item")].find(b => b.querySelector("strong")?.textContent === name), name).click()); await flush(); };
const start = async () => { await act(async () => render(<App />, host)); await flush(); };
const title = () => host.querySelector(".detail h3")?.textContent;
const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  Object.assign(mock, { slot: "full-page", params: undefined, handlers: {} });
  mock.items = [
    { id: "v1", kind: "login", name: "Mail", site: "https://mail.example/in", username: "ana@example.com", hasTotp: true },
    { id: "v2", kind: "api_key", name: "Weather", site: "weather.example" },
  ];
  mock.send.mockReset().mockResolvedValue({ ok: true }); mock.openView.mockReset(); writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => act(() => render(null, host)));

it("takes a login's site from the main area with Vault beside it, handing over its id and nothing else", async () => {
  await start();
  await open("Mail");
  await press("Open mail.example");
  expect(mock.openView.mock.calls).toEqual([[{ view: "main", slot: "sidebar-panel", params: { openLogin: "v1", at: expect.any(Number) } }]]);
  expect(mock.send.mock.calls).toEqual([[{ intent: "open.url", data: { url: "https://mail.example/in" } }]]);
  expect(must(mock.openView.mock.invocationCallOrder[0])).toBeLessThan(must(mock.send.mock.invocationCallOrder[0]));
  await open("Weather");
  await press("Open weather.example");
  expect(mock.openView).toHaveBeenCalledTimes(1); // a key is not for signing in
});

it("opens on that login in the side panel and says how to go on, and leaves an old hand-over alone", async () => {
  mock.slot = "sidebar-panel";
  mock.params = besideParams("v1", Date.now() - 3_600_000);
  await start();
  expect(title()).toBeUndefined();
  await act(async () => must(mock.handlers.params)(besideParams("v1"))); await flush();
  expect(title()).toBe("Mail");
  expect(host.querySelector(".beside-note")?.textContent).toContain("Use saved login");
  await press("Open mail.example");
  expect(mock.openView).not.toHaveBeenCalled(); // it is at the side already
  await press("Copy username");
  expect(host.textContent).not.toContain("Move Vault to the side");
  await act(async () => must(mock.handlers.params)(besideParams("v2"))); await flush();
  expect(title()).toBe("Mail");
});

it("keeps a new item that is being typed when a login is handed over", async () => {
  mock.slot = "sidebar-panel";
  await start();
  await press("New item");
  const name = must(host.querySelector<HTMLInputElement>(".create-card input"));
  await act(async () => { name.value = "Half typed"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => must(mock.handlers.params)(besideParams("v1"))); await flush();
  expect(host.querySelector<HTMLInputElement>(".create-card input")?.value).toBe("Half typed");
  expect(title()).toBeUndefined();
});

it("says after a copy in the main area that it goes with Vault, and offers the side panel", async () => {
  await start();
  await open("Mail");
  await press("Show 2FA code");
  await press("Copy 2FA code");
  expect(writeText).toHaveBeenLastCalledWith("123456");
  expect(host.querySelector(".beside-note")?.textContent).toContain("Copied for as long as Vault is in view");
  await press("Move Vault to the side");
  expect(mock.openView.mock.calls).toEqual([[{ view: "main", slot: "sidebar-panel", params: { openLogin: "v1", at: expect.any(Number) } }]]);
  expect(JSON.stringify(mock.openView.mock.calls)).not.toMatch(/123456|ana@/);
  expect(mock.send).not.toHaveBeenCalled();
  await open("Weather");
  expect(host.querySelector(".beside-note")).toBeNull();
});

it("reads only a fresh, well formed hand-over", () => {
  expect(loginFromParams(besideParams("a", 5), 10)).toBe("a");
  for (const bad of [null, {}, { openLogin: 4, at: 1 }, { openLogin: "a" }, { openLogin: "x".repeat(300), at: 1 }, besideParams("a", -70_000)]) expect(loginFromParams(bad, 1)).toBeNull();
});

it("shows and copies the password of a login being added, for as long as the generator would", async () => {
  await start();
  await press("New item");
  const field = () => must(host.querySelector<HTMLInputElement>('.create-card input[autocomplete="new-password"]'), "password field");
  expect(button("Copy password")).toBeUndefined(); // nothing to copy yet
  await press("Suggest password");
  const made = field().value;
  expect(made.length).toBe(20);
  expect(field().type).toBe("password");
  await press("Copy password");
  expect(writeText).toHaveBeenLastCalledWith(made);
  expect(host.querySelector(".new-password")?.textContent).toContain("when another app takes Vault’s place");
  await press("Show password");
  expect(field().type).toBe("text");
  // Hidden with the app, and by itself.
  await act(async () => mock.handlers.visibility?.(false)); await act(async () => mock.handlers.visibility?.(true)); await flush();
  expect(field().type).toBe("password");
  vi.useFakeTimers();
  try {
    await act(async () => must(button("Show password")).click());
    expect(field().type).toBe("text");
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(field().type).toBe("password");
  } finally { vi.useRealTimers(); }
  expect(JSON.stringify({ ...localStorage })).not.toContain(made);
  await act(async () => { field().value = ""; field().dispatchEvent(new Event("input", { bubbles: true })); });
  expect(button("Copy password")).toBeUndefined();
});
