// @vitest-environment happy-dom
// "Change it by pointing" (settings.html#point): split panes, told apart. The hub's pane panel carries the line "Notes pane · Split:
// Notes and Agent" under its name; round seventy-one left it unbuilt, and left an app's own part named only by its app ("Notes list ·
// Notes") in either of two Notes panes. Now a panel for a part inside one of two or more panes shows which pane it is and what the
// split holds, in reading order, with a number where two panes show one app; an app's own part names its pane when its app shows in
// more than one ("Notes list · Notes pane 2"). Only words: nothing is changed or opened, and nothing shows outside a split.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { politeText } from "../../state/announce";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { openPart, pointPhase, resetPointForTests, startPointing } from "./point";
import { resetPointFrameForTests } from "./pointFrame";
import { resetPointAppControlsForTests } from "./pointAppControls";
import { framePaneWord, panesOnScreen, splitOf, splitWords } from "./pointSplit";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(async () => ({})), saveSettings: vi.fn() } };
});

function must<T>(x: T | null | undefined, what = "a value"): T {
  if (x == null) throw new Error(`expected ${what}`);
  return x;
}
type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const tell = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };
const splitLine = () => panel()?.querySelector<HTMLElement>("[data-point-split]") ?? null;
const layer = () => must(q<HTMLElement>(".pt"), "the layer");
const pointerAt = (type: string, x: number, y: number) => act(() => { layer().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const pane = (id: string) => `<div class="pane" data-pane="${id}">`
  + `<div class="phead" data-mini-region="shell.pane-header" data-mini-region-label="Pane header"></div>`
  + `<div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div>`;
const el = (sel: string) => must(q<HTMLElement>(sel), sel);
const head = (id: string) => el(`.pane[data-pane="${id}"] .phead`);
const body = (id: string) => el(`.pane[data-pane="${id}"] .pbody`);
const paneEl = (id: string) => el(`.pane[data-pane="${id}"]`);

let shell: HTMLElement;
let root: HTMLElement;
let said: string[] = [];
let unsay: () => void = () => {};
const wasSaid = (part: string) => said.some((t) => t.includes(part));
const regs: { unregister(): void }[] = [];

/** Lay the panes out side by side at these x positions (the DOM order is a, b, c whatever they read as). */
function place(at: Record<string, number>) {
  for (const id of ["a", "b", "c"]) {
    const x = at[id];
    const shown = x !== undefined;
    box(paneEl(id), x ?? 0, 50, shown ? 340 : 0, shown ? 700 : 0);
    box(head(id), x ?? 0, 50, shown ? 340 : 0, shown ? 36 : 0);
    box(body(id), x ?? 0, 86, shown ? 340 : 0, shown ? 664 : 0);
  }
}
function withPanes(items: Record<string, string>) {
  layout.value = { mode: 2, items: Object.entries(items).map(([id, appId]) => ({ id, appId, viewId: "main", slot: "pane" })) } as never;
}
async function openOn(target: HTMLElement) {
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  act(() => { openPart(target); });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  layout.value = emptyLayout();
  route.value = "";
  apps.value = [
    { id: NOTES, enabled: true, manifest: { name: "Notes", views: [], settings: [{ key: "sortBy", type: "enum", title: "Sort notes by", options: ["Updated", "Title"], default: "Updated" }] } },
    { id: AGENT, enabled: true, manifest: { name: "Agent", views: [] } },
  ] as never;
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  labPoint.value = true;
  said = [];
  unsay = politeText.subscribe((t) => { if (t) said.push(t); });
  shell = document.createElement("div");
  shell.className = "shell";
  shell.innerHTML = `<header data-mini-region="shell.topband" data-mini-region-label="Top bar"></header>${pane("a")}${pane("b")}${pane("c")}<iframe data-item="a"></iframe>`;
  document.body.appendChild(shell);
  box(el('[data-mini-region="shell.topband"]'), 260, 0, 1140, 44);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  unsay();
  apps.value = [];
  layout.value = emptyLayout();
  shell.remove(); root.remove();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("the split around a pane", () => {
  it("lists the panes on screen in reading order, not DOM order, by what each shows", () => {
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 1000, b: 300, c: 650 });
    expect(panesOnScreen().map((p) => p.pane.dataset.pane)).toEqual(["b", "c", "a"]);
    expect(panesOnScreen().map((p) => p.app)).toEqual(["Agent", "Notes", "Notes"]);
  });

  it("is nothing for the only pane, a part outside a pane, or with the lab off", () => {
    withPanes({ a: NOTES });
    place({ a: 300 });
    expect(splitOf(paneEl("a"))).toBeNull();
    expect(splitOf(null)).toBeNull();
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    expect(splitOf(paneEl("a"))).not.toBeNull();
    labPoint.value = false;
    expect(splitOf(paneEl("a"))).toBeNull();
  });

  it("words it as the hub does, numbering two panes of one app in reading order", () => {
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    expect(splitWords(must(splitOf(paneEl("a"))))).toBe("Notes pane · Split: Notes and Agent");
    expect(splitWords(must(splitOf(paneEl("b"))))).toBe("Agent pane · Split: Notes and Agent");
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 1000, b: 300, c: 650 });
    expect(splitWords(must(splitOf(paneEl("a"))))).toBe("Notes pane 2 · Split: Agent, Notes 1 and Notes 2");
    expect(splitWords(must(splitOf(paneEl("c"))))).toBe("Notes pane 1 · Split: Agent, Notes 1 and Notes 2");
  });

  it("leaves out a pane that is not on screen", () => {
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 300, b: 650 });
    expect(splitWords(must(splitOf(paneEl("a"))))).toBe("Notes pane · Split: Notes and Agent");
  });
});

