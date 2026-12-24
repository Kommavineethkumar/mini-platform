// @vitest-environment happy-dom
// One app takes it: no chooser of one. A view opens at once; an action on this device alone runs at once only right after the person
// pressed for it in the sending app, as the browser tells it. An app that sends by itself, an action that reaches out of Mini or
// deletes, someone else's app, a shortcut that names its app and a sender that asks for the choice still get the chooser.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, IntentHandler, SideEffect } from "@mini/types";
import type { FrameCtx } from "./bridge";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, actions: [] as unknown[], openView: vi.fn(), invoke: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => fx.settings), saveCoreSettings: vi.fn(async () => ({})), actions: vi.fn(async () => fx.actions), invoke: fx.invoke } };
});
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: fx.openView }));
const { IntentChooser, intentAsk, onIntentSend, sendIntent } = await import("./IntentChooser");
const { toasts } = await import("../state/store");

const reply = vi.fn();
const ctx = { appId: "dev.mini.capital", itemId: "c1", win: { postMessage: reply } } as unknown as FrameCtx;
const view: IntentHandler = { id: "dev.mini.schedule/view:main", appId: "dev.mini.schedule", appName: "Schedule", title: "Add to Schedule", intent: "create.event", kind: "view", view: "main", icon: "/i.svg" };
const focus = (sideEffect?: SideEffect): IntentHandler => ({ id: "dev.mini.focus/focus.session.start.v1", appId: "dev.mini.focus", appName: "Focus", title: "Start a focus block", intent: "focus.start", kind: "action", action: "focus.session.start.v1", ...(sideEffect ? { sideEffect } : {}), icon: "/i.svg" });
const act1 = (id: string, appId: string, sideEffect: SideEffect) => ({ id, appId, title: id, sideEffect }) as ActionInfo;
let installed: IntentHandler[] = [];
let answer: Record<string, unknown> = {};
let active = true;
const delivered: string[] = [];
const root = document.createElement("div");
const frame = document.createElement("iframe");

beforeEach(() => {
  localStorage.clear(); delivered.length = 0; reply.mockClear(); fx.openView.mockClear(); fx.invoke.mockReset(); toasts.value = [];
  Object.assign(fx, { settings: {}, actions: [] });
  answer = { ok: true, status: "ok" };
  active = true;
  Object.defineProperty(navigator, "userActivation", { configurable: true, get: () => ({ isActive: active, hasBeenActive: active }) });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: installed }) };
    delivered.push(JSON.parse(String(init.body)).handler);
    return { ok: true, json: async () => answer };
  }));
  frame.dataset.item = "c1";
  document.body.append(root);
  Object.defineProperty(document, "activeElement", { configurable: true, get: () => frame });
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "activeElement"); Reflect.deleteProperty(navigator, "userActivation");
});
const send = (intent: string, choose = false) => onIntentSend(ctx, { id: "r1", intent, choose, data: { title: "Review", text: "Review" } });
/** The chooser came up and nothing was done yet; it is closed again. */
async function asks(done: Promise<unknown>) {
  await vi.waitFor(() => expect(intentAsk.value).not.toBeNull());
  expect(delivered).toEqual([]);
  act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click(); });
  await done;
  expect(delivered).toEqual([]);
}

