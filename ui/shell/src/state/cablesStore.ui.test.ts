// @vitest-environment happy-dom
// Patch cables, the store: only a plug the person makes makes a cable; a settled selection crosses once along every live
// cable from its pane; Schedule's next event crosses when it changes; the input app's answer is listed, Undo asks it to take
// the text back, and Living seams keeps the ledger. Nothing crosses with the lab off, a held or parked cable, or a private
// selection; too much too fast holds the cable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_APP, BURST_MAX, MIN_GAP_MS, NOTES_APP, SCHEDULE_APP, SETTLE_MS } from "./cables";
import {
  cableBeads, cablePick, cableSelection, cables, crossings, cross, liveCables, pauseCable, plugCable, pollSchedule, resetCablesForTest, setCableDepsForTest, undoCrossing, unplugCable, wireCables,
} from "./cablesStore";
import { visibleFrames } from "./frames";
import { labCables, labSeams, resetLabsForTest } from "./labs";
import { lockedPanes } from "./paneLocks";
import { clearSeams, seamLog } from "./seamsSession";

const B = "dev.mini.browser";
const browser = { app: B, item: "b1", port: "selection" as const };
const notes = { app: NOTES_APP, item: "n1", port: "note-line" as const };
const agent = { app: AGENT_APP, item: "a1", port: "agent-draft" as const };
const schedule = { app: SCHEDULE_APP, item: "s1", port: "next-event" as const };

let now = 1_000_000;
let calls: { item: string; name: string; args: any }[] = [];
let answer: (item: string, name: string) => any = () => ({ output: { ok: true } });
let widget: unknown = null;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  now = 1_000_000; calls = []; answer = () => ({ output: { ok: true } }); widget = null;
  resetLabsForTest(); resetCablesForTest(); clearSeams();
  labCables.value = true;
  visibleFrames.value = new Set(["b1", "n1", "a1", "s1"]);
  lockedPanes.value = new Set();
  setCableDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return answer(item, name); },
    invoke: async () => widget,
    now: () => now,
    nameOf: (a) => ({ [B]: "Browser", [NOTES_APP]: "Notes", [AGENT_APP]: "Agent", [SCHEDULE_APP]: "Schedule" } as Record<string, string>)[a] ?? a,
    when: (ms) => `at ${ms}`,
  });
  wireCables();
});
afterEach(() => { resetCablesForTest(); setCableDepsForTest(null); vi.useRealTimers(); visibleFrames.value = new Set(); });

const settle = async (item = "b1", text = "a quoted line") => {
  cableSelection({ app: B, item }, { text });
  now += SETTLE_MS; await vi.advanceTimersByTimeAsync(SETTLE_MS); await flush();
};

describe("plugging", () => {
  it("plugs a fitting pair and refuses the rest in words", () => {
    expect(plugCable(browser, notes)).toBeNull();
    expect(cables.value).toHaveLength(1);
    expect(plugCable(browser, notes)).toBe("Those two are already connected.");
    expect(plugCable(browser, { ...notes, port: "agent-draft" })).toMatch(/does not take/);
    expect(cables.value).toHaveLength(1);
  });
  it("puts down a picked-up cable either way", () => {
    cablePick.value = browser;
    plugCable(browser, { app: B, item: "b2", port: "note-line" });
    expect(cablePick.value).toBeNull();
  });
  it("plugs nothing with the lab off, and turning it off unplugs everything", () => {
    plugCable(browser, notes);
    labCables.value = false;
    expect(cables.value).toEqual([]);
    expect(plugCable(browser, notes)).toBe("“Connect two panes” is off.");
  });
  it("refuses a pane lent view only", () => {
    lockedPanes.value = new Set(["n1"]);
    expect(plugCable(browser, notes)).toMatch(/view only/);
  });
});

