// @vitest-environment happy-dom
// Gravity reaches the Browser (sidebar.html#places, "press Pin this place"; LABS-BUILT.md "Gravity"): the switch is a core
// setting the Browser cannot read, so the shell tells Browser frames, and only them, `labs.gravity {on}` when it changes, and a
// new Browser document once it is ready while the lab is on. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labGravity } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP, EDITOR_APP, GRAVITY_COMMAND, READER_APP, wireGravityBrowser } from "./gravityBrowser";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === GRAVITY_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labGravity.value = false; wireGravityBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; });

describe("the shell tells the Browser whether Gravity is on", () => {
  it("on every change, and to Notes (the note in front, gravityNotes.ui.test.ts) but no other app", () => {
    const browser = recorder(BROWSER_APP);
    const notes = recorder("dev.mini.notes");
    const other = recorder("dev.mini.terminal");
    expect(browser.calls()).toEqual([]);
    labGravity.value = true;
    expect(browser.calls()).toEqual([{ on: true }]);
    labGravity.value = false;
    expect(browser.calls()).toEqual([{ on: true }, { on: false }]);
    expect(notes.calls()).toEqual([{ on: true }, { on: false }]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Browser document (or a reload) only while the lab is on", () => {
    const off = recorder(BROWSER_APP, "b-off");
    expect(off.calls()).toEqual([]);
    labGravity.value = true;
    const late = recorder(BROWSER_APP, "b-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.terminal", "t-1").calls()).toEqual([]);
  });

  it("tells the Editor too (the light on a place gone back to), on a change and to a new document while on", () => {
    const editor = recorder(EDITOR_APP, "e-1");
    labGravity.value = true;
    expect(editor.calls()).toEqual([{ on: true }]);
    expect(recorder(EDITOR_APP, "e-late").calls()).toEqual([{ on: true }]);
    labGravity.value = false;
    expect(editor.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder(EDITOR_APP, "e-off").calls()).toEqual([]);
  });

  it("tells the Agent too (where its pinned chats' spots are, apps/agent/src/core/placeMarks.ts), on a change and to a new document while on", () => {
    const agent = recorder("dev.mini.agent", "a-1");
    labGravity.value = true;
    expect(agent.calls()).toEqual([{ on: true }]);
    expect(recorder("dev.mini.agent", "a-late").calls()).toEqual([{ on: true }]);
    labGravity.value = false;
    expect(agent.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder("dev.mini.agent", "a-off").calls()).toEqual([]);
  });

  it("tells the Reader too (the light on a pinned PDF's place), on a change and to a new document while on", () => {
    const reader = recorder(READER_APP, "r-1");
    labGravity.value = true;
    expect(reader.calls()).toEqual([{ on: true }]);
    expect(recorder(READER_APP, "r-late").calls()).toEqual([{ on: true }]);
    labGravity.value = false;
    expect(reader.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder(READER_APP, "r-off").calls()).toEqual([]);
  });
});
