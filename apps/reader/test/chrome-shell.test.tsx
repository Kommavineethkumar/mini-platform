// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Empty, readerTitle } from "../src/App";
import { Bar, type BarProps } from "../src/Chrome";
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
    expect(host.querySelector(".hero")).toBeTruthy();
    expect(host.querySelector("h1")?.textContent).toBe("Reader");
  });

  it("hosted drops the duplicate icon and name but keeps the open controls and a heading", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".hero")).toBeNull();
    const h1 = host.querySelector("h1")!;
    expect(h1.textContent).toBe("Open a PDF");
    expect(h1.classList.contains("sr")).toBe(true);
    expect(host.querySelector('[aria-label="Workspace PDF path"]')).toBeTruthy();
    expect(host.textContent).toContain("Open a PDF…");
  });
});

const noop = vi.fn();
const barProps = (over: Partial<BarProps> = {}): BarProps => {
  const page = over.page ?? 2, pages = over.pages ?? 5;
  return {
    hidden: false, page, pages, view: "page", prefs: DEFAULT_PREFS, effective: "light", sidebar: false, findOpen: false,
    appearanceOpen: false, moreOpen: false, zoomOpen: false, viewOpen: false, shownZoom: 1, canReflow: true, onPage: noop, onSidebar: noop,
    onFind: noop, onAppearance: noop, onMore: noop, onZoomMenu: noop, onViewMenu: noop, onView: noop, onSizeStep: noop, onHdr: noop,
    onChange: noop, onRotate: noop, onOpen: noop, pageInput: { current: null },
    stepTo: (d) => stepPage(page, d, pages, DEFAULT_PREFS.scroll, DEFAULT_PREFS.spread), ...over,
  };
};
const mountBar = async (over?: Partial<BarProps>) => { await act(async () => { render(<Bar {...barProps(over)} />, host); }); };
const tool = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); };

describe("toolbar shortcut hints come from the key table", () => {
  const cases: [string, CommandId, string][] = [
    ["Contents and search results", "toggleSidebar", "Contents and search results (S)"],
    ["Find in PDF", "find", "Find in PDF (Control+F)"],
    ["Previous page", "prev", "Previous page (P)"],
    ["Next page", "next", "Next page (N)"],
    ["Smaller zoom", "sizeDown", "Smaller zoom (-)"],
    ["Larger zoom", "sizeUp", "Larger zoom (+)"],
    ["Reading view (reflow)", "toggleView", "Reading view (reflow) (R)"],
    ["Appearance", "cycleMode", "Appearance (T)"],
    ["HDR contrast", "toggleHdr", "HDR contrast (H)"],
  ];

  it("sets aria-keyshortcuts to ariaKeys(command) and keeps today's tooltip text", async () => {
    await mountBar();
    for (const [label, id, title] of cases) {
      expect(tool(label).getAttribute("aria-keyshortcuts"), label).toBe(ariaKeys(id));
      expect(tool(label).title, label).toBe(title);
    }
  });

  it("leaves tools without a shortcut without the attribute", async () => {
    await mountBar();
    expect(tool("More").hasAttribute("aria-keyshortcuts")).toBe(false);
  });
});

describe("zoom menu and View popover", () => {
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
    await click(item("200%"));
    expect(onChange).toHaveBeenCalledWith({ fit: "actual", zoom: 2 });
  });

  it("offers the fits and the brief's percent list, in order", async () => {
    await mountBar({ zoomOpen: true });
    const texts = [...host.querySelectorAll('[role="menu"] button')].map((b) => b.textContent);
    expect(texts).toEqual(["Fit width", "Fit page", "Actual size", "50%", "75%", "100%", "125%", "150%", "200%", "300%", "400%"]);
  });

  it("disables the zoom control and the View popover in the reading view", async () => {
    await mountBar({ view: "reflow", zoomOpen: true, viewOpen: true });
    expect(zoomTool().disabled).toBe(true);
    expect(tool("View").disabled).toBe(true);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("Rotate right calls onRotate(1) and Rotate left onRotate(-1)", async () => {
    const onRotate = vi.fn();
    await mountBar({ viewOpen: true, onRotate });
    await click(item("Rotate right"));
    expect(onRotate).toHaveBeenLastCalledWith(1);
    await click(item("Rotate left"));
    expect(onRotate).toHaveBeenLastCalledWith(-1);
  });
});
