// @vitest-environment happy-dom
// Mermaid in and out of the board, as the person meets it (mermaid.tsx): a flowchart pasted onto the board becomes shapes
// in one undo step and other text is left alone; "Import Mermaid" in the command menu opens a dialog that says what the
// text would add and what it could not read; and "Copy as Mermaid" writes the board, or the selection, to the clipboard.
// The rooms are the SDK's real personal ones over a fake kv, so every shape written has passed the room's validation.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void, toast: (() => {}) as (...a: unknown[]) => void }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: (...a: unknown[]) => mocks.toast(...a) },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isConnector, validShape, type BoxShape as Shape, type Shape as AnyShape } from "../src/model";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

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
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

let scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = (name: string) => createCollabRoom<Shape, never>(host, name, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Expected ${what}.`); return v; };
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };
const shapes = async (): Promise<AnyShape[]> => { const r = await room("canvas"); const out = r.entries().map((e) => e.value as unknown as AnyShape); r.close(); return out; };
const boxes = async () => (await shapes()).filter((s): s is Shape => !isConnector(s));
const lines = async () => (await shapes()).filter(isConnector);
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};
/** A paste of `text` on `on`. Returns whether the Canvas took it. */
const paste = async (text: string, on: EventTarget = document.body) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (type: string) => (type === "text/plain" ? text : "") } });
  await act(async () => { on.dispatchEvent(e); });
  await tick(40);
  return e.defaultPrevented;
};
const typeInto = async (input: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
};
const dialog = () => document.querySelector<HTMLElement>(".canvas-mermaid");
const commandSearch = () => el.querySelector<HTMLInputElement>('input[aria-label="Search commands"]');
const area = () => need(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mermaid text"]'), "the Mermaid field");
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent ?? "").trim() === label), `button "${label}"`);
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(40); };
const openImport = async () => {
  await key("j", { ctrlKey: true });
  await typeInto(need(el.querySelector<HTMLInputElement>('input[role="combobox"]'), "the menu's field"), "Import Mermaid");
  await key("Enter", {}, need(el.querySelector<HTMLInputElement>('input[role="combobox"]'), "the menu's field"));
  await tick(20);
};
const toast = () => el.querySelector(".toast-wrap")?.textContent ?? null;

const FLOW = "flowchart LR\n  a[Start] --> b{Ok?}\n  b -->|yes| c([Done])";
let writeText: ReturnType<typeof vi.fn>;
/** Who hears the host's scope changes (a sign-in settling, a role changing). */
const scopeHeard = new Set<(s: CollabScope) => void>();
/** While set, a room the app asks for is not handed over until it settles: the board is being opened again. */
let reopening: Promise<void> | null = null;

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: (fn) => { scopeHeard.add(fn); return () => { scopeHeard.delete(fn); }; }, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => { const r = createCollabRoom(host, name, opts); return reopening ? reopening.then(() => r) : r; }) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  mocks.toast = vi.fn();
  scopeHeard.clear();
  reopening = null;
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => { render(null, el); handlers.clear(); });

describe("pasting Mermaid onto the board", () => {
  it("turns a flowchart into shapes and connectors, selected, in one undo step", async () => {
    await mount();
    expect(await paste(FLOW)).toBe(true);
    const made = await boxes();
    expect(made.map((s) => `${s.kind}:${s.text}`).sort()).toEqual(["diamond:Ok?", "pill:Done", "rect:Start"]);
    expect((await lines()).map((c) => c.text ?? "").sort()).toEqual(["", "yes"]);
    expect(need(el.querySelector("canvas"), "the canvas").getAttribute("aria-label")).toContain("5 selected");
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining("3 shapes"));

    await key("z", { ctrlKey: true });
    await tick(40);
    expect(await shapes()).toHaveLength(0);
  });

  it("lands beside what is there already, never on top of it", async () => {
    await mount();
    expect(await paste(FLOW)).toBe(true);
    expect(await paste(FLOW)).toBe(true);
    const made = await boxes();
    expect(made).toHaveLength(6);
    for (const [i, a] of made.entries()) for (const b of made.slice(i + 1)) {
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.text} over ${b.text}`).toBe(false);
    }
  });

  it("turns a mind map into boxes joined parent to child", async () => {
    await mount();
    expect(await paste("mindmap\n  root((Plan))\n    Build\n    Ship")).toBe(true);
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Build", "Plan", "Ship"]);
    expect(await lines()).toHaveLength(2);
  });

  it("draws nothing from text that is not Mermaid, which becomes a text box, and leaves a paste into a field alone", async () => {
    await mount();
    expect(await paste("just some words\nand more")).toBe(true);
    expect(await paste("sequenceDiagram\n  A->>B: hi")).toBe(true);
    expect((await boxes()).map((s) => [s.kind, s.text])).toEqual([["text", "just some words\nand more"], ["text", "sequenceDiagram\n  A->>B: hi"]]);
    const input = document.createElement("input");
    document.body.append(input);
    expect(await paste(FLOW, input)).toBe(false);
    input.remove();
    expect(await shapes()).toHaveLength(2);
    expect(toast()).toBeNull();
  });

  it("says why a diagram that cannot be read was not added", async () => {
    await mount();
    expect(await paste("mindmap\n")).toBe(true);
    expect(await shapes()).toHaveLength(0);
    expect(need(toast(), "a notice")).toMatch(/Mermaid/);
  });
});

