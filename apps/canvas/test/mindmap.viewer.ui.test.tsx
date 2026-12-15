// @vitest-environment happy-dom
// Mind maps on a board that is view-only (mindmap.tsx wired into App.tsx): the arrows still walk the map, and every
// key, drag, paste and command that would change it does nothing and sends nothing. The map is built by a member's
// Canvas first, through the same keys, then the same person opens the board again with a viewer's access; a teammate's
// room beside it shows what the board holds and what the viewer has selected.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isBox, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { moreOffers, reach } from "./fixtures/boardMenus";
import { mindForest } from "../src/mindTree";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, o: PointerEventInit = {}) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, ...o })); });
};
const press = async (wx: number, wy: number) => { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); };
const drag = async (from: [number, number], to: [number, number]) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick();
};
/** A key pressed with the board focused. */
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); };
const field = () => el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text"]');
const typing = () => { const f = field(); if (!f) throw new Error("no text field is open"); return f; };
/** Types into the open text field, then presses `k` in it. */
const type = async (text: string, k?: string) => {
  const f = typing();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  if (k) await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await tick();
};
const click = async (label: string) => {
  const b = [...el.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label) ?? await reach(label, el);
  if (!b) throw new Error(`no button "${label}"`);
  await act(async () => { b.click(); });
  await tick();
};
const paste = async (text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? text : "") } });
  await act(async () => { document.body.dispatchEvent(e); });
  await tick(40);
};

