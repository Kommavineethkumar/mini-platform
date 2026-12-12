// @vitest-environment happy-dom
// Pins as places, the spot marked on a small page: the shell reads `gravity.spots` (how far down its page each kept spot is) only
// from a Browser frame, only while Gravity is on, keeps it in memory, and forgets it when the lab goes off. The message is checked
// first: a row id, a place id and a share between 0 and 1, rounded to a twentieth. The real shell bridge; nothing mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labGravity } from "../state/labSignals";
import { clearPlaceMarks, placeMarks } from "../state/gravitySpots";
import { MAX_PLACE_MARKS, parseGravitySpots } from "../state/gravitySpotsMsg";
import { markReady, registerFrame } from "./bridge";
import { wireGravityBrowser } from "./gravityBrowser";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function frame(appId: string, itemId: string) {
  const win = { postMessage: () => {} } as unknown as Window;
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { say };
}

const said = { type: "gravity.spots", marks: [{ row: "a", place: null, at: 0.5 }, { row: "a", place: "p1", at: 0.9 }] };

beforeEach(() => { labGravity.value = true; clearPlaceMarks(); wireGravityBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearPlaceMarks(); });

describe("reading where the Browser's kept spots are", () => {
  it("keeps the Browser's word while the lab is on, and forgets it when the lab goes off", () => {
    frame("dev.mini.browser", "br").say(said);
    expect([...placeMarks.value]).toEqual([["a\u001f", 0.5], ["a\u001fp1", 0.9]]);
    labGravity.value = false;
    expect(placeMarks.value.size).toBe(0);
    frame("dev.mini.browser", "br2").say(said);
    expect(placeMarks.value.size).toBe(0);
  });

  it("drops the same message from any other app", () => {
    frame("dev.mini.schedule", "s").say(said);
    frame("dev.example.other", "x").say(said);
    expect(placeMarks.value.size).toBe(0);
  });

  it("the newest word replaces the last", () => {
    const b = frame("dev.mini.browser", "br");
    b.say(said);
    b.say({ type: "gravity.spots", marks: [{ row: "a", place: "p1", at: 0.25 }] });
    expect([...placeMarks.value]).toEqual([["a\u001fp1", 0.25]]);
  });
});

describe("checking the message", () => {
  it("takes only a row id, a place id or null, and a share between 0 and 1, rounded to a twentieth", () => {
    expect(parseGravitySpots({ marks: [
      { row: "a", place: null, at: 0.512 }, { row: "a", at: 0.1 }, { row: "b", place: "p1", at: 1 },
      { row: "", place: null, at: 0.5 }, { row: " a", place: null, at: 0.5 }, { row: "c\n", place: null, at: 0.5 },
      { row: "c", place: "bad id", at: 0.5 }, { row: "c", place: 3, at: 0.5 }, { row: "c", place: null, at: 1.2 },
      { row: "c", place: null, at: -0.1 }, { row: "c", place: null, at: Number.NaN }, { row: "c", place: null, at: "0.5" }, null, 7,
    ] })).toEqual({ type: "gravity.spots", marks: [{ row: "a", place: null, at: 0.5 }, { row: "b", place: "p1", at: 1 }] });
  });

  it("refuses a message with no list, and reads at most the first 200 marks", () => {
    expect(parseGravitySpots({})).toBeNull();
    expect(parseGravitySpots({ marks: "a" })).toBeNull();
    const many = Array.from({ length: MAX_PLACE_MARKS + 50 }, (_, i) => ({ row: `t${i}`, place: null, at: 0 }));
    expect(parseGravitySpots({ marks: many })?.marks).toHaveLength(MAX_PLACE_MARKS);
  });
});

describe("reading where the Editor's and the Reader's kept spots are", () => {
  it("keeps Notes' word for its pinned notes apart from the others, and forgets it with the lab", () => {
    frame("dev.mini.editor", "ed").say({ type: "gravity.spots", marks: [{ row: "n1", place: null, at: 0.75 }] });
    frame("dev.mini.notes", "nt").say({ type: "gravity.spots", marks: [{ row: "n1", place: null, at: 0.25 }, { row: "n1", place: "p1", at: 1 }] });
    expect([...placeMarks.value]).toEqual([
      ["dev.mini.editor\u001en1\u001f", 0.75],
      ["dev.mini.notes\u001en1\u001f", 0.25], ["dev.mini.notes\u001en1\u001fp1", 1],
    ]);
    labGravity.value = false;
    expect(placeMarks.value.size).toBe(0);
  });

  it("keeps each app's word apart, so one app's newest word never replaces another's", () => {
    frame("dev.mini.browser", "br").say(said);
    const ed = frame("dev.mini.editor", "ed");
    ed.say({ type: "gravity.spots", marks: [{ row: "src/util.ts", place: null, at: 0.75 }] });
    frame("dev.mini.reader", "rd").say({ type: "gravity.spots", marks: [{ row: "papers/spec.pdf", place: "p1", at: 0.2 }] });
    expect([...placeMarks.value]).toEqual([
      ["a\u001f", 0.5], ["a\u001fp1", 0.9],
      ["dev.mini.editor\u001esrc/util.ts\u001f", 0.75],
      ["dev.mini.reader\u001epapers/spec.pdf\u001fp1", 0.2],
    ]);
    ed.say({ type: "gravity.spots", marks: [] });
    expect([...placeMarks.value].map(([k]) => k)).toEqual(["a\u001f", "a\u001fp1", "dev.mini.reader\u001epapers/spec.pdf\u001fp1"]);
    frame("dev.mini.browser", "br2").say({ type: "gravity.spots", marks: [] });
    expect([...placeMarks.value].map(([k]) => k)).toEqual(["dev.mini.reader\u001epapers/spec.pdf\u001fp1"]);
  });

  it("keeps the Agent's word for its pinned chats apart from the others, and forgets it with the lab", () => {
    frame("dev.mini.notes", "nt").say({ type: "gravity.spots", marks: [{ row: "c1", place: null, at: 0.25 }] });
    const ag = frame("dev.mini.agent", "ag");
    ag.say({ type: "gravity.spots", marks: [{ row: "c1", place: null, at: 0.6 }, { row: "c1", place: "k3x9", at: 0.95 }] });
    expect([...placeMarks.value]).toEqual([
      ["dev.mini.notes\u001ec1\u001f", 0.25],
      ["dev.mini.agent\u001ec1\u001f", 0.6], ["dev.mini.agent\u001ec1\u001fk3x9", 0.95],
    ]);
    ag.say({ type: "gravity.spots", marks: [] });
    expect([...placeMarks.value].map(([k]) => k)).toEqual(["dev.mini.notes\u001ec1\u001f"]);
    ag.say({ type: "gravity.spots", marks: [{ row: "c1", place: null, at: 0.6 }] });
    labGravity.value = false;
    expect(placeMarks.value.size).toBe(0);
    ag.say({ type: "gravity.spots", marks: [{ row: "c1", place: null, at: 0.6 }] });
    expect(placeMarks.value.size).toBe(0);
  });

  it("reads nothing while the lab is off, and forgets every app's word when it goes off", () => {
    frame("dev.mini.editor", "ed").say({ type: "gravity.spots", marks: [{ row: "a.ts", place: null, at: 0 }] });
    expect(placeMarks.value.size).toBe(1);
    labGravity.value = false;
    expect(placeMarks.value.size).toBe(0);
    frame("dev.mini.reader", "rd").say({ type: "gravity.spots", marks: [{ row: "a.pdf", place: null, at: 0 }] });
    expect(placeMarks.value.size).toBe(0);
  });
});
