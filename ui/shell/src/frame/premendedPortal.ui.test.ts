// @vitest-environment happy-dom
// Pre-mended reaches the Portal app (settings.html#premended; LABS-BUILT.md "Pre-mended"): the switch is a core setting the
// Portal cannot read, so the shell tells Portal frames, and only them, `labs.premended {on}` when it changes, and a new Portal
// document once it is ready while the lab is on. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labPremended } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP, EDITOR_APP, FILES_APP, NOTES_APP, PORTAL_APP, PREMENDED_COMMAND, wirePremendedPortal } from "./premendedPortal";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === PREMENDED_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labPremended.value = false; wirePremendedPortal(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labPremended.value = false; });

describe("the shell tells the Portal", () => {
  it("on every change, and no other app", () => {
    const portal = recorder(PORTAL_APP);
    const other = recorder("dev.mini.agent");
    expect(portal.calls()).toEqual([]);
    labPremended.value = true;
    expect(portal.calls()).toEqual([{ on: true }]);
    labPremended.value = false;
    expect(portal.calls()).toEqual([{ on: true }, { on: false }]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Portal document (or a reload) only while the lab is on", () => {
    const off = recorder(PORTAL_APP, "p-off");
    expect(off.calls()).toEqual([]);
    labPremended.value = true;
    const late = recorder(PORTAL_APP, "p-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.canvas").calls()).toEqual([]);
  });

  it("the Browser hears the same word, on a change and on a new document, for its page-failed card (STA-02, STA-03)", () => {
    const browser = recorder(BROWSER_APP);
    labPremended.value = true;
    expect(browser.calls()).toEqual([{ on: true }]);
    const late = recorder(BROWSER_APP, "b-late");
    expect(late.calls()).toEqual([{ on: true }]);
    labPremended.value = false;
    expect(browser.calls()).toEqual([{ on: true }, { on: false }]);
    expect(late.calls()).toEqual([{ on: true }, { on: false }]);
  });

  it("Editor hears the same word, on a change and on a new document, for its failed-save card (STA-17)", () => {
    const editor = recorder(EDITOR_APP);
    labPremended.value = true;
    expect(editor.calls()).toEqual([{ on: true }]);
    const late = recorder(EDITOR_APP, "e-late");
    expect(late.calls()).toEqual([{ on: true }]);
    labPremended.value = false;
    expect(editor.calls()).toEqual([{ on: true }, { on: false }]);
    expect(late.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder("dev.mini.canvas", "c-off").calls()).toEqual([]);
  });

  it("Notes hears the same word, on a change and on a new document, for its failed-save card (STA-17)", () => {
    const notes = recorder(NOTES_APP);
    labPremended.value = true;
    expect(notes.calls()).toEqual([{ on: true }]);
    const late = recorder(NOTES_APP, "n-late");
    expect(late.calls()).toEqual([{ on: true }]);
    labPremended.value = false;
    expect(notes.calls()).toEqual([{ on: true }, { on: false }]);
    expect(late.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder("dev.mini.agent", "a-late").calls()).toEqual([]);
  });

  it("Files hears the same word, on a change and on a new document, for its failed-save card (STA-17)", () => {
    const files = recorder(FILES_APP);
    labPremended.value = true;
    expect(files.calls()).toEqual([{ on: true }]);
    const late = recorder(FILES_APP, "f-late");
    expect(late.calls()).toEqual([{ on: true }]);
    labPremended.value = false;
    expect(files.calls()).toEqual([{ on: true }, { on: false }]);
    expect(late.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder("dev.mini.terminal", "t-late").calls()).toEqual([]);
  });
});
