// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { readyMini, tick } from "./harness";
describe("shell UI additions", () => {
  it("round-trips an engine action through the shell, without app-token HTTP", async () => {
    const { mini, shell, calls } = await readyMini();
    try {
      const pending = mini.ui.engineAction({ action: "switch", engineId: "pack", copyCookies: false });
      await tick();
      const message = shell.fromApp.find((m) => m.type === "ui/engineAction");
      expect(message).toMatchObject({ action: "switch", engineId: "pack", copyCookies: false });
      shell.send({ type: "ui/engineAction.result", re: message.id, ok: true, result: { started: true } });
      expect(await pending).toEqual({ ok: true, result: { started: true } });
      expect(calls).toHaveLength(0);
    } finally { shell.close(); }
  });
  it("returns shell failures without rejecting", async () => {
    const { mini, shell } = await readyMini();
    const p = mini.ui.engineAction({ action: "remove", engineId: "pack" });
    await tick();
    shell.send({ type: "ui/engineAction.result", re: shell.fromApp.at(-1).id, ok: false, error: "Not allowed" });
    expect(await p).toEqual({ ok: false, error: "Not allowed" });
    const q = mini.ui.engineAction({ action: "warm", engineId: "pack" });
    await tick();
    shell.send({ type: "ui/engineAction.result", re: shell.fromApp.at(-1).id, ok: false, error: "Host disconnected" });
    expect(await q).toMatchObject({ ok: false });
    shell.close();
  });
  it("emits params as well as command and retains sidebar state", async () => {
    const { mini, shell } = await readyMini();
    try {
      const params = vi.fn(), command = vi.fn();
      mini.on("params", params); mini.on("command", command);
      const value = { tabId: "t", adoptFrom: "a", moveTab: true };
      shell.send({ type: "command", name: "view.params", args: { params: value } });
      shell.send({ type: "sidebar", visible: false });
      await tick();
      expect(params).toHaveBeenCalledWith(value);
      expect(command).toHaveBeenCalledWith({ name: "view.params", args: { params: value } });
      expect(mini.view.params).toEqual(value);
      expect(mini.sidebarVisible).toBe(false);
      shell.send({ type: "command", name: "view.params", args: { params: [] } });
      await tick(); expect(params).toHaveBeenCalledTimes(1);
    } finally { shell.close(); }
  });
  it("sends tab drag state to the shell", async () => {
    const { mini, shell } = await readyMini();
    try {
      const tab = { appId: "dev.mini.browser", tabId: "tab", title: "Title", url: "https://example.test", sourceInstance: "a" };
      mini.ui.setTabDrag({ active: true, tab }); mini.ui.setTabDrag({ active: false });
      await tick();
      expect(shell.fromApp.filter((m) => m.type === "ui/tabDrag").map(({ mini: _mini, ...m }) => m)).toEqual([{ type: "ui/tabDrag", active: true, tab }, { type: "ui/tabDrag", active: false }]);
    } finally { shell.close(); }
  });
});

it("cleans up iframe drags on Escape and sends dragend coordinates once", async () => {
  const doc = document;
  const { mini, shell } = await readyMini(undefined, { document: doc });
  try {
    const tab = { appId: "dev.mini.browser", tabId: "t", url: "", title: "Tab", sourceInstance: "a" };
    mini.ui.setTabDrag({ active: true, tab });
    doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    await tick();
    expect(shell.fromApp.at(-1)).toMatchObject({ type: "ui/tabDrag", active: false });
    mini.ui.setTabDrag({ active: true, tab });
    const end = Object.assign(new Event("dragend"), { clientX: -100, clientY: 50, dataTransfer: { dropEffect: "none" } });
    doc.dispatchEvent(end);
    await tick();
    expect(shell.fromApp.at(-1)).toMatchObject({ type: "ui/tabDrag", active: false, end: { x: -100, y: 50, unhandled: true } });
    const length = shell.fromApp.length;
    doc.dispatchEvent(end); await tick();
    expect(shell.fromApp).toHaveLength(length);
  } finally { shell.close(); }
});


it("preserves view routing and normalizes the legacy popout alias", async () => {
  const { mini, shell } = await readyMini();
  try {
    mini.ui.openView({ view: "main", slot: "pane", newInstance: true, instance: "pane-2", params: { tabId: "t" } });
    await tick();
    expect(shell.fromApp.at(-1)).toMatchObject({ type: "openView", slot: "pane", newInstance: true, instance: "pane-2", params: { tabId: "t" } });
    mini.ui.openView({ view: "main", slot: "window" });
    await tick();
    expect(shell.fromApp.at(-1)).toMatchObject({ slot: "window" });
    mini.ui.openView({ view: "main", popout: true });
    await tick();
    expect(shell.fromApp.at(-1)).toMatchObject({ slot: "window" });
    expect(shell.fromApp.at(-1)).not.toHaveProperty("popout");
  } finally { shell.close(); }
});