describe("a selection crossing", () => {
  it("crosses once it has settled, into every live cable from that pane, and is listed", async () => {
    plugCable(browser, notes); plugCable(browser, agent);
    cableSelection({ app: B, item: "b1" }, { text: "a quo" });
    now += 300; await vi.advanceTimersByTimeAsync(300);
    await settle("b1", "a quoted line");
    expect(calls.map((c) => [c.item, c.name, c.args.text])).toEqual([["n1", "cable.in", "a quoted line"], ["a1", "cable.in", "a quoted line"]]);
    expect(calls[0]!.args).toEqual({ text: "a quoted line", from: "Browser", port: "note-line" });
    expect(crossings.value.map((x) => x.state)).toEqual(["landed", "landed"]);
    expect(Object.values(cableBeads.value)).toEqual([1, 1]);
  });
  it("does not carry the same text twice in a row, nor a private or cleared selection", async () => {
    plugCable(browser, notes);
    await settle("b1", "one");
    now += MIN_GAP_MS; await settle("b1", "one");
    cableSelection({ app: B, item: "b1" }, { text: "" });
    cableSelection({ app: B, item: "b1" }, { text: "secret", private: true });
    now += SETTLE_MS * 2; await vi.advanceTimersByTimeAsync(SETTLE_MS * 2); await flush();
    expect(calls.map((c) => c.args.text)).toEqual(["one"]);
  });
  it("a cleared selection cancels one still settling", async () => {
    plugCable(browser, notes);
    cableSelection({ app: B, item: "b1" }, { text: "half" });
    cableSelection({ app: B, item: "b1" }, { text: "" });
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2); await flush();
    expect(calls).toEqual([]);
  });
  it("nothing crosses a held cable, a parked one, or with the lab off", async () => {
    plugCable(browser, notes);
    pauseCable(cables.value[0]!.id, true);
    await settle("b1", "held");
    pauseCable(cables.value[0]!.id, false);
    visibleFrames.value = new Set(["b1"]);
    expect(liveCables.value).toEqual([]);
    now += MIN_GAP_MS; await settle("b1", "parked");
    expect(calls).toEqual([]);
    visibleFrames.value = new Set(["b1", "n1"]);
    now += MIN_GAP_MS; await settle("b1", "back");
    expect(calls.map((c) => c.args.text)).toEqual(["back"]);
  });
  it("lists a refusal with the app's reason, and puts nothing on the seam", async () => {
    labSeams.value = true;
    answer = () => ({ output: { ok: false, reason: "This note is view only." } });
    plugCable(browser, notes);
    await settle();
    expect(crossings.value[0]).toMatchObject({ state: "refused", note: "This note is view only." });
    expect(seamLog.value).toEqual([]);
  });
  it("with Living seams on, a landing is on the ledger as a cable crossing, without the words", async () => {
    labSeams.value = true;
    plugCable(browser, notes);
    await settle("b1", "never kept");
    expect(seamLog.value.map((s) => [s.from.item, s.to.item, s.kind, s.content])).toEqual([["b1", "n1", "cable", "text"]]);
    expect(JSON.stringify(seamLog.value)).not.toContain("never kept");
  });
});

describe("limits", () => {
  it("too much too fast holds the cable until the person lets it go on", async () => {
    plugCable(browser, notes);
    const c = cables.value[0]!;
    for (let i = 0; i < BURST_MAX; i++) { now += MIN_GAP_MS; await cross(c, `line ${i}`); }
    now += MIN_GAP_MS;
    expect(await cross(c, "one too many")).toBeNull();
    expect(cables.value[0]!.paused).toBe("busy");
    pauseCable(c.id, false);
    now += MIN_GAP_MS;
    expect((await cross(cables.value[0]!, "again"))?.state).toBe("landed");
  });
  it("two crossings closer than the gap: the second waits", async () => {
    plugCable(browser, notes);
    const c = cables.value[0]!;
    expect(await cross(c, "first")).not.toBeNull();
    now += 10;
    expect(await cross(c, "second")).toBeNull();
  });
});

