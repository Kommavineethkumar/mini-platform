// @vitest-environment happy-dom
// Gravity reaches the Editor's open file (sidebar.html#gravity, "float back the moment something you are doing makes them
// relevant"): the shell keeps what an Editor pane says is open (`gravity.front`, apps/editor/src/gravityFront.ts) only from
// the Editor, only while the lab is on, with the app taken from the sending frame, and forgets it when the lab goes off or the
// pane reloads. A Notes pane cannot pass a path off as a note. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labGravity } from "../state/labSignals";
import { clearFrontNotes, frontNotes } from "../state/gravityFront";
import { markReady, registerFrame } from "./bridge";
import { GRAVITY_COMMAND, wireGravityBrowser } from "./gravityBrowser";

const HOST = "http://127.0.0.1:7410";
const EDITOR = "dev.mini.editor";
const NOTES = "dev.mini.notes";
const regs: { unregister(): void }[] = [];

function frame(appId: string, itemId: string) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  return { ctx: r.ctx, say, told: () => got.filter((m) => m.type === "command" && m.name === GRAVITY_COMMAND).map((m) => m.args) };
}

const front = (id = "docs/audit design.md") => ({ type: "gravity.front", note: { id, title: "audit design.md", pages: ["https://www.elastic.co/guide/bulk?x=1"], tabs: ["t1"], app: NOTES } });

beforeEach(() => { labGravity.value = false; clearFrontNotes(); wireGravityBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearFrontNotes(); });

describe("the file in front of an Editor pane", () => {
  it("is kept from the Editor with the lab on, by pane, as the Editor's, with no tab it was saved from", () => {
    labGravity.value = true;
    const ed = frame(EDITOR, "editor-1");
    expect(ed.told()).toEqual([{ on: true }]);
    ed.say(front());
    expect(frontNotes.value.get("editor-1")).toEqual({ id: "docs/audit design.md", title: "audit design.md", pages: ["https://elastic.co/guide/bulk"], tabs: [], app: EDITOR });
    ed.say({ type: "gravity.front", note: null });
    expect(frontNotes.value.has("editor-1")).toBe(false);
  });

  it("is never read with the lab off, and a path is never taken as a Notes id", () => {
    frame(EDITOR, "editor-1").say(front());
    expect(frontNotes.value.size).toBe(0);
    labGravity.value = true;
    frame(NOTES, "notes-1").say(front());
    frame("dev.mini.agent", "agent-1").say(front());
    frame(EDITOR, "editor-2").say(front("draft:1"));
    expect(frontNotes.value.size).toBe(0);
  });

  it("is forgotten when the lab goes off or the pane's document reloads", () => {
    labGravity.value = true;
    const ed = frame(EDITOR, "editor-1");
    ed.say(front());
    labGravity.value = false;
    expect(frontNotes.value.size).toBe(0);
    labGravity.value = true;
    ed.say(front());
    expect(frontNotes.value.size).toBe(1);
    markReady(ed.ctx);
    expect(frontNotes.value.size).toBe(0);
  });
});
