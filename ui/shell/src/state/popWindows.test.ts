import { describe, expect, it, vi } from "vitest";
import { ANSWER_MS, MAX_PARAMS_JSON, findPopInstance, openNativeWindow, paramsFit, parsePopBack, parseWindowResult, parseWindows, popFrameId, popUrl, receiveWindowResult, receiveWindows, registerWebPop, shouldAnswerUi, windowTitleText } from "./popWindows";

const timers = () => {
  const fns: (() => void)[] = [];
  return { set: (f: () => void) => { fns.push(f); return fns.length - 1; }, clear: (t: unknown) => { fns[t as number] = () => {}; }, fire: () => fns.forEach((f) => f()) };
};

describe("window requests", () => {
  it("posts window.open with a nonce and resolves with the desktop's answer", async () => {
    const posted: Record<string, unknown>[] = [];
    const t = timers();
    const p = openNativeWindow({ appId: "dev.mini.notes", viewId: "main", params: { note: "n1" }, title: "Notes" }, (m) => posted.push(m), ANSWER_MS, t);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: "window.open", appId: "dev.mini.notes", viewId: "main", params: { note: "n1" }, title: "Notes" });
    expect("newInstance" in posted[0]).toBe(false);
    expect("instance" in posted[0]).toBe(false);
    const nonce = posted[0].nonce as string;
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(receiveWindowResult({ nonce, ok: true, windowId: "win_2", reused: false })).toBe(true);
    await expect(p).resolves.toEqual({ ok: true, windowId: "win_2", reused: false });
    // an answer is used once
    expect(receiveWindowResult({ nonce, ok: true, windowId: "win_2" })).toBe(false);
  });

  it("forwards newInstance and instance to desktop window.open", async () => {
    const posted: Record<string, unknown>[] = [];
    const p = openNativeWindow({ appId: "dev.mini.browser", viewId: "main", params: { tabId: "t1" }, newInstance: true, instance: "pop_win_2", title: "Browser" }, (m) => posted.push(m), ANSWER_MS, timers());
    expect(posted[0]).toMatchObject({ type: "window.open", appId: "dev.mini.browser", viewId: "main", params: { tabId: "t1" }, newInstance: true, instance: "pop_win_2" });
    receiveWindowResult({ nonce: posted[0].nonce, ok: true, windowId: "win_2", reused: true });
    await expect(p).resolves.toEqual({ ok: true, windowId: "win_2", reused: true });
  });

  it("finds live desktop and browser pop-out instances by frame id or window id", () => {
    receiveWindows([{ id: "win_2", appId: "dev.mini.browser", viewId: "main" }]);
    expect(findPopInstance("pop_win_2", "dev.mini.browser", "main")).toEqual({ kind: "desktop", windowId: "win_2", frameId: "pop_win_2" });
    expect(findPopInstance("win_2", "dev.mini.browser", "main")).toEqual({ kind: "desktop", windowId: "win_2", frameId: "pop_win_2" });
    expect(findPopInstance("pop_win_2", "dev.mini.notes", "main")).toBeNull();
    receiveWindows([]);

    const handle = { closed: false, focus: vi.fn() };
    registerWebPop("web_abc", "dev.mini.browser", "main", handle);
    expect(findPopInstance("pop_web_abc", "dev.mini.browser", "main")).toMatchObject({ kind: "web", windowId: "web_abc", frameId: "pop_web_abc" });
    handle.closed = true;
    expect(findPopInstance("pop_web_abc", "dev.mini.browser", "main")).toBeNull();
  });

  it("carries the desktop's plain-words error through", async () => {
    const posted: Record<string, unknown>[] = [];
    const p = openNativeWindow({ appId: "a", viewId: "v", title: "A" }, (m) => posted.push(m), ANSWER_MS, timers());
    receiveWindowResult({ nonce: posted[0].nonce, ok: false, error: "Too many windows are open. Close one and try again." });
    await expect(p).resolves.toEqual({ ok: false, error: "Too many windows are open. Close one and try again." });
    expect("params" in posted[0]).toBe(false);
  });

  it("does not hang when the desktop never answers", async () => {
    const t = timers();
    const p = openNativeWindow({ appId: "a", viewId: "v", title: "A" }, () => {}, 10, t);
    t.fire();
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatch(/did not confirm the window/);
    expect(r).toMatchObject({ ok: false, unconfirmed: true }); // unknown, not refused: the opener keeps its source
  });

  it("ignores answers for requests it did not make, and junk", () => {
    expect(receiveWindowResult({ nonce: "nobody", ok: true, windowId: "win_1" })).toBe(false);
    for (const bad of [null, "x", 3, [], {}, { nonce: 1, ok: true }, { nonce: "n", ok: "yes" }, { nonce: "n", ok: true }]) expect(parseWindowResult(bad)).toBeNull();
    expect(parseWindowResult({ nonce: "n", ok: false })).toEqual({ nonce: "n", ok: false, error: "Mini could not open the window." });
    // The desktop lost a reused pop-out's answer (native deadline): reported as unconfirmed, never as accepted.
    expect(parseWindowResult({ nonce: "n", ok: false, unconfirmed: true, windowId: "pop_win_2", error: "That window did not confirm the request." })).toEqual({ nonce: "n", ok: false, unconfirmed: true, error: "That window did not confirm the request." });
    expect(parseWindowResult({ nonce: "n", ok: false, error: "x".repeat(900) })).toMatchObject({ ok: false });
  });
});

