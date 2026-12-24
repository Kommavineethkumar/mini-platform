// @vitest-environment happy-dom
// The palette's calculator (P3), quicklinks (P5), cross-app results (P6) and combobox semantics (Z1), and the
// launcher's combobox (Z1).
import { formatShortcut } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterWord } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen } from "../state/store";
import { clipboardHistory } from "../state/desktopBridge";
import { SAID_AFTER_MS } from "../pages/common/said";
import { Palette, optionId } from "./Palette";
import { Launcher, launcherOptionId } from "./Launcher";
import { must } from "../testSupport";

const ACTIONS = [
  { id: "browser.tabs.list.v1", appId: "dev.mini.browser", appName: "Browser", title: "List tabs", sideEffect: "none", input: { type: "object", properties: {} } },
  { id: "agent.conversations.list.v1", appId: "dev.mini.agent", appName: "Agent", title: "List chats", sideEffect: "none", input: { type: "object", properties: {} } },
];
const invoke = vi.fn(async (r: { action: string }) => ({
  status: "ok", invocation: "i",
  output: r.action === "browser.tabs.list.v1" ? { tabs: [{ id: "t1", title: "Mini roadmap", url: "https://mini.dev/roadmap" }] } : { conversations: [{ id: "c1", title: "Mini launch plan" }] },
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => ACTIONS,
      coreSettings: async () => ({ palette: { quicklinks: [{ title: "Docs", url: "https://docs.example.com/?q={query}" }, { title: "Status", url: "https://status.example.com" }] } }),
      invoke: (r: { action: string }) => invoke(r),
      iconUrl: () => "",
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) {
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const key = (k: string, o: KeyboardEventInit = {}) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("palette", () => {
  beforeEach(async () => { paletteOpen.value = true; act(() => render(h(Palette, {}), root)); await flush(); });

  it("is a WAI-ARIA combobox over a listbox with a polite result count", async () => {
    await type("settings");
    const f = field();
    expect(f.getAttribute("aria-controls")).toBe("pal-list");
    expect(f.getAttribute("aria-autocomplete")).toBe("list");
    expect(f.getAttribute("aria-haspopup")).toBe("listbox");
    expect(root.querySelector("#pal-list")?.getAttribute("role")).toBe("listbox");
    expect(f.getAttribute("aria-expanded")).toBe("true");
    const opts = options();
    expect(opts.length).toBeGreaterThan(0);
    expect(f.getAttribute("aria-activedescendant")).toBe(opts[0]!.id);
    expect(opts[0]!.getAttribute("aria-selected")).toBe("true");
    expect(opts[0]!.getAttribute("aria-posinset")).toBe("1");
    key("ArrowDown");
    expect(f.getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    const live = root.querySelector('[aria-live="polite"]')!;
    await flush(SAID_AFTER_MS + 60); // said once the list stops changing
    expect(live.textContent).toMatch(/^\d+ results?$/);
  });

  it("shows a calculation first and copies it on Return", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await type("(1420 * 1.18) / 3");
    const first = options()[0]!;
    expect(first.id).toBe(optionId("calc"));
    expect(first.textContent).toContain("558.5333333");
    await flush(SAID_AFTER_MS + 60);
    expect(root.querySelector('[aria-live="polite"]')!.textContent).toContain("558.5333333.");
    expect(root.querySelector(".pal-foot-main")!.textContent).toBe(`Copy ${formatShortcut("Enter")}`);
    key("Enter");
    await flush();
    expect(writeText).toHaveBeenCalledWith("558.5333333");
    expect(paletteOpen.value).toBe(false);
  });

  it("converts units", async () => {
    await type("10 kg to lb");
    expect(options()[0]!.textContent).toContain("22.04622622 lb");
  });

  it("opens quicklinks with the query filled in, and asks for a query first when there is none", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    await type("docs");
    expect(options()[0]!.textContent).toContain("Type what to search for");
    key("Enter");
    expect(field().value).toBe("Docs ");
    await type("docs mini sdk");
    expect(options()[0]!.textContent).toContain("Docs: mini sdk");
    key("Enter");
    expect(open).toHaveBeenCalledWith("https://docs.example.com/?q=mini%20sdk", "_blank", "noopener,noreferrer");
  });

  it("lists open tabs and agent chats from installed apps after a pause", async () => {
    await type("mini");
    expect(invoke).not.toHaveBeenCalled();
    await flush(250);
    expect(invoke).toHaveBeenCalledWith({ action: "browser.tabs.list.v1", input: {} });
    const groups = [...root.querySelectorAll('[role="listbox"] [role="group"]')].map((g) => g.getAttribute("aria-label"));
    expect(groups).toContain("Open tabs");
    expect(groups).toContain("Agent chats");
    expect(root.textContent).toContain("Mini roadmap");
    expect(root.textContent).toContain("Mini launch plan");
  });

  it("finds and copies symbols by their aliases", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await type(":smile");
    const smile = options().find((o) => o.textContent?.includes("😄Smile"));
    expect(smile).toBeDefined();
    act(() => smile!.click());
    await flush();
    expect(writeText).toHaveBeenCalledWith("😄");
  });

  it("creates a snippet and expands the clipboard placeholder from the clipboard history Mini holds (never reading the system clipboard)", async () => {
    const writeText = vi.fn(async () => {});
    const readText = vi.fn(async () => "not this");
    vi.stubGlobal("navigator", { ...navigator, clipboard: { readText, writeText } });
    clipboardHistory.value = [{ id: "c1", text: "older", copiedAt: 1, preview: "older", byteLen: 5 }, { id: "c2", text: "world", copiedAt: 2, preview: "world", byteLen: 5 }];
    const chip = [...root.querySelectorAll("button")].find((b) => b.textContent === "Snippets")!;
    act(() => chip.click());
    act(() => [...root.querySelectorAll("button")].find((b) => b.textContent === "New snippet")!.click());
    const name = root.querySelector<HTMLInputElement>('[aria-label="Snippet name"]')!;
    const text = root.querySelector<HTMLTextAreaElement>('[aria-label="Snippet text"]')!;
    await act(async () => {
      name.value = "Greeting"; name.dispatchEvent(new Event("input", { bubbles: true }));
      text.value = "Hello {clipboard}"; text.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => { root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await type("Greeting");
    act(() => options().find((o) => o.textContent?.includes("Greeting"))!.click());
    await flush();
    expect(writeText).toHaveBeenCalledWith("Hello world");
    expect(readText).not.toHaveBeenCalled();
    clipboardHistory.value = [];
    localStorage.removeItem("mini.palette.snippets.v1");
  });

  it("does not search other apps for one character", async () => {
    await type("m");
    await flush(250);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("launcher", () => {
  it("is a combobox that names the app Return opens", async () => {
    apps.value = [
      { id: "dev.mini.notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } },
      { id: "dev.mini.terminal", enabled: true, scope: { kind: "local" }, manifest: { name: "Terminal", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Terminal", slots: ["pane"] }] } },
    ] as never;
    act(() => render(h(Launcher, {}), root));
    const f = field();
    expect(f.getAttribute("aria-controls")).toBe("lc-body");
    expect(root.querySelector("#lc-body")).not.toBeNull();
    expect(f.getAttribute("aria-expanded")).toBe("true");
    expect(f.hasAttribute("aria-activedescendant")).toBe(false);
    await type("term");
    // Focus stays in the field: Return's target is marked on the row and spoken by the live line, not pointed at.
    expect(f.hasAttribute("aria-activedescendant")).toBe(false);
    expect(root.querySelector(`#${CSS.escape(launcherOptionId("dev.mini.terminal"))}`)).not.toBeNull();
    expect(root.querySelector('.lc-row[data-default]')?.getAttribute("data-app")).toBe("dev.mini.terminal");
    expect(must(root.querySelector('[aria-live="polite"]'), "live region").textContent).toBe(`1 app matches. ${enterWord()} opens Terminal.`);
  });
});
