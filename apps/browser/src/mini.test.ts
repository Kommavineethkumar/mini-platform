// The Browser outside the shell: kv in localStorage, theme from the page, host.webview unsupported so pages.ts falls back to iframes.
import { beforeEach, describe, expect, it, vi } from "vitest";

const M = await import("./mini");
const { wv } = await import("./webview");

beforeEach(() => localStorage.clear());

describe("standalone preview on the SDK", () => {
  it("is standalone when the page is not framed and ready() resolves without a shell", async () => {
    expect(M.standalone).toBe(true);
    expect(M.isDesktopShell()).toBe(false);
    const init = await M.ready();
    expect(init.app.id).toBe("dev.mini.browser");
    expect(M.isDesktopShell()).toBe(false);
    expect(M.viewInstance()).toBe("standalone");
    expect(M.viewId()).toBe("main");
    expect(await M.iframeRect()).toBeNull();
  });

  it("keeps kv in localStorage, with the same get/set/delete/list semantics", async () => {
    await M.ready();
    expect(await M.mini.kv.get("browser.tabs")).toBeUndefined();
    await M.mini.kv.set("browser.tabs", { tabs: [1] });
    expect(await M.mini.kv.get("browser.tabs")).toEqual({ tabs: [1] });
    await M.mini.kv.set("browser.history", []);
    expect((await M.mini.kv.list("browser.")).sort()).toEqual(["browser.history", "browser.tabs"]);
    await M.mini.kv.delete("browser.tabs");
    expect(await M.mini.kv.get("browser.tabs")).toBeUndefined();
  });

  it("reads the Browser startup keys in one batch and refuses a different workspace", async () => {
    await M.ready();
    const kv = M.mini.kv;
    await kv.set("saved", { count: 2 });
    const keys = ["saved", "absent"];
    expect(await Promise.all(keys.map(key => kv.get(key)))).toEqual([{ count: 2 }, undefined]);
    expect(await kv.getMany?.(keys, "local:standalone")).toEqual({ saved: { count: 2 } });
    await expect(kv.getMany?.(keys, "other")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("host.webview is unsupported_role, which is what switches the Browser to its iframe mode", async () => {
    await M.ready();
    await expect(wv.create({ url: "https://a.example/", bounds: { x: 0, y: 0, w: 10, h: 10 } })).rejects.toMatchObject({ code: "unsupported_role" });
  });

  it("answers notify and rejects unknown paths without throwing a network error", async () => {
    expect((await M.standaloneFetch("http://x/api/v1/cap/notify/toast", { body: "{}" })).status).toBe(200);
    expect((await M.standaloneFetch("http://x/api/v1/actions/invoke", {})).status).toBe(404);
  });
});

describe("role detection without a shell", () => {
  it("a bare preview has no role: the first create decides, and unsupported_role leads to iframes", async () => {
    expect(await M.hostRole()).toBeNull();
  });
  it("sidebarGuess uses the SDK sidebar state, independent of iframe position", () => {
    expect(M.sidebarGuess()).toBe(M.mini.sidebarVisible);
  });
});


it("uses SDK routing for split panes, windows, and targeted instances", async () => {
  await M.ready();
  const originalUi = M.mini.ui;
  const spy = vi.fn();
  Object.assign(M.mini, { ui: { ...originalUi, openView: spy } });
  try {
    const actions = await import("./tabActions");
    await actions.splitTab("tab");
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({ view: "main", slot: "pane", newInstance: true, params: { tabId: "tab", adoptFrom: "standalone", moveTab: true } });
    actions.windowTab("tab");
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({ view: "main", slot: "window", newInstance: true, params: { tabId: "tab", adoptFrom: "standalone", moveTab: true } });
    M.openBrowserView({ view: "main", instance: "owner", params: { tabId: "tab" } });
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({ view: "main", instance: "owner", params: { tabId: "tab" } });
  } finally { Object.assign(M.mini, { ui: originalUi }); }
});
