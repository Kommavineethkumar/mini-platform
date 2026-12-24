// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { receiveFullScreen, resetFullScreenForTest } from "../state/fullScreen";
import { receiveMaximized, resetMaximizedForTest, sizeSaysMaximized, windowMaximized, windowMenuAt } from "../state/windowState";
import { useBandRooms } from "./BrowserBand";
import { FRAMES } from "./frames/registry";
import { BootDrag, WindowCaption } from "./WindowCaption";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "windowCaption.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

let root: HTMLElement;
const postMessage = vi.fn();
const sent = () => postMessage.mock.calls.map(([m]) => JSON.parse(m as string) as Record<string, unknown>);
const platform = (p: string) => vi.stubGlobal("__MINI__", { desktop: true, platform: p });
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".win-caption button")];
const names = () => buttons().map((b) => b.getAttribute("aria-label"));
const button = (name: string) => { const b = buttons().find((x) => x.getAttribute("aria-label") === name); if (!b) throw new Error(`no ${name} button`); return b; };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const row = (name: string) => { const r = rows().find((x) => x.querySelector(".t")?.textContent === name); if (!r) throw new Error(`no ${name} row`); return r; };
/** The page's size and the screen's work area (a 1920 by 1080 screen with a 48 px taskbar). */
const size = (w: number, hgt: number) => act(() => {
  vi.stubGlobal("innerWidth", w); vi.stubGlobal("innerHeight", hgt);
  vi.stubGlobal("screen", { width: 1920, height: 1080, availWidth: 1920, availHeight: 1032 });
  window.dispatchEvent(new Event("resize"));
});
const show = (node = h("div", { class: "pop-bar" }, h("span", { class: "app" }, "Notes"), h("button", { type: "button" }, "More"), h(WindowCaption, { cover: false }))) => act(() => { render(node, root); });

beforeEach(() => {
  platform("windows");
  vi.stubGlobal("ipc", { postMessage });
  postMessage.mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
  size(1200, 800);
});
afterEach(() => {
  act(() => { windowMenuAt.value = null; render(null, root); });
  act(() => { resetFullScreenForTest(); });
  root.remove();
  vi.unstubAllGlobals();
});

describe("the window buttons on Windows", () => {
  it("say Maximize while the window is smaller than the work area, and Restore with its own glyph when it fills it", () => {
    show();
    expect(names()).toEqual(["Minimize", "Maximize", "Close"]);
    const square = button("Maximize").querySelector("path")?.getAttribute("d");
    size(1920, 1032);
    expect(names()).toEqual(["Minimize", "Restore", "Close"]);
    expect(button("Restore").title).toBe("Restore");
    expect(button("Restore").querySelector("path")?.getAttribute("d")).not.toBe(square);
    expect(document.documentElement.hasAttribute("data-win-maximized")).toBe(true);
    act(() => { button("Restore").click(); });
    expect(sent()).toEqual([{ type: "window", op: "zoom" }]);
    size(1200, 800);
    expect(names()).toEqual(["Minimize", "Maximize", "Close"]);
    expect(document.documentElement.hasAttribute("data-win-maximized")).toBe(false);
  });

  it("count a pixel of rounding at 125 and 150 % scale as filling, and half a screen (a snap) as not", () => {
    const at = (innerWidth: number, innerHeight: number) => sizeSaysMaximized({ innerWidth, innerHeight, screen: { availWidth: 1536, availHeight: 816 } } as Window);
    expect(at(1536, 816)).toBe(true);
    expect(at(1535, 815)).toBe(true);
    expect(at(768, 816)).toBe(false);
    expect(at(1536, 700)).toBe(false);
  });

  it("go by the desktop's own word once it has one, whatever the size says", () => {
    show();
    size(1200, 800);
    act(() => { expect(receiveMaximized(true)).toBe(true); });
    expect(names()).toEqual(["Minimize", "Restore", "Close"]);
    expect(receiveMaximized("yes")).toBe(false);
    expect(windowMaximized.value).toBe(true);
    act(() => { receiveMaximized(false); });
    expect(names()).toEqual(["Minimize", "Maximize", "Close"]);
    resetMaximizedForTest();
  });

  it("offer the way out of full screen in the middle, never Restore", () => {
    show();
    size(1920, 1080);
    act(() => { receiveFullScreen(true); });
    expect(names()).toEqual(["Minimize", "Exit full screen", "Close"]);
    expect(document.documentElement.hasAttribute("data-win-maximized")).toBe(false);
    act(() => { button("Exit full screen").click(); });
    expect(sent()).toEqual([{ type: "window", op: "fullscreen", value: false }]);
  });

  it("are drawn outside the shell, so nothing that covers, hides or disables the bar reaches them", () => {
    show();
    const caption = document.querySelector(".win-caption");
    expect(caption).not.toBeNull();
    expect(root.contains(caption)).toBe(false);
    expect(root.querySelector(".pop-bar > .win-room")).not.toBeNull();
    // Above the kit's highest scrim.
    const tokens = readFileSync(join(here, "../../../kit/src/tokens.css"), "utf8");
    const scrim = Number(/--z-modal-scrim:\s*(\d+)/.exec(tokens)?.[1]);
    expect(scrim).toBeGreaterThan(0);
    expect(Number(/\.win-caption \{[^}]*z-index:\s*(\d+)/.exec(css)?.[1])).toBeGreaterThan(scrim);
  });

  it("are one live set when a screen covers the shell, and the shell's again after", () => {
    show();
    const over = document.createElement("div");
    document.body.appendChild(over);
    act(() => { render(h(BootDrag, {}), over); });
    expect(document.querySelectorAll(".win-caption")).toHaveLength(1);
    expect(document.querySelector(".win-caption")?.hasAttribute("data-cover")).toBe(true);
    expect(document.documentElement.hasAttribute("data-win-caption")).toBe(true);
    act(() => { render(null, over); });
    over.remove();
    expect(document.querySelectorAll(".win-caption")).toHaveLength(1);
    expect(document.querySelector(".win-caption")?.hasAttribute("data-cover")).toBe(false);
    expect(document.documentElement.hasAttribute("data-win-caption")).toBe(true);
  });

  it("are not Tab stops, as on Windows", () => {
    show();
    expect(buttons().map((b) => b.tabIndex)).toEqual([-1, -1, -1]);
  });

  it("are not drawn on macOS or Linux", () => {
    for (const p of ["macos", "linux"]) {
      platform(p);
      show();
      expect(document.querySelector(".win-caption, .win-room")).toBeNull();
      expect(document.documentElement.hasAttribute("data-win-caption")).toBe(false);
      act(() => { render(null, root); });
    }
  });
});

