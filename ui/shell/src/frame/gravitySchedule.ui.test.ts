// @vitest-environment happy-dom
// Gravity reaches Schedule (sidebar.html#gravity, the calendar as a relevance signal): the shell tells Schedule frames the
// switch, and keeps what a Schedule frame says is on now or soon (`gravity.soon`) only from Schedule, only while the lab is
// on, and forgets it when the lab goes off or the frame reloads. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labGravity } from "../state/labSignals";
import { clearSoonEvents, soonEvents } from "../state/gravitySoon";
import { markReady, registerFrame } from "./bridge";
import { GRAVITY_COMMAND, wireGravityBrowser } from "./gravityBrowser";

const HOST = "http://127.0.0.1:7410";
const SCHEDULE = "dev.mini.schedule";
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

const T = Date.UTC(2026, 11, 9, 15);
const soon = () => ({ type: "gravity.soon", events: [{ id: "ev_1@2026-12-09", title: "Audit design review", start: T, end: T + 1_800_000, pages: ["https://www.elastic.co/guide/bulk?x=1"] }] });

beforeEach(() => { labGravity.value = false; clearSoonEvents(); wireGravityBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearSoonEvents(); });

describe("the events on now or soon in a Schedule frame", () => {
  it("a new Schedule document hears the switch only while the lab is on", () => {
    expect(frame(SCHEDULE, "sched-off").told()).toEqual([]);
    labGravity.value = true;
    expect(frame(SCHEDULE, "sched-on").told()).toEqual([{ on: true }]);
  });

  it("are kept from Schedule with the lab on, by frame, with pages as a tab's address compares", () => {
    labGravity.value = true;
    const s = frame(SCHEDULE, "sched-1");
    s.say(soon());
    expect(soonEvents.value.get("sched-1")).toEqual([{ id: "ev_1@2026-12-09", title: "Audit design review", start: T, end: T + 1_800_000, pages: ["https://elastic.co/guide/bulk"] }]);
    s.say({ type: "gravity.soon", events: [] });
    expect(soonEvents.value.has("sched-1")).toBe(false);
  });

  it("are never read from another app, nor while the lab is off", () => {
    frame(SCHEDULE, "sched-1").say(soon());
    expect(soonEvents.value.size).toBe(0);
    labGravity.value = true;
    frame("dev.mini.notes", "notes-1").say(soon());
    frame(SCHEDULE, "sched-2").say({ type: "gravity.soon", events: "all" });
    expect(soonEvents.value.size).toBe(0);
  });

  it("are forgotten when the lab goes off or the frame's document reloads", () => {
    labGravity.value = true;
    const s = frame(SCHEDULE, "sched-1");
    s.say(soon());
    labGravity.value = false;
    expect(soonEvents.value.size).toBe(0);
    labGravity.value = true;
    s.say(soon());
    expect(soonEvents.value.size).toBe(1);
    markReady(s.ctx);
    expect(soonEvents.value.size).toBe(0);
  });
});
