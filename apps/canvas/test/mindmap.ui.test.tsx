// @vitest-environment happy-dom
// Mind maps on screen (mindmap.tsx wired into App.tsx): a map built from the keyboard, the text field handing Enter and Tab
// to the map, an outline pasted onto the board, a node dragged onto another, and ordinary shapes keeping their keys.
// The room is the SDK's real personal one over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { commands, type CommandContext } from "../src/commands";
import { isBox, isConnector, validShape, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { reach } from "./fixtures/boardMenus";
import { isMindNode, mindForest } from "../src/mindTree";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let host: CollabHost;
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
/** What the room holds now, read through a second handle on the same store. */
const stored = async () => {
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  const doc = new Map(room.entries().map((e) => [e.id as ShapeId, e.value]));
  room.close();
  return doc;
};
/** The maps on the board as text: each node's label, its children in brackets, in order. */
const maps = async () => {
  const doc = await stored(), f = mindForest(doc);
  const show = (id: ShapeId): string => {
    const n = f.nodes.get(id), s = doc.get(id);
    const kids = n?.children.map(show) ?? [];
    return `${isBox(s) ? s.text ?? "" : "?"}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return f.roots.map(show).sort();
};
const boxOf = async (label: string) => {
  const s = [...(await stored()).values()].find((v) => isBox(v) && v.text === label);
  if (!isBox(s)) throw new Error(`no node "${label}"`);
  return s;
};
const mid = (b: BoxShape): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const lines = async () => [...(await stored()).values()].filter(isConnector).length;

beforeEach(async () => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  // One plain shape, far from the middle of the view, to show that the keys leave ordinary shapes alone.
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  await room.batch([{ op: "set", id: "me1:1", value: rect({ x: 600, y: 440, text: "plain" }) }]);
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
});
afterEach(() => { render(null, el); });

/** Plan with children A and B, B selected and nothing being typed. */
const plan = async () => {
  await click("New mind map");
  await type("Plan", "Tab");
  await type("A", "Enter");
  await key("Enter");
  await type("B", "Enter");
};

describe("building a mind map from the keyboard", () => {
  it("starts a root mid-view with its text open, and Tab while typing commits and adds a child", async () => {
    await click("New mind map");
    expect(field()).not.toBeNull();
    await type("Plan", "Tab");
    expect(field()?.value).toBe("");
    await type("A", "Enter");
    expect(field()).toBeNull();
    expect(await maps()).toEqual(["Plan(A)"]);
    const root = await boxOf("Plan");
    expect(isMindNode(root)).toBe(true);
    // The view is 800 by 600 from (-40, -40): its middle is (360, 260).
    expect(Math.abs(root.y + root.h / 2 - 260)).toBeLessThanOrEqual(1);
    expect(Math.abs(root.x + root.w / 2 - 360)).toBeLessThanOrEqual(1);
    expect(await lines()).toBe(1);
  });

  it.each(["Enter", "Tab"])("leaves the node editor open when an input method consumes %s", async candidateKey => {
    await plan();
    await key("F2");
    const editor = typing();
    const composing = new KeyboardEvent("keydown", { key: candidateKey, bubbles: true, cancelable: true, isComposing: false });
    Object.defineProperty(composing, "keyCode", { value: 229 });
    await act(() => {
      editor.value = "候";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(composing);
    });
    await tick();
    expect(composing.defaultPrevented).toBe(false);
    expect(field()).toBe(editor);
    expect(await maps()).toEqual(["Plan(A,B)"]);

    await type("候補", "Enter");
    expect(field()).toBeNull();
    expect(await maps()).toEqual(["Plan(A,候補)"]);
  });

  it("adds siblings below with Enter and above with Shift+Enter, and children with Tab", async () => {
    await plan();
    expect(await maps()).toEqual(["Plan(A,B)"]);
    await key("Enter", { shiftKey: true });
    await type("Between", "Enter");
    expect(await maps()).toEqual(["Plan(A,Between,B)"]);
    await key("Tab");
    await type("Deep", "Enter");
    expect(await maps()).toEqual(["Plan(A,Between(Deep),B)"]);
    expect(await lines()).toBe(4);
  });

  it("walks the tree with the arrows, and F2 or a character opens the text", async () => {
    await plan();
    await key("ArrowUp");
    await key("F2");
    expect(typing().value).toBe("A");
    await type("A", "Enter");
    await key("ArrowLeft");
    await key("F2");
    expect(typing().value).toBe("Plan");
    await type("Plan", "Enter");
    await key("ArrowRight");
    await key("x");
    expect(typing().value).toBe("x");
    await type("xy", "Enter");
    expect((await maps())[0]).toMatch(/^Plan\((xy,[AB]|[AB],xy)\)$/);
  });

  it("reorders with Alt+Up and Alt+Down", async () => {
    await plan();
    await key("ArrowUp", { altKey: true });
    expect(await maps()).toEqual(["Plan(B,A)"]);
    await key("ArrowDown", { altKey: true });
    expect(await maps()).toEqual(["Plan(A,B)"]);
  });

  it("deletes a node with its branch in one undo step", async () => {
    await plan();
    await key("Tab");
    await type("B1", "Enter");
    await key("ArrowLeft");
    await key("Delete");
    expect(await maps()).toEqual(["Plan(A)"]);
    expect(await lines()).toBe(1);
    await key("z", { ctrlKey: true });
    expect(await maps()).toEqual(["Plan(A,B(B1))"]);
    expect(await lines()).toBe(3);
  });

  it("deleting a branch keeps a locked node in it, and > makes the words of a node larger rather than typing", async () => {
    await plan();
    await key("Tab");
    await type("B1", "Enter");
    await key(">", { shiftKey: true });
    expect((await boxOf("B1")).textSize).toBe("large");
    await act(async () => { await commands.list().find((c) => c.id === "layers.lock")?.run({} as CommandContext); });
    await key("ArrowLeft");
    await key("Delete");
    expect((await maps()).sort()).toEqual(["B1", "Plan(A)"]);
  });

  it("Shift+L locks a selected node and Shift+H hides it, and any other letter still starts its words", async () => {
    await plan();
    await key("Tab");
    await type("B1", "Enter");
    await key("L", { shiftKey: true });
    expect(field()).toBeNull();
    await vi.waitFor(async () => expect((await boxOf("B1")).locked).toBe(true));
    await key("L", { shiftKey: true });
    await vi.waitFor(async () => expect((await boxOf("B1")).locked).toBeUndefined());
    await key("l");
    expect(typing().value).toBe("l");
    await type("B2", "Enter");
    await key("H", { shiftKey: true });
    await vi.waitFor(async () => expect((await boxOf("B2")).hidden).toBe(true));
  });

  it("folds a branch with Ctrl+. and brings it back, keeping what is under it", async () => {
    await plan();
    await key("Tab");
    await type("B1", "Enter");
    await key("ArrowLeft");
    await key(".", { ctrlKey: true });
    expect((await boxOf("B")).mind?.folded).toBe(true);
    expect(await maps()).toEqual(["Plan(A,B(B1))"]);
    await key(".", { ctrlKey: true });
    expect((await boxOf("B")).mind?.folded).toBeUndefined();
  });

  it("lays the map out again when text makes a node wider, in the step that changed the text", async () => {
    await plan();
    const before = await boxOf("A");
    await key("ArrowLeft");
    await key("F2");
    await type("A plan with a much longer name", "Enter");
    const root = await boxOf("A plan with a much longer name"), after = await boxOf("A");
    expect(root.w).toBeGreaterThan(before.w);
    expect(after.x).toBeGreaterThanOrEqual(root.x + root.w);
    await key("z", { ctrlKey: true });
    expect((await boxOf("A")).x).toBe(before.x);
    expect((await boxOf("Plan")).text).toBe("Plan");
  });
});

describe("shapes that are not mind map nodes", () => {
  it("keep today's keys: Tab and Enter add nothing, Enter opens their words, and a character opens no text", async () => {
    await press(650, 490);
    const before = (await stored()).size;
    await key("Tab");
    await key("x");
    await key("F2");
    expect(field()).toBeNull();
    await key("Enter");
    const words = field();
    expect(words).not.toBeNull();
    await act(async () => { words?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(field()).toBeNull());
    expect((await stored()).size).toBe(before);
    expect(await maps()).toEqual([]);
    await key("Delete");
    expect((await stored()).size).toBe(before - 1);
  });
});

describe("a checklist in a sticky note", () => {
  it("ticks the box that is pressed, in one undo step, and leaves the rest of the note to a drag or a press", async () => {
    const shared = await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" });
    await shared.batch([{ op: "set", id: "me1:9", value: rect({ kind: "sticky", x: 100, y: 100, w: 200, h: 160, text: "[] Milk\n[] Eggs" }) }]);
    shared.close();
    // Opened again, with the note on it.
    render(null, el);
    await act(async () => { render(<App />, el); });
    await tick(40);
    const words = async () => { const s = (await stored()).get("me1:9" as ShapeId); return isBox(s) ? s.text : undefined; };
    // Two lines of 20.8 in the middle of 160: the first runs from 159 to 180 on the board. Its box is left of the middle.
    const xs = Array.from({ length: 14 }, (_, i) => 200 - i * 6);
    let box = 0;
    for (const x of xs) { await press(x, 170); if ((await words()) !== "[] Milk\n[] Eggs") { box = x; break; } }
    expect(await words()).toBe("[x] Milk\n[] Eggs");
    await key("z", { ctrlKey: true });
    expect(await words()).toBe("[] Milk\n[] Eggs");
    // Dragged by its box, the note moves and nothing is ticked.
    await drag([box, 170], [box + 40, 170]);
    expect(await words()).toBe("[] Milk\n[] Eggs");
    const moved = (await stored()).get("me1:9" as ShapeId);
    expect(isBox(moved) && moved.x).toBeGreaterThan(100);
  });
});

describe("outlines and dragging", () => {
  it("pastes an indented outline as a mind map", async () => {
    await paste("- Plan\n  - Build\n    - Parser\n  - Ship");
    expect(await maps()).toEqual(["Plan(Build(Parser),Ship)"]);
    expect(await lines()).toBe(3);
  });

  it("leaves a single pasted line alone", async () => {
    await paste("just some words");
    expect(await maps()).toEqual([]);
  });

  it("hangs a node dragged onto another under it, with its branch", async () => {
    await plan();
    await key("Tab");
    await type("B1", "Enter");
    const a = await boxOf("A"), b = await boxOf("B");
    await drag(mid(b), mid(a));
    expect(await maps()).toEqual(["Plan(A(B(B1)))"]);
    expect(await lines()).toBe(3);
  });

  it("makes a branch dragged onto empty space a map of its own", async () => {
    await plan();
    const b = await boxOf("B");
    await drag(mid(b), [60, 60]);
    expect(await maps()).toEqual(["B", "Plan(A)"]);
    expect(await lines()).toBe(1);
  });
});

// Escape in the text field finishes the edit and keeps what was typed, the same way for every kind of text the board
// has. It is one field (App.tsx), left by blurring it, so nothing typed is ever thrown away by a key; undo takes it back.
describe("Escape in the text field keeps the text", () => {
  const dbl = async (wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: wx + 40, clientY: wy + 40, bubbles: true })); });
    await tick();
  };

  it.each(["event flag", "composition lifecycle"] as const)("keeps IME Escape in the text editor: %s", async (mode) => {
    await dbl(650, 490);
    const input = typing();
    expect(document.activeElement).toBe(input);
    if (mode === "composition lifecycle") {
      await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    }
    await type("へんか");
    const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: mode === "event flag" });
    await act(() => { input.dispatchEvent(escapeKey); });
    await tick();
    const saved = (await stored()).get("me1:1" as ShapeId);
    expect(isBox(saved) && saved.text, "IME Escape must not share unfinished text").toBe("plain");
    expect(escapeKey.defaultPrevented).toBe(false);
    expect(field()).toBe(input);
    expect(document.activeElement).toBe(input);

    await act(() => {
      input.value = "変換した文章";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await tick();
    expect(field()).toBeNull();
    expect((await boxOf("変換した文章")).kind).toBe("rect");
  });

  it("keeps a shape's text, and undo puts the old text back", async () => {
    await dbl(650, 490);
    expect(typing().value).toBe("plain");
    await type("plain, then more", "Escape");
    expect(field()).toBeNull();
    expect((await boxOf("plain, then more")).kind).toBe("rect");
    expect(document.activeElement, "explicit keyboard finish returns focus to the board").toBe(canvas());
    await key("z", { ctrlKey: true });
    expect((await boxOf("plain")).kind).toBe("rect");
  });

  it.each(["Escape", "Enter"] as const)("keeps a mind map label and stage focus after %s", async (finish) => {
    await plan();
    await key("F2");
    await type("B2", finish);
    expect(field()).toBeNull();
    expect(await maps()).toEqual(["Plan(A,B2)"]);
    expect(document.activeElement, "explicit keyboard finish returns focus to the board").toBe(canvas());
  });

  it("keeps click-away focus and still focuses a new child after Tab", async () => {
    await dbl(650, 490);
    await type("Click away");
    const other = el.querySelector<HTMLButtonElement>('button[aria-label="More"]');
    if (!other) throw new Error("missing More button");
    await act(() => other.focus());
    await tick();
    expect(field()).toBeNull();
    expect((await boxOf("Click away")).kind).toBe("rect");
    expect(document.activeElement).toBe(other);

    await click("New mind map");
    await type("Plan", "Tab");
    const child = typing();
    expect(document.activeElement).toBe(child);
    await type("Child", "Enter");
    expect(await maps()).toEqual(["Plan(Child)"]);
  });

  it("keeps a connector's label", async () => {
    await click("New mind map");
    await type("Plan", "Tab");
    await type("A", "Enter");
    const from = await boxOf("Plan"), to = await boxOf("A");
    await dbl((from.x + from.w + to.x) / 2, mid(from)[1]);
    expect(typing().value).toBe("");
    await type("leads to", "Escape");
    expect(field()).toBeNull();
    expect([...(await stored()).values()].filter(isConnector).map((c) => c.text)).toEqual(["leads to"]);
  });

  it("a frame has no text of its own: a double-click on its name names it, and one inside it starts a text box there", async () => {
    await key("f");
    await drag([0, 0], [200, 150]);
    expect([...(await stored()).values()].some((v) => v.kind === "frame")).toBe(true);
    await dbl(4, -8);
    expect(field()).toBeNull();
    const name = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Frame name"]');
    expect(name).not.toBeNull();
    await act(async () => { name?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await dbl(100, 75);
    expect(field()?.value).toBe("");
    expect([...(await stored()).values()].filter((v) => v.kind === "frame")).toHaveLength(1);
  });
});