let net: ReturnType<typeof relay>;
/** A teammate's room on the same board: what it holds, and who has what selected. */
let asha: CanvasRoom;
/** What has been sent to the portal when the viewer's Canvas is up. */
let sent: number;
const mount = async (role: CollabRole) => {
  mocks.collab = fakeCollab(teamScope(role), net).collab;
  await act(async () => { render(<App />, el); });
  await tick(40);
};
const stored = () => new Map(asha.entries().map((e) => [e.id as ShapeId, e.value]));
/** The maps on the board as text: each node's label, its children in brackets, in order. */
const maps = () => {
  const doc = stored(), f = mindForest(doc);
  const show = (id: ShapeId): string => {
    const n = f.nodes.get(id), s = doc.get(id);
    const kids = n?.children.map(show) ?? [];
    return `${isBox(s) ? s.text ?? "" : "?"}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return f.roots.map(show).sort();
};
const boxOf = (label: string): BoxShape & { id: ShapeId } => {
  const e = asha.entries().find((v) => isBox(v.value) && v.value.text === label);
  if (!e || !isBox(e.value)) throw new Error(`no node "${label}"`);
  return { ...e.value, id: e.id as ShapeId };
};
const mid = (b: BoxShape): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
/** The board as the portal holds it, to compare before and after. */
const board = () => JSON.stringify(asha.entries().map((e) => [e.id, e.seq, e.value]).sort());
/** The labels of the nodes the viewer has selected, as the teammate sees them. */
const selected = async () => {
  await tick(150);
  const doc = stored();
  return (asha.presence().find((p) => p.id === "usr_me")?.selection ?? []).map((id) => { const s = doc.get(id as ShapeId); return isBox(s) ? s.text : "?"; });
};
/** The command menu's offers for `query`. */
const offers = async (query: string) => {
  await key("j", { ctrlKey: true });
  const input = document.body.querySelector<HTMLInputElement>('input[role="combobox"]');
  if (!input) throw new Error("the command menu did not open");
  await act(async () => { input.value = query; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
  const found = [...document.body.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await tick(10);
  return found;
};
/** Nothing was written: the board is as it was, and nothing more reached the portal. */
const untouched = (before: string) => {
  expect(field()).toBeNull();
  expect(net.log.length).toBe(sent);
  expect(board()).toBe(before);
};

/** Plan with children A and B, and B1 under B, built by a member; then the same board opened view-only. */
beforeEach(async () => {
  net = relay();
  await mount("member");
  await click("New mind map");
  await type("Plan", "Tab");
  await type("A", "Enter");
  await key("Enter");
  await type("B", "Enter");
  await key("Tab");
  await type("B1", "Enter");
  render(null, el);
  const c = fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  asha = (await c.collab.room<Shape, never>("canvas")) as CanvasRoom;
  await tick(40);
  expect(maps()).toEqual(["Plan(A,B(B1))"]);
});
afterEach(() => { render(null, el); asha.close(); mocks.collab = undefined; });

describe("a mind map on a view-only board", () => {
  beforeEach(async () => {
    await mount("viewer");
    sent = net.log.length;
  });

  it("is shown without the tools that make one", async () => {
    expect(el.querySelector(".collab-pill")?.textContent).toContain("View only");
    expect([...el.querySelectorAll("button")].some((b) => b.textContent?.trim() === "New mind map" || b.getAttribute("aria-label") === "New mind map")).toBe(false);
    expect(await moreOffers("New mind map", el)).toBe(false);
  });

  it("walks the tree with the arrows, sending nothing", async () => {
    const before = board();
    await press(...mid(boxOf("Plan")));
    expect(await selected()).toEqual(["Plan"]);
    await key("ArrowRight");
    expect(await selected()).toEqual(["A"]);
    await key("ArrowDown");
    expect(await selected()).toEqual(["B"]);
    await key("ArrowRight");
    expect(await selected()).toEqual(["B1"]);
    await key("ArrowLeft");
    expect(await selected()).toEqual(["B"]);
    await key("ArrowUp");
    expect(await selected()).toEqual(["A"]);
    await key("ArrowLeft");
    expect(await selected()).toEqual(["Plan"]);
    untouched(before);
  });

  const KEYS: [string, string, KeyboardEventInit][] = [
    ["Tab", "Tab", {}], ["Enter", "Enter", {}], ["Shift+Enter", "Enter", { shiftKey: true }], ["F2", "F2", {}], ["a character", "x", {}],
    ["Delete", "Delete", {}], ["Backspace", "Backspace", {}], ["Alt+Up", "ArrowUp", { altKey: true }], ["Alt+Down", "ArrowDown", { altKey: true }],
    ["Ctrl+.", ".", { ctrlKey: true }], ["Cmd+.", ".", { metaKey: true }],
  ];
  it.each(KEYS)("%s on a selected node does nothing and writes nothing", async (_name, k, o) => {
    const before = board();
    await press(...mid(boxOf("B")));
    expect(await selected()).toEqual(["B"]);
    await key(k, o);
    await tick(60);
    untouched(before);
    expect(await selected()).toEqual(["B"]);
  });

  it("a node dragged onto another, or out onto empty space, stays where it hangs", async () => {
    const before = board();
    await drag(mid(boxOf("B")), mid(boxOf("A")));
    await drag(mid(boxOf("B")), [60, 60]);
    await tick(60);
    untouched(before);
    expect(maps()).toEqual(["Plan(A,B(B1))"]);
  });

  it("a pasted outline adds no map", async () => {
    const before = board();
    await paste("- Launch\n  - Build\n  - Ship");
    await tick(60);
    untouched(before);
    expect(maps()).toEqual(["Plan(A,B(B1))"]);
  });

  it.each(["newer copy", "replacement", "current copy"] as const)("keeps Canvas outline fallback with the current viewer request (%s)", async change => {
    const before = board();
    let reject!: (error: Error) => void;
    const held = new Promise<void>((_resolve, fail) => { reject = fail; });
    let fakeClipboard = "previous clipboard contents";
    const write = vi.fn(async (text: string) => { fakeClipboard = text; }).mockReturnValueOnce(held);
    const fallback = vi.fn(() => {
      fakeClipboard = document.querySelector<HTMLTextAreaElement>('textarea[readonly][style*="position: fixed"]')?.value ?? "";
      return true;
    });
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const previousExec = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
    const notices = vi.mocked(mini.ui.toast);
    const copy = async (name: string) => {
      await press(...mid(boxOf(name)));
      await key("j", { ctrlKey: true });
      const search = document.body.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!search) throw new Error("missing command search");
      await act(() => { search.value = "Copy as outline"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      await tick(10);
      await act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      await tick();
    };
    try {
      await copy("A");
      expect(write).toHaveBeenCalledTimes(1);
      const oldText = write.mock.calls[0]?.[0];
      expect(oldText).toContain("A");
      if (change === "newer copy") {
        await copy("B");
        expect(write).toHaveBeenCalledTimes(2);
        expect(fakeClipboard).toContain("B1");
      } else if (change === "replacement") {
        await act(() => net.replace());
        expect(await selected()).toEqual([]);
      }
      const latest = fakeClipboard, priorNotices = notices.mock.calls.length;
      await act(async () => { reject(new Error("Fake clipboard refused")); await held.catch(() => {}); });
      if (change === "current copy") {
        expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
        expect(fakeClipboard).toBe(oldText);
        expect(notices.mock.calls.slice(priorNotices)).toEqual([["Copied the branch as an outline."]]);
      } else {
        expect(fallback).not.toHaveBeenCalled();
        expect(fakeClipboard).toBe(latest);
        expect(notices.mock.calls).toHaveLength(priorNotices);
      }
      untouched(before);
    } finally {
      reject(new Error("End of fake clipboard fixture"));
      if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (previousExec) Object.defineProperty(document, "execCommand", previousExec);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("the command menu offers neither a new map, a pasted one, nor a direction to grow in", async () => {
    const before = board();
    await press(...mid(boxOf("Plan")));
    expect(await selected()).toEqual(["Plan"]);
    expect(await offers("New mind map")).not.toContain("New mind map");
    expect(await offers("Paste as mind map")).not.toContain("Paste as mind map");
    expect((await offers("Mind map: grow")).filter((o) => o.includes("Mind map: grow"))).toEqual([]);
    // Reading the map out is still there: it changes nothing.
    expect((await offers("Copy as outline")).some((o) => o.includes("Copy as outline"))).toBe(true);
    untouched(before);
  });
});

describe("the same map for someone who can edit", () => {
  // The other half of the viewer's test above: the menu does hold these commands, and the keys do write.
  it("is offered the commands and can change it", async () => {
    await mount("member");
    sent = net.log.length;
    await press(...mid(boxOf("Plan")));
    expect((await offers("New mind map")).some((o) => o.includes("New mind map"))).toBe(true);
    expect((await offers("Paste as mind map")).some((o) => o.includes("Paste as mind map"))).toBe(true);
    expect((await offers("Mind map: grow")).filter((o) => o.includes("Mind map: grow")).length).toBe(5);
    await press(...mid(boxOf("B")));
    await key("Delete");
    await tick(40);
    expect(maps()).toEqual(["Plan(A)"]);
    expect(net.log.length).toBeGreaterThan(sent);
  });
});
