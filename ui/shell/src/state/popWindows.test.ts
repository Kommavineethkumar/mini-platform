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

  it("passes over a window that only holds a part of a web page", () => {
    const piece = { id: "win_2", appId: "dev.mini.browser", viewId: "pieces" };
    expect(shouldAnswerUi("dev.mini.browser", "win_2", true, [piece])).toBe(false);
    expect(shouldAnswerUi("dev.mini.browser", "main", false, [piece])).toBe(true);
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

// ------------------------------------------------------------- runtime windows (magnetic-layout-and-runtimes.md § 2.2, § 2.6)
import { isPrimary, onWindows, parseWindowMode, parseWindowsMeta, runtimeUrl, windowList, windowsMeta } from "./popWindows";

describe("window mode", () => {
  it("reads the address of the main window, auxiliary windows, and runtime windows", () => {
    expect(parseWindowMode("")).toEqual({ kind: "main" });
    expect(parseWindowMode("?palette=1")).toEqual({ kind: "palette" });
    expect(parseWindowMode("?menubar=1")).toEqual({ kind: "menubar" });
    expect(parseWindowMode("?island=1")).toEqual({ kind: "island" });
    expect(parseWindowMode("?livecard=1")).toEqual({ kind: "livecard" });
    expect(parseWindowMode("?pop=dev.mini.agent%2Fmain")).toEqual({ kind: "runtime", seed: { appId: "dev.mini.agent", viewId: "main" } });
    expect(parseWindowMode("?pop=a%2Fmain&runtime=rt_abcdefghij")).toEqual({ kind: "runtime", seed: { appId: "a", viewId: "main" }, runtimeId: "rt_abcdefghij" });
    expect(parseWindowMode("?runtime=rt_abcdefghij")).toEqual({ kind: "runtime", runtimeId: "rt_abcdefghij" });
  });
  it("treats a broken address as the main window", () => {
    expect(parseWindowMode("?runtime=nope")).toEqual({ kind: "main" });
    expect(parseWindowMode("?pop=onlyapp")).toEqual({ kind: "main" });
  });
  it("builds a runtime window's address", () => {
    expect(runtimeUrl("http://127.0.0.1:7410", "rt_abcdefghij")).toBe("http://127.0.0.1:7410/?runtime=rt_abcdefghij");
  });
  it("names each frame of a window with several views", () => {
    expect(popFrameId("a", "main", "win_2", "v_abc1")).toBe("pop_win_2.v_abc1");
    expect(popFrameId("a", "main", "win_2", "not an id")).toBe("pop_win_2");
    expect(popFrameId("a", "main", undefined, "v_abc1")).toBe("v_abc1");
  });
});

describe("the windows push", () => {
  it("keeps a row's runtime id and title, and ignores fields it does not know", () => {
    expect(parseWindows([{ id: "win_2", appId: "a", viewId: "main", runtimeId: "rt_abcdefghij", title: "Agent", future: 1 }])).toEqual([{ id: "win_2", appId: "a", viewId: "main", runtimeId: "rt_abcdefghij", title: "Agent" }]);
    expect(parseWindows([{ id: "win_2", appId: "a", viewId: "main", runtimeId: "bad" }])).toEqual([{ id: "win_2", appId: "a", viewId: "main" }]);
  });
  it("reads the meta, and anything malformed is 'not said'", () => {
    expect(parseWindowsMeta({ mainVisible: false, primary: "win_2" })).toEqual({ mainVisible: false, primary: "win_2" });
    expect(parseWindowsMeta({ mainVisible: "no", primary: "a b" })).toEqual({});
    expect(parseWindowsMeta(undefined)).toEqual({});
  });
  it("one window answers a view.open: the one that had the keyboard, else main", () => {
    expect(isPrimary("main", {})).toBe(true);
    expect(isPrimary(undefined, {})).toBe(true);
    expect(isPrimary("win_2", {})).toBe(false);
    expect(isPrimary("win_2", { primary: "win_2" })).toBe(true);
    expect(isPrimary("main", { primary: "win_2" })).toBe(false);
  });
  it("a window with a part of a web page takes no view, though the person typed in it last: main opens the results", () => {
    const list = [{ id: "win_2", appId: "dev.mini.browser", viewId: "pieces" }, { id: "win_3", appId: "dev.mini.browser", viewId: "main" }];
    expect(isPrimary("win_2", { primary: "win_2" }, list)).toBe(false);
    expect(isPrimary("main", { primary: "win_2" }, list)).toBe(true);
    expect(isPrimary("win_3", { primary: "win_3" }, list)).toBe(true);
  });
  it("tells listeners, and stops when they unsubscribe", () => {
    const seen: unknown[] = [];
    const off = onWindows((l, m) => seen.push([l.length, m.mainVisible]));
    expect(receiveWindows([{ id: "win_2", appId: "a", viewId: "main" }], { mainVisible: false })).toBe(true);
    expect(windowList()).toHaveLength(1);
    expect(windowsMeta()).toEqual({ mainVisible: false });
    expect(receiveWindows("junk")).toBe(false);
    off();
    receiveWindows([], {});
    expect(seen).toEqual([[1, false]]);
  });
});