describe("pop-out helpers", () => {
  it("names the frame after the desktop window so native pages follow it", () => {
    expect(popFrameId("dev.mini.browser", "main", "win_3")).toBe("pop_win_3");
    expect(popFrameId("dev.mini.browser", "main")).toBe("pop_dev.mini.browser_main");
    // a window id with odd characters is not trusted
    expect(popFrameId("a", "v", "x y")).toBe("pop_a_v");
  });

  it("builds the browser popup address the shell's popMode reads", () => {
    const u = new URL(popUrl("http://127.0.0.1:7410", { appId: "dev.mini.notes", viewId: "main", params: { a: "b c" } }));
    expect(u.pathname).toBe("/");
    expect(u.searchParams.get("pop")).toBe("dev.mini.notes/main");
    expect(JSON.parse(u.searchParams.get("params")!)).toEqual({ a: "b c" });
    expect(new URL(popUrl("http://h", { appId: "a", viewId: "v" })).searchParams.has("params")).toBe(false);
  });

  it("limits what travels in an address", () => {
    expect(paramsFit(undefined)).toBe(true);
    expect(paramsFit({ q: "x" })).toBe(true);
    expect(paramsFit({ q: "x".repeat(MAX_PARAMS_JSON) })).toBe(false);
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(paramsFit(loop)).toBe(false);
  });

  it("titles a window with the app's name", () => {
    expect(windowTitleText("Notes")).toBe("Notes");
    expect(windowTitleText("Notes", "Notes")).toBe("Notes");
    expect(windowTitleText("Browser", "  Field Notes ")).toBe("Browser · Field Notes");
  });

  it("accepts only well-formed move-back messages", () => {
    expect(parsePopBack({ appId: "dev.mini.notes", viewId: "main", params: { n: 1 } })).toEqual({ appId: "dev.mini.notes", viewId: "main", params: { n: 1 } });
    expect(parsePopBack({ appId: "core", viewId: "settings", params: null })).toEqual({ appId: "core", viewId: "settings" });
    for (const bad of [null, {}, { appId: "../x", viewId: "v" }, { appId: "a", viewId: "" }, { appId: 1, viewId: "v" }, []]) expect(parsePopBack(bad)).toBeNull();
    void vi;
  });
});

describe("which window answers an app's UI actions", () => {
  const list = [{ id: "win_10", appId: "dev.mini.browser", viewId: "main" }, { id: "win_2", appId: "dev.mini.browser", viewId: "main" }, { id: "win_3", appId: "dev.mini.notes", viewId: "main" }];

  it("is the main window unless a pop-out shows the app", () => {
    expect(shouldAnswerUi("dev.mini.agent", "main", false, list)).toBe(true);
    expect(shouldAnswerUi("dev.mini.notes", "main", false, list)).toBe(false);
    expect(shouldAnswerUi("dev.mini.notes", "main", false, [])).toBe(true);
    // a browser tab (no desktop) has no window id
    expect(shouldAnswerUi("dev.mini.notes", undefined, false, [])).toBe(true);
  });

  it("is the oldest pop-out of the app, numerically, and only that one", () => {
    expect(shouldAnswerUi("dev.mini.browser", "win_2", true, list)).toBe(true);
    expect(shouldAnswerUi("dev.mini.browser", "win_10", true, list)).toBe(false);
    expect(shouldAnswerUi("dev.mini.notes", "win_3", true, list)).toBe(true);
    // a pop-out never answers for an app it does not show, and exactly one shell answers each action
    expect(shouldAnswerUi("dev.mini.agent", "win_3", true, list)).toBe(false);
    for (const app of ["dev.mini.browser", "dev.mini.notes", "dev.mini.agent"]) {
      const answering = ["main", "win_2", "win_3", "win_10"].filter((w) => shouldAnswerUi(app, w, w !== "main", list));
      expect(answering).toHaveLength(1);
    }
  });

  it("never lets a browser popup answer (the opener does)", () => {
    expect(shouldAnswerUi("dev.mini.notes", undefined, true, list)).toBe(false);
    expect(shouldAnswerUi("dev.mini.notes", "main", true, list)).toBe(false);
  });

  it("reads the desktop's window list strictly", () => {
    expect(parseWindows(list)).toEqual(list);
    expect(parseWindows([])).toEqual([]);
    for (const bad of [null, {}, [{ id: "w 1", appId: "a", viewId: "v" }], [{ id: "w1", appId: "../a", viewId: "v" }], [{ id: "w1", appId: "a" }], Array.from({ length: 65 }, () => list[0])]) expect(parseWindows(bad)).toBeNull();
  });
});


it("gives browser pop-outs distinct view identities", () => {
  const a = new URL(popUrl("http://localhost", { appId: "dev.mini.browser", viewId: "main" }));
  const b = new URL(popUrl("http://localhost", { appId: "dev.mini.browser", viewId: "main" }));
  const first = a.searchParams.get("window")!, second = b.searchParams.get("window")!;
  expect(first).not.toBe(second);
  expect(popFrameId("dev.mini.browser", "main", first)).not.toBe(popFrameId("dev.mini.browser", "main", second));
});
