// @vitest-environment happy-dom
// A computer that sleeps stops every timer while the clock on the wall goes on, and an app's token ends by that clock. These tests
// sleep the same way: the date moves, no timer runs for the time between.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import * as client from "../api/client";
import { HostError } from "../api/client";
import { connection } from "../state/connection";
import { parseAppMessage } from "../state/bridgeMsg";
import { layout } from "../state/store";
import { AppFrame } from "./AppFrame";
import { type FrameCtx, frameById, markReady } from "./bridge";
import { ASK_AGAIN_MS, FrameToken, LOOK_EVERY_MS, REFUSED_WAIT_MS } from "./frameToken";

const HOUR = 3600_000, DAY = 24 * HOUR;
const FRIDAY = new Date("2026-12-18T18:00:00Z").getTime();
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: FRIDAY }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
/** The lid closes for `ms`. */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const no = new HostError(403, { code: "forbidden", message: "Notes is turned off." });

describe("FrameToken", () => {
  let n: number, issue: ReturnType<typeof vi.fn>, deliver: ReturnType<typeof vi.fn>, token: FrameToken;
  const next = async () => ({ token: `t${++n}`, expiresAt: Date.now() + DAY });
  beforeEach(() => {
    n = 1; issue = vi.fn(next); deliver = vi.fn();
    token = new FrameToken({ issue: issue as never, deliver: deliver as never });
    token.start({ token: "t1", expiresAt: Date.now() + DAY }, true);
  });
  afterEach(() => token.stop());

  it("renews once in the last hour of a day awake, and not before", async () => {
    await vi.advanceTimersByTimeAsync(23 * HOUR - LOOK_EVERY_MS);
    expect(issue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * LOOK_EVERY_MS);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls).toEqual([["t2"]]);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it.each(["focus", "online", "pageshow"])("renews at once on %s after a weekend asleep", async (event) => {
    sleep(2.5 * DAY);
    window.dispatchEvent(new Event(event));
    await settle();
    expect(deliver.mock.calls).toEqual([["t2"]]);
  });

  it("renews at once when the window is shown again, and within seconds when nothing at all says the computer woke", async () => {
    sleep(2 * DAY);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(issue).toHaveBeenCalledTimes(1);
    sleep(2 * DAY);
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    expect(deliver.mock.calls).toEqual([["t2"], ["t3"]]);
  });

  it("asks for nothing when the window comes to the front with a token that is still good", async () => {
    for (let i = 0; i < 20; i++) { sleep(HOUR); window.dispatchEvent(new Event("focus")); }
    await settle();
    expect(issue).not.toHaveBeenCalled();
  });

  it("gives the shell itself a good one to use, one request for all who need it", async () => {
    expect(await token.usable()).toBe("t1");
    expect(issue).not.toHaveBeenCalled();
    sleep(2 * DAY);
    expect(await Promise.all([token.usable(), token.usable(), token.refused()])).toEqual(["t2", "t2", true]);
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it("answers an app the host refused: a new one, the same one again if it only missed it, and never one after another in a loop", async () => {
    sleep(DAY);
    expect(await token.refused()).toBe(true);
    for (let i = 0; i < 50; i++) expect(await token.refused()).toBe(true);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls.every(([t]) => t === "t2")).toBe(true);
    sleep(ASK_AGAIN_MS + 1);
    expect(await token.refused()).toBe(true); // the host has forgotten a token that is not over yet
    expect(issue).toHaveBeenCalledTimes(2);
  });

  it("takes the host's no for an answer (an app turned off, removed or updated): nothing is given, and it is not asked about again at once", async () => {
    issue.mockRejectedValue(no);
    sleep(2 * DAY);
    expect(await token.refused()).toBe(false);
    expect(await token.refused()).toBe(false);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(REFUSED_WAIT_MS - LOOK_EVERY_MS);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("tries again soon when the host did not answer yet", async () => {
    issue.mockRejectedValueOnce(new TypeError("Load failed"));
    sleep(2 * DAY);
    window.dispatchEvent(new Event("focus"));
    await settle();
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    expect(deliver.mock.calls).toEqual([["t2"]]);
  });

  it("asks for nothing once the frame is gone, and drops an answer that comes after", async () => {
    let answer!: (t: { token: string }) => void;
    issue.mockReturnValue(new Promise((r) => { answer = r; }));
    sleep(2 * DAY);
    const late = token.refused();
    token.stop();
    answer({ token: "t9" });
    expect(await late).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(await token.refused()).toBe(false);
    await expect(token.renew()).rejects.toThrow();
    expect(issue).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not renew a token that names no workspace: the new one could be for another", async () => {
    token.stop();
    token = new FrameToken({ issue: issue as never, deliver: deliver as never });
    token.start({ token: "t1", expiresAt: Date.now() + DAY }, false);
    sleep(2 * DAY);
    window.dispatchEvent(new Event("focus"));
    expect([await token.usable(), await token.refused()]).toEqual(["t1", false]);
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("an open app after the computer slept", () => {
  const { api } = client;
  const item = { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" as const };
  const app = { id: item.appId, version: "1.0.0", enabled: true, scope: { kind: "user" }, sha256: "aa", installedAt: 5, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
  const context = { workspace: "local:ws_1" };
  let root: HTMLElement, post: ReturnType<typeof vi.fn>, issue: MockInstance<typeof api.appToken>;
  beforeEach(() => {
    root = document.createElement("div"); document.body.append(root);
    post = vi.fn();
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: post } as unknown as Window);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
    vi.spyOn(api, "settings").mockResolvedValue({});
    issue = vi.spyOn(api, "appToken").mockImplementation(async () => ({ token: `mapp_${Date.now()}`, expiresAt: Date.now() + DAY, context }));
    layout.value = { mode: 1, items: [item] };
    connection.value = "online";
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });
  const open = async (): Promise<FrameCtx> => {
    await act(async () => { render(h(AppFrame, { item, app }), root); await settle(); });
    const frame = frameById(item.id);
    if (!frame) throw new Error("The frame is not registered.");
    markReady(frame);
    post.mockClear(); issue.mockClear();
    return frame;
  };
  const sent = (type: string) => post.mock.calls.map(([m]) => m as { type: string; token?: string; ok?: boolean }).filter((m) => m.type === type);

  it("hands it the new token before the answer, for the same view, workspace and installed copy", async () => {
    const frame = await open();
    sleep(2 * DAY);
    frame.handler({ type: "token.refused", id: "a1" });
    await settle();
    expect(issue.mock.calls).toEqual([[app.id, expect.objectContaining({ instance: "n", context, install: { scope: app.scope, sha256: "aa", installedAt: 5 } })]]);
    expect(post.mock.calls.map(([m]) => (m as { type: string }).type).filter((t) => t.startsWith("token"))).toEqual(["token", "token.refused.result"]);
    expect(sent("token")[0]?.token).toBe(`mapp_${FRIDAY + 2 * DAY}`);
    expect(sent("token.refused.result")).toEqual([expect.objectContaining({ re: "a1", ok: true })]);
  });

  it("tells it there is none when the host refuses, and shows no token anywhere", async () => {
    const logs = (["log", "debug", "info", "warn", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const frame = await open();
    issue.mockRejectedValue(new HostError(409, { code: "conflict", message: "This view's installation changed. Reopen the view to continue." }));
    sleep(2 * DAY);
    frame.handler({ type: "token.refused", id: "a1" });
    await settle();
    expect(sent("token")).toEqual([]);
    expect(sent("token.refused.result")).toEqual([expect.objectContaining({ ok: false })]);
    expect(JSON.stringify(logs.map((l) => l.mock.calls))).not.toContain("mapp_");
  });

  it("is told and asked nothing once it is closed", async () => {
    const frame = await open();
    sleep(2 * DAY);
    act(() => render(null, root));
    frame.handler({ type: "token.refused", id: "a1" });
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(issue).not.toHaveBeenCalled();
    expect(sent("token")).toEqual([]);
  });

  it("starts a page that loads again with a token that is not over", async () => {
    const frame = await open();
    sleep(2 * DAY);
    await act(async () => { frame.handler({ type: "hello", doc: "d2" } as never); await settle(); });
    expect(sent("init")[0]?.token).toBe(`mapp_${FRIDAY + 2 * DAY}`);
  });

  it("opens another view for it with a token that is not over", async () => {
    const frame = await open(), opened = vi.spyOn(api, "openViewAs").mockResolvedValue(undefined as never);
    sleep(2 * DAY);
    frame.handler({ type: "openView", app: "dev.mini.focus", view: "main" });
    await settle();
    expect(opened.mock.calls[0]?.[0]).toBe(`mapp_${FRIDAY + 2 * DAY}`);
  });
});

it("`token.refused` is heard only from the frame itself, with an id, and carries nothing else", () => {
  const win = {}, data = { mini: 1, type: "token.refused", id: "a1", token: "mapp_x", app: "dev.other" };
  expect(parseAppMessage({ data, source: win, origin: "null" }, win)).toEqual({ type: "token.refused", id: "a1" });
  expect(parseAppMessage({ data, source: {}, origin: "null" }, win)).toBeNull();
  expect(parseAppMessage({ data: { ...data, id: undefined }, source: win, origin: "null" }, win)).toBeNull();
  expect(parseAppMessage({ data: { ...data, id: 7 }, source: win, origin: "null" }, win)).toBeNull();
});
