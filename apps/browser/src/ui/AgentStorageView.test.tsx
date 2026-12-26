// Reaching Agent storage and what the view shows. The page's right-click menu offers it directly below Inspect Element (never on a
// private tab or a page that is not on the web); the view lists each entry with its scope, size, age and a preview, says how much of the
// site's room is used, removes one entry, clears the site behind a confirmation, and reads again when an agent writes while it is open.
// (The toolbar menu's entry is tested in core/toolbar.test.ts.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const { data, listeners, kv, on } = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Array<(e?: unknown) => void>>();
  const kv = {
    get: vi.fn(async (key: string) => (data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : undefined)),
    set: vi.fn(async (key: string, value: unknown) => { data.set(key, JSON.parse(JSON.stringify(value))); }),
    delete: vi.fn(async (key: string) => { data.delete(key); }),
    compareExchange: vi.fn(async (key: string, expected: unknown, replacement: unknown) => {
      if (JSON.stringify(data.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) data.delete(key); else data.set(key, JSON.parse(JSON.stringify(replacement)));
      return true;
    }),
  };
  const on = vi.fn((name: string, fn: (e?: unknown) => void) => {
    listeners.set(name, [...(listeners.get(name) ?? []), fn]);
    return () => listeners.set(name, (listeners.get(name) ?? []).filter((f) => f !== fn));
  });
  return { data, listeners, kv, on };
});
// A live webview (wvId) makes the page inspectable, so the menu shows its inspector rows.
const pages = signal<unknown>({ a: { canBack: true, canForward: false, wvId: "wv_a" } });
const tabs = signal<unknown>({ activeId: "a", tabs: [] });
const quietToast = vi.fn();
vi.mock("../mini", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mini")>()),
  mini: { kv, on, app: { id: "dev.mini.browser" }, context: { workspace: "ws_1" } },
}));
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", {}, children) }));
vi.mock("./PageActions", () => ({ PageActions: () => null }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn(), useOcclusion: vi.fn() }));
vi.mock("../integrations", () => ({ isCurrentPageActionSource: vi.fn(() => true), pageActionChanged: "changed" }));
vi.mock("../pagePlaceRun", () => ({ pagePlace: vi.fn() }));
const { PageContextMenu } = await import("./PageContextMenu");
type PageMenu = import("./PageContextMenu").PageMenu;
type PageActionSource = import("../integrations").PageActionSource;
const { AgentStorageView } = await import("./AgentStorageView");

const KEY = "browser.agentStorage.https://shop.example";
const MINUTE = 60_000;
let root: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  data.clear(); listeners.clear(); vi.clearAllMocks();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); });