describe("the band beside the window buttons", () => {
  it("does not count their room as free for the Browser's controls", () => {
    const box = (width: number, left = 0) => ({ width, left, right: left + width, top: 0, bottom: 48, height: 48, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    const rects: Record<string, DOMRect> = { "topband": box(1000), "tb-right": box(200, 660), "bb-left": box(200, 40), "win-room": box(135, 865) };
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return rects[this.className] ?? box(0); });
    const Band = ({ win }: { win: boolean }) => {
      const ref = useRef<HTMLElement>(null);
      const room = useBandRooms(ref, true);
      return h("header", { ref, class: "topband", "data-right": String(room.right) }, h("div", { class: "bb-left" }), h("div", { class: "tb-right" }), win ? h("div", { class: "win-room" }) : null);
    };
    const right = (win: boolean) => { act(() => { render(h(Band, { win }), root); }); const n = Number(root.querySelector(".topband")?.getAttribute("data-right")); act(() => { render(null, root); }); return n; };
    const free = right(false);
    expect(right(true)).toBe(free - 141);
    spy.mockRestore();
  });
});

describe("the window menu on Windows", () => {
  const rightClick = (el: Element | null | undefined) => {
    if (!el) throw new Error("nothing to press");
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 12 });
    act(() => { el.dispatchEvent(e); });
    return e;
  };

  it("opens from the bare bar with the rows Windows has, the one that cannot act greyed", () => {
    show();
    expect(rightClick(root.querySelector(".app")).defaultPrevented).toBe(true);
    expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Restore", "Minimize", "Maximize", "Close"]);
    expect(row("Restore").disabled).toBe(true);
    expect(row("Maximize").disabled).toBe(false);
    expect(row("Close").textContent).toContain("Alt+F4");
    act(() => { row("Maximize").click(); });
    expect(sent()).toEqual([{ type: "window", op: "zoom" }]);
    expect(windowMenuAt.value).toBeNull();
  });

  it("opens although the desktop prevents every context menu before the page sees it", () => {
    show();
    const suppress = (e: Event) => { e.preventDefault(); };
    window.addEventListener("contextmenu", suppress, true);
    try { rightClick(root.querySelector(".app")); } finally { window.removeEventListener("contextmenu", suppress, true); }
    expect(rows().length).toBe(4);
  });

  it("offers Restore, not Maximize, when maximized", () => {
    show();
    size(1920, 1032);
    rightClick(root.querySelector(".pop-bar"));
    expect(row("Restore").disabled).toBe(false);
    expect(row("Maximize").disabled).toBe(true);
  });

  it("opens on Alt+Space", () => {
    show();
    const e = new KeyboardEvent("keydown", { key: " ", code: "Space", altKey: true, bubbles: true, cancelable: true });
    act(() => { root.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(row("Minimize")).toBeTruthy();
  });

  it("leaves a control in the bar, a key already taken, and every other system alone", () => {
    show();
    expect(rightClick(root.querySelector(".pop-bar button")).defaultPrevented).toBe(false);
    expect(windowMenuAt.value).toBeNull();
    const taken = new KeyboardEvent("keydown", { key: " ", code: "Space", altKey: true, bubbles: true, cancelable: true });
    taken.preventDefault();
    act(() => { root.dispatchEvent(taken); });
    expect(windowMenuAt.value).toBeNull();
    for (const p of ["macos", "linux"]) {
      platform(p);
      rightClick(root.querySelector(".pop-bar"));
      act(() => { root.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", altKey: true, bubbles: true, cancelable: true })); });
      expect(windowMenuAt.value).toBeNull();
    }
  });
});

describe("the window buttons' look (windowCaption.css)", () => {
  const rule = (sel: string, from = css) => {
    const i = from.indexOf(`${sel} {`);
    if (i < 0) throw new Error(`no rule for ${sel}`);
    return from.slice(i, from.indexOf("}", i));
  };
  it("shows a press, on Close in Close's own red", () => {
    expect(rule(".win-close:hover")).toContain("#c42b1c");
    expect(rule(".win-close:hover:active")).toMatch(/#c42b1c 90%/);
    expect(rule(".win-cap:hover:active")).toContain("background-color");
  });
  it("lights up at once and fades out with the kit's duration", () => {
    expect(rule(".win-cap:is(:hover, :active)")).toContain("transition: none");
    expect(rule("\n.win-cap")).toMatch(/transition: background-color var\(--dur-enter\)/);
  });
  it("wears a contrast theme's button and highlight colours, Close included", () => {
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(rule(".win-cap", forced)).toMatch(/background-color: ButtonFace; color: ButtonText/);
    // As heavy as `.win-close:hover:active` and later, so no red is left.
    expect(rule(".win-cap:is(:hover, :active, :hover:active)", forced)).toMatch(/background-color: Highlight; color: HighlightText/);
  });
  it("sits in the window's very corner", () => {
    expect(rule("\n.win-caption")).toMatch(/position: fixed; top: 0; right: 0;/);
  });
  it("keeps the glyphs' lines on whole pixels at 125, 150, 175 and 200 %", () => {
    expect(rule("\n.win-gl")).toContain("shape-rendering: crispEdges");
    for (const [from, dpr] of [[1.2, 1.25], [1.45, 1.5], [1.7, 1.75], [1.95, 2]] as const) {
      const block = css.slice(css.indexOf(`@media (min-resolution: ${from}dppx)`));
      const w = Number(/\.win-gl \{ width: ([\d.]+)px/.exec(block)?.[1]);
      const line = Number(/stroke-width: ([\d.]+|\.\d+)/.exec(block)?.[1]);
      expect(Math.abs(w * dpr - Math.round(w * dpr)), `${dpr} glyph`).toBeLessThan(0.01);
      const px = (line * w * dpr) / 10;
      expect(Math.abs(px - Math.round(px)), `${dpr} line`).toBeLessThan(0.02);
    }
  });
  it("has a place in every theme frame", () => {
    for (const id of Object.keys(FRAMES)) expect(css, id).toContain(`[data-frame="${id}"]`);
  });
});

describe("what else reaches the window's top-right corner (windowCaption.css)", () => {
  const has = (sel: string, decl: RegExp) => {
    const i = css.indexOf(`${sel} {`);
    expect(i, sel).toBeGreaterThanOrEqual(0);
    expect(css.slice(i, css.indexOf("}", i)), sel).toMatch(decl);
  };
  it("starts below the buttons: dialogs, the launcher, the palette, sheets, the Themes gallery and the desk", () => {
    has(":root[data-win-caption]", /--traffic-clear: calc\(var\(--win-cap-h\) \+ 8px\)/);
    has(":root[data-win-caption] .shell", /--pal-traffic-top: var\(--win-cap-h\)/);
    has(":root[data-win-caption] :is(.shell, .pop) > .mini-sheet", /top: calc\(var\(--win-cap-h\)/);
    has(":root[data-win-caption] .th-top", /padding-right: calc\(138px/);
    has(":root[data-win-caption] .zd", /padding-top: calc\(var\(--win-cap-h\)/);
  });
  it("runs the page to the screen's edges, with square corners there, when the window is maximized", () => {
    has(":root[data-win-maximized] .shell", /--card-gap: 0px/);
    has(":root[data-win-maximized] .shell::before", /border-radius: var\(--stage-r\) 0 0 0/);
    has(":root[data-win-maximized] .shell > .main", /--stage-r: 0px/);
  });
  it("leaves the buttons in the launcher strip, and brings them with the way out of a full-window view", () => {
    has('.shell.frameless[data-stage="launcher-strip"]:not(.host-stage) .sidebar:not(.sheet)', /top: calc\(var\(--win-cap-h, 32px\)/);
    has(':root:has(:is(.skin-edge:hover, .skin-exit:hover, .skin-exit:focus-within)) .win-caption, :root:has(.shell[data-stage="full-skin"][data-skin="view"]) .win-caption:hover', /transform: none/);
  });
  it("cuts a narrow pop-out's name and title instead of pushing its controls under the buttons", () => {
    has(":root[data-win-caption] .pop-bar > .app", /min-width: 0; overflow: hidden; text-overflow: ellipsis/);
    has(":root[data-win-caption] .pop-bar > .ttl", /flex-shrink: 8/);
  });
  it("gives a frame its title bar from the first paint, before there are buttons", () => {
    const page = readFileSync(join(here, "../../index.html"), "utf8");
    expect(page).toMatch(/if \(desk && de\.classList\.contains\("mini-windows"\)\) de\.setAttribute\("data-win-caption", ""\);/);
  });
});
