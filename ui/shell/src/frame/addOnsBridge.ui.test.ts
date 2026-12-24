// @vitest-environment happy-dom
// Running a row an add-on put in an app's menu: the shell looks the row up again, runs the add-on's own action, and every failure
// says which add-on it was.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellApp } from "../api/client";
import { api } from "../api/client";
import { resetAddOnHostsForTest } from "../state/addOnLoad";
import { apps } from "../state/store";
import { runAddOnRow } from "./addOnsBridge";

const row = (id: string, manifest: object, enabled = true) => ({ id, version: "1.0.0", enabled, manifest: { id, name: id.split(".").pop(), ...manifest } }) as unknown as ShellApp;
const EDITOR = row("dev.mini.editor", { extensionPoints: [{ id: "editor.command", version: "1.0.0", title: "Commands", ui: { slot: "context-menu" } }] });
const FULL = {
  extends: [{ app: "dev.mini.editor", point: "editor.command", range: "^1.0.0" }],
  contributes: { "editor.command": [{ id: "sort", title: "Sort", handlers: { run: "l.sort.v1" } }] },
  actions: [{ id: "l.sort.v1", handler: "worker", sideEffect: "none" }],
};
const run = (item = "dev.a.lines/sort") => runAddOnRow("dev.mini.editor", "editor.command", item, { text: "b" });

describe("runAddOnRow", () => {
  beforeEach(() => {
    vi.restoreAllMocks(); resetAddOnHostsForTest();
    apps.value = [EDITOR, row("dev.a.lines", { kind: "plugin" })];
    vi.spyOn(api, "app").mockResolvedValue({ manifest: FULL } as never);
  });

  it("runs the add-on's action with what the app handed over", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { text: "a" }, invocation: "i" });
    expect(await run()).toEqual({ ok: true, output: { text: "a" } });
    expect(invoke).toHaveBeenCalledWith({ action: "l.sort.v1", input: { text: "b" } });
  });

  it("runs nothing for a row that is not there or whose add-on is off", async () => {
    const invoke = vi.spyOn(api, "invoke");
    expect(await run("dev.a.lines/other")).toMatchObject({ ok: false, error: { code: "not_found" } });
    apps.value = [EDITOR, row("dev.a.lines", { kind: "plugin" }, false)];
    expect(await run()).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("names the add-on when its action fails", async () => {
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "denied", error: { code: "worker_error", message: "It broke." }, invocation: "i" });
    expect(await run()).toEqual({ ok: false, error: { code: "worker_error", message: "lines: It broke." } });
  });
});