describe("the page's menu", () => {
  const source: PageActionSource = { tabId: "a", url: "https://shop.example/cart", private: false, wvId: "wv_a", loading: false, loadStart: 0, loadCompletion: 1, account: undefined, workspace: "ws_1", project: undefined };
  const menu: PageMenu = { tabId: "a", source, x: 0, y: 0, pageX: 1, pageY: 2, hit: {} };
  const show = async (url: string, priv: boolean, onAgentStorage: (() => void) | null = vi.fn()) => {
    tabs.value = { activeId: "a", tabs: [{ id: "a", url, title: "T", pinned: false, private: priv, agent: false, group: null, lastActive: 1 }] };
    await act(async () => render(h(PageContextMenu, { menu, onClose: vi.fn(), onAgentStorage: onAgentStorage ?? undefined }), root));
    // The inspector rows (and Agent storage under them) sit behind the menu's in-place "More…"; unfold it so the whole menu is checked.
    await act(async () => { button("More…")?.click(); });
    return [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
  };

  it("offers Agent storage directly below Inspect element, and a press opens it once", async () => {
    const open = vi.fn();
    const labels = await show("https://shop.example/cart", false, open);
    expect(labels).not.toContain("More…");
    expect(labels.at(-2)).toMatch(/^Inspect element/);
    expect(labels.at(-1)).toBe("Agent storage");
    await act(async () => { button("Agent storage")?.click(); });
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  });

  it("offers nothing on a private tab, a page that is not on the web, or when it cannot be opened", async () => {
    expect(await show("https://shop.example/cart", true)).not.toContain("Agent storage");
    expect(await show("mini://newtab", false)).not.toContain("Agent storage");
    expect(await show("https://shop.example/cart", false, null)).not.toContain("Agent storage");
  });
});

describe("the Agent storage view", () => {
  const show = async (tab: { url: string; private?: boolean } | null) => { await act(async () => render(h(AgentStorageView, { tab, onClose: vi.fn() }), root)); await flush(); };
  const saved = (now = Date.now()) => ({
    site: { cart: { value: { items: 2, coupon: "SAVE5" }, at: now - 5 * MINUTE } },
    pages: { "/cart": { note: { value: "ask before paying", at: now - 2 * 60 * MINUTE } } },
  });

  it("lists each entry with its key, scope, size, when it was saved and the start of its value, and how much room is used", async () => {
    data.set(KEY, saved());
    await show({ url: "https://shop.example/cart" });
    expect(text()).toContain("cart");
    expect(text()).toContain("note");
    expect(text()).toMatch(/whole site/i);
    expect(text()).toMatch(/this page \(\/cart\)/i);
    expect(text()).toContain("saved 5 minutes ago");
    expect(text()).toContain("saved 2 hours ago");
    expect(text()).toContain("SAVE5");
    expect(text()).toContain("ask before paying");
    expect(text()).toContain("2 entries");
    expect(text()).toContain("of 512 kB used");
    expect(document.body.querySelector("meter")).toBeTruthy();
  });

  it("searches keys, pages and values once there are a few entries, with a count, and says when nothing matches", async () => {
    const now = Date.now();
    data.set(KEY, { site: { cart: { value: "two items", at: now }, theme: { value: "dark", at: now } }, pages: { "/cart": { note: { value: "ask before paying", at: now } } } });
    await show({ url: "https://shop.example/cart" });
    const box = document.body.querySelector<HTMLInputElement>('input[aria-label="Search what agents saved for shop.example"]');
    if (!box) throw new Error("no search box");
    expect(box.type === "search" || box.getAttribute("role") === "searchbox").toBe(true);
    expect(box.getAttribute("aria-label")).toBe("Search what agents saved for shop.example");
    const type = async (v: string) => { await act(async () => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
    await type("paying");
    expect(text()).toContain("1 of 3 entries");
    expect(button("Remove note for /cart")).toBeTruthy();
    expect(button("Remove theme")).toBeUndefined();
    await type("nothing-here");
    expect(text()).toContain("Nothing saved matches");
    await type("");
    expect(button("Remove theme")).toBeTruthy();
  });

  it("removes one entry and leaves the rest", async () => {
    data.set(KEY, saved());
    await show({ url: "https://shop.example/cart" });
    await act(async () => { button("Remove cart")?.click(); });
    await flush();
    expect(data.get(KEY)).toMatchObject({ site: {}, pages: { "/cart": { note: { value: "ask before paying" } } } });
    expect(text()).not.toContain("SAVE5");
    expect(text()).toContain("ask before paying");
    expect(quietToast).toHaveBeenCalledWith("Removed");
  });

  it("asks before clearing everything, keeps it all on Keep them, and clears the site, page entries included, on Clear everything", async () => {
    data.set(KEY, saved());
    await show({ url: "https://shop.example/cart" });
    await act(async () => { button("Clear all for shop.example…")?.click(); });
    expect(text()).toContain("including those kept for single pages");
    expect(data.has(KEY)).toBe(true);
    await act(async () => { button("Keep them")?.click(); });
    expect(text()).not.toContain("including those kept for single pages");
    expect(data.has(KEY)).toBe(true);
    await act(async () => { button("Clear all for shop.example…")?.click(); });
    await act(async () => { button("Clear everything")?.click(); });
    await flush();
    expect(data.has(KEY)).toBe(false);
    expect(text()).toContain("Nothing is saved for this site yet.");
    expect(button("Clear all for shop.example…")).toBeUndefined();
  });

  it("keeps the keyboard on the next entry after one is removed, and on Close after the last or after Clear everything", async () => {
    const now = Date.now(), three = () => ({ site: { a: { value: 1, at: now }, b: { value: 2, at: now }, c: { value: 3, at: now } }, pages: {} });
    const pressed = async (name: string) => {
      const b = button(name);
      if (!b) throw new Error(`no ${name}`);
      await act(async () => { b.focus(); b.click(); });
      await flush();
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    };
    const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
    const names = () => buttons().map((b) => b.getAttribute("aria-label")).filter((n) => n?.startsWith("Remove "));
    data.set(KEY, three());
    await show({ url: "https://shop.example/cart" });
    const [first, second, third] = names();
    await pressed(second ?? "");
    expect(at()).toBe(third);
    await pressed(third ?? "");
    expect(at()).toBe(first);
    await pressed(first ?? "");
    expect(names()).toEqual([]);
    expect(document.activeElement).toBe(buttons().find((b) => b.textContent === "Close"));
    render(null, root);
    data.set(KEY, three());
    await show({ url: "https://shop.example/cart" });
    await pressed("Clear all for shop.example…");
    await pressed("Clear everything");
    expect(document.activeElement).toBe(buttons().find((b) => b.textContent === "Close"));
  });

  it("says plainly that nothing is saved, with no clear button", async () => {
    await show({ url: "https://shop.example/cart" });
    expect(text()).toContain("Nothing is saved for this site yet.");
    expect(button("Clear all for shop.example…")).toBeUndefined();
    expect(document.body.querySelector("meter")).toBeNull();
  });

  it("on a private tab, or a page that is not on the web, says so in words and never reads storage", async () => {
    data.set(KEY, saved());
    await show({ url: "https://shop.example/cart", private: true });
    expect(text()).toContain("Private tabs keep nothing in agent storage");
    expect(text()).not.toContain("SAVE5");
    await show({ url: "mini://newtab" });
    expect(text()).toContain("Agent storage belongs to a web site.");
    await show(null);
    expect(text()).toContain("Agent storage belongs to a web site.");
    expect(kv.get).not.toHaveBeenCalled();
  });

  it("reads again when an agent writes while it is open, and ignores another site's writes", async () => {
    data.set(KEY, saved());
    await show({ url: "https://shop.example/cart" });
    data.set(KEY, { site: { fresh: { value: "just now", at: Date.now() } }, pages: {} });
    kv.get.mockClear();
    await act(async () => { for (const f of listeners.get("storage.changed") ?? []) f({ appId: "dev.mini.browser", workspace: "ws_1", key: "browser.agentStorage.https://other.example" }); });
    expect(kv.get).not.toHaveBeenCalled();
    await act(async () => { for (const f of listeners.get("storage.changed") ?? []) f({ appId: "dev.mini.browser", workspace: "ws_1", key: KEY }); });
    await flush();
    expect(text()).toContain("fresh");
    expect(text()).toContain("1 entry");
    expect(text()).not.toContain("SAVE5");
  });

  it("never shows one site's entries under another site's name, even when the tab moves on while a removal is still being written", async () => {
    const A = "browser.agentStorage.https://a.example";
    data.set(A, { site: { secretA: { value: "A-ONLY", at: Date.now() }, other: { value: "x", at: Date.now() } }, pages: {} });
    await show({ url: "https://a.example/" });
    expect(text()).toContain("A-ONLY");
    // Hold the write open, as a slow host would, then press Remove on site A.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    const write = kv.compareExchange.getMockImplementation();
    if (!write) throw new Error("the host's compareExchange stand-in is missing");
    kv.compareExchange.mockImplementationOnce(async (...args: [string, unknown, unknown]) => { await held; return write(...args); });
    await act(async () => { button("Remove other")?.click(); });
    // The tab moves to site B before the write ends. Site B has nothing saved.
    await show({ url: "https://b.example/" });
    expect(text()).toContain("Notes agents saved for b.example");
    expect(text()).toContain("Nothing is saved for this site yet.");
    expect(text()).not.toContain("A-ONLY");
    release();
    await flush();
    await flush();
    expect(text()).toContain("Notes agents saved for b.example");
    expect(text()).toContain("Nothing is saved for this site yet.");
    expect(text()).not.toContain("A-ONLY");
    expect(text()).not.toContain("secretA");
    expect(button("Clear all for b.example…")).toBeUndefined();
    // The write itself still happened for site A.
    expect(data.get(A)).toMatchObject({ site: { secretA: { value: "A-ONLY" } } });
    expect((data.get(A) as { site: Record<string, unknown> }).site).not.toHaveProperty("other");
  });

  it("draws 'saved … ago' again every minute while it stays open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      data.set(KEY, saved(Date.now()));
      await show({ url: "https://shop.example/cart" });
      expect(text()).toContain("saved 5 minutes ago");
      await act(async () => { vi.advanceTimersByTime(MINUTE); });
      expect(text()).toContain("saved 6 minutes ago");
      expect(text()).not.toContain("saved 5 minutes ago");
    } finally {
      vi.useRealTimers();
    }
  });
});
