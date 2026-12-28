// @vitest-environment happy-dom
// A frame's `hello` can arrive before the shell registered the frame (a new native window, a busy shell): the
// browser does not queue a message nobody listens for, so the bridge remembers it and answers on registration.
import { afterEach, describe, expect, it, vi } from "vitest";
import { LATE_HELLO_TTL_MS, forwardHostEvent, frameById, markReady, registerFrame } from "./bridge";
import * as hostEvents from "../state/events";

const HOST = "http://127.0.0.1:7410";
/** A stand-in for an iframe's WindowProxy. */
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const say = (source: Window, data: unknown, origin = "null") => { window.dispatchEvent(new MessageEvent("message", { data, source: source as unknown as MessageEventSource, origin })); };
const hello = (id?: string) => ({ mini: 1, type: "hello", ...(id ? { id } : {}) });
const flush = () => new Promise<void>((r) => queueMicrotask(r));

const regs: { unregister(): void }[] = [];
const register = (win: Window, handler = vi.fn(), itemId = "i1") => {
  const r = registerFrame({ itemId, appId: "dev.test.app", win, hostOrigin: HOST, handler });
  regs.push(r);
  return { ...r, handler };
};
afterEach(() => { regs.splice(0).forEach((r) => r.unregister()); vi.useRealTimers(); vi.restoreAllMocks(); });

it("forwards an untagged lag notice to ready subscribed frames", () => {
  const subscribed = fakeWin();
  const other = fakeWin();
  const one = register(subscribed, vi.fn(), "subscribed");
  const two = register(other, vi.fn(), "other");
  markReady(one.ctx);
  markReady(two.ctx);
  one.ctx.eventSubs.add("events.lagged");
  const event = { type: "events.lagged", at: 1, missed: 4 };
  forwardHostEvent(event);
  expect(subscribed.postMessage).toHaveBeenCalledWith({ mini: 1, type: "host.event", event }, "*");
  expect(other.postMessage).not.toHaveBeenCalled();
});

it("tells Mini's own apps that asked which app's shared records changed, and nothing about them", () => {
  const add = (appId: string, itemId: string, asked: string) => {
    const win = fakeWin(), r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: vi.fn() });
    regs.push(r); markReady(r.ctx); r.ctx.eventSubs.add(asked);
    return win;
  };
  const schedule = add("dev.mini.schedule", "s", "records.changed"), quiet = add("dev.mini.notes", "n", "visibility"), made = add("local.other", "o", "records.changed");
  const ops = (id: string) => ({ type: "portal.collab.ops", at: 7, target: { kind: "room", id }, data: { ops: "[{\"id\":\"leads:a\"}]", user: "u2" } });
  forwardHostEvent(ops("local.crm/k3y9k3y9.t-leads"));
  expect(schedule.postMessage.mock.calls.map(([m]) => m)).toEqual([{ mini: 1, type: "host.event", event: { type: "records.changed", at: 7, app: "local.crm", table: "leads" } }]);
  // A room that holds no table of records says nothing.
  for (const id of ["local.crm/board", "dev.mini.schedule/events", "core/starters", ""]) forwardHostEvent(ops(id));
  expect(schedule.postMessage).toHaveBeenCalledTimes(1);
  // One that did not ask, and one that is not Mini's own.
  expect(quiet.postMessage).not.toHaveBeenCalled();
  expect(made.postMessage).not.toHaveBeenCalled();
});

it("tells the Dashboard which widget was read again, and no app that is not Mini's own", () => {
  const add = (appId: string, itemId: string, asked: string) => {
    const win = fakeWin(), r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: vi.fn() });
    regs.push(r); markReady(r.ctx); r.ctx.eventSubs.add(asked);
    return win;
  };
  const dash = add("dev.mini.dashboard", "d", "widget.changed"), quiet = add("dev.mini.notes", "n2", "visibility"), made = add("local.other", "o2", "widget.changed");
  forwardHostEvent({ type: "widget.changed", at: 7, appId: "local.desk", widget: "live", key: "local.desk/live/{\"show\":\"open\"}" });
  forwardHostEvent({ type: "widget.changed", at: 8 });
  expect(dash.postMessage.mock.calls.map(([m]) => m)).toEqual([{ mini: 1, type: "host.event", event: { type: "widget.changed", at: 7, app: "local.desk", widget: "live" } }]);
  expect(quiet.postMessage).not.toHaveBeenCalled();
  expect(made.postMessage).not.toHaveBeenCalled();
});

it("tracks Remote interest across subscriptions, reloads and frame removal", () => {
  const send = vi.spyOn(hostEvents, "setRemoteEventInterest");
  const remoteFrame = (itemId: string) => {
    const win = fakeWin();
    const r = registerFrame({
      itemId, appId: "dev.mini.remote", win, hostOrigin: HOST,
      handler(msg) {
        if (msg.type === "events.sub") r.ctx.eventSubs = new Set(msg.types);
        if (msg.type === "hello") r.ctx.eventSubs.clear();
      },
    });
    regs.push(r);
    return { ...r, win };
  };
  const a = remoteFrame("a");
  const b = remoteFrame("b");
  const other = fakeWin();
  register(other, vi.fn(), "other");
  say(other, { mini: 1, type: "events.sub", types: ["remote.state"] });
  expect(send).not.toHaveBeenCalled();
  say(a.win, { mini: 1, type: "events.sub", types: ["remote.state"] });
  expect(send).toHaveBeenLastCalledWith(true);
  say(b.win, { mini: 1, type: "events.sub", types: ["*"] });
  say(a.win, hello());
  expect(send).toHaveBeenLastCalledWith(true);
  b.unregister();
  expect(send).toHaveBeenLastCalledWith(false);
});