describe("the import dialog", () => {
  it("keeps the command menu out of an editable Mermaid draft and restores its shortcut on cancel", async () => {
    await mount();
    expect(await paste(FLOW)).toBe(true);
    const before = await shapes();
    await openImport();
    const field = area(), draft = "\nflowchart LR\n  draft[Unfinished plan]\n";
    await typeInto(field, draft);
    field.focus();
    await key("j", { ctrlKey: true }, field);
    expect(commandSearch()).toBeNull();
    expect(field.value).toBe(draft);
    expect(document.activeElement).toBe(field);
    expect(await shapes()).toEqual(before);

    await key("Escape", {}, field);
    expect(dialog()).toBeNull();
    const canvas = need(el.querySelector("canvas"), "the active canvas");
    canvas.focus();
    await key("j", { ctrlKey: true }, canvas);
    const search = need(commandSearch(), "the command menu after cancel");
    await key("j", { ctrlKey: true }, search);
    expect(commandSearch()).toBeNull();
    expect(await shapes()).toEqual(before);
  });

  it("keeps the board's Undo and Redo out of the focused import dialog", async () => {
    await mount();
    expect(await paste(FLOW)).toBe(true);
    const before = await shapes();
    expect(before).toHaveLength(5);
    await openImport();
    const cancel = button("Cancel", need(dialog(), "the modal"));
    cancel.focus();
    expect(document.activeElement).toBe(cancel);
    await key("z", { ctrlKey: true }, cancel);
    await tick(40);
    expect((await shapes()).length, "Undo inside the modal must leave all board shapes alone").toBe(before.length);
    expect(dialog()?.contains(cancel)).toBe(true);

    await click(cancel);
    expect(dialog()).toBeNull();
    const canvas = need(el.querySelector("canvas"), "the active canvas");
    canvas.focus();
    await key("z", { ctrlKey: true }, canvas);
    await tick(40);
    expect(await shapes()).toHaveLength(0);

    await openImport();
    const cancelAgain = button("Cancel", need(dialog(), "the modal after Undo"));
    cancelAgain.focus();
    await key("z", { ctrlKey: true, shiftKey: true }, cancelAgain);
    await key("y", { ctrlKey: true }, cancelAgain);
    await tick(40);
    expect(await shapes()).toHaveLength(0);
    await click(cancelAgain);
    canvas.focus();
    await key("z", { ctrlKey: true, shiftKey: true }, canvas);
    await tick(40);
    expect(await shapes()).toEqual(before);
  });

  it("opens from the command menu, counts what the text adds, lists what it could not read, and inserts", async () => {
    await mount();
    expect(dialog()).toBeNull();
    await openImport();
    expect(dialog()).not.toBeNull();
    const insert = () => button("Insert", need(dialog(), "the dialog"));
    expect(insert().disabled).toBe(true);

    await typeInto(area(), `${FLOW}\n  end`);
    const said = need(document.querySelector(".canvas-mermaid-count"), "the count").textContent ?? "";
    expect(said).toContain("Flowchart");
    expect(said).toContain("3 shapes");
    expect(said).toContain("2 connectors");
    expect(need(document.querySelector('ul[aria-label="Warnings"]'), "the warnings").textContent).toContain("Line 4");
    expect(need(document.querySelector<HTMLElement>('ul[aria-label="Warnings"]'), "the warnings").tabIndex).toBe(0); // a long list scrolls
    // Said where the count is read out, and only there: the list itself is further down.
    expect(need(document.querySelector('.canvas-mermaid-count[role="status"]'), "the count").textContent).toMatch(/ 1 line was not read\.$/);
    expect(insert().disabled).toBe(false);

    await click(insert());
    expect(dialog()).toBeNull();
    expect(await boxes()).toHaveLength(3);
    expect(await lines()).toHaveLength(2);
  });

  it.each(["confirmed", "refused", "partial", "for a departed board"] as const)("keeps the Mermaid import source until the board receipt is %s", async outcome => {
    const originalScope = scope, originalStorage = host.kv;
    const collab = mocks.collab as MiniCollab, open = collab.room.bind(collab);
    let writes = 0, release = () => {};
    const held = new Promise<void>(done => { release = done; });
    vi.spyOn(collab, "room").mockImplementation(async (name, options) => {
      const target = await open(name, options);
      if (name === "canvas") {
        const batch = target.batch.bind(target);
        target.batch = async (ops, options) => {
          if (!ops.some(op => op.op === "set")) return batch(ops, options);
          writes++;
          if (outcome === "for a departed board") {
            await batch(ops, options);
            await held;
            return;
          }
          await held;
          if (outcome === "confirmed") return batch(ops, options);
          if (outcome === "partial") await batch(ops.slice(0, 1), options);
          throw new Error("The fixture could not confirm all Mermaid shapes");
        };
      }
      return target;
    });
    const source = `\n${FLOW}\n`;
    const added = () => vi.mocked(mocks.toast).mock.calls.some(([message]) => typeof message === "string" && message.startsWith("Added "));
    try {
      await mount();
      await openImport();
      await typeInto(area(), source);
      const insert = button("Insert", need(dialog(), "import dialog"));
      await click(insert);
      expect(writes).toBe(1);
      expect(dialog(), "starting a write cannot close the import dialog").not.toBeNull();
      expect(area().value).toBe(source);
      expect(area().readOnly).toBe(true);
      expect(added()).toBe(false);
      expect(insert.disabled).toBe(true);
      // A native disabled Insert can leave no focus inside the dialog. The lock belongs to the modal, not the key target.
      await key("j", { metaKey: true }, document.body);
      expect(commandSearch()).toBeNull();
      await key("Escape", {}, document.body);
      expect(dialog()).not.toBeNull();
      expect(area().value).toBe(source);
      await act(() => { insert.click(); });
      expect(writes).toBe(1);
      if (outcome === "for a departed board") {
        expect(await shapes()).toHaveLength(5);
        scope = personalCollabScope("local:ws_import_other", { workspace: "Other board" });
        host.kv = fakeKv() as unknown as CollabHost["kv"]; // Personal scope storage is guarded by the real Host. Keep the fixture workspaces separate too.
        await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
        await vi.waitFor(() => expect(dialog()?.textContent).toContain("This diagram was prepared for another board."));
      }
      expect(await shapes()).toEqual([]);
      await act(async () => { release(); await held; });
      if (outcome === "confirmed") {
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(await shapes()).toHaveLength(5);
        expect(added()).toBe(true);
      } else {
        await vi.waitFor(() => expect(dialog()?.textContent).toContain("Mini couldn’t confirm the whole diagram was added."));
        expect(await shapes()).toHaveLength(outcome === "partial" ? 1 : 0);
        expect(area().value).toBe(source);
        expect(area().readOnly).toBe(true);
        expect(added()).toBe(false);
        await key("j", { ctrlKey: true }, area());
        expect(commandSearch()).toBeNull();
        expect(area().value).toBe(source);
        await act(() => { insert.click(); });
        expect(writes).toBe(1);
        await click(button("Close and check board", need(dialog(), "source recovery dialog")));
        expect(dialog()).toBeNull();
      }
    } finally {
      release();
      if (scope !== originalScope) {
        scope = originalScope;
        host.kv = originalStorage;
        await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
      }
    }
  });

  it("inserts only the latest complete diagram and ignores a rapid second click", async () => {
    await mount();
    await openImport();
    await typeInto(area(), FLOW);
    const input = area();
    const insert = button("Insert", need(dialog(), "the dialog"));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "flowchart LR\n  a[Partial]";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      insert.click();
    });
    await tick(40);
    expect(await shapes()).toHaveLength(0);
    await act(() => {
      input.value = "flowchart LR\n  a[Finished]";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    const fresh = button("Insert", need(dialog(), "the dialog"));
    await act(() => {
      input.value = "flowchart LR\n  a[Latest]";
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      fresh.click();
      fresh.click();
    });
    await tick(40);
    expect((await boxes()).map(s => s.text)).toEqual(["Latest"]);
    expect(dialog()).toBeNull();
  });

  it("Cancel retires the old Insert button before repainting", async () => {
    await mount();
    await openImport();
    await typeInto(area(), FLOW);
    const d = need(dialog(), "the dialog");
    await act(() => { button("Cancel", d).click(); button("Insert", d).click(); });
    await tick(40);
    expect(dialog()).toBeNull();
    expect(await shapes()).toHaveLength(0);
  });

  it("names the line of an error and keeps Insert off", async () => {
    await mount();
    await openImport();
    await typeInto(area(), "sequenceDiagram\n  A->>B: hi");
    const error = need(document.querySelector(".canvas-mermaid-error"), "the error");
    expect(error.textContent).toBeTruthy();
    expect(area().getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(area().getAttribute("aria-describedby") ?? "")).toBe(error);
    expect(button("Insert", need(dialog(), "the dialog")).disabled).toBe(true);
    await typeInto(area(), FLOW);
    expect(area().hasAttribute("aria-describedby")).toBe(false);
    expect(area().hasAttribute("aria-invalid")).toBe(false);
    expect(error.isConnected).toBe(false);
    expect(button("Insert", need(dialog(), "the dialog")).disabled).toBe(false);
    await typeInto(area(), "sequenceDiagram\n  A->>B: hi");
    expect(area().hasAttribute("aria-describedby")).toBe(true);
    await typeInto(area(), "");
    expect(area().hasAttribute("aria-describedby")).toBe(false);
    expect(area().hasAttribute("aria-invalid")).toBe(false);
    expect(button("Insert", need(dialog(), "the dialog")).disabled).toBe(true);
    await click(button("Cancel", need(dialog(), "the dialog")));
    expect(dialog()).toBeNull();
    expect(await shapes()).toHaveLength(0);
  });

  it("does not take a paste meant for its own field", async () => {
    await mount();
    await openImport();
    expect(await paste(FLOW, area())).toBe(false);
    expect(await shapes()).toHaveLength(0);
  });
});