describe("undo and unplug", () => {
  it("asks the input app to take the text back, and says when it could not", async () => {
    plugCable(browser, notes);
    await settle("b1", "take me back");
    const id = crossings.value[0]!.id;
    expect(await undoCrossing(id)).toBe(true);
    expect(calls[1]).toEqual({ item: "n1", name: "cable.undo", args: { text: "take me back", port: "note-line" } });
    expect(crossings.value[0]!.state).toBe("undone");
    expect(await undoCrossing(id)).toBe(false);
  });
  it("a second Undo pressed while the first is still being answered asks once and leaves it taken back", async () => {
    plugCable(browser, notes);
    await settle("b1", "pressed twice");
    const id = crossings.value[0]?.id ?? "";
    expect(id).not.toBe("");
    // The app takes the line out once: the first ask succeeds, any later one finds nothing.
    let undos = 0;
    answer = (_i, name) => (name === "cable.undo" ? (undos++ === 0 ? { output: { ok: true } } : { output: { ok: false, reason: "That line is no longer in the note open in Notes." } }) : { output: { ok: true } });
    const [first, second] = await Promise.all([undoCrossing(id), undoCrossing(id)]);
    expect([first, second]).toEqual([true, false]);
    expect(calls.filter((c) => c.name === "cable.undo")).toHaveLength(1);
    expect(crossings.value[0]?.state).toBe("undone");
    expect(crossings.value[0]?.note).toBeUndefined();
  });
  it("keeps the crossing landed with the reason when the app refuses", async () => {
    plugCable(browser, notes);
    await settle("b1", "edited since");
    answer = (_i, name) => (name === "cable.undo" ? { output: { ok: false, reason: "That line is no longer in the note open in Notes." } } : { output: { ok: true } });
    expect(await undoCrossing(crossings.value[0]!.id)).toBe(false);
    expect(crossings.value[0]).toMatchObject({ state: "landed", note: "That line is no longer in the note open in Notes." });
  });
  it("unplugging forgets the list and carries nothing more", async () => {
    plugCable(browser, notes);
    await settle("b1", "first");
    unplugCable(cables.value[0]!.id);
    expect(crossings.value).toEqual([]);
    now += MIN_GAP_MS; await settle("b1", "after");
    expect(calls.map((c) => c.args.text)).toEqual(["first"]);
  });
});

describe("Schedule's next event", () => {
  const event = (id: string, time: number, title = "Design review") => ({ kind: "timeline", items: [{ id, title, subtitle: "Meeting", time }] });
  it("crosses at plugging, then only when the next event changes", async () => {
    widget = event("e1", 5);
    plugCable(schedule, agent); await flush();
    expect(calls.map((c) => c.args.text)).toEqual(["Design review · at 5 · Meeting"]);
    now += MIN_GAP_MS; await pollSchedule(); await flush();
    expect(calls).toHaveLength(1);
    widget = event("e2", 9, "Standup");
    now += MIN_GAP_MS; await pollSchedule(); await flush();
    expect(calls.map((c) => c.args.text)).toEqual(["Design review · at 5 · Meeting", "Standup · at 9 · Meeting"]);
  });
  it("is asked again on its own while a live cable is plugged in", async () => {
    widget = event("e1", 5);
    plugCable(schedule, notes); await flush();
    widget = event("e3", 7, "Lunch");
    now += 60_000; await vi.advanceTimersByTimeAsync(60_000); await flush();
    expect(calls.map((c) => c.args.text)).toContain("Lunch · at 7 · Meeting");
  });
  it("is not asked while the window is hidden, and is asked again when it is shown", async () => {
    let shown = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
    try {
      widget = event("e1", 5);
      plugCable(schedule, notes); await flush();
      shown = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
      widget = event("e3", 7, "Lunch");
      now += 120_000; await vi.advanceTimersByTimeAsync(120_000); await flush();
      expect(calls.map((c) => c.args.text)).not.toContain("Lunch · at 7 · Meeting");
      shown = "visible"; document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1); await flush();
      expect(calls.map((c) => c.args.text)).toContain("Lunch · at 7 · Meeting");
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });
  it("carries nothing when the schedule is clear", async () => {
    widget = { kind: "empty" };
    plugCable(schedule, notes); await flush();
    expect(calls).toEqual([]);
  });
});