describe("a passage for the note the person collects in", () => {
  const notes: IntentHandler = { ...focus("local"), id: "dev.mini.notes/notes.collect.v1", appId: "dev.mini.notes", appName: "Notes", title: "Add to the note you collect in", intent: "collect.text", action: "notes.collect.v1" };
  it("goes there from one of Mini's own apps without a press in its frame (a key on a web page), and the notice names the note", async () => {
    installed = [notes]; active = false;
    answer = { ok: true, status: "ok", output: { id: "n_1", title: "Laptops", added: true }, open: { appId: "dev.mini.notes", view: "main", params: { noteId: "n_1" } } };
    await send("collect.text");
    expect(delivered).toEqual([notes.id]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Added to “Laptops”.", action: "Open" });
  });
  it("is asked about when someone else's app sends it by itself", async () => {
    installed = [notes]; active = false;
    await asks(sendIntent("com.example.reader", "collect.text", { text: "x" }));
  });
});

describe("the only app that takes it", () => {
  it("opens its view at once", async () => {
    installed = [view]; answer = { ok: true, status: "opened" }; active = false;
    await send("create.event");
    expect(intentAsk.value).toBeNull();
    expect(delivered).toEqual([view.id]);
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ type: "intent.result", re: "r1", ok: true, status: "opened" }), "*");
  });

  it("does it at once after a press in the sending app, and the notice says so", async () => {
    installed = [focus("local")];
    await send("focus.start");
    expect(intentAsk.value).toBeNull();
    expect(delivered).toEqual([focus().id]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Sent to Focus." });
    expect(toasts.value.at(-1)?.action).toBeUndefined();
  });
});

describe("still asks", () => {
  it("when nobody pressed anything: an app cannot act in another by itself", async () => {
    installed = [focus("local")]; active = false;
    await asks(send("focus.start"));
  });
  it("when the press was in another pane", async () => {
    installed = [focus("local")]; frame.dataset.item = "someone-else";
    await asks(send("focus.start"));
  });
  it("when the browser does not tell of presses", async () => {
    installed = [focus("local")];
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: undefined });
    await asks(send("focus.start"));
  });
  it.each(["external", "destructive", undefined] as const)("for an action whose effect is %s", async (effect) => {
    installed = [focus(effect)];
    await asks(send("focus.start"));
  });
  it("when the sender passes choose, for a view too", async () => {
    installed = [view];
    await asks(send("create.event", true));
  });
  it("for someone else's app, and for a shortcut that names an action", async () => {
    installed = [{ ...focus("local"), appId: "acme.focus" }];
    await asks(send("focus.start"));
    installed = [{ ...view, appId: "acme.calendar" }];
    await asks(send("create.event"));
    installed = [focus("local")];
    await asks(sendIntent("dev.mini.capital", "focus.start", { title: "Review" }, false, focus().id, undefined, undefined, undefined, false, true));
  });
});

describe("Undo in the notice", () => {
  const undo = { action: "focus.session.cancel.v1", input: { workspace: "w" }, title: "Cancel it" };
  it("runs the app's own undo, beside Open", async () => {
    installed = [focus("local")];
    fx.actions = [act1("focus.session.cancel.v1", "dev.mini.focus", "local")];
    fx.invoke.mockResolvedValue({ status: "ok", output: {} });
    answer = { ok: true, status: "ok", output: { undo }, open: { appId: "dev.mini.focus", view: "main", params: {} } };
    await send("focus.start");
    const t = toasts.value.at(-1);
    expect([t?.action, t?.undo, t?.second?.label]).toEqual(["Undo", true, "Open"]);
    expect(fx.invoke).not.toHaveBeenCalled();
    t?.onAction?.();
    expect(fx.invoke).toHaveBeenCalledWith({ action: "focus.session.cancel.v1", input: { workspace: "w" } });
    await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Taken back in Focus."));
    t?.second?.run();
    expect(fx.openView).toHaveBeenCalledWith(expect.objectContaining({ appId: "dev.mini.focus", viewId: "main" }));
  });
  it.each([
    ["another app's action", [act1("focus.session.cancel.v1", "acme.other", "local")]],
    ["one that deletes", [act1("focus.session.cancel.v1", "dev.mini.focus", "destructive")]],
    ["one that sends something out of Mini", [act1("focus.session.cancel.v1", "dev.mini.focus", "external")]],
    ["one that is not there", []],
  ])("is not offered for %s", async (_what, actions) => {
    installed = [focus("local")]; fx.actions = actions;
    answer = { ok: true, status: "ok", output: { undo } };
    await send("focus.start");
    expect(toasts.value.at(-1)).toMatchObject({ text: "Sent to Focus." });
    expect(toasts.value.at(-1)?.action).toBeUndefined();
  });
});
