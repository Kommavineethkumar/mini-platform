// Patch cables, the pure model: which panes have which ports, what may be plugged into what, what a cable carries, the
// rate gate, the crossing list, Schedule's next event and the app's answer.
import { describe, expect, it } from "vitest";
import {
  AGENT_APP, BURST_MAX, BURST_WINDOW_MS, CROSSINGS_KEPT, MAX_CABLES, MAX_TEXT, MIN_GAP_MS, NOTES_APP, SCHEDULE_APP,
  addCrossing, cableFrom, cableLine, cablePath, cableTo, canPlug, cleanText, gate, inputsOf, markCrossing, nextEventOf, outputsOf, passed, portAnchor, PORTS, previewOf, replyOutcome,
  type Cable, type Crossing,
} from "./cables";

const B = "dev.mini.browser";
const from = { app: B, item: "b1", port: "selection" as const };
const toNotes = { app: NOTES_APP, item: "n1", port: "note-line" as const };
const toAgent = { app: AGENT_APP, item: "a1", port: "agent-draft" as const };
const cable = (id: string, f = from, t: typeof toNotes | typeof toAgent = toNotes): Cable => ({ id, from: f, to: t, at: 0 });

describe("ports", () => {
  it("every app pane gives its selection, Schedule also its next event, Mini's own pages nothing", () => {
    expect(outputsOf(B)).toEqual(["selection"]);
    expect(outputsOf(SCHEDULE_APP)).toEqual(["next-event", "selection"]);
    expect(outputsOf("core")).toEqual([]);
    expect(outputsOf("")).toEqual([]);
  });
  it("only Notes and the Agent take a cable", () => {
    expect(inputsOf(NOTES_APP)).toEqual(["note-line"]);
    expect(inputsOf(AGENT_APP)).toEqual(["agent-draft"]);
    expect(inputsOf(B)).toEqual([]);
    expect(inputsOf(SCHEDULE_APP)).toEqual([]);
  });
  it("an end is clean only with a port its app has", () => {
    expect(cableFrom(from)).toEqual(from);
    expect(cableFrom({ ...from, port: "next-event" })).toBeNull();
    expect(cableFrom({ ...from, extra: "x" })).toEqual(from);
    expect(cableTo(toNotes)).toEqual(toNotes);
    expect(cableTo({ ...toNotes, port: "agent-draft" })).toBeNull();
    expect(cableTo({ app: B, item: "b2", port: "note-line" })).toBeNull();
    expect(cableTo(null)).toBeNull();
  });
});

describe("canPlug", () => {
  it("plugs an output into a fitting input on another pane", () => {
    expect(canPlug([], from, toNotes)).toEqual({ ok: true, from, to: toNotes });
  });
  it("refuses a wrong port, the same pane, a cable twice, a full desk and a view-only lent pane", () => {
    expect(canPlug([], from, { ...toNotes, port: "agent-draft" })).toEqual({ ok: false, reason: "bad" });
    expect(canPlug([], { app: NOTES_APP, item: "n1", port: "selection" }, toNotes)).toEqual({ ok: false, reason: "same" });
    expect(canPlug([cable("c1")], from, toNotes)).toEqual({ ok: false, reason: "twice" });
    const full = Array.from({ length: MAX_CABLES }, (_, i) => cable(`c${i}`, { ...from, item: `b${i + 10}` }));
    expect(canPlug(full, from, toNotes)).toEqual({ ok: false, reason: "full" });
    expect(canPlug([], from, toNotes, new Set(["n1"]))).toEqual({ ok: false, reason: "locked" });
  });
  it("one output may feed two inputs", () => {
    expect(canPlug([cable("c1")], from, toAgent).ok).toBe(true);
  });
});

describe("what a cable carries", () => {
  it("drops hidden and direction characters, collapses spaces, squeezes blank lines and trims", () => {
    expect(cleanText("  Hello‮  world ​\r\n\r\n\r\n\tnext  ")).toBe("Hello world\n\nnext");
    expect(cleanText(42)).toBe("");
    expect(cleanText("   ")).toBe("");
  });
  it("is cut to the limit", () => {
    const t = cleanText("x".repeat(MAX_TEXT + 50));
    expect(t.length).toBe(MAX_TEXT);
    expect(t.endsWith("…")).toBe(true);
  });
  it("previews on one line", () => {
    expect(previewOf("a\nb   c")).toBe("a b c");
    expect(previewOf("y".repeat(100), 10)).toBe(`${"y".repeat(9)}…`);
  });
});

describe("the rate gate", () => {
  it("waits MIN_GAP_MS between two crossings", () => {
    expect(gate([], 0)).toBe("ok");
    expect(gate([1000], 1000 + MIN_GAP_MS - 1)).toBe("soon");
    expect(gate([1000], 1000 + MIN_GAP_MS)).toBe("ok");
  });
  it("holds a cable after BURST_MAX crossings in the window", () => {
    let t: number[] = [];
    for (let i = 0; i < BURST_MAX; i++) t = passed(t, i * MIN_GAP_MS);
    expect(gate(t, BURST_MAX * MIN_GAP_MS)).toBe("busy");
    expect(gate(t, BURST_WINDOW_MS + BURST_MAX * MIN_GAP_MS)).toBe("ok");
    expect(passed(t, BURST_WINDOW_MS * 3)).toEqual([BURST_WINDOW_MS * 3]);
  });
});

