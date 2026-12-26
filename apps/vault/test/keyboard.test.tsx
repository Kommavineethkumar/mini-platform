// @vitest-environment happy-dom
// Vault without a mouse: one Tab stop in the list, focus that follows what opens and closes, and typed work Escape keeps.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({ items: [] as { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean }[], create: vi.fn(), remove: vi.fn(), totp: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: () => () => {},
  ui: { setTitle: () => {} },
  vault: {
    listStatus: () => Promise.resolve({ items: mock.items, locked: false }),
    create: (...args: unknown[]) => mock.create(...args),
    delete: (...args: unknown[]) => mock.remove(...args),
    totpCode: (...args: unknown[]) => mock.totp(...args),
  },
} }));

const host = document.createElement("div");
document.body.append(host);
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
const need = <T,>(value: T | null | undefined, what: string): T => { if (!value) throw new Error(`no ${what}`); return value; };
const named = (name: string) => need([...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
/** Focus a control and press it, as Enter does. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(event); });
  await settle();
  return event;
};
const focused = () => document.activeElement as HTMLElement;
const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".item")];

beforeEach(async () => {
  localStorage.clear();
  mock.items = ["Bank", "Chat", "Docs", "Mail"].map(name => ({ id: name, kind: "login", name, site: `https://${name.toLowerCase()}.example`, username: "ava", hasTotp: name === "Mail" }));
  mock.create.mockReset(); mock.remove.mockReset(); mock.totp.mockReset();
  mock.create.mockImplementation(async (item: { kind: string; name: string }) => { const made = { id: "made", kind: item.kind, name: item.name, hasTotp: false }; mock.items = [...mock.items, made]; return made; });
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(item => item.id !== id); return { ok: true, id }; });
  mock.totp.mockResolvedValue({ code: "123456", digits: 6, period: 30, secondsRemaining: 20 });
  await act(async () => render(<App />, host));
  await settle();
});
afterEach(() => { act(() => { render(null, host); }); });

it("makes the item list one Tab stop that arrows, Home and End walk", async () => {
  expect(rows().map(row => row.tabIndex)).toEqual([0, -1, -1, -1]);
  rows()[0]?.focus();
  expect((await key("ArrowDown")).defaultPrevented).toBe(true);
  expect(focused()).toBe(rows()[1]);
  await key("End");
  expect(focused()).toBe(rows()[3]);
  expect(rows().map(row => row.tabIndex)).toEqual([-1, -1, -1, 0]);
  await key("Home");
  expect(focused()).toBe(rows()[0]);
  expect((await key("ArrowDown", { metaKey: true })).defaultPrevented).toBe(false);
  expect(focused()).toBe(rows()[0]);
});

it("opens the new item form on its first field and hands focus back when it closes", async () => {
  await press(named("New item"));
  expect(focused().closest("label")?.textContent).toContain("Site");
  await press(named("Close new item form"));
  expect(focused()).toBe(named("New item"));
});

it("moves into the import and export cards and back to More", async () => {
  for (const [row, inside, close] of [["Import…", ".bring-drop button", "Close import"], ["Save a list without passwords…", ".transfer-card", "Close"]] as const) {
    await press(named("More"));
    await press(named(row));
    expect(focused().matches(inside)).toBe(true);
    await press(named(close));
    expect(focused()).toBe(named("More"));
  }
});

it("asks once more before Escape drops a half-written item, and leaves Escape to an input method", async () => {
  await press(named("New item"));
  const name = focused() as HTMLInputElement;
  await key("Escape", { isComposing: true });
  expect(name.isConnected).toBe(true);
  await act(async () => { name.value = "Work"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await key("Escape");
  expect(name.isConnected).toBe(true);
  expect(name.value).toBe("Work");
  expect(host.textContent).toContain("Press Esc again");
  await key("Escape");
  expect(name.isConnected).toBe(false);
  expect(focused()).toBe(named("New item"));
});

it("returns to the item's row when its details close", async () => {
  await press(need(rows()[2], "row"));
  named("Copy username").focus();
  await key("Escape");
  expect(host.querySelector(".detail")).toBeNull();
  expect(focused()).toBe(rows()[2]);
});

it("keeps focus through Delete, Cancel and Confirm delete, then on the next item", async () => {
  await press(need(rows()[1], "row"));
  await press(named("Delete"));
  expect(focused()).toBe(named("Cancel"));
  await press(named("Cancel"));
  expect(focused()).toBe(named("Delete"));
  await press(named("Delete"));
  await press(named("Confirm delete"));
  expect(rows()).toHaveLength(3);
  expect(focused()).toBe(rows()[1]);
  expect(focused().textContent).toContain("Docs");
  named("Undo").focus();
  await press(named("Undo"));
  expect(rows()).toHaveLength(4);
  expect(focused().textContent).toContain("Chat");
  await press(named("Delete"));
  await press(named("Confirm delete"));
  named("Delete now").focus();
  await press(named("Delete now"));
  expect(mock.remove).toHaveBeenCalledWith("Chat");
  expect(focused().textContent).toContain("Docs");
});

it("moves from Show 2FA code to Copy code", async () => {
  await press(need(rows()[3], "row"));
  await press(named("Show 2FA code"));
  expect(focused()).toBe(named("Copy 2FA code"));
});

it("keeps the keyboard on Save item when the item could not be saved", async () => {
  // As browsers do: a button that is turned off loses the keyboard (happy-dom keeps it there).
  const watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  try {
    let fail = () => {};
    mock.create.mockImplementationOnce(() => new Promise((_, no) => { fail = () => no(new Error("fixture")); }));
    await press(named("New item"));
    const form = need(document.querySelector("form"), "form");
    for (const field of form.querySelectorAll<HTMLInputElement>("input")) await act(async () => { field.value = field.closest(".site-field") ? "mail.example" : "words"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { named("Save item").focus(); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(focused()).toBe(document.body));
    await act(async () => { fail(); });
    await vi.waitFor(() => expect(focused()).toBe(named("Save item")));
  } finally { watch.disconnect(); }
});

it("draws a long list a part at a time, and End still goes to its last item", async () => {
  act(() => { render(null, host); });
  mock.items = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, kind: "login", name: `Item ${String(i).padStart(3, "0")}`, site: `https://s${i}.example`, username: "ava", hasTotp: false }));
  await act(async () => render(<App />, host));
  await settle();
  expect(rows().length).toBeLessThan(100);
  expect(host.textContent).toContain("300");
  const last = rows().length - 1;
  rows()[last]?.focus();
  await key("ArrowDown");
  expect(focused().textContent).toContain(`Item ${String(last + 1).padStart(3, "0")}`);
  await key("End");
  expect(focused().textContent).toContain("Item 299");
  expect(rows().filter(row => row.tabIndex === 0)).toEqual([focused()]);
});

it("asks before a press drops a half-written item, on its safe answer, and goes on only when told to", async () => {
  await press(named("New item"));
  const name = focused() as HTMLInputElement;
  await act(async () => { name.value = "work.example"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(named("Close new item form"));
  expect(host.textContent).toContain("What you typed is not saved.");
  expect(focused()).toBe(named("Keep writing"));
  await key("Escape");
  expect(host.textContent).not.toContain("What you typed is not saved.");
  expect(name.value).toBe("work.example");
  expect(focused()).toBe(name);
  // Another card in its place asks the same.
  await press(named("More")); await press(named("Import…"));
  expect(name.isConnected).toBe(true);
  expect(focused()).toBe(named("Keep writing"));
  await press(named("Discard it"));
  expect(name.isConnected).toBe(false);
  expect(focused().matches(".bring-drop button")).toBe(true);
});

it("goes from the search to what it found: Down to the first item, Enter opens it", async () => {
  const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'), "search");
  const look = async (words: string) => { search.focus(); await act(async () => { search.value = words; search.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  search.focus();
  await key("Enter");
  expect(host.querySelector(".detail")).toBeNull();
  await key("ArrowDown");
  expect(focused()).toBe(rows()[0]);
  await look("mai");
  await key("Enter");
  expect(host.querySelector(".detail h3")?.textContent).toBe("Mail");
  expect(focused()).toBe(rows()[0]);
  await look("nothing like it");
  expect((await key("Enter")).defaultPrevented).toBe(false);
  expect(focused()).toBe(search);
});
