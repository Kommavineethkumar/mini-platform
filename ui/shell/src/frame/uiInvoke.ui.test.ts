// @vitest-environment happy-dom
import { createMini, MiniApiError } from "@mini/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "@mini/types";
import { markReady, post, registerFrame } from "./bridge";
import { visibleFrames } from "../state/frames";
import { appById, contexts, hiddenFrames, layout } from "../state/store";
import { HIDDEN_IDLE_MS, runUiInvoke } from "./uiInvoke";

const fixture = vi.hoisted(() => {
  const appId = "dev.test.ui-invoke";
  const action = "test.ui.invoke.v1";
  return { appId, action, context: { workspace: "local:fixture" }, uiResult: vi.fn(async () => ({})) };
});
vi.mock("../api/client", () => ({ api: { uiResult: fixture.uiResult }, explain: String }));
vi.mock("../state/nativeAppMenu", () => ({ shellAppActions: { value: [] } }));
vi.mock("../state/store", () => ({
  appById: { value: new Map([[fixture.appId, { manifest: {
    views: [{ id: "first" }, { id: "second" }],
    actions: [{ id: fixture.action, view: "first" }],
  } }]]) },
  contexts: { value: { active: fixture.context } },
  focused: { value: null },
  hiddenFrames: { value: [] as { id: string; appId: string; viewId: string }[] },
  hooks: {},
  layout: { value: { items: ["first", "second"].map((id) => ({ id, appId: fixture.appId, viewId: id, slot: "pane" })) } },
}));

vi.mock("../state/frames", async () => {
  const { signal } = await import("@preact/signals");
  return { visibleFrames: signal<ReadonlySet<string>>(new Set()) };
});

const unregister: (() => void)[] = [];
afterEach(() => {
  for (const stop of unregister.splice(0)) stop();
  fixture.uiResult.mockClear();
});

async function appFrame(itemId: string, handler?: () => unknown, opts: { appId?: string; action?: string; context?: Context } = {}) {
  const { appId = fixture.appId, action = fixture.action, context = fixture.context } = opts;
  const hostOrigin = "http://127.0.0.1:7410";
  let receive: ((message: unknown, fromParent: boolean) => void) | undefined;
  const win = { postMessage: (message: unknown) => receive?.(message, true) } as unknown as Window;
  const mini = createMini({
    bridge: {
      isTop: false,
      listen(fn) { receive = fn; return () => { receive = undefined; }; },
      parent: {
        postMessage(message) {
          if ((message as { type?: string }).type === "hello") {
            receive?.({ mini: 1, type: "init", hostUrl: hostOrigin, token: "test-app-token",
              app: { id: appId, version: "1.0.0" },
              view: { id: itemId, instance: itemId, slot: "pane" },
              context, theme: "light", settings: {},
            }, true);
          } else {
            window.dispatchEvent(new MessageEvent("message", { data: message, source: win, origin: "null" }));
          }
        },
      },
    },
    fetch: async () => new Response("{}"),
    root: null,
  });
  const frame = registerFrame({ itemId, appId, win, hostOrigin, context, handler() {} });
  unregister.push(frame.unregister);
  await mini.ready();
  if (handler) mini.handle(action, handler);
  markReady(frame.ctx);
  return frame;
}

const invoke = () => runUiInvoke({ type: "action.ui_invoke", at: 0,
  appId: fixture.appId, action: fixture.action, invocation: "inv", context: fixture.context });

describe("UI action replies", () => {
  it("reports a handled not-found without calling a second view", async () => {
    const first = vi.fn(() => { throw new MiniApiError("not_found", "The specimen was not found."); });
    const second = vi.fn(() => ({ ok: true }));
    await appFrame("first", first);
    await appFrame("second", second);
    await invoke();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { error: { code: "not_found", message: "The specimen was not found." } });
  });

  it("tries the next view when no handler is registered", async () => {
    const second = vi.fn(() => ({ ok: true }));
    await appFrame("first");
    await appFrame("second", second);
    await invoke();
    expect(second).toHaveBeenCalledTimes(1);
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { ok: true } });
  });

  it("keeps a hidden copy that answered mounted until it has been idle a while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      hiddenFrames.value = [{ id: "h1", appId: fixture.appId, viewId: "first" }];
      await appFrame("h1", () => ({ ok: true }));
      await invoke();
      expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { ok: true } });
      vi.advanceTimersByTime(HIDDEN_IDLE_MS - 1000);
      await invoke();
      vi.advanceTimersByTime(HIDDEN_IDLE_MS - 1000);
      expect(hiddenFrames.value.map((h) => h.id)).toEqual(["h1"]);
      vi.advanceTimersByTime(1000);
      expect(hiddenFrames.value).toEqual([]);
    } finally {
      vi.useRealTimers();
      hiddenFrames.value = [];
    }
  });
});