describe("the import dialog while the board is opened again", () => {
  /** The host settling who the person is, as it does shortly after the app starts: the board is opened again. */
  const settles = async () => {
    scope = { ...scope, self: { id: "usr_me", name: "Me" } };
    await act(async () => { for (const fn of [...scopeHeard]) fn(scope); });
  };

  it("keeps a pending diagram off a different board after a workspace switch", async () => {
    const original = scope;
    await mount();
    await openImport();
    await typeInto(area(), FLOW);
    try {
      scope = personalCollabScope("local:ws_other", { workspace: "Other space" });
      await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
      await tick(60);
      expect(area().value).toBe(FLOW);
      const d = need(dialog(), "the import review");
      expect(button("Insert", d).disabled).toBe(true);
      expect(d.textContent).toContain("This diagram was prepared for another board.");
      await click(button("Insert", d));
      expect(await shapes()).toHaveLength(0);
    } finally {
      scope = original;
      await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
    }
  });

  it("stays open with what was typed, waits with Insert off and says why, then inserts", async () => {
    await mount();
    await openImport();
    await typeInto(area(), FLOW);
    let open: () => void = () => {};
    reopening = new Promise<void>((r) => { open = r; });
    await settles();
    await tick(40);
    expect(area().value).toBe(FLOW);
    const insert = button("Insert", need(dialog(), "the dialog"));
    expect(insert.disabled).toBe(true);
    expect(insert.title).toMatch(/opening again/);
    expect(need(dialog(), "the dialog").querySelector(`#${insert.getAttribute("aria-describedby")}`)?.textContent).toMatch(/opening again/);
    open();
    await tick(60);
    expect(button("Insert", need(dialog(), "the dialog")).disabled).toBe(false);
    await click(button("Insert", need(dialog(), "the dialog")));
    expect(dialog()).toBeNull();
    expect(await shapes()).toHaveLength(5);
  });
});

