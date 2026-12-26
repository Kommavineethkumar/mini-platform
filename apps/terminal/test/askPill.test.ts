// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskPill, alignPill, pillPlace, type PillGeometry } from "../src/askPill";
import { LiveSession, type LiveHooks } from "../src/live";
import { DEFAULTS } from "../src/settings";
import { explainIntent } from "../src/sessions";

const must = <T,>(value: T | null): T => {
  if (value === null) throw new Error("expected the element to be on the page");
  return value;
};

const g: PillGeometry = { left: 10, top: 4, cellW: 8, cellH: 16, rows: 10, cols: 80, viewportY: 100 };
const span = (sy: number, ey: number, ex = 12) => ({ start: { x: 0, y: sy }, end: { x: ex, y: ey } });

describe("pillPlace", () => {
  it("sits under the last selected row at the end column", () => {
    expect(pillPlace(span(102, 103), g)).toEqual({ x: 10 + 12 * 8, y: 4 + 4 * 16, above: false });
  });
  it("moves above the first selected row at the bottom of the screen", () => {
    expect(pillPlace(span(107, 109), g)).toEqual({ x: 10 + 12 * 8, y: 4 + 6 * 16, above: true });
  });
  it("has no place once the selection scrolled out of view, or without one", () => {
    expect(pillPlace(span(90, 95), g)).toBeNull();
    expect(pillPlace(span(120, 125), g)).toBeNull();
    expect(pillPlace(undefined, g)).toBeNull();
    expect(pillPlace(span(101, 102), { ...g, cellW: 0 })).toBeNull();
  });
  it("never covers the selected text when a free row exists, and stays on screen when none does", () => {
    // Starts on the first row, ends mid-screen: below.
    expect(pillPlace(span(100, 102), g)).toMatchObject({ y: 4 + 3 * 16, above: false });
    // Fills the whole screen from above the viewport: no free row, so the last visible row, not row 0.
    expect(pillPlace(span(90, 109), g)).toEqual({ x: 10 + 12 * 8, y: 4 + 9 * 16, above: false });
    // Starts on row 0 and reaches the bottom row: also no free row.
    expect(pillPlace(span(100, 109), g)).toMatchObject({ y: 4 + 9 * 16 });
  });
  it("is left-anchored when its right-anchored box would be clipped by the pane edge", () => {
    const near = pillPlace(span(102, 102, 1), { ...g, left: 0 });
    expect(near).toMatchObject({ x: 8 });
    if (!near) throw new Error("the pill has no place");
    expect(alignPill(near, 96).align).toBe("start");
    expect(alignPill(near, 6).align).toBe("end");
    expect(alignPill({ x: 200, y: 0, above: false }, 96).align).toBe("end");
    expect(alignPill({ x: 0, y: 0, above: false }, 96).align).toBe("start"); // a selection ended at column 0
  });
});

describe("AskPill", () => {
  it("is a button that asks on click and keeps the selection on press", () => {
    const host = document.createElement("div");
    const ask = vi.fn();
    const pill = new AskPill(host, ask);
    pill.render({ x: 5, y: 6, above: false });
    const b = host.querySelector<HTMLButtonElement>("button.askpill");
    if (!b) throw new Error("the pill was not drawn");
    expect(b.textContent).toBe("Ask the Agent");
    expect(b.style.left).toBe("5px");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    b.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    b.click();
    expect(ask).toHaveBeenCalledTimes(1);
    pill.render(null);
    expect(host.querySelector(".askpill")).toBeNull();
    expect(pill.shown).toBe(false);
  });
  it("flips to the left edge when the measured width does not fit", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const pill = new AskPill(host, () => {});
    pill.render({ x: 8, y: 0, above: false });
    const b = must(host.querySelector<HTMLElement>(".askpill"));
    Object.defineProperty(b, "offsetWidth", { configurable: true, value: 96 });
    pill.render({ x: 8, y: 0, above: false });
    expect(b.classList.contains("start")).toBe(true);
    pill.render({ x: 300, y: 0, above: false });
    expect(b.classList.contains("start")).toBe(false);
    pill.clear();
  });
});

