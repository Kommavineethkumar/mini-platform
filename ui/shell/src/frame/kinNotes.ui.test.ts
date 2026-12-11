// @vitest-environment happy-dom
// Kin reaches Notes (sidebar.html#kin, "Kin crosses apps"): the switch is a core setting Notes cannot read, so the shell tells
// Notes and Browser frames, and only them, `labs.kin {on}` when it changes, and a new document once it is ready while the lab is
// on. Notes then opens a web link followed in a pinned note in the Browser naming the note (apps/notes/src/kinLinks.ts); the
// Browser brings a tab back on Shift+Cmd+T with its own id (apps/browser/src/kinWord.ts). The real shell bridge; nothing else
// mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labKin } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP, KIN_COMMAND, NOTES_APP, wireKinNotes } from "./kinNotes";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === KIN_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labKin.value = false; wireKinNotes(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labKin.value = false; });

describe("the shell tells Notes whether Kin is on", () => {
  it("on every change, to Notes and the Browser and no other app", () => {
    const notes = recorder(NOTES_APP);
    const browser = recorder(BROWSER_APP);
    const agent = recorder("dev.mini.agent");
    expect(notes.calls()).toEqual([]);
    labKin.value = true;
    expect(notes.calls()).toEqual([{ on: true }]);
    labKin.value = false;
    expect(notes.calls()).toEqual([{ on: true }, { on: false }]);
    expect(browser.calls()).toEqual([{ on: true }, { on: false }]);
    expect(agent.calls()).toEqual([]);
  });

  it("a new Browser document hears only while the lab is on", () => {
    expect(recorder(BROWSER_APP, "b-off").calls()).toEqual([]);
    labKin.value = true;
    expect(recorder(BROWSER_APP, "b-late").calls()).toEqual([{ on: true }]);
  });

  it("a new Notes document (or a reload) hears only while the lab is on", () => {
    const off = recorder(NOTES_APP, "n-off");
    expect(off.calls()).toEqual([]);
    labKin.value = true;
    const late = recorder(NOTES_APP, "n-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.agent").calls()).toEqual([]);
  });
});