describe("the crossing list", () => {
  const x = (id: string, c = "c1"): Crossing => ({ id, cable: c, at: 0, text: id, state: "landed" });
  it("keeps the latest CROSSINGS_KEPT per cable and leaves other cables alone", () => {
    let log: Crossing[] = [x("other", "c2")];
    for (let i = 0; i < CROSSINGS_KEPT + 3; i++) log = addCrossing(log, x(`x${i}`));
    expect(log.filter((k) => k.cable === "c1")).toHaveLength(CROSSINGS_KEPT);
    expect(log[0]!.id).toBe("other");
    expect(log.some((k) => k.id === "x0")).toBe(false);
  });
  it("marks one crossing", () => {
    expect(markCrossing([x("a"), x("b")], "b", "undone").map((k) => k.state)).toEqual(["landed", "undone"]);
    expect(markCrossing([x("a")], "a", "landed", "why")[0]!.note).toBe("why");
  });
});

describe("Schedule's next event", () => {
  const when = (ms: number) => `at ${ms}`;
  it("takes the first upcoming event, keyed so a change is seen", () => {
    const out = { kind: "timeline", items: [{ id: "e1", title: " Design  review ", subtitle: "Meeting", time: 5 }, { id: "e2", title: "Later", time: 9 }] };
    expect(nextEventOf(out, when)).toEqual({ key: "e1@5|Design review", text: "Design review · at 5 · Meeting" });
    const moved = { ...out, items: [{ ...out.items[0], time: 6 }] };
    expect(nextEventOf(moved, when)!.key).not.toBe(nextEventOf(out, when)!.key);
  });
  it("is nothing when the schedule is clear or the answer is malformed", () => {
    expect(nextEventOf({ kind: "empty" }, when)).toBeNull();
    expect(nextEventOf({ kind: "timeline", items: [{ title: "x" }] }, when)).toBeNull();
    expect(nextEventOf({ kind: "timeline", items: [{ title: "​", time: 1 }] }, when)).toBeNull();
    expect(nextEventOf(undefined, when)).toBeNull();
  });
});

describe("words and answers", () => {
  it("names a cable by its apps and ports", () => {
    const names: Record<string, string> = { [B]: "Browser", [NOTES_APP]: "Notes" };
    expect(cableLine(cable("c1"), (a) => names[a] ?? a)).toBe("Browser · Selected text → Notes · New line");
  });
  it("reads the app's answer", () => {
    expect(replyOutcome({ output: { ok: true } }, "Notes")).toEqual({ ok: true });
    expect(replyOutcome({ output: { ok: false, reason: "This note is view only." } }, "Notes")).toEqual({ ok: false, note: "This note is view only." });
    expect(replyOutcome({ output: null }, "Notes")).toEqual({ ok: false, note: "Notes could not take it." });
    expect(replyOutcome({ error: { code: "not_found" } }, "Notes")).toEqual({ ok: false, note: "Notes in this pane can't be connected yet." });
    expect(replyOutcome({ error: { code: "timeout" } }, "Notes", true)).toEqual({ ok: false, note: "Notes did not answer in time." });
    expect(replyOutcome({ output: { ok: false } }, "Notes", true)).toEqual({ ok: false, note: "Notes could not take it back." });
  });
  it("draws a hanging cable between two ports, with its middle below both ends", () => {
    const { d, mid } = cablePath({ x: 0, y: 10, w: 10, h: 10 }, { x: 300, y: 10, w: 10, h: 10 });
    expect(d.startsWith("M 5 15 C")).toBe(true);
    expect(d.endsWith("305 15")).toBe(true);
    expect(mid.x).toBe(155);
    expect(mid.y).toBeGreaterThan(15);
  });
});

// Circle it (labs): an arrow drawn with a pen plugs a cable from one paragraph of a note, which Notes follows as it changes.
describe("the followed paragraph port", () => {
  const P = { app: NOTES_APP, item: "n1", port: "block", block: "follow1" };
  it("is a Notes output named by Notes' token, and never offered by the ports in a header", () => {
    expect(cableFrom(P)).toEqual(P);
    expect(cableFrom({ ...P, block: undefined })).toBeNull();
    expect(cableFrom({ ...P, block: "has space" })).toBeNull();
    expect(cableFrom({ ...P, app: "dev.mini.browser" })).toBeNull();
    expect(outputsOf(NOTES_APP)).not.toContain("block");
    expect(PORTS.block.dir).toBe("out");
  });

  it("is drawn from the pane's Selected text port, and two paragraphs into one input are two cables", () => {
    expect(portAnchor("block")).toBe("selection");
    expect(portAnchor("agent-draft")).toBe("agent-draft");
    const to = { app: AGENT_APP, item: "a1", port: "agent-draft" };
    const f = cableFrom(P), t = cableTo(to);
    if (!f || !t) throw new Error("ends");
    const one = { id: "c1", from: f, to: t, at: 1 };
    expect(canPlug([one], P, to)).toEqual({ ok: false, reason: "twice" });
    expect(canPlug([one], { ...P, block: "follow2" }, to).ok).toBe(true);
  });
});