describe("hello before registration", () => {
  it("answers a hello that came first, once the frame is registered", async () => {
    const win = fakeWin();
    say(win, hello("h1"));
    const { handler } = register(win);
    expect(handler).not.toHaveBeenCalled(); // the caller has the registration in hand before the answer runs
    await flush();
    expect(handler).toHaveBeenCalledWith({ type: "hello", id: "h1" });
  });

  it("is handled like any hello when the frame was registered first", async () => {
    const win = fakeWin();
    const { handler } = register(win);
    say(win, hello());
    expect(handler).toHaveBeenCalledWith({ type: "hello", id: undefined });
  });

  it("answers only the frame that spoke, and only once", async () => {
    const a = fakeWin(), b = fakeWin();
    say(a, hello());
    const ra = register(a, vi.fn(), "a"), rb = register(b, vi.fn(), "b");
    await flush();
    expect(ra.handler).toHaveBeenCalledTimes(1);
    expect(rb.handler).not.toHaveBeenCalled();
    ra.unregister();
    const again = register(a, vi.fn(), "a2");
    await flush();
    expect(again.handler).not.toHaveBeenCalled(); // consumed
  });

  it("keeps the latest hello of a window that reloaded", async () => {
    const win = fakeWin();
    say(win, hello("old"));
    say(win, hello("new"));
    const { handler } = register(win);
    await flush();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ type: "hello", id: "new" });
  });

  it("ignores everything that is not a hello, and a hello with the wrong origin", async () => {
    const win = fakeWin();
    say(win, { mini: 1, type: "toast", text: "x" });
    say(win, { type: "hello" });
    say(win, hello(), "https://evil.example");
    const { handler } = register(win);
    await flush();
    expect(handler).not.toHaveBeenCalled();
  });

  it("forgets a hello nobody registered for within the time limit", async () => {
    vi.useFakeTimers();
    const win = fakeWin();
    say(win, hello());
    vi.advanceTimersByTime(LATE_HELLO_TTL_MS + 1000);
    const { handler } = register(win);
    await flush();
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not answer for a frame that was unregistered before the answer ran", async () => {
    const win = fakeWin();
    say(win, hello());
    const r = register(win);
    r.unregister();
    await flush();
    expect(r.handler).not.toHaveBeenCalled();
    expect(frameById("i1")).toBeUndefined();
  });

  it("remembers a bounded number of unknown windows", async () => {
    const first = fakeWin();
    say(first, hello());
    for (let i = 0; i < 40; i++) say(fakeWin(), hello());
    const { handler } = register(first);
    await flush();
    expect(handler).not.toHaveBeenCalled(); // the oldest was dropped to keep the table small
  });
});

describe("a request the shell cannot use", () => {
  const big = "x".repeat(3 * 1024 * 1024 + 1);
  const sent = (win: ReturnType<typeof fakeWin>) => win.postMessage.mock.calls.map((c) => c[0]);

  it("answers each refused request with its own reply type, so the app's promise settles at once", () => {
    const win = fakeWin();
    register(win);
    say(win, { mini: 1, type: "intent.send", id: "r1", intent: "share.url", data: { big } });
    say(win, { mini: 1, type: "contextMenu", id: "r2", items: Array.from({ length: 31 }, (_, i) => ({ id: `i${i}`, label: "x" })) });
    say(win, { mini: 1, type: "ui/engineAction", id: "r3" });
    say(win, { mini: 1, type: "room.ask", id: "r4", text: "hi" });
    const message = "The shell could not use this request.";
    const error = { code: "invalid_input", message };
    expect(sent(win)).toEqual([
      { mini: 1, type: "intent.result", re: "r1", ok: false, handler: null, error },
      { mini: 1, type: "commandResult", re: "r2", error },
      { mini: 1, type: "ui/engineAction.result", re: "r3", ok: false, error: message },
      { mini: 1, type: "room.ask.result", re: "r4", ok: false, reason: "refused" },
    ]);
  });

  it("stays silent for another window, another origin, an unlisted type or a missing or long id", () => {
    const win = fakeWin();
    register(win);
    const other = fakeWin();
    const bad = { mini: 1, type: "intent.send", id: "r1", intent: "share.url", data: { big } };
    say(other, bad);
    say(win, bad, "https://evil.example");
    say(win, { mini: 1, type: "announce", id: "r2", text: 5 });
    say(win, { ...bad, id: undefined });
    say(win, { ...bad, id: "x".repeat(201) });
    expect(sent(win)).toEqual([]);
    expect(sent(other)).toEqual([]);
  });
});
