// @vitest-environment happy-dom
// Small screens and fingers: the lane tabs' pill glides between tabs, every card action and lane tab is at least 44 by
// 44 px on touch, a press shows on touch only, and reduced motion (the system's or Mini's own) makes all of it instant.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LaneSwitch, tabScroll, type LaneTab } from "../src/LaneSwitch";

const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
const lines = css.split("\n");
/** The body of the `@media` block that starts on the first line beginning with `head` (up to its matching brace). */
function block(head: string): string {
  const start = css.indexOf(`\n${head}`);
  expect(start, head).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
  }
  return "";
}
const reducedMedia = lines.filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
const reducedRoot = lines.filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");

const LANES: LaneTab[] = [
  { id: "a", title: "Went well", count: 2, panel: "p-a" },
  { id: "b", title: "To change", count: 0, panel: "p-b" },
  { id: "c", title: "Ideas", count: 5, panel: "p-c" },
];

describe("lane tabs: the pill glides", () => {
  let host: HTMLDivElement;
  const saved = ["offsetLeft", "offsetTop", "offsetWidth", "offsetHeight"].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
  beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
    // Each tab is 100 px wide, side by side, 4 px in from the row's edge.
    const index = (el: HTMLElement) => [...(el.parentElement?.querySelectorAll('[role="tab"]') ?? [])].indexOf(el);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return index(this) >= 0 ? 100 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return index(this) >= 0 ? 44 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", { configurable: true, get() { return 4 + index(this) * 104; } });
    Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return 4; } });
  });
  afterEach(() => {
    render(null, host);
    host.remove();
    for (const [k, d] of saved) if (d) Object.defineProperty(HTMLElement.prototype, k, d);
  });

  it("puts one hidden pill behind the shown tab and moves it with transform when another tab is shown", async () => {
    act(() => render(<LaneSwitch lanes={LANES} active={0} onPick={() => {}} />, host));
    const row = host.querySelector<HTMLElement>(".lane-switch")!;
    const thumb = () => host.querySelector<HTMLElement>(".lane-thumb")!;
    expect(row.classList.contains("measured")).toBe(true);
    expect(thumb().getAttribute("aria-hidden")).toBe("true");
    expect(thumb().style.transform).toBe("translate(4px, 4px)");
    expect(thumb().style.width).toBe("100px");
    // The pill takes its first place without moving; only later changes glide.
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(row.classList.contains("ready")).toBe(true);
    act(() => render(<LaneSwitch lanes={LANES} active={2} onPick={() => {}} />, host));
    expect(thumb().style.transform).toBe("translate(212px, 4px)");
    // Still a plain row of tabs: the pill is not a tab and the shown tab is still marked in words, beside its lane's mark.
    expect(host.querySelectorAll('[role="tab"]').length).toBe(3);
    expect(host.querySelector('[aria-selected="true"]')?.textContent).toContain("Ideas");
    expect(host.querySelector('[aria-selected="true"] svg')).not.toBeNull();
  });

  it("brings the shown tab to the middle of a row longer than the pane, and leaves a row that fits alone", () => {
    expect(tabScroll({ left: 300, width: 100 }, { left: 0, width: 320 }, 460, 320)).toBe(190);
    expect(tabScroll({ left: -60, width: 100 }, { left: 0, width: 320 }, 460, 320)).toBe(-170);
    expect(tabScroll({ left: 300, width: 100 }, { left: 0, width: 320 }, 320, 320)).toBe(0);
  });

  it("draws no pill where nothing is laid out, and the shown tab keeps its own", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return 0; } });
    act(() => render(<LaneSwitch lanes={LANES} active={1} onPick={() => {}} />, host));
    expect(host.querySelector(".lane-thumb")).toBeNull();
    expect(host.querySelector(".lane-switch")!.classList.contains("measured")).toBe(false);
  });
});

