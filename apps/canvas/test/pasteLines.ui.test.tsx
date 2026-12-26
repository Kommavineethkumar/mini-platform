// @vitest-environment happy-dom
// Several lines pasted while typing in a sticky note (pasteLines.ts): kept as pasted, and offered as notes of their own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle: () => () => {},
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { LIST_GAP } from "../src/listNotes";
import { linesPasted, pasteOffer, splitNoteOps, withoutPaste } from "../src/pasteLines";
import { applyOp, validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the board"); return v; };

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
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
const note = (o: Partial<Shape> = {}): Shape => ({ ...rect({ kind: "sticky", w: 160, h: 160, fill: "progress", stroke: "none" }), ...o });
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = (name: string) => createCollabRoom<Shape, never>(host, name, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const mount = async (params: Record<string, unknown> = {}) => { mocks.params = params; await act(async () => { render(<App />, el); }); await vi.waitFor(() => expect(el.querySelector("canvas")?.getAttribute("aria-label")).toMatch(/2 shapes/)); };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.setTitle = vi.fn();
  const shared = await room("canvas");
  await shared.batch([{ op: "set", id: "me1:1", value: note({ fill: "ok" }) }, { op: "set", id: "me1:2", value: rect({ x: 900 }) }]);
  shared.close();
});
afterEach(() => { render(null, el); });


const A = "a:1" as ShapeId, B = "a:2" as ShapeId, F = "a:3" as ShapeId;
const split = (o: Record<string, Shape>, pasted: string, id = A, tall?: number) => {
  const l = new Layout(new Map(Object.entries(o)) as Doc);
  let n = 100;
  const made = splitNoteOps(l, id, pasted, () => `a:${++n}` as ShapeId, tall);
  return made && { ...made, doc: made.ops.reduce(applyOp, l.doc) };
};
const FIVE = "One\nTwo\nThree\nFour\nFive";

describe("what is offered", () => {
  it("is a note for each line, never for one line or for text that would lose words", () => {
    expect(pasteOffer(FIVE)).toEqual({ words: "Pasted 5 lines.", make: "Make 5 notes" });
    expect(pasteOffer("- One\r\n- Two\r\n")?.make).toBe("Make 2 notes");
    for (const t of ["One line", "One\n", "\n\n", Array.from({ length: 130 }, (_, i) => `n${i}`).join("\n"), `${"x".repeat(100_000)}\ny`]) expect(linesPasted(t)).toBeNull();
  });

  it("finds the pasted text among the rest, and not once it was changed", () => {
    expect(withoutPaste(`Plan\n${FIVE}`, FIVE.replaceAll("\n", "\r\n"))).toBe("Plan");
    expect(withoutPaste(FIVE, FIVE)).toBe("");
    expect(withoutPaste("One\nTwo!", "One\nTwo")).toBe("!");
    expect(withoutPaste("One, Two", "One\nTwo")).toBeNull();
  });
});

