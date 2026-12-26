// @vitest-environment happy-dom
// The host went away and came back as a new process, which knows neither the window's token nor any app's: the window asks for
// a new one, the open apps get theirs, and an app that could not start meanwhile starts by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import * as client from "../api/client";
import { connection } from "../state/connection";
import { createEventClient } from "../state/events";
import { renewFrameTokens } from "../state/frameTokens";
import { layout } from "../state/store";
import { AppFrame } from "./AppFrame";
import { frameById, markReady } from "./bridge";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const { api } = client;
const item = { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" as const };
const app = { id: item.appId, version: "1.0.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "settings").mockResolvedValue({});
  layout.value = { mode: 1, items: [item] };
  connection.value = "online";
});
afterEach(() => { act(() => render(null, root)); root.remove(); connection.value = "online"; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

describe("the host comes back", () => {
  it("gives an open app a new token", async () => {
    const issue = vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_before" } as never);
    await act(async () => render(h(AppFrame, { item, app }), root));
    const frame = must(frameById(item.id));
    markReady(frame);
    const post = vi.spyOn(frame.win, "postMessage");
    issue.mockResolvedValue({ token: "token_after" } as never);
    await renewFrameTokens();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "token", token: "token_after" }), "*");
    act(() => render(null, root));
    issue.mockClear();
    await renewFrameTokens();
    expect(issue).not.toHaveBeenCalled(); // a closed app asks for nothing
  });

  it("starts an app that could not start, once, and not while the host is still away", async () => {
    const issue = vi.spyOn(api, "appToken").mockRejectedValue(new TypeError("Load failed"));
    connection.value = "reconnecting";
    await act(async () => render(h(AppFrame, { item, app }), root));
    await settle();
    expect(root.textContent).toContain("Notes could not start");
    expect(issue).toHaveBeenCalledTimes(1);
    issue.mockResolvedValue({ token: "token_after" } as never);
    await act(async () => { connection.value = "online"; });
    await settle();
    expect(issue).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("could not start");
  });

  it("says so when an app is slow to open, and Try again starts it afresh", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const issue = vi.spyOn(api, "appToken").mockReturnValue(new Promise(() => {}));
      await act(async () => render(h(AppFrame, { item, app, layered: true }), root));
      expect(root.querySelector(".fl-boot")?.getAttribute("aria-label")).toBe("Opening Notes");
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(root.querySelector(".fl-boot-mark button")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(root.querySelector(".fl-boot")?.textContent).toContain("Notes is taking longer than usual to open.");
      await act(async () => { connection.value = "reconnecting"; });
      expect(root.querySelector(".fl-boot")?.textContent).toContain("Mini is not answering. Notes opens once it does.");
      const asked = issue.mock.calls.length;
      await act(async () => { must(root.querySelector<HTMLButtonElement>(".fl-boot-mark button")).click(); });
      expect(issue).toHaveBeenCalledTimes(asked + 1);
      expect(root.querySelector(".fl-boot-mark button")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("says so over an app whose page loads but never says a word, until it is put away", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vi.spyOn(api, "appToken").mockResolvedValue({ token: "t" } as never);
      await act(async () => render(h(AppFrame, { item, app, layered: true }), root));
      await act(async () => { must(root.querySelector("iframe")).dispatchEvent(new Event("load")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
      expect(root.querySelector(".fl-boot")).toBeNull(); // an app without the SDK is not covered
      expect(root.textContent).toBe("");
      await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
      expect(root.querySelector(".frame-fault")?.textContent).toContain("Notes is taking longer than usual to open.");
      expect([...root.querySelectorAll("button")].map((b) => b.textContent || b.title)).toEqual(["Try again", "Dismiss"]);
      act(() => { must(root.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')).click(); });
      expect(root.querySelector(".frame-fault")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("asks for the window's token again, and says only a new one is new", async () => {
    vi.restoreAllMocks();
    let token = "msh_one", up = true;
    vi.stubGlobal("fetch", vi.fn(async () => { if (!up) throw new TypeError("Load failed"); return new Response(JSON.stringify({ token }), { status: 200 }); }));
    await client.bootstrap();
    expect(await client.renewSession()).toBe(false);
    up = false;
    expect(await client.renewSession()).toBe(false);
    up = true; token = "msh_two";
    expect(await client.renewSession()).toBe(true);
    expect(client.shellToken()).toBe("msh_two");
    // The desktop's window has its token from the start and never asks.
    vi.stubGlobal("__MINI__", { token: "msh_desktop", hostUrl: "http://localhost" });
    expect(await client.renewSession()).toBe(false);
  });

  it("tries the event connection at once when told to, and only while it is waiting", () => {
    const socks: { url: string; onopen?: () => void; onclose?: () => void }[] = [];
    class WS { onopen?: () => void; onclose?: () => void; constructor(public url: string) { socks.push(this); } send() {} close() {} }
    let token = "one";
    const events = createEventClient({ url: () => token, onEvent() {}, WebSocketImpl: WS as unknown as typeof WebSocket });
    events.retryNow();
    expect(socks).toHaveLength(1);
    socks[0]?.onclose?.();
    token = "two";
    events.retryNow();
    events.retryNow();
    expect(socks.map((s) => s.url)).toEqual(["one", "two"]);
    events.close();
  });
});
