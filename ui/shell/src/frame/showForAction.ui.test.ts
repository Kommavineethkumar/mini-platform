// @vitest-environment happy-dom
// A command run from the search bar that puts something on screen in an app opens that app in front before it runs; one that
// only does something (copy a link, clear a screen, a worker's action, another view's action) leaves the person where they are.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { ShellApp } from "../api/client";

const app = (id: string, name: string, actions: { id: string; handler: string; view?: string }[]) => ({
  id, enabled: true, name, scope: { kind: "user" }, version: "1.0.0",
  manifest: { id, name, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: actions.map((a) => ({ title: a.id, sideEffect: "none", ...a })) },
}) as unknown as ShellApp;
const APPS = [
  app("dev.mini.notes", "Notes", [{ id: "notes.new.v1", handler: "ui" }, { id: "notes.create.v1", handler: "worker" }]),
  app("dev.mini.browser", "Browser", [{ id: "browser.page.copyMarkdownLink.v1", handler: "ui" }]),
  app("dev.mini.reader", "Reader", [{ id: "reader.open.picker.v1", handler: "ui" }]),
  app("dev.mini.voice", "Voice", [{ id: "voice.start.v1", handler: "ui", view: "session" }]),
];

// Compiled once before the test, whose modules are its own (the first load can be slow on a busy machine).
beforeAll(async () => { await import("./paneRun"); }, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });

describe("a command run from the search bar", () => {
  it("opens the app that shows its result, before it runs, and only then", async () => {
    let frontAtRun: string | undefined;
    vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", windowId: "main" });
    const store = await import("../state/store");
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (!String(url).includes("/actions/invoke")) return new Promise(() => {});
      frontAtRun = store.focused.peek()?.appId;
      return Promise.resolve(new Response(JSON.stringify({ status: "ok", output: {} }), { status: 200 }));
    }));
    store.apps.value = APPS;
    const { runAction } = await import("./paneRun");
    const run = async (appId: string, id: string, opts = { viaBar: true }) => {
      frontAtRun = undefined;
      await runAction({ appId, id, title: id, sideEffect: "none" } as ActionInfo, {}, opts);
      return frontAtRun;
    };
    expect(await run("dev.mini.notes", "notes.create.v1")).toBeUndefined();
    expect(await run("dev.mini.browser", "browser.page.copyMarkdownLink.v1")).toBeUndefined();
    expect(await run("dev.mini.voice", "voice.start.v1")).toBeUndefined();
    expect(await run("dev.mini.notes", "notes.new.v1", { viaBar: false })).toBeUndefined();
    expect(await run("dev.mini.notes", "notes.new.v1")).toBe("dev.mini.notes");
    expect(await run("dev.mini.reader", "reader.open.picker.v1")).toBe("dev.mini.reader");
    expect(await run("dev.mini.notes", "notes.new.v1")).toBe("dev.mini.notes");
  }, 20_000);
});
