// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Empty, readerTitle } from "../src/App";
import { Appearance, Bar, Menu, type BarProps } from "../src/Chrome";
import { DEFAULT_PREFS } from "../src/core";
import { ariaKeys, type CommandId } from "../src/keys";
import { stepPage } from "../src/view/layout";

const host = document.createElement("div");
document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
afterEach(() => { render(null, host); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

const mount = async () => { await act(async () => { render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host); }); };

describe("Reader chrome in and out of Mini's shell", () => {
  it("titles the open document with the app name and position as the subtitle", () => {
    expect(readerTitle(false, "", 1, 1)).toEqual(["Reader", undefined]);
    expect(readerTitle(true, "Attention", 3, 12)).toEqual(["Attention", "Reader · Page 3 of 12"]);
  });

  it("standalone keeps the Reader banner on the open screen", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Reader");
  });

  it("opens only the current workspace path and does not open while composing", async () => {
    const onOpen = vi.fn();
    await act(() => render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={onOpen} />, host));
    const input = host.querySelector<HTMLInputElement>('[aria-label="Workspace PDF path"]');
    const form = input?.form;
    if (!input || !form) throw new Error("Missing Reader path form");
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
    await act(() => type("previous.pdf"));
    await act(() => { type(" "); submit(); });
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => {
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type("partial.pdf");
      submit();
    });
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => {
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
      type("  current.pdf  ");
      submit();
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("current.pdf");
  });

  it("hosted drops the duplicate name but keeps the open controls and a heading", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    const h1 = host.querySelector("h1")!;
    expect(h1.textContent).toBe("Open a PDF");
    expect(h1.classList.contains("sr")).toBe(true);
    expect(host.querySelector('[aria-label="Workspace PDF path"]')).toBeTruthy();
    expect(host.textContent).toContain("Open a PDF…");
  });

  it("starts calm: one sentence, one primary, and the path and shortcuts folded under More options", async () => {
    await act(async () => { render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={vi.fn()} onShortcuts={vi.fn()} />, host); });
    expect(host.querySelector(".mini-empty .es")?.textContent).toBe("Read, search and cite your PDFs.");
    const fold = host.querySelector<HTMLDetailsElement>("details.more-opts");
    expect(fold?.open).toBe(false);
    expect(fold?.querySelector("summary")?.textContent).toBe("More options");
    expect(fold?.querySelector('[aria-label="Workspace PDF path"]')?.getAttribute("placeholder")).toBe("A PDF in your folder, like notes/a.pdf");
    expect(fold?.querySelector(".shortcuts-open")).toBeTruthy();
    expect(host.querySelector(".mini-empty .ea")?.querySelectorAll("button, input")).toHaveLength(1);
  });

  it("opens More options itself for a path or a notice", async () => {
    await act(async () => { render(<Empty recent={[]} notice="" initialPath="notes/a.pdf" onPick={vi.fn()} onOpen={vi.fn()} />, host); });
    expect(host.querySelector<HTMLDetailsElement>("details.more-opts")?.open).toBe(true);
    render(null, host);
    await act(async () => { render(<Empty recent={[]} notice="Couldn't open notes/a.pdf." onPick={vi.fn()} onOpen={vi.fn()} />, host); });
    expect(host.querySelector<HTMLDetailsElement>("details.more-opts")?.open).toBe(true);
  });

  it("shows a recent PDF's place once, with its path as the tooltip", async () => {
    const doc = { path: "papers/ring.pdf", title: "Ring buffers", page: 3, pages: 12, progress: 0.25, updatedAt: 1 };
    await act(async () => { render(<Empty recent={[doc]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host); });
    const row = host.querySelector<HTMLButtonElement>(".recent button");
    expect(row?.getAttribute("title")).toBe("papers/ring.pdf");
    expect(row?.querySelector(".rm")?.textContent).toBe("Page 3 of 12 · 1 Jan 1970");
    expect(row?.textContent).not.toContain("%");
    expect(row?.textContent).not.toContain("papers/");
  });
});

