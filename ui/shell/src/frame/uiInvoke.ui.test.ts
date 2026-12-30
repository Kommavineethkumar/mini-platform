// @vitest-environment happy-dom
import { createMini, MiniApiError } from "@mini/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markReady, registerFrame } from "./bridge";
import { hiddenFrames, layout } from "../state/store";
import { HIDDEN_IDLE_MS, runUiInvoke } from "./uiInvoke";

const fixture = vi.hoisted(() => {
  const appId = "dev.test.ui-invoke";
  const action = "test.ui.invoke.v1";
  const hiddenFrames = { value: [] as { id: string; appId: string; viewId: string }[] };
  /** Frames alive but out of the layout (state/frames.ts `parked`), by item id. */
  const parked = new Map<string, string>();
  return { appId, action, context: { workspace: "local:fixture" }, uiResult: vi.fn(), hiddenFrames, parked };
});
vi.mock("../api/client", () => ({ api: { uiResult: fixture.uiResult }, explain: String }));
vi.mock("../state/nativeAppMenu", () => ({ shellAppActions: { value: [] } }));
vi.mock("../state/frames", () => ({
  visibleFrames: { value: new Set<string>() },
  mountedFrames: { get value() {
    const out = new Map<string, { item: { id: string; appId: string; viewId: string; slot: string }; kind: string }>();
    for (const [id, viewId] of fixture.parked) out.set(id, { item: { id, appId: fixture.appId, viewId, slot: "pane" }, kind: "parked" });
    for (const h of fixture.hiddenFrames.value) out.set(h.id, { item: { ...h, slot: "pane" }, kind: "transient" });
    return out;
  } },
}));
vi.mock("../state/store", () => ({
  appById: { value: new Map([[fixture.appId, { manifest: {
    views: [{ id: "first" }, { id: "second" }],
    actions: [{ id: fixture.action, view: "first", timeoutMs: 120_000 }],
  } }]]) },
  contexts: { value: { active: fixture.context } },
  focused: { value: null },
  hiddenFrames: fixture.hiddenFrames,
  hooks: {},
  layout: { value: { items: ["first", "second"].map((id) => ({ id, appId: fixture.appId, viewId: id, slot: "pane" })) } },
}));

const unregister: (() => void)[] = [];
afterEach(() => {
  for (const stop of unregister.splice(0)) stop();
  fixture.uiResult.mockClear();
});

async function appFrame(itemId: string, handler?: () => unknown, later?: (register: () => void) => void) {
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
              app: { id: fixture.appId, version: "1.0.0" },
              view: { id: itemId, instance: itemId, slot: "pane" },
              context: fixture.context, theme: "light", settings: {},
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
  const frame = registerFrame({ itemId, appId: fixture.appId, win, hostOrigin, context: fixture.context, handler() {} });
  unregister.push(frame.unregister);
  await mini.ready();
  if (handler) mini.handle(fixture.action, handler);
  later?.(() => { mini.handle(fixture.action, () => ({ late: true })); });
  markReady(frame.ctx);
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

  it("waits as long as the action says it can need", async () => {
    await appFrame("first", () => new Promise((r) => setTimeout(() => r({ ok: true }), 60_000)));
    vi.useFakeTimers();
    try {
      const running = invoke();
      await vi.advanceTimersByTimeAsync(61_000);
      await running;
    } finally { vi.useRealTimers(); }
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { ok: true } });
  });

  it("tries the next view when no handler is registered", async () => {
    const second = vi.fn(() => ({ ok: true }));
    await appFrame("first");
    await appFrame("second", second);
    await invoke();
    expect(second).toHaveBeenCalledTimes(1);
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { ok: true } });
  });

  it("asks a view that only just opened again until it has registered what it answers", async () => {
    let late = () => {};
    await appFrame("first", undefined, (register) => { late = register; });
    const running = invoke();
    await new Promise((r) => setTimeout(r, 400));
    expect(fixture.uiResult).not.toHaveBeenCalled();
    late();
    await running;
    expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { late: true } });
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

  it("keeps a hidden copy mounted while it is still at work on a later call", async () => {
    vi.useFakeTimers();
    try {
      hiddenFrames.value = [{ id: "h_w", appId: fixture.appId, viewId: "first" }];
      let finish = () => {};
      const handler = vi.fn<() => unknown>(() => ({}));
      await appFrame("h_w", handler);
      await invoke();
      // Just before it would be let go the agent asks it for something that takes a while (a wait for a page).
      vi.advanceTimersByTime(HIDDEN_IDLE_MS - 1000);
      handler.mockImplementationOnce(() => new Promise((ok) => { finish = () => ok({ waited: true }); }));
      const second = invoke();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(hiddenFrames.value).toHaveLength(1);
      finish();
      await second;
      expect(fixture.uiResult).toHaveBeenLastCalledWith("inv", { output: { waited: true } });
      vi.advanceTimersByTime(HIDDEN_IDLE_MS - 1000);
      expect(hiddenFrames.value).toHaveLength(1);
      vi.advanceTimersByTime(2000);
      expect(hiddenFrames.value).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      hiddenFrames.value = [];
    }
  });

  it("asks a parked frame of the handler view before an open frame of another view (FR3)", async () => {
    const before = layout.value;
    layout.value = { mode: 1, items: [{ id: "second", appId: fixture.appId, viewId: "second", slot: "pane" }] };
    fixture.parked.set("p1", "first");
    try {
      const second = vi.fn(() => ({ from: "second" }));
      const parked = vi.fn(() => ({ from: "parked" }));
      await appFrame("second", second);
      await appFrame("p1", parked);
      await invoke();
      expect(parked).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
      expect(fixture.uiResult).toHaveBeenCalledExactlyOnceWith("inv", { output: { from: "parked" } });
    } finally {
      layout.value = before;
      fixture.parked.clear();
    }
  });
});