describe("making the notes", () => {
  it("turns the note itself into the first, where it stands and in its colour", () => {
    const made = must(split({ [A]: note({ x: 40, y: 20, h: 300, fill: "ok", text: "One\nTwo\nThree" }) }, "One\nTwo\nThree"));
    expect(made.top).toHaveLength(3);
    expect(made.top).toContain(A);
    expect(made.top.map((id) => { const s = must(made.doc.get(id)) as Shape; expect(validShape(id, s)).toBeNull(); return [s.text, s.x, s.y, s.h, s.fill]; }))
      .toEqual([["One", 40, 20, 160, "ok"], ["Two", 40 + 160 + LIST_GAP, 20, 160, "ok"], ["Three", 40 + 2 * (160 + LIST_GAP), 20, 160, "ok"]]);
  });

  it("gives every note the size of the one they came from, not what it grew to", () => {
    const size = (made: ReturnType<typeof split>) => must(made).top.map((id) => { const s = must(made).doc.get(id) as Shape; return [s.x, s.w, s.h]; });
    expect(size(split({ [A]: note({ w: 240, h: 200, text: "One\nTwo" }) }, "One\nTwo"))).toEqual([[0, 240, 200], [240 + LIST_GAP, 240, 200]]);
    expect(size(split({ [A]: note({ w: 240, h: 500, text: "One\nTwo" }) }, "One\nTwo", A, 120))).toEqual([[0, 240, 120], [240 + LIST_GAP, 240, 120]]);
    // A line too long for that is not cut: its note alone is taller.
    const long = "word ".repeat(60).trim();
    const [, tall] = size(split({ [A]: note({ w: 100, h: 100, text: `One\n${long}` }) }, `One\n${long}`));
    expect(tall?.[2]).toBeGreaterThan(160);
  });

  it("lands on nothing, wherever other shapes are, with nine lines in three even rows", () => {
    const nine = Array.from({ length: 9 }, (_, i) => `n${i}`).join("\n"), C = "a:4" as ShapeId;
    const made = must(split({ [A]: note({ w: 120, h: 120, text: nine }), [B]: rect({ x: 150, y: 300 }), [C]: rect({ x: 300, y: 500, w: 50, h: 50 }) }, nine));
    const all = [...made.doc.entries()].flatMap(([id, s]) => (s.kind === "sticky" || s.kind === "rect" ? [{ id, ...(s as Shape) }] : []));
    for (const a of all) for (const b of all) if (a.id < b.id) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} on ${b.id}`).toBe(false);
    const made9 = made.top.map((id) => made.doc.get(id) as Shape);
    expect(new Set(made9.map((s) => s.x)).size).toBe(3);
    expect(new Set(made9.map((s) => s.y)).size).toBe(3);
  });

  it("leaves a note its other words and puts the rest beside it, clear of what is there", () => {
    const made = must(split({ [A]: note({ text: "Plan\nOne\nTwo" }), [B]: rect({ x: 200, h: 100 }) }, "One\nTwo"));
    expect((made.doc.get(A) as Shape).text).toBe("Plan");
    expect(made.top.map((id) => { const s = made.doc.get(id) as Shape; return [s.text, s.x, s.y]; })).toEqual([["One", 184, 100 + LIST_GAP], ["Two", 368, 100 + LIST_GAP]]);
  });

  it("stays in a frame with room for them, and goes under one without", () => {
    const into = { id: F, pos: "V" }, held = note({ x: 24, y: 24, text: "One\nTwo", parent: into });
    const wide = must(split({ [F]: rect({ kind: "frame", w: 600, h: 400 }), [A]: held }, "One\nTwo"));
    expect(wide.top.map((id) => (wide.doc.get(id) as Shape).parent.id)).toEqual([F, F]);
    const small = must(split({ [F]: rect({ kind: "frame", x: 1000, w: 200, h: 200 }), [A]: held }, "One\nTwo"));
    expect(small.top.map((id) => { const s = small.doc.get(id) as Shape; return [s.parent.id, s.x, s.y]; })).toEqual([["root", 1000, 200 + LIST_GAP], ["root", 1184, 200 + LIST_GAP]]);
  });

  it("does nothing once the note is gone or says something else", () => {
    expect(split({ [A]: note({ text: "Other" }) }, FIVE)).toBeNull();
    expect(split({ [B]: note() }, FIVE)).toBeNull();
  });
});

describe("on the board", () => {
  const stage = () => el.querySelector("canvas") as HTMLCanvasElement;
  const field = () => el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
  const button = (words: string) => [...el.querySelectorAll<HTMLButtonElement>(".mini-toast button")].find((b) => b.textContent === words);
  const type = async (text: string) => { const f = must(field()); await act(async () => { f.value = text; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
  const notes = async () => { const r = await room("canvas"); const all = r.entries().map((e) => e.value as Shape).filter((s) => s.kind === "sticky").sort((a, b) => a.x - b.x); r.close(); return all.map((s) => s.text); };
  const paste = async (text: string) => {
    await mount();
    await act(async () => { for (const t of ["pointerdown", "pointerup"]) stage().dispatchEvent(new PointerEvent(t, { clientX: 100, clientY: 100, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
    await act(async () => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(field()).not.toBeNull());
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const e = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    await act(async () => { must(field()).dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    await type(text);
  };
  const leave = () => act(async () => { must(field()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

  it("offers the notes, makes them, and one undo puts the pasted words back in the note", async () => {
    await paste("One\nTwo\nThree");
    await vi.waitFor(() => expect(button("Make 3 notes")).toBeTruthy());
    await act(async () => { must(field()).blur(); must(button("Make 3 notes")).click(); });
    await vi.waitFor(async () => expect(await notes()).toEqual(["One", "Two", "Three"]));
    expect(document.activeElement).toBe(stage());
    await vi.waitFor(() => expect(button("Make 3 notes")).toBeUndefined());
    await act(async () => { must(el.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')).click(); });
    await vi.waitFor(async () => expect(await notes()).toEqual(["One\nTwo\nThree"]));
  });

  it("keeps the text as pasted when the offer is left alone, and withdraws it once the lines are changed", async () => {
    await paste("One\nTwo");
    await vi.waitFor(() => expect(button("Make 2 notes")).toBeTruthy());
    await type("One and Two");
    await vi.waitFor(() => expect(el.querySelector(".toast-wrap:not([data-leaving])")).toBeNull());
    await type("One\nTwo");
    await leave();
    await vi.waitFor(async () => expect(await notes()).toEqual(["One\nTwo"]));
  });

  it("a pasted list with boxes stays one checklist, with the notes beside it as an offer, and Undo takes it back", async () => {
    expect(pasteOffer("[] Milk\n[x] Eggs")).toEqual({ words: "Pasted as one checklist.", make: "Make 2 notes" });
    await mount();
    const list = "- [ ] Milk\n- [x] Eggs\n- [ ] Jam", data = new DataTransfer();
    data.setData("text/plain", list);
    const e = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    await act(async () => { stage().dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    await vi.waitFor(async () => expect((await notes()).filter(Boolean)).toEqual([list]));
    await vi.waitFor(() => expect(button("Make 3 notes")).toBeTruthy());
    await act(async () => { must(button("Make 3 notes")).click(); });
    await vi.waitFor(async () => expect((await notes()).filter(Boolean).sort()).toEqual(["Eggs", "Jam", "Milk"]));
  });

  it("Enter in a checklist starts the next box and ends the list on an empty one, and Mod+Enter ticks the line", async () => {
    await mount();
    await act(async () => { for (const t of ["pointerdown", "pointerup"]) stage().dispatchEvent(new PointerEvent(t, { clientX: 100, clientY: 100, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
    await act(async () => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(field()).not.toBeNull());
    const press = async (key: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }); await act(async () => { must(field()).dispatchEvent(e); }); return e.defaultPrevented; };
    const end = () => must(field()).setSelectionRange(must(field()).value.length, must(field()).value.length);
    await type("Milk"); end();
    expect(await press("Enter")).toBe(false);
    await type("[] Milk"); end();
    expect(await press("Enter")).toBe(true);
    expect(must(field()).value).toBe("[] Milk\n[] ");
    expect(must(field()).selectionStart).toBe(11);
    expect(await press("Enter", { shiftKey: true })).toBe(false);
    expect(await press("Enter")).toBe(true);
    expect(must(field()).value).toBe("[] Milk\n");
    must(field()).setSelectionRange(5, 5);
    expect(await press("Enter", { ctrlKey: true })).toBe(true);
    expect(must(field()).value).toBe("[x] Milk\n");
    expect(el.querySelector('.sr-only[role="status"]')?.textContent).toContain("Milk: done.");
    await leave();
    await vi.waitFor(async () => expect((await notes()).filter(Boolean)[0]?.trim()).toBe("[x] Milk"));
  });
});