/** The pill in a real pane: the real LiveSession and xterm, with the screen's pixel size faked (happy-dom has no layout). */
describe("the pill in a live pane", () => {
  const CELL_W = 8, CELL_H = 16;
  async function setup(over: Partial<LiveHooks> = {}) {
    const hooks: LiveHooks = {
      onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
      onConfirmPaste: () => Promise.resolve(true), onLink() {}, ...over,
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const session = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom", copyOnSelect: false }, os: "mac", hooks });
    session.show();
    await new Promise<void>((done) => session.term.write("hello world\r\n", done));
    const screen = must(host.querySelector<HTMLElement>(".xterm-screen"));
    const { cols, rows } = session.term;
    screen.getBoundingClientRect = () => ({ left: 0, top: 0, right: cols * CELL_W, bottom: rows * CELL_H, width: cols * CELL_W, height: rows * CELL_H, x: 0, y: 0, toJSON() {} });
    const pill = () => host.querySelector<HTMLElement>(".askpill");
    const pane = must(host.querySelector<HTMLElement>(".pane-term"));
    return { session, host, pill, pane };
  }
  afterEach(() => document.body.replaceChildren());

  it("appears for a selection, and is removed with the session", async () => {
    const t = await setup();
    t.session.term.select(0, 0, 5);
    t.session.refreshAskPill();
    expect(t.pill()).not.toBeNull();
    t.session.term.clearSelection();
    t.session.refreshAskPill();
    expect(t.pill()).toBeNull();
    t.session.term.select(0, 0, 5);
    t.session.refreshAskPill();
    t.session.dispose();
    expect(t.pill()).toBeNull();
  });

  it("waits for a left-button drag, and a release outside the pane ends it", async () => {
    const t = await setup();
    t.session.term.select(0, 0, 5);
    t.pane.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    t.session.refreshAskPill();
    expect(t.pill()).toBeNull();
    document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    expect(t.pill()).not.toBeNull();
    t.session.dispose();
  });

  it("is not held back by a right-click press", async () => {
    const t = await setup();
    t.session.term.select(0, 0, 5);
    t.pane.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }));
    t.session.refreshAskPill();
    expect(t.pill()).not.toBeNull();
    t.session.dispose();
  });

  it("is hidden while the Agent is not there, and shown when the answer changes", async () => {
    let available = false;
    const t = await setup({ askAvailable: () => available });
    t.session.term.select(0, 0, 5);
    t.session.refreshAskPill();
    expect(t.pill()).toBeNull();
    available = true;
    t.session.refreshAskPill();
    expect(t.pill()).not.toBeNull();
    t.session.dispose();
  });

  it("hides by itself when the selected line scrolls off the screen", async () => {
    const t = await setup();
    const write = (d: string) => new Promise<void>((done) => t.session.term.write(d, done));
    await write("first\r\n");
    t.session.term.select(0, 0, 5);
    t.session.refreshAskPill();
    expect(t.pill()).not.toBeNull();
    await write("a\r\n".repeat(60)); // the screen scrolls: no manual refresh, the scroll hook does it
    expect(t.pill()).toBeNull();
    t.session.dispose();
  });

  it("stays away from a selection of nothing but spaces", async () => {
    const t = await setup();
    t.session.term.select(0, 2, 5);
    t.session.refreshAskPill();
    expect(t.pill()).toBeNull();
    t.session.dispose();
  });

  it("a search begins at what is on screen and goes up from there", async () => {
    const t = await setup(), { term } = t.session, how = { caseSensitive: false, regex: false };
    await new Promise<void>((done) => term.write(Array.from({ length: 200 }, (_, i) => `\r\nrow ${i} here`).join(""), done));
    const at = () => { const row = term.getSelectionPosition()?.start.y ?? -1; return term.buffer.active.getLine(row)?.translateToString(true); };
    await t.session.find("row", how, -1, true); expect(at()).toBe("row 199 here");
    await t.session.find("row", how, -1); expect(at()).toBe("row 198 here"); // Enter
    await t.session.find("row", how, 1); expect(at()).toBe("row 199 here"); // Shift+Enter
    t.session.clearFind();
    term.scrollToLine(50);
    const top = term.buffer.active.viewportY;
    await t.session.find("here", how, -1, true);
    expect(term.buffer.active.viewportY).toBe(top); // nothing moved: the match was in sight
    const row = term.getSelectionPosition()?.start.y ?? -1;
    expect(row).toBeGreaterThanOrEqual(top); expect(row).toBeLessThanOrEqual(top + term.rows);
    t.session.dispose();
  });

  it("stays away from a match the find bar selected, until the person selects", async () => {
    const t = await setup();
    await t.session.find("hello", { caseSensitive: false, regex: false });
    expect(t.session.term.getSelection()).toBe("hello");
    const lit = t.session.term.options.theme?.selectionInactiveBackground;
    // A query with no match leaves the last one selected, but no longer lit as the current match.
    await t.session.find("zzz", { caseSensitive: false, regex: false });
    expect(t.session.term.options.theme?.selectionInactiveBackground).not.toBe(lit);
    t.session.refreshAskPill();
    expect(t.pill()).toBeNull();
    t.pane.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    t.session.term.select(6, 0, 5);
    document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    expect(t.pill()).not.toBeNull();
    t.session.dispose();
  });
});

describe("explainIntent", () => {
  it("names the folder the output came from", () => {
    expect(explainIntent("x", "zsh", "/work/app").data.prompt).toContain("in /work/app");
    expect(explainIntent("x", "zsh").data.prompt).not.toContain(" in ");
  });
  it("bounds and cleans a folder or title a program set", () => {
    const hostile = `/tmp/\u001b[31mx\u0007${"y".repeat(5000)}`;
    const { prompt } = explainIntent("x", "t\u001b]0;evil\u0007", hostile).data;
    expect([...prompt].some((ch) => ch.charCodeAt(0) < 0x20)).toBe(false);
    expect(prompt.length).toBeLessThan(400);
  });
});
