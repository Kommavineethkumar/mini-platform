// @vitest-environment happy-dom
// The keyboard shortcuts sheet: every row it lists is a key the board really answers (pressed here against the real
// handlers in keymap.ts), "?" opens it and Escape or a press outside closes it, focus goes back where it was, and the
// command menu has a row for it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import { commands, type CommandContext } from "../src/commands";
import { TOOL_ENTRIES } from "../src/kinds";
import { useBoardKeys, useSnapKeys, useLineUpKey, useTidyKeys, type KeyActs, type KeyHost } from "../src/keymap";
import { ALT, ARROWS, HELP_KEY, KeyboardHelpSheet, SHIFT, shortcutGroups, useKeyboardHelp } from "../src/KeyboardHelp";
import type { Doc, Shape, ShapeId } from "../src/model";
import { MENU_SHORTCUT } from "../src/navigation";
import { Layout } from "../src/spatial";
import type { SnapKeys } from "../src/Tidy";
import { step, type Ctx, type Input, type Mode } from "../src/tools";
import { rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "a:2" as ShapeId, N = "a:3" as ShapeId;
/**
 * Keys the sheet lists that other listeners own: the command menu (navigation.tsx), the sheet itself, Shift, which the
 * pointer reads during a draw or a resize (tools.ts `step`, checked below), Alt, which it reads during a drag
 * (leaveCopy.test.ts), copy, cut and paste, which arrive as the
 * browser's clipboard events (boardClipboard.ui.test.tsx), the menu key (BoardView.tsx, contextMenu.ui.test.tsx)
 * Tab in a sticky note (nextNote.ui.test.tsx), and F2 and the keys that move a row in the Layers list (LayerRename.tsx, layerMove.ts, layersList.ui.test.tsx).
 */
const ELSEWHERE = new Set([MENU_SHORTCUT, "/", HELP_KEY, SHIFT, ALT, "Mod+C", "Mod+X", "Mod+V", "Mod+F", "Shift+F10", "F2", "Tab", "Mod+Enter", "Alt+Up", "Alt+Down"]);

interface Chord { key: string; code: string; mod: boolean; shift: boolean; alt: boolean }
/** A row's key in the platform's spelling, as the key presses it stands for. */
function chords(spelled: string): Chord[] {
  const parts = spelled.split(/\+(?!$)/);
  const mods = { mod: false, shift: false, alt: false };
  let key = "";
  for (const p of parts) {
    if (p === "Mod") mods.mod = true;
    else if (p === "Shift") mods.shift = true;
    else if (p === "Alt") mods.alt = true;
    else key = p;
  }
  if (key === ARROWS) return ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map((k) => ({ key: k, code: k, ...mods }));
  if (key === "") return [{ key: "Meta", code: "MetaLeft", ...mods }];
  if (key === "Space") return [{ key: " ", code: "Space", ...mods }];
  if (key === "`") return [{ key: "`", code: "Backquote", ...mods }];
  if (/^[A-Z]$/.test(key)) return [{ key: mods.shift ? key : key.toLowerCase(), code: `Key${key}`, ...mods }];
  if (key === "Left" || key === "Right") return [{ key: `Arrow${key}`, code: `Arrow${key}`, ...mods }];
  return [{ key, code: "", ...mods }];
}

describe("the rows", () => {
  let acts: Record<keyof KeyActs, ReturnType<typeof vi.fn>>;
  let host: KeyHost;
  let el: HTMLElement, canvas: HTMLCanvasElement;
  let tidied: unknown[];
  let snap: { readonly current: SnapKeys };
  function Probe() {
    useBoardKeys(host);
    useTidyKeys((a) => { tidied.push(a); }, (t) => !t || t === document.body || t === host.canvasRef.current);
    useLineUpKey(() => { tidied.push("tidy up"); }, (t) => !t || t === document.body || t === host.canvasRef.current);
    snap = useSnapKeys();
    return null;
  }
  beforeEach(() => {
    acts = { makePart: vi.fn(),
      dispatch: vi.fn(), travel: vi.fn(), removeSelection: vi.fn(), reorderSelection: vi.fn(), nudge: vi.fn(), setTool: vi.fn(),
      setSelection: vi.fn(), setComposeFor: vi.fn(), quickAdd: vi.fn(), dateStep: vi.fn(() => true), duplicateSelection: vi.fn(), frame: vi.fn(), stack: vi.fn(), textStep: vi.fn(() => true), words: vi.fn(() => true), borrowKey: vi.fn(() => false), sayKey: vi.fn(() => false), laserKey: vi.fn(() => false), hopKey: vi.fn(() => false), cheerKey: vi.fn(() => false), peekKey: vi.fn(() => false), zoom: vi.fn(), pan: vi.fn(), walk: vi.fn(), voteKey: vi.fn(() => false), resize: vi.fn(), place: vi.fn(() => false), openThing: vi.fn(() => false), mindKey: vi.fn(() => false), putToolDown: vi.fn(() => false), stays: vi.fn(), flag: vi.fn(), focusKey: vi.fn(() => false),
    };
    const store = new Layout();
    store.update(new Map<ShapeId, Shape>([[A, rect()], [B, rect({ x: 300 })], [N, rect({ kind: "sticky", y: 300 })]]) as Doc);
    el = document.createElement("div");
    canvas = document.createElement("canvas");
    document.body.append(el, canvas);
    tidied = [];
    host = {
      acts: { current: acts as unknown as KeyActs }, mode: { current: { kind: "idle" } as Mode },
      canvasRef: { current: canvas }, layersRef: { current: null }, spaceDown: { current: false }, store: { current: store },
      selRef: { current: [A, B] }, roomRef: { current: { readOnly: false } as unknown as CanvasRoom },
      annotating: { current: { allowed: true, picking: false } }, tools: TOOL_ENTRIES,
    };
    act(() => { render(<Probe />, el); });
  });
  afterEach(() => { act(() => { render(null, el); }); el.remove(); canvas.remove(); });

  it("lists only keys the board answers", () => {
    const groups = shortcutGroups({ tools: TOOL_ENTRIES, readOnly: false, comment: true, vote: true, dates: true });
    expect(groups.map((g) => g.title)).toEqual(["Tools", "Edit", "Selection", "View"]);
    let checked = 0;
    for (const row of groups.flatMap((g) => g.rows)) {
      for (const spelled of row.keys) {
        if (ELSEWHERE.has(spelled)) continue;
        // Adding a connected shape and commenting need exactly one shape selected, typing one sticky; the rest work on two.
        host.selRef.current = spelled === "Enter" ? [N] : /Alt\+Arrow|^C$/.test(spelled) ? [A] : [A, B];
        for (const c of chords(spelled)) {
          for (const f of Object.values(acts)) f.mockClear();
          tidied = [];
          host.spaceDown.current = false;
          canvas.dispatchEvent(new KeyboardEvent("keydown", { key: c.key, code: c.code, metaKey: c.mod, shiftKey: c.shift, altKey: c.alt, bubbles: true, cancelable: true }));
          const acted = Object.entries(acts).some(([name, f]) => name !== "mindKey" && f.mock.calls.length > 0) || tidied.length > 0;
          const held = row.hold && (host.spaceDown.current || snap.current.mod || snap.current.off);
          expect(acted || held, `${row.label}: ${spelled}`).toBe(true);
          canvas.dispatchEvent(new KeyboardEvent("keyup", { key: c.key, code: c.code, bubbles: true }));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it("names every toolbar tool by its own key, and keeps the other listeners' keys", () => {
    const [tools] = shortcutGroups({ tools: TOOL_ENTRIES, readOnly: false, comment: false });
    expect(tools?.rows).toEqual(TOOL_ENTRIES.map((t) => ({ label: t.label, keys: [t.key.toUpperCase()] })));
    const view = shortcutGroups({ tools: TOOL_ENTRIES, readOnly: false, comment: false }).at(-1);
    expect(view?.rows[0]?.keys).toEqual([MENU_SHORTCUT, "/"]);
    expect(view?.rows[1]?.keys).toEqual([HELP_KEY]);
  });

  it("names Shift for dragging, drawing and resizing, and Shift does all three", () => {
    const view = shortcutGroups({ tools: TOOL_ENTRIES, readOnly: false, comment: false }).at(-1);
    const shift = view?.rows.filter((r) => r.keys.includes(SHIFT)).map((r) => [r.label, r.hold]);
    expect(shift).toEqual([["While dragging, move straight across or down", true], ["While drawing, keep a square or a straight line", true], ["While resizing, keep the proportions", true]]);
    const ctx = (tool: Ctx["tool"]): Ctx => ({ tool, selection: [], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: () => undefined, within: () => [] });
    const down: Input = { type: "down", at: { x: 0, y: 0 }, screen: { x: 0, y: 0 }, hit: null, handle: null, shift: true, pan: false };
    let m = step({ kind: "idle" }, down, ctx("rect")).mode;
    m = step(m, { type: "move", at: { x: 80, y: 30 }, screen: { x: 80, y: 30 } }, ctx("rect")).mode;
    expect(step(m, { type: "up" }, ctx("rect")).effects).toEqual([{ type: "create", kind: "rect", rect: { x: 0, y: 0, w: 80, h: 80 } }]);
    const resizing: Mode = { kind: "resizing", id: A, handle: "se", from: { x: 100, y: 50 }, start: { x: 0, y: 0, w: 100, h: 50 }, rot: 0,
      rect: { x: 0, y: 0, w: 100, h: 50 }, written: { x: 0, y: 0, w: 100, h: 50 }, writtenAt: 0 };
    const r = step(resizing, { type: "move", at: { x: 300, y: 60 }, screen: { x: 300, y: 60 }, shift: true }, ctx("select")).mode;
    expect(r.kind === "resizing" && r.rect.w / r.rect.h).toBe(2);
    const dragging: Mode = { kind: "dragging", ids: [A], from: { x: 0, y: 0 }, dx: 0, dy: 0, moved: false, written: { x: 0, y: 0 }, writtenAt: 0 };
    expect(step(dragging, { type: "move", at: { x: 60, y: 20 }, screen: { x: 60, y: 20 }, shift: true }, ctx("select")).mode).toMatchObject({ dx: 60, dy: 0 });
  });

  it("a view-only board lists no key that changes it", () => {
    const groups = shortcutGroups({ tools: TOOL_ENTRIES, readOnly: true, comment: true });
    expect(groups.map((g) => g.title)).toEqual(["Selection", "View"]);
    expect(shortcutGroups({ tools: TOOL_ENTRIES, readOnly: true, comment: true, find: false }).flatMap((g) => g.rows).some((r) => r.keys.includes("Mod+F"))).toBe(false);
    expect(groups.flatMap((g) => g.rows.map((r) => r.label))).toEqual(["Select the next shape", "Select the previous shape", "Select all", "Clear the selection", "Copy", "Command menu", "Keyboard shortcuts", "Menu for the selection or the board", "Move around the board, with nothing selected", "Go through the rows of Layers", "Drag to move around the board", "Find words on the board", "Zoom in", "Zoom out", "Zoom to fit", "Zoom to 100%", "Zoom to selection"]);
  });
});

describe("the sheet", () => {
  let el: HTMLElement, before: HTMLButtonElement, field: HTMLInputElement;
  let help: ReturnType<typeof useKeyboardHelp>;
  function Harness({ enabled = true }: { enabled?: boolean }) {
    help = useKeyboardHelp(enabled);
    return help.open ? <KeyboardHelpSheet groups={shortcutGroups({ tools: TOOL_ENTRIES, readOnly: false, comment: false })} onClose={help.close} /> : null;
  }
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"].canvas-keys:not([data-exit])');
  const press = (key: string, target: EventTarget, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => { target.dispatchEvent(e); });
    return e;
  };
  beforeEach(() => {
    el = document.createElement("div");
    before = document.createElement("button");
    field = document.createElement("input");
    document.body.append(before, field, el);
    act(() => { render(<Harness />, el); });
    before.focus();
  });
  afterEach(() => { act(() => { render(null, el); }); el.remove(); before.remove(); field.remove(); });

  it('opens on "?", closes on Escape, and hands focus back', async () => {
    expect(press("?", before, { shiftKey: true }).defaultPrevented).toBe(true);
    const s = sheet();
    expect(s?.getAttribute("aria-label")).toBe("Keyboard shortcuts");
    expect(s?.textContent).toContain("Tools");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const focused = document.activeElement;
    assert(focused, "Focus should move to the shortcuts sheet");
    expect(s?.contains(focused)).toBe(true);
    press("Escape", focused);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('"?" in the sheet closes it too, and a press outside closes it', () => {
    press("?", before, { shiftKey: true });
    const shortcuts = sheet();
    assert(shortcuts, "The shortcuts sheet should be open");
    press("?", shortcuts, { shiftKey: true });
    expect(sheet()).toBeNull();
    press("?", before, { shiftKey: true });
    act(() => { document.querySelector<HTMLElement>(".mini-scrim")?.click(); });
    expect(sheet()).toBeNull();
  });

  it("finds a key by what it does, by its group or by the key itself, and says when there is none", () => {
    press("?", before, { shiftKey: true });
    const box = () => sheet()!.querySelector("input")!;
    const find = (words: string) => { act(() => { box().value = words; box().dispatchEvent(new InputEvent("input", { bubbles: true })); }); return [...sheet()!.querySelectorAll("dt")].map((d) => d.textContent); };
    const all = sheet()!.querySelectorAll("dt").length;
    expect(find("front")).toEqual(["Bring to front"]);
    expect(find("sticky note")).toContain("Sticky note");
    expect(find("ctrl d")).toEqual(["Duplicate; again to repeat the step"]);
    expect(find("tools")).toHaveLength(TOOL_ENTRIES.length);
    // One letter is a key, not every row it is somewhere in.
    expect(find("d")).toEqual(["Diamond", "Duplicate; again to repeat the step", "Align right"]);
    expect(sheet()!.querySelector('[role="status"]')?.textContent).toBe("3 shortcuts");
    expect(find("nothing like it")).toEqual([]);
    expect(sheet()!.textContent).toContain('No shortcut matches "nothing like it"');
    // "?" is a letter there once something is typed; Escape empties the box before it closes the sheet.
    press("?", box(), { shiftKey: true });
    expect(sheet()).not.toBeNull();
    press("Escape", box());
    expect(sheet()).not.toBeNull();
    expect(sheet()!.querySelectorAll("dt")).toHaveLength(all);
    press("?", box(), { shiftKey: true });
    expect(sheet()).toBeNull();
  });

  it('leaves "?" alone while typing, with a modifier, or while presenting', () => {
    press("?", field, { shiftKey: true });
    press("?", before, { shiftKey: true, ctrlKey: true });
    expect(sheet()).toBeNull();
    act(() => { render(<Harness enabled={false} />, el); });
    press("?", before, { shiftKey: true });
    expect(sheet()).toBeNull();
  });

  it("is a row in the command menu", async () => {
    const row = commands.list().find((c) => c.id === "help.keys");
    expect(row?.label).toBe("Keyboard shortcuts");
    expect(row?.enabled?.({ presenting: true } as CommandContext)).toBe(false);
    await act(async () => { await row?.run({ presenting: false } as CommandContext); });
    expect(sheet()).not.toBeNull();
  });
});