const noop = vi.fn();
const barProps = (over: Partial<BarProps> = {}): BarProps => {
  const page = over.page ?? 2, pages = over.pages ?? 5;
  return {
    hidden: false, page, pages, view: "page", prefs: DEFAULT_PREFS, sidebar: false, findOpen: false,
    appearanceOpen: false, moreOpen: false, zoomOpen: false, shownZoom: 1, canReflow: true, onPage: noop, onSidebar: noop,
    onFind: noop, onAppearance: noop, onMore: noop, onZoomMenu: noop, onView: noop, onSizeStep: noop,
    onChange: noop, pageInput: { current: null },
    stepTo: (d) => stepPage(page, d, pages, DEFAULT_PREFS.scroll, DEFAULT_PREFS.spread), ...over,
  };
};
const mountBar = async (over?: Partial<BarProps>) => { await act(async () => { render(<Bar {...barProps(over)} />, host); }); };
type AppearanceProps = Parameters<typeof Appearance>[0];
const mountAppearance = async (over: Partial<AppearanceProps> = {}) => {
  await act(async () => { render(<Appearance prefs={DEFAULT_PREFS} view="page" spreadsAllowed onChange={vi.fn()} onRotate={vi.fn()} onClose={vi.fn()} {...over} />, host); });
};
/** The element, or a test failure naming what was missing. */
const must = <T,>(el: T | null | undefined, what: string): T => { if (el == null) throw new Error(`no ${what}`); return el; };
const radio = (text: string) => must([...host.querySelectorAll<HTMLButtonElement>('.appearance [role="radio"]')].find((b) => b.textContent === text), `"${text}" radio`);
const toggle = (label: string) => must(host.querySelector<HTMLButtonElement>(`.appearance [role="switch"][aria-label="${label}"]`), `${label} switch`);
const tool = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); };

// The tooltips read the platform from `navigator`, so each run stands in for an Apple or a non-Apple browser.
const APPLE = { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)", maxTouchPoints: 0 };
const WINDOWS = { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 };
const onPlatform = (nav: object) => vi.stubGlobal("navigator", { ...nav, userAgentData: undefined });

describe("the bar offers what this PDF can do", () => {
  const has = (label: string) => !!host.querySelector(`[role="toolbar"] [aria-label="${label}"]`);
  it("leaves out the page buttons with one page, and the reading view for a scan", async () => {
    await mountBar();
    expect(["Previous page", "Next page", "Reading view"].map(has)).toEqual([true, true, true]);
    await mountBar({ page: 1, pages: 1 });
    expect(["Previous page", "Next page", "Page, of 1"].map(has)).toEqual([false, false, true]);
    await mountBar({ canReflow: false });
    expect(has("Reading view")).toBe(false);
    // Turned into a scan while reading: the way back to the pages stays.
    await mountBar({ canReflow: false, view: "reflow" });
    expect(has("Reading view")).toBe(true);
  });
});

