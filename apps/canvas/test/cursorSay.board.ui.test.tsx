// @vitest-environment happy-dom
// Real Canvas and SDK room over fixture KV; composition keys never alter the stored board.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: new Set<(s: Record<string, unknown>) => void>(),
  title: vi.fn(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; },
      get settings() { return { labsCursorChat: true }; },
      view: { params: {} }, on: (name: string, fn: (s: Record<string, unknown>) => void) => {
        if (name === "settings") mocks.settings.add(fn);
        return () => { mocks.settings.delete(fn); };
      }, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: mocks.title, toast: vi.fn() }, activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { commands } from "../src/commands";
import { validShape, type Shape } from "../src/model";
import { recorder } from "./fixtures/boards";

it("leaves IME text transient and keeps one sticky only after intentional Mod+Enter, with one Undo", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const scope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const otherScope = personalCollabScope("local:ws_2", { workspace: "Another space" });
  let currentScope = scope;
  const scopeListeners = new Set<(s: CollabScope) => void>();
  const kvFor = () => {
    const values = new Map<string, unknown>();
    return {
      async get(key: string) { return values.get(key); },
      async set(key: string, value: unknown) { values.set(key, value); },
      async delete(key: string) { values.delete(key); },
      async list(prefix = "") { return [...values.keys()].filter((k) => k.startsWith(prefix)); },
      async compareExchange(key: string, expected: unknown, replacement: unknown) {
        if (JSON.stringify(values.get(key)) !== JSON.stringify(expected)) return false;
        if (replacement === undefined) values.delete(key); else values.set(key, replacement);
        return true;
      },
    };
  };
  const firstKv = kvFor(), otherKv = kvFor();
  const host: CollabHost = {
    get kv() { return (currentScope === scope ? firstKv : otherKv) as unknown as CollabHost["kv"]; },
    scope: () => currentScope, onScope: (fn) => { scopeListeners.add(fn); return () => { scopeListeners.delete(fn); }; },
    workspace: () => currentScope.workspaceId, appId: () => "dev.mini.canvas",
  };
  const presence = vi.fn();
  const openRoom = async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
    const room = await createCollabRoom(host, name, opts);
    const setPresence = room.setPresence.bind(room);
    room.setPresence = (patch) => { presence(patch); setPresence(patch); };
    return room;
  };
  mocks.collab = { scope: host.scope, onScope: host.onScope, room: openRoom as MiniCollab["room"], setMode: vi.fn() } satisfies MiniCollab;
  const ctx = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recorder().g);
  const tick = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 90)); }); };
  const stored = async () => {
    const room = await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" });
    try { return room.entries().map((e) => e.value); } finally { room.close(); }
  };
  const field = () => root.querySelector<HTMLInputElement>(".say-input");
  const press = (target: HTMLElement, key: string, options: KeyboardEventInit = {}) => {
    act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })); });
  };
  try {
    await act(async () => { render(<App />, root); });
    await tick();
    const canvas = () => {
      const el = root.querySelector("canvas");
      if (!el) throw new Error("Missing Canvas board");
      return el;
    };
    const open = (text: string) => {
      canvas().focus();
      press(canvas(), "'");
      const input = field();
      if (!input) throw new Error("Missing Cursor chat composer");
      act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
      return input;
    };
    const before = await stored();
    // The menu normally gives the board its focus back before opening Cursor chat on the next frame.
    const deferred = () => {
      const command = commands.list().find((c) => c.id === "say.open");
      if (!command) throw new Error("Cursor chat command missing");
      const callbacks: FrameRequestCallback[] = [];
      const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementationOnce((fn) => { callbacks.push(fn); return 0; });
      try { act(() => { void command.run({ selection: [], readOnly: false, doc: new Map(), presenting: false }); }); }
      finally { raf.mockRestore(); }
      const run = callbacks[0];
      if (!run) throw new Error("Cursor chat open was not deferred");
      return () => act(() => run(performance.now()));
    };
    const changeBoard = async (next: CollabScope) => {
      await act(async () => { currentScope = next; for (const fn of [...scopeListeners]) fn(next); });
      await tick();
      expect(mocks.title).toHaveBeenCalledWith("Canvas", next.label.workspace);
    };
    const fromFirstBoard = deferred();
    await changeBoard(otherScope);
    fromFirstBoard();
    expect(field()).toBeNull();
    expect(await stored()).toEqual([]);
    const freshOtherOpen = deferred();
    freshOtherOpen();
    const otherField = field();
    if (!otherField) throw new Error("Fresh Cursor chat on the replacement board did not open");
    press(otherField, "Escape");
    expect(field()).toBeNull();
    expect(await stored()).toEqual([]);
    await changeBoard(scope);
    expect(await stored()).toEqual(before);

    const oldOpen = deferred();
    act(() => {
      for (const fn of mocks.settings) fn({ labsCursorChat: false });
      for (const fn of mocks.settings) fn({ labsCursorChat: true });
    });
    oldOpen();
    expect(field()).toBeNull();
    expect(await stored()).toEqual(before);
    const freshOpen = deferred();
    freshOpen();
    const freshField = field();
    if (!freshField) throw new Error("Fresh Cursor chat command did not open");
    press(freshField, "Escape");
    expect(field()).toBeNull();
    expect(await stored()).toEqual(before);
    const input = open("入力中");
    await tick();
    expect(presence).toHaveBeenLastCalledWith({ live: { say: { text: "入力中", done: false } } });
    press(input, "Escape", { isComposing: true });
    press(input, "Enter", { ctrlKey: true, keyCode: 229 });
    await tick();
    expect(field()?.value).toBe("入力中");
    expect(presence).toHaveBeenLastCalledWith({ live: { say: { text: "入力中", done: false } } });
    expect(await stored()).toEqual(before);
    press(input, "Escape");
    expect(field()).toBeNull();
    expect(presence).toHaveBeenLastCalledWith({ live: null });
    expect(await stored()).toEqual(before);
    press(open("完成"), "Enter", { ctrlKey: true });
    await tick();
    const after = await stored();
    expect(after).toHaveLength(before.length + 1);
    expect(after).toContainEqual(expect.objectContaining({ kind: "sticky", text: "完成" }));
    expect(field()).toBeNull();
    press(canvas(), "z", { ctrlKey: true });
    await tick();
    expect(await stored()).toEqual(before);
    expect(root.querySelector<HTMLButtonElement>('.bar button[aria-label="Undo"]')?.disabled).toBe(true);
  } finally {
    render(null, root);
    root.remove();
    ctx.mockRestore();
  }
});