describe("the pane panel's Split line", () => {
  it("shows under the pane header's name in a split, is read with the panel, and is said when it opens", async () => {
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    await openOn(head("a"));
    expect(panelName()).toBe("Notes pane header settings");
    const line = must(splitLine(), "the Split line");
    expect(line.textContent).toBe("Notes pane · Split: Notes and Agent");
    expect(must(panel()).getAttribute("aria-describedby")?.split(" ")).toContain(line.id);
    expect(wasSaid("Notes pane header. Split: Notes and Agent.")).toBe(true);
  });

  it("names the second of two panes of one app by its number, on its header and its body", async () => {
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 1000, b: 300, c: 650 });
    await openOn(body("a"));
    expect(panelName()).toBe("Notes pane 2 settings");
    expect(splitLine()?.textContent).toBe("Notes pane 2 · Split: Agent, Notes 1 and Notes 2");
  });

  it("is not shown for the only pane, or for a part outside the panes", async () => {
    withPanes({ a: NOTES });
    place({ a: 300 });
    await openOn(head("a"));
    expect(panelName()).toBe("Notes pane header settings");
    expect(splitLine()).toBeNull();
    expect(must(panel()).getAttribute("aria-describedby")).not.toContain(" ");
    act(() => { resetPointForTests(); render(null, root); });
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    await openOn(el('[data-mini-region="shell.topband"]'));
    expect(panelName()).toBe("Top bar settings");
    expect(splitLine()).toBeNull();
  });

  it("only shows: opening the panel changes no layout and opens no page", async () => {
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    const before = JSON.stringify(layout.value);
    await openOn(head("b"));
    expect(splitLine()?.textContent).toBe("Agent pane · Split: Notes and Agent");
    expect(JSON.stringify(layout.value)).toBe(before);
    expect(route.value).toBe("");
    expect(pointPhase.value).toBe("open");
  });
});

describe("an app's own part in a split", () => {
  it("names its app alone when one pane shows it, and its pane when two do", () => {
    withPanes({ a: NOTES, b: AGENT });
    place({ a: 300, b: 650 });
    expect(framePaneWord({ itemId: "a", appId: NOTES }, "Notes")).toBe("Notes");
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 1000, b: 300, c: 650 });
    expect(framePaneWord({ itemId: "a", appId: NOTES }, "Notes")).toBe("Notes pane 2");
    expect(framePaneWord({ itemId: "c", appId: NOTES }, "Notes")).toBe("Notes pane 1");
    // A frame outside a pane (the island in the top bar) keeps the app's name.
    expect(framePaneWord({ itemId: "island", appId: NOTES }, "Notes")).toBe("Notes");
  });

  it("tags the part with its pane and puts the Split line in its panel", async () => {
    withPanes({ a: NOTES, b: AGENT, c: NOTES });
    place({ a: 1000, b: 300, c: 650 });
    box(el("iframe"), 1000, 86, 340, 664);
    const win = fakeWin();
    const r = registerFrame({ itemId: "a", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(r.ctx);
    regs.push(r);
    act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
    await flush();
    pointerAt("pointermove", 1040, 120);
    const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1), "point.at");
    tell(win, { type: "point.part", seq: ask.seq, part: { id: "list", label: "Notes list", section: "settings", row: "sortBy", rect: { x: 0, y: 0, w: 200, h: 600 } } });
    await flush();
    expect(q(".pt-tag")?.textContent).toContain("Notes list · Notes pane 2");
    pointerAt("pointerdown", 1040, 120);
    await flush();
    expect(pointPhase.value).toBe("open");
    expect(panelName()).toBe("Notes list settings");
    expect(splitLine()?.textContent).toBe("Notes pane 2 · Split: Agent, Notes 1 and Notes 2");
    expect(wasSaid("Notes list settings. Notes pane 2. Split: Agent, Notes 1 and Notes 2.")).toBe(true);
  });
});