describe("toolbar shortcut hints come from the key table", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  // Changed by 17c-i: Find in PDF's chord was "(Control+F)" on every platform; it is now written as the platform does.
  const findTitle = { apple: "Find in PDF (⌘F)", other: "Find in PDF (Ctrl+F)" };
  const cases: [string, CommandId, string][] = [
    ["Contents and search results", "toggleSidebar", "Contents and search results (S)"],
    ["Previous page", "prev", "Previous page (P)"],
    ["Next page", "next", "Next page (N)"],
    ["Smaller zoom", "sizeDown", "Smaller zoom (-)"],
    ["Larger zoom", "sizeUp", "Larger zoom (+)"],
    ["Reading view", "toggleView", "Reading view (R)"],
  ];

  for (const [name, nav, find] of [["an Apple", APPLE, findTitle.apple], ["a non-Apple", WINDOWS, findTitle.other]] as const) {
    it(`sets aria-keyshortcuts to ariaKeys(command) and writes the tooltip's key as ${name} platform does`, async () => {
      onPlatform(nav);
      await mountBar();
      for (const [label, id, title] of [...cases, ["Find in PDF", "find", find] as [string, CommandId, string]]) {
        expect(tool(label).getAttribute("aria-keyshortcuts"), label).toBe(ariaKeys(id));
        expect(tool(label).title, label).toBe(title);
      }
      expect(tool("Find in PDF").getAttribute("aria-keyshortcuts")).toBe("Control+F Meta+F /");
    });
  }

  it("leaves tools without a shortcut without the attribute", async () => {
    await mountBar();
    expect(tool("More").hasAttribute("aria-keyshortcuts")).toBe(false);
    // Appearance opens a popover; T still cycles the colours, and the shortcuts sheet lists it.
    expect(tool("Appearance").hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("the bar has no View or HDR button: their settings live in the Appearance popover", async () => {
    await mountBar();
    expect(tool("View")).toBeNull();
    expect(tool("HDR contrast")).toBeNull();
    expect(tool("Extra contrast")).toBeNull();
  });

  it("gives the Appearance popover's Rotate right the same attribute", async () => {
    await mountAppearance();
    expect(tool("Rotate right").getAttribute("aria-keyshortcuts")).toBe(ariaKeys("rotateRight"));
    expect(ariaKeys("toggleHand")).toBe("Shift+H");
  });
});

describe("zoom menu and the Appearance popover's page settings", () => {
  const item = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((b) => b.textContent === text)!;
  const zoomTool = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Zoom "]')!;

  it("shows the current page's scale as a percent and opens the menu from it", async () => {
    const onZoomMenu = vi.fn();
    await mountBar({ shownZoom: 1.234, onZoomMenu });
    expect(zoomTool().textContent).toBe("123%");
    await click(zoomTool());
    expect(onZoomMenu).toHaveBeenCalledTimes(1);
  });

  it("choosing Fit page calls onChange({ fit: \"page\", zoom: 1 })", async () => {
    const onChange = vi.fn();
    await mountBar({ zoomOpen: true, onChange });
    await click(item("Fit page"));
    expect(onChange).toHaveBeenCalledWith({ fit: "page", zoom: 1 });
  });

  it("choosing 200% calls onChange with fit: \"actual\", zoom: 2", async () => {
    const onChange = vi.fn();
    await mountBar({ zoomOpen: true, onChange });
    await click(item("Other sizes…"));
    await click(item("200%"));
    expect(onChange).toHaveBeenCalledWith({ fit: "actual", zoom: 2 });
  });

  it("offers the fits, then the brief's percent list behind Other sizes…, in order", async () => {
    await mountBar({ zoomOpen: true });
    const texts = () => [...host.querySelectorAll('[role="menu"] button')].map((b) => b.textContent);
    expect(texts()).toEqual(["Fit width", "Fit page", "Actual size", "Other sizes…"]);
    expect(item("Other sizes…").getAttribute("aria-expanded")).toBe("false");
    await click(item("Other sizes…"));
    expect(texts()).toEqual(["Fit width", "Fit page", "Actual size", "50%", "75%", "100%", "125%", "150%", "200%", "300%", "400%"]);
    expect(document.activeElement).toBe(item("50%"));
  });

  it("opens with the sizes shown when a fixed size is in use", async () => {
    await mountBar({ zoomOpen: true, prefs: { ...DEFAULT_PREFS, fit: "actual", zoom: 1.5 } });
    expect(item("Other sizes…")).toBeUndefined();
    expect(item("150%")).toBeTruthy();
  });

  it("draws no zoom control in the reading view, and no zoom menu", async () => {
    await mountBar({ view: "reflow", zoomOpen: true });
    expect(zoomTool()).toBeNull();
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("Rotate right calls onRotate(1) and Rotate left onRotate(-1), and the popover stays", async () => {
    const onRotate = vi.fn();
    await mountAppearance({ onRotate });
    await click(tool("Rotate right"));
    expect(onRotate).toHaveBeenLastCalledWith(1);
    await click(tool("Rotate left"));
    expect(onRotate).toHaveBeenLastCalledWith(-1);
    expect(host.querySelector(".appearance")).toBeTruthy();
  });

  it("shows scroll, side by side and rotation in the page view, and text size and spacing in the reading view", async () => {
    await mountAppearance();
    const groups = () => [...host.querySelectorAll('.appearance [role="radiogroup"]')].map((g) => g.getAttribute("aria-label"));
    expect(groups()).toEqual(["Reading mode", "Scroll", "Side by side", "Show as"]);
    expect(tool("Smaller text")).toBeNull();
    await mountAppearance({ view: "reflow" });
    expect(groups()).toEqual(["Reading mode", "Line spacing", "Show as"]);
    expect(tool("Rotate right")).toBeNull();
  });

  it("a scroll or side-by-side pick saves the pref", async () => {
    const onChange = vi.fn();
    await mountAppearance({ onChange });
    await click(radio("Horizontal"));
    expect(onChange).toHaveBeenLastCalledWith({ scroll: "horizontal" });
    await click(radio("Cover first"));
    expect(onChange).toHaveBeenLastCalledWith({ spread: "cover" });
  });

  it("keeps Extra contrast, Hand tool and Show as behind More options, open from the start when one is on", async () => {
    await mountAppearance();
    const fold = () => must(host.querySelector<HTMLDetailsElement>(".appearance details.more-opts"), "More options fold");
    expect(fold().open).toBe(false);
    expect(fold().querySelector("summary")?.textContent).toBe("More options");
    for (const label of ["Extra contrast", "Hand tool"]) expect(fold().querySelector(`[role="switch"][aria-label="${label}"]`), label).toBeTruthy();
    expect(fold().querySelector('[role="radiogroup"][aria-label="Show as"]')).toBeTruthy();
    // The fold reads the prefs when the popover opens, so each case is a fresh popover.
    render(null, host);
    await mountAppearance({ prefs: { ...DEFAULT_PREFS, hdr: true } });
    expect(fold().open).toBe(true);
    render(null, host);
    await mountAppearance({ prefs: { ...DEFAULT_PREFS, tool: "hand" } });
    expect(fold().open).toBe(true);
  });

  it("the Hand tool switch flips the tool and Extra contrast flips hdr", async () => {
    const onChange = vi.fn();
    await mountAppearance({ onChange });
    await click(toggle("Hand tool"));
    expect(onChange).toHaveBeenLastCalledWith({ tool: "hand" });
    await click(toggle("Extra contrast"));
    expect(onChange).toHaveBeenLastCalledWith({ hdr: true });
  });
});

describe("arrow keys in the bar's menus", () => {
  const focused = () => document.activeElement?.textContent ?? "";
  const press = async (k: string) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(e); });
    return e;
  };
  const walk = async (k: string, n: number) => { const seen: string[] = []; for (let i = 0; i < n; i++) { await press(k); seen.push(focused()); } return seen; };
  const SIZED = ["Fit page", "Actual size", "50%", "75%", "100%", "125%", "150%", "200%", "300%", "400%", "Fit width"];

  it("Arrow Down runs through the zoom menu in document order, across the separator, and wraps", async () => {
    await mountBar({ zoomOpen: true, prefs: { ...DEFAULT_PREFS, fit: "actual", zoom: 1.5 } });
    expect(focused()).toBe("Fit width");
    expect(await walk("ArrowDown", 11)).toEqual(SIZED);
  });

  it("Arrow Up from the first item wraps to the last; Home and End go to the ends", async () => {
    await mountBar({ zoomOpen: true });
    expect(await walk("ArrowUp", 2)).toEqual(["Other sizes…", "Actual size"]);
    await press("Home");
    expect(focused()).toBe("Fit width");
    await press("End");
    expect(focused()).toBe("Other sizes…");
  });

  it("moves through the zoom menu from its checked item", async () => {
    await mountBar({ zoomOpen: true });
    expect(focused()).toBe("Fit width");
    await press("End");
    expect(focused()).toBe("Other sizes…");
    await press("ArrowDown");
    expect(focused()).toBe("Fit width");
  });

  it("opens the zoom menu on its checked item when that is not the first", async () => {
    await mountBar({ zoomOpen: true, prefs: { ...DEFAULT_PREFS, fit: "page", zoom: 1 } });
    expect(focused()).toBe("Fit page");
  });

  it("skips disabled and aria-disabled items, and opens on the first enabled one", async () => {
    await act(async () => {
      render(
        <Menu name="probe" label="Probe" opener='button[aria-label="More"]'>
          <button type="button" role="menuitem" disabled>Gone</button>
          <button type="button" role="menuitem">A</button>
          <button type="button" role="menuitem" aria-disabled="true">Muted</button>
          <hr />
          <button type="button" role="menuitem">B</button>
          <button type="button" role="menuitem" disabled>Last off</button>
        </Menu>, host);
    });
    expect(focused()).toBe("A");
    expect(await walk("ArrowDown", 2)).toEqual(["B", "A"]);
    expect(await walk("ArrowUp", 1)).toEqual(["B"]);
    await press("Home");
    expect(focused()).toBe("A");
    await press("End");
    expect(focused()).toBe("B");
  });

  it("a key the menu handles is default-prevented and never reaches the window's key handler", async () => {
    await mountBar({ zoomOpen: true });
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    try {
      for (const k of ["ArrowDown", "ArrowUp", "Home", "End"]) expect((await press(k)).defaultPrevented, k).toBe(true);
      expect(seen).not.toHaveBeenCalled();
    } finally { window.removeEventListener("keydown", seen); }
  });

  it("a key the menu does not handle reaches the window untouched", async () => {
    await mountBar({ zoomOpen: true });
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    try {
      for (const k of ["n", "Escape", "ArrowRight"]) expect((await press(k)).defaultPrevented, k).toBe(false);
      expect(seen.mock.calls.map(([e]) => (e as KeyboardEvent).key)).toEqual(["n", "Escape", "ArrowRight"]);
      expect(focused()).toBe("Fit width");
    } finally { window.removeEventListener("keydown", seen); }
  });

  // A Bar whose menus open and close as App's do, so a pick that closes one unmounts it; the More menu stands in for App's.
  function Live({ onChange }: { onChange?: () => void }) {
    const [open, setOpen] = useState("");
    const toggle = (name: string) => () => setOpen((o) => (o === name ? "" : name));
    return (
      <>
        <Bar {...barProps({ zoomOpen: open === "zoom", onZoomMenu: toggle("zoom"), moreOpen: open === "more", onMore: toggle("more"), onChange })} />
        {open === "more" && (
          <Menu name="more" label="More" opener='button[aria-label="More"]'>
            <button type="button" role="menuitem" onClick={() => setOpen("")}>Open file…</button>
          </Menu>
        )}
      </>
    );
  }
  const zoomTool = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Zoom "]')!;
  // A webview where a click does not focus the button: focus stays on what had it before, here `<body>` or a text input.
  const pickFrom = async (opener: HTMLButtonElement, pick: string, before: HTMLElement | null) => {
    (document.activeElement as HTMLElement | null)?.blur();
    before?.focus();
    await click(opener);
    const item = [...host.querySelectorAll<HTMLButtonElement>('[role="menu"] [role^="menuitem"]')].find((b) => b.textContent === pick)!;
    item.focus();
    await click(item);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  };

  for (const [name, pick, opener] of [["zoom", "Fit page", () => zoomTool()], ["More", "Open file…", () => tool("More")]] as const) {
    it(`a pick returns focus to the ${name} button though focus was on <body> when it opened`, async () => {
      await act(async () => { render(<Live />, host); });
      await pickFrom(opener(), pick, null);
      expect(document.activeElement).toBe(opener());
    });

    it(`a pick returns focus to the ${name} button though focus was in a text input when it opened`, async () => {
      const input = document.createElement("input");
      document.body.append(input);
      try {
        await act(async () => { render(<Live />, host); });
        await pickFrom(opener(), pick, input);
        expect(document.activeElement).toBe(opener());
      } finally { input.remove(); }
    });
  }

  it("the zoom button is found by its prefix whatever percent it shows", async () => {
    for (const shownZoom of [1.234, 4, null]) {
      await mountBar({ shownZoom });
      expect(host.querySelectorAll('[role="toolbar"] button[aria-label^="Zoom "]').length).toBe(1);
    }
  });

  it("a More menu mounted after another menu finds and focuses its own items", async () => {
    await act(async () => {
      render(<><Bar {...barProps({ zoomOpen: true })} /><Menu name="more" label="More" opener='button[aria-label="More"]'><button type="button" role="menuitem">Open file…</button></Menu></>, host);
    });
    expect(focused()).toBe("Open file…");
  });

  it("a pick that closes the menu returns focus to the button that opened it", async () => {
    await act(async () => { render(<Live />, host); });
    zoomTool().focus();
    await click(zoomTool());
    expect(focused()).toBe("Fit width");
    await press("ArrowDown");
    await click(document.activeElement as HTMLButtonElement);
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(zoomTool());
  });

  it("a menu closed while focus is elsewhere leaves focus where it is", async () => {
    await act(async () => { render(<Live />, host); });
    zoomTool().focus();
    await click(zoomTool());
    const find = tool("Find in PDF");
    find.focus();
    await click(zoomTool());
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(find);
  });
});

describe("Side by side in a window too narrow for it", () => {
  // The Appearance popover's Side by side row, after Scroll.
  const group = () => host.querySelector<HTMLElement>('.appearance [role="radiogroup"][aria-label="Side by side"]')!;
  const spreadItems = () => [...group().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const hint = () => [...host.querySelectorAll(".appearance .hint")].map((e) => e.textContent);
  const narrow = (over: Partial<AppearanceProps> = {}) => mountAppearance({ prefs: { ...DEFAULT_PREFS, spread: "two" }, spreadsAllowed: false, ...over });

  it("offers the choices when the window is wide enough", async () => {
    await mountAppearance({ prefs: { ...DEFAULT_PREFS, spread: "two" } });
    expect(spreadItems().map((b) => b.disabled)).toEqual([false, false, false]);
    expect(hint()).not.toContain("Needs a wider window");
  });

  it("disables the three choices, keeps the mark on the saved one and says why", async () => {
    await narrow();
    expect(spreadItems().map((b) => b.textContent)).toEqual(["Off", "Two pages", "Cover first"]);
    expect(spreadItems().map((b) => b.disabled)).toEqual([true, true, true]);
    expect(spreadItems().map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(spreadItems()[1].classList.contains("on")).toBe(true);
    expect(hint()).toContain("Needs a wider window");
  });

  it("a click on an unavailable choice saves nothing and keeps the popover open", async () => {
    const onChange = vi.fn(), onClose = vi.fn();
    await narrow({ onChange, onClose });
    for (const b of spreadItems()) await click(b);
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector(".appearance")).toBeTruthy();
  });
});
it.each(["composing", "IME key code", "held"] as const)("leaves the Reader page field focused during %s Enter", async mode => {
  const onPage = vi.fn();
  await mountBar({ onPage, pages: 40 });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Page, of 40"]')!;
  const enter = (options: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
  await act(() => {
    input.focus();
    input.value = "17";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    const event = enter(mode === "composing" ? { isComposing: true } : mode === "held" ? { repeat: true } : {});
    if (mode === "IME key code") Object.defineProperty(event, "keyCode", { value: 229 });
    input.dispatchEvent(event);
  });
  expect(onPage).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("17");
  await act(() => {
    input.value = "23";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(enter());
  });
  expect(onPage).toHaveBeenCalledExactlyOnceWith(23);
  expect(document.activeElement).not.toBe(input);
});

it.each([["١٧", false], ["۱۷", false], ["１７", true], ["१७", false]] as const)(
  "opens a page entered with localized digits (%s)", async (digits, composed) => {
    const onPage = vi.fn();
    await mountBar({ onPage, pages: 40 });
    const input = host.querySelector('input[aria-label="Page, of 40"]') as HTMLInputElement;
    await act(() => {
      input.focus();
      if (composed) input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input.value = digits;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (composed) input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onPage).toHaveBeenCalledExactlyOnceWith(17);
  },
);

it.each(["-3", "7.5", "٣–٥"])("does not reinterpret %s as a different page", async pasted => {
  const onPage = vi.fn();
  await mountBar({ onPage, pages: 40 });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Page, of 40"]');
  if (!input) throw new Error("missing Reader page field");
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const inputText = async (text: string) => act(() => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  input.focus();
  await inputText(pasted);
  await act(() => { enter(); });
  expect(onPage).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-invalid")).toBe("true");

  await inputText(" １７ ");
  await act(() => { enter(); });
  expect(onPage).toHaveBeenCalledExactlyOnceWith(17);
  expect(input.getAttribute("aria-invalid")).not.toBe("true");
});

it("shows the number printed on the page, and goes to one that is typed", async () => {
  const onPage = vi.fn(), labels = ["i", "ii", "iii", "iv", ...Array.from({ length: 36 }, (_, i) => String(i + 1))];
  await mountBar({ onPage, pages: 40, page: 4, labels });
  const input = must(host.querySelector<HTMLInputElement>(".pageno input"), "page field");
  expect(input.value).toBe("iv");
  expect(input.getAttribute("aria-label")).toBe("Page, 4 of 40");
  expect(host.querySelector(".pageno .of")?.textContent).toBe("(4 of 40)");
  const go = async (text: string) => act(async () => {
    input.focus();
    input.value = text; input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await go("III"); expect(onPage).toHaveBeenLastCalledWith(3);
  // Page 10 is the one with 10 printed on it, the 14th; 39 is printed on none, so it is counted.
  await go("10"); expect(onPage).toHaveBeenLastCalledWith(14);
  await go("39"); expect(onPage).toHaveBeenLastCalledWith(39);
  await go("xx"); expect(onPage).toHaveBeenCalledTimes(3);
  expect(host.querySelector('.pageno [role="alert"]')?.textContent).toBe("Type a page number from i to 36.");
});

it("says what the page field takes when it is given something else, until it is typed in again", async () => {
  // Numbers that only count the pages say nothing more: the field stays as it is.
  await mountBar({ pages: 40, page: 2, labels: Array.from({ length: 40 }, (_, i) => String(i + 1)) });
  const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Page, of 40"]'), "page field");
  expect(host.querySelector(".pageno .of")?.textContent).toBe("/ 40");
  const type = (text: string) => act(async () => { input.focus(); input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("iv");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const said = must(host.querySelector('.pageno [role="alert"]'), "message");
  expect(said.textContent).toBe("Type a page number from 1 to 40.");
  expect(input.getAttribute("aria-describedby")).toBe(said.id);
  await type("4");
  expect(host.querySelector('.pageno [role="alert"]')).toBeNull();
});