describe("copying as Mermaid", () => {
  const seed = async () => {
    const r = await room("canvas");
    await r.batch([
      { op: "set", id: "me1:1", value: rect({ text: "One" }) },
      { op: "set", id: "me1:2", value: rect({ kind: "diamond", x: 300, text: "Two", parent: { id: "root", pos: "b" } }) },
      { op: "set", id: "me1:3", value: { kind: "connector", parent: { id: "root", pos: "d" }, from: { shape: "me1:1", side: "auto" }, to: { shape: "me1:2", side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", text: "go" } as unknown as Shape },
    ]);
    r.close();
  };
  const copied = () => String(need(writeText.mock.calls[0], "a clipboard write")[0]);

  it("writes the whole board from the Export menu, as text that reads back", async () => {
    await seed();
    await mount();
    await click(need(document.querySelector<HTMLButtonElement>('button[aria-label="Export"]'), "Export button"));
    await click(need([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => (b.textContent ?? "").startsWith("Copy as Mermaid")), "the menu item"));
    expect(copied()).toMatch(/^flowchart /);
    expect(copied()).toContain("One");
    expect(copied()).toContain("{\"Two\"}");
    expect(copied()).toContain("go");
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining("Mermaid"));

    // What was copied pastes back as the same diagram.
    await paste(copied());
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["One", "One", "Two", "Two"]);
    expect(await lines()).toHaveLength(2);
  });

  it.each(["rejected", "accepted"] as const)("ignores older Mermaid copy feedback when its promise is %s after a newer copy", async outcome => {
    await seed();
    await mount();
    let resolveOld!: () => void, rejectOld!: (e: Error) => void, clipboard = "";
    const hold = new Promise<void>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    writeText.mockImplementationOnce(() => hold).mockImplementationOnce(async (text: string) => { clipboard = text; });
    const previous = Object.getOwnPropertyDescriptor(document, "execCommand");
    const fallback = vi.fn(() => {
      clipboard = [...document.querySelectorAll<HTMLTextAreaElement>("textarea")].find(t => t.readOnly && t.style.opacity === "0")?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
    const exportCopy = async () => {
      await click(need(document.querySelector<HTMLButtonElement>('button[aria-label="Export"]'), "Export button"));
      await click(need([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.startsWith("Copy as Mermaid")), "Copy as Mermaid"));
    };
    try {
      await exportCopy();
      expect(copied()).toContain("One");
      expect(copied()).toContain("Two");
      const canvas = need(el.querySelector("canvas"), "Canvas");
      await act(() => {
        const at = { clientX: 70, clientY: 70, button: 0, pointerId: 1, bubbles: true };
        canvas.dispatchEvent(new PointerEvent("pointerdown", at));
        canvas.dispatchEvent(new PointerEvent("pointerup", at));
      });
      expect(canvas.getAttribute("aria-label")).toContain("1 selected");
      await exportCopy();
      const fresh = String(writeText.mock.calls[1]?.[0]);
      expect(fresh).toContain("One");
      expect(fresh).not.toContain("Two");
      expect(clipboard).toBe(fresh);
      expect(mocks.toast).toHaveBeenCalledTimes(1);
      await act(async () => { if (outcome === "rejected") rejectOld(new Error("Clipboard unavailable")); else resolveOld(); });
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(fallback, "the retired attempt must not overwrite the newer Mermaid clipboard payload").not.toHaveBeenCalled();
      expect(clipboard).toBe(fresh);
      expect(mocks.toast, "older copy feedback must not replace the latest").toHaveBeenCalledTimes(1);

      // The current request can still use the ordinary legacy fallback when necessary.
      writeText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
      await exportCopy();
      expect(clipboard).toBe(fresh);
      expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
      expect(mocks.toast).toHaveBeenCalledTimes(2);
    } finally {
      resolveOld();
      if (previous) Object.defineProperty(document, "execCommand", previous);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("is a command, and says so when the clipboard refuses", async () => {
    await seed();
    writeText.mockRejectedValue(new Error("denied"));
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    await mount();
    await key("j", { ctrlKey: true });
    const field = need(el.querySelector<HTMLInputElement>('input[role="combobox"]'), "the menu's field");
    await typeInto(field, "Copy as Mermaid");
    await key("Enter", {}, field);
    await tick(40);
    expect(need(toast(), "a notice")).toContain("Mermaid");
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("says there is nothing to copy on an empty board", async () => {
    await mount();
    await click(need(document.querySelector<HTMLButtonElement>('button[aria-label="Export"]'), "Export button"));
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => (b.textContent ?? "").startsWith("Copy as Mermaid"));
    expect(need(item, "the menu item").disabled).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
  });
});
