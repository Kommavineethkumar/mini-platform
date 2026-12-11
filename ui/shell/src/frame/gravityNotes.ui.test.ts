// @vitest-environment happy-dom
// Gravity reaches Notes (sidebar.html#gravity, "you open ADMP audit design, and Elasticsearch bulk API is cited in it"): the
// shell tells Notes frames the switch, and keeps what a Notes pane says is open (`gravity.front`) only from Notes, only while
// the lab is on, and forgets it when the lab goes off or the pane reloads. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labGravity } from "../state/labSignals";
import { clearFrontNotes, frontNotes } from "../state/gravityFront";
import { markReady, registerFrame } from "./bridge";
import { GRAVITY_COMMAND, wireGravityBrowser } from "./gravityBrowser";

const HOST = "http://127.0.0.1:7410";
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

const front = (id = "n_1") => ({ type: "gravity.front", note: { id, title: "ADMP audit design", pages: ["https://www.elastic.co/guide/bulk?x=1"], tabs: [] } });

beforeEach(() => { labGravity.value = false; clearFrontNotes(); wireGravityBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearFrontNotes(); });

describe("the note in front of a Notes pane", () => {
  it("a new Notes document hears the switch only while the lab is on", () => {
    expect(frame(NOTES, "notes-off").told()).toEqual([]);
    labGravity.value = true;
    expect(frame(NOTES, "notes-on").told()).toEqual([{ on: true }]);
  });

  it("is kept from Notes with the lab on, by pane, with its pages as a tab's address compares", () => {
    labGravity.value = true;
    const notes = frame(NOTES, "notes-1");
    notes.say(front());
    expect(frontNotes.value.get("notes-1")).toEqual({ id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: [] });
    notes.say({ type: "gravity.front", note: null });
    expect(frontNotes.value.has("notes-1")).toBe(false);
  });

  it("is never read from another app, nor while the lab is off", () => {
    frame(NOTES, "notes-1").say(front());
    expect(frontNotes.value.size).toBe(0);
    labGravity.value = true;
    frame("dev.mini.agent", "agent-1").say(front());
    frame(NOTES, "notes-2").say({ type: "gravity.front", note: { id: "n_1", title: "" } });
    expect(frontNotes.value.size).toBe(0);
  });

  it("is forgotten when the lab goes off or the pane's document reloads", () => {
    labGravity.value = true;
    const notes = frame(NOTES, "notes-1");
    notes.say(front());
    labGravity.value = false;
    expect(frontNotes.value.size).toBe(0);
    labGravity.value = true;
    notes.say(front());
    expect(frontNotes.value.size).toBe(1);
    markReady(notes.ctx);
    expect(frontNotes.value.size).toBe(0);
  });
});