describe("styles: glide, touch targets, press and reduced motion", () => {
  it("glides the pill with transform only and a token duration, and drops it under forced colours", () => {
    expect(css).toContain(".creative-app .lane-switch.ready .lane-thumb { transition: transform var(--dur-enter) var(--ease, ease-out); }");
    expect(css).toContain(".creative-app .lane-switch.measured > button.on { background: transparent; box-shadow: none; }");
    expect(block("@media (forced-colors: active) { .creative-app .lane-switch")).toContain(".creative-app .lane-thumb { display: none; }");
    // The lane that comes in still slides a short way with opacity and transform.
    expect(css).toContain("@keyframes creative-lane-in { from { opacity: .6; transform: translateX(");
  });

  it("gives every card action, the lane tabs and the send button 44 px on touch only", () => {
    const coarse = block("@media (pointer: coarse) {");
    expect(coarse).toContain(".creative-app .vote, .creative-app .starter, .creative-app .recap-toggle { min-height: 44px; }");
    expect(coarse).toContain(".creative-app .vote { min-width: 44px; }");
    expect(coarse).toContain(".creative-app .lane-switch > button { min-height: max(44px, var(--seg-h)); }");
    expect(coarse).toContain(".creative-app .card .ib, .creative-app .lane-add .ib, .creative-app .card-edit .btn { min-width: 44px; min-height: 44px; }");
    // The card menu is in sight on any touch screen (and on keyboard focus everywhere).
    expect(coarse).toContain(".creative-app .card-more { opacity: 1; }");
    expect(css).toContain(".creative-app .card:focus-within .card-more");
    // No target sizes below 44 px are left in the touch block.
    expect(coarse).not.toMatch(/min-(height|width): (?:[0-3]?\d|4[0-3])px/);
    expect(css).toContain(".creative-app .lane-add { scroll-margin-bottom: var(--bottom-inset, 0px); }");
  });

  it("shows a quick press on touch only, and never under reduced motion", () => {
    const press = block("@media (pointer: coarse) and (prefers-reduced-motion: no-preference) {");
    expect(press).toContain(':root:not([data-motion="reduced"]) .creative-app :is(');
    expect(press).toContain("transform: scale(.98)");
    for (const s of [".card:not(:has(.card-edit)):active", ".vote:active", ".lane-switch > button:active", ".starter:active"]) expect(press).toContain(s);
    // Outside that block nothing scales on press.
    expect(css.replace(press, "")).not.toMatch(/:active[^{]*\{[^}]*scale\(/);
    expect(css).toContain(".creative-app .vote { transition: color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), background-color var(--dur-fast) var(--ease), transform var(--dur-fast) var(--ease); }");
  });

  it("turns every new transition off in both reduced-motion rules", () => {
    expect(reducedMedia).toContain(".creative-app .lane-switch.ready .lane-thumb { transition: none; }");
    expect(reducedRoot).toContain(':root[data-motion="reduced"] .creative-app .lane-switch.ready .lane-thumb { transition: none; }');
    // Every selector listed before "{ transition: none; }" in each kind of rule.
    const off = (text: string) => [...text.matchAll(/([^{}]*)\{ transition: none; \}/g)].flatMap((m) => m[1].split(",").map((x) => x.trim()));
    const media = off(reducedMedia), root = off(reducedRoot);
    for (const sel of [".card", ".vote", ".starter", ".lane-switch > button"]) {
      expect(media, sel).toContain(`.creative-app ${sel}`);
      expect(root, sel).toContain(`:root[data-motion="reduced"] .creative-app ${sel}`);
    }
  });
});

describe("batch 42: switching lanes never shows a blank lane", () => {
  it("starts the entering lane mostly there, and its cards do not replay their own arrival from nothing meanwhile", () => {
    expect(css).toMatch(/@keyframes creative-lane-in \{ from \{ opacity: \.6; transform: translateX\(calc\(32px \* var\(--lane-from, 1\)\)\); \}/);
    expect(css).toContain(".creative-app .lanes.one[data-enter] > .lane:not([hidden]) .card:not(.back) { animation-duration: 0s; }");
    // Reduced motion: the lane does not slide at all, under both switches.
    expect(block("@media (prefers-reduced-motion: reduce) { .creative-app .lanes.one[data-enter]")).toContain("animation: none;");
    expect(css).toContain(':root[data-motion="reduced"] .creative-app .lanes.one[data-enter] > .lane:not([hidden]) { animation: none; }');
  });
});