describe("reading the live Canvas outline", () => {
  const appId = "dev.mini.canvas";
  const action = "canvas.liveboard.read.v1";
  const context = { account: "member", org: "team", workspace: "shared", project: "one" };
  const other = { ...context, project: "two" };
  const input = { task: "task_1", board: { ws: "shared", prj: "one" } };
  const output = { frames: [{ task: "task_1", title: "Review", status: "complete", outline: "Ready for review" }] };
  const unavailable = { error: { code: "not_found", message: "The requested Canvas board is not open and ready." } };
  const read = () => runUiInvoke({ type: "action.ui_invoke", at: 0, appId, action, input, invocation: "outline", context });
  const show = (id: string) => {
    layout.value = { ...layout.value, items: [...layout.value.items, { id, appId, viewId: "main", slot: "pane" }] };
    visibleFrames.value = new Set([...visibleFrames.value, id]);
  };

  beforeEach(() => {
    contexts.value = { ...contexts.value!, active: context };
    appById.value.set(appId, { manifest: { entry: { ui: "index.html" },
      views: [{ id: "main" }], actions: [{ id: action }] } } as never);
  });
  afterEach(() => {
    contexts.value = { ...contexts.value!, active: fixture.context };
    appById.value.delete(appId);
    layout.value = { ...layout.value, items: layout.value.items.filter((i) => i.appId !== appId) };
    visibleFrames.value = new Set();
    hiddenFrames.value = [];
  });

  it("dispatches to the ready visible exact project once, never the pane for a different project", async () => {
    const incorrect = vi.fn(() => output);
    const exact = vi.fn(() => output);
    show("other"); show("exact");
    await appFrame("other", incorrect, { appId, action, context: other });
    await appFrame("exact", exact, { appId, action, context });
    await read();
    expect(incorrect).not.toHaveBeenCalled();
    expect(exact).toHaveBeenCalledExactlyOnceWith(input, expect.objectContaining({ context }));
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("outline", { output });
  });

  it.each(["closed", "hidden", "wrong project", "not ready"] as const)("returns unavailable, with no mount or dispatch: %s", async (kind) => {
    const handler = vi.fn(() => output);
    if (kind === "hidden") hiddenFrames.value = [{ id: "canvas-hidden", appId, viewId: "main" }];
    if (kind === "wrong project" || kind === "not ready") show("canvas-hidden");
    if (kind !== "closed") {
      const frame = await appFrame("canvas-hidden", handler, { appId, action, context: kind === "wrong project" ? other : context });
      if (kind === "not ready") frame.ctx.ready = false;
    }
    const initiallyHidden = hiddenFrames.value;
    const mounted: string[] = [];
    const original = Object.getOwnPropertyDescriptor(hiddenFrames, "value");
    Object.defineProperty(hiddenFrames, "value", { configurable: true, get: () => initiallyHidden,
      set: (v: typeof initiallyHidden) => mounted.push(...v.filter((row) => !initiallyHidden.includes(row)).map((row) => row.id)) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = read();
      await vi.runAllTimersAsync();
      await pending;
      expect(handler).not.toHaveBeenCalled();
      expect(mounted).toEqual([]);
      expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("outline", unavailable);
    } finally {
      Object.defineProperty(hiddenFrames, "value", original!);
      vi.useRealTimers();
    }
  });

  it.each(["closed", "hidden", "reloaded", "switched and returned"] as const)("drops an in-flight result from the original Canvas when %s", async (kind) => {
    let finish!: (value: typeof output) => void;
    const handler = vi.fn(() => new Promise<typeof output>(resolve => { finish = resolve; }));
    const fallback = vi.fn(() => output);
    show("exact"); show("fallback");
    const frame = await appFrame("exact", handler, { appId, action, context });
    await appFrame("fallback", fallback, { appId, action, context });
    const pending = read();
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    if (kind === "closed") frame.unregister();
    if (kind === "hidden") visibleFrames.value = new Set(["fallback"]);
    if (kind === "reloaded") markReady(frame.ctx);
    if (kind === "switched and returned") {
      frame.ctx.context = other;
      post(frame.ctx, { type: "context", context: other });
      frame.ctx.context = context;
      post(frame.ctx, { type: "context", context });
    }
    finish(output);
    await pending;
    expect(fallback).not.toHaveBeenCalled();
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("outline", unavailable);
  });

  it("keeps an unrelated cold Canvas UI action on the existing generic route", async () => {
    const otherAction = "canvas.liveboard.apply.v1";
    const result = { applied: true, frame: "synthetic" };
    const handler = vi.fn(() => result);
    const mounts: string[] = [];
    let rows = hiddenFrames.value;
    const original = Object.getOwnPropertyDescriptor(hiddenFrames, "value");
    const setup: Promise<unknown>[] = [];
    Object.defineProperty(hiddenFrames, "value", { configurable: true, get: () => rows,
      set: (v: typeof rows) => {
        for (const row of v.filter((next) => !rows.includes(next))) {
          mounts.push(row.id);
          setup.push(appFrame(row.id, handler, { appId, action: otherAction, context }));
        }
        rows = v;
      } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = runUiInvoke({ type: "action.ui_invoke", at: 0, appId, action: otherAction, invocation: "ordinary", context });
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(setup);
      await pending;
      expect(mounts).toHaveLength(1);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("ordinary", { output: result });
    } finally {
      Object.defineProperty(hiddenFrames, "value", original!);
      vi.useRealTimers();
    }
  });

  it.each(["provider", "context"] as const)("does not infer missing authenticated %s from focused shell state", async (omit) => {
    const handler = vi.fn(() => output);
    show("exact");
    await appFrame("exact", handler, { appId, action, context });
    await runUiInvoke({ type: "action.ui_invoke", at: 0, ...(omit === "provider" ? { app: appId } : { appId }),
      action, input, invocation: "outline", ...(omit === "context" ? {} : { context }) });
    expect(handler).not.toHaveBeenCalled();
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("outline", unavailable);
  });

  it("does not try a second visible Canvas if the first lacks a handler", async () => {
    const fallback = vi.fn(() => output);
    show("exact"); show("fallback");
    await appFrame("exact", undefined, { appId, action, context });
    await appFrame("fallback", fallback, { appId, action, context });
    await read();
    expect(fallback).not.toHaveBeenCalled();
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("outline", unavailable);
  });
});
