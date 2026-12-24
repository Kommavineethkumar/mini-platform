// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs"): what a run carries. The hub's panel beside the wall says
// "This run is carrying". A run in a Room records, as it starts, what it was given by where each thing is kept (its Room,
// no room, brought in by the person) in counts only, and the run page's "It carries" panel shows that with what stayed
// at the border. It never shows content, changes nothing a run reads, and a run with no Room records nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { carriedSet, carriedWords, carryingLines, cleanCarrying, keptOut, MAX_CARRIED_ROOMS, type Carrying } from "../src/core/customs-carried";
import { bringKeptAcross, tagMessage, tagReply, tagResults } from "../src/core/customs-results";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, MemoryEngine, type Who } from "../src/core/memory";
import type { ContentBlock, ModelMessage, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { CustomsCarrying } from "../src/ui/CustomsCarrying";
import { RunView } from "../src/ui/RunView";
import { FakePlatform, done, opts, text } from "./fake";

const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const CEDAR = { id: "rm_cedar001", name: "Client Cedar" };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const person: Who = { author: "person" };
const BIRCH_PRICE = "Birch was last quoted 9% off for 250 seats";
const ATLAS_PRICE = "Atlas has 400 seats at 12% off";

const user = (content: string | ContentBlock[]): ModelMessage => ({ role: "user", content });
const assistant = (content: ContentBlock[]): ModelMessage => ({ role: "assistant", content });
const result = (id: string, content: string): ContentBlock => ({ type: "tool_result", toolUseId: id, content });

/** A chat that worked in Birch, then Atlas, then with no Room, with one Birch result let into Atlas. */
function mixedHistory(): ModelMessage[] {
  const h: ModelMessage[] = [
    user(tagMessage(`Look up ${BIRCH_PRICE}`, BIRCH)),
    assistant(tagReply([{ type: "text", text: "Reading the Birch portal." }, { type: "tool_use", id: "t1", name: "browse", input: { url: "birch" } }], BIRCH)),
    user(tagResults([result("t1", BIRCH_PRICE)], BIRCH)),
    assistant(tagReply([{ type: "text", text: "Birch noted." }, { type: "tool_use", id: "t2", name: "browse", input: { url: "birch2" } }], BIRCH)),
    user(tagResults([result("t2", "Birch renews 3 March")], BIRCH)),
    user(tagMessage(`Now ${ATLAS_PRICE}`, ATLAS)),
    assistant(tagReply([{ type: "text", text: "Atlas noted." }, { type: "tool_use", id: "t3", name: "browse", input: {} }], ATLAS)),
    user(tagResults([result("t3", ATLAS_PRICE)], ATLAS)),
    user("A message from before Rooms"),
  ];
  return h;
}

describe("carriedSet (pure)", () => {
  it("counts what a run in Atlas reads by where it is kept, and nothing walled in Birch", () => {
    const c = carriedSet(ATLAS, mixedHistory(), [
      { id: "n1", room: ATLAS.id },
      { id: "n2" },
      { id: "n3", room: BIRCH.id }, // never given to an Atlas run: not counted
      { id: "n1", room: ATLAS.id }, // counted once
    ]);
    expect(c.room).toBe(ATLAS.id);
    expect(c.roomName).toBe("Client Atlas");
    expect(c.here).toEqual({ notes: 1, results: 1, replies: 1, messages: 1 });
    expect(c.shared).toEqual({ notes: 1, results: 0, replies: 0, messages: 1 });
    expect(c.brought).toEqual([]);
    // Only counts: no word of either Room's content, and nothing of Birch at all since none of it reached the run.
    const s = JSON.stringify(c);
    for (const w of ["9%", "250", "400", "Birch", BIRCH.id]) expect(s).not.toContain(w);
  });

  it("names what the person brought in from another Room, notes and turns alike", () => {
    const h = mixedHistory();
    bringKeptAcross([h], BIRCH.id, ATLAS, 5);
    const c = carriedSet(ATLAS, h, [{ id: "n4", room: ATLAS.id, brought: { from: BIRCH.id, fromName: BIRCH.name, itemId: "n3", at: 5 } }]);
    expect(c.brought).toEqual([{ room: BIRCH.id, roomName: BIRCH.name, notes: 1, results: 2, replies: 2, messages: 1 }]);
    expect(c.here.notes).toBe(0);
    // The same history read in Birch is Birch's own, and Atlas's turns stay out of it.
    const b = carriedSet(BIRCH, h);
    expect(b.here).toEqual({ notes: 0, results: 2, replies: 2, messages: 1 });
    expect(b.brought).toEqual([]);
  });

  it("in the hallway counts only what belongs to no room", () => {
    const c = carriedSet(HALLWAY_ROOM, mixedHistory(), [{ id: "n1", room: ATLAS.id }, { id: "n2" }]);
    expect(c.room).toBe(HALLWAY);
    expect(c.here).toEqual({ notes: 0, results: 0, replies: 0, messages: 0 });
    expect(c.shared).toEqual({ notes: 1, results: 0, replies: 0, messages: 1 });
    expect(c.brought).toEqual([]);
  });

  it("folds many brought Rooms into a bounded list", () => {
    const h: ModelMessage[] = [];
    for (let i = 0; i < MAX_CARRIED_ROOMS + 3; i++) {
      const r = { id: `rm_room${String(i).padStart(4, "0")}`, name: `Room ${i}` };
      h.push(user(tagResults([result(`t${i}`, "x")], r)));
    }
    bringKeptAcross([h], "", ATLAS, 1); // nothing: no Room named
    for (let i = 0; i < MAX_CARRIED_ROOMS + 3; i++) bringKeptAcross([h], `rm_room${String(i).padStart(4, "0")}`, ATLAS, 2);
    const c = carriedSet(ATLAS, h);
    expect(c.brought).toHaveLength(MAX_CARRIED_ROOMS);
    expect(c.brought.reduce((n, b) => n + b.results, 0)).toBe(MAX_CARRIED_ROOMS + 3);
    expect(c.brought.at(-1)?.roomName).toBeUndefined();
  });
});

describe("the record read back", () => {
  it("drops what is malformed and keeps the hallway empty", () => {
    for (const bad of [null, 5, "x", {}, { room: "bad id!" }, { room: 5 }]) expect(cleanCarrying(bad)).toBeUndefined();
    const c = cleanCarrying({
      room: ATLAS.id, roomName: "Client\nAtlas", here: { notes: 2, results: -1, replies: 1.5, messages: "3" }, shared: null,
      brought: [{ room: ATLAS.id, notes: 1 }, { room: HALLWAY, notes: 1 }, { room: BIRCH.id, roomName: BIRCH.name, results: 2 }, { room: CEDAR.id }, "x"],
    });
    expect(c).toEqual({ room: ATLAS.id, roomName: "Client Atlas", here: { notes: 2, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [{ room: BIRCH.id, roomName: BIRCH.name, notes: 0, results: 2, replies: 0, messages: 0 }] });
    expect(cleanCarrying({ room: HALLWAY, here: { notes: 4 } })?.here.notes).toBe(0);
  });
});

describe("the panel's words", () => {
  const stops = [
    { room: BIRCH.id, roomName: BIRCH.name, itemId: "n3" },
    { kind: "results", room: BIRCH.id, roomName: BIRCH.name, itemId: "c1", count: 2, replies: 1 },
    { room: CEDAR.id, itemId: "n9" },
    { room: "bad id!", itemId: "x" },
  ];

  it("counts what stayed at the border per Room", () => {
    expect(keptOut(stops)).toEqual([
      { room: BIRCH.id, roomName: BIRCH.name, notes: 1, results: 2, replies: 1, messages: 0 },
      { room: CEDAR.id, notes: 1, results: 0, replies: 0, messages: 0 },
    ]);
    expect(carriedWords({ notes: 1, results: 2, replies: 1, messages: 3 })).toBe("1 note, 2 tool results, 1 reply and 3 of your messages");
    expect(carriedWords({ notes: 0, results: 0, replies: 0, messages: 0 })).toBe("");
  });

  it("says what a run in a Room read, what was brought and what stayed out", () => {
    const c: Carrying = { room: ATLAS.id, roomName: ATLAS.name, here: { notes: 2, results: 1, replies: 0, messages: 1 }, shared: { notes: 1, results: 0, replies: 0, messages: 0 }, brought: [{ room: BIRCH.id, roomName: BIRCH.name, notes: 0, results: 2, replies: 0, messages: 0 }] };
    const { lead, lines } = carryingLines(c, stops);
    expect(lead).toBe("This run read what is kept in Client Atlas, what belongs to no room, and only what you brought in from other rooms.");
    expect(lines.map((l) => l.text)).toEqual([
      "Kept in Client Atlas: 2 notes, 1 tool result and 1 of your messages.",
      "In no room: 1 note.",
      "You brought from Client Birch: 2 tool results.",
      "Stayed in Client Birch: 1 note, 2 tool results and 1 reply. The agent did not see them.",
      "Stayed in another room: 1 note. The agent did not see it.",
    ]);
    expect(carryingLines({ ...c, brought: [] }).lead).toBe("This run read only what is kept in Client Atlas and what belongs to no room.");
  });

  it("speaks of the hallway its own way, and says when nothing was carried", () => {
    const empty = { notes: 0, results: 0, replies: 0, messages: 0 };
    const hall = carryingLines({ room: HALLWAY, here: empty, shared: empty, brought: [] });
    expect(hall.lead).toBe("Outside your rooms, this run read only what belongs to no room.");
    expect(hall.lines.map((l) => l.text)).toEqual(["Nothing from memory or earlier in this chat."]);
  });
});

describe("a run records what it carries", () => {
  it("in a Room: counts only, Birch's words nowhere in the record", async () => {
    const p = new FakePlatform({ script: [[text("Noted the 9% quote."), done()]] });
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    await e.save({ text: "The staging server is called Orion" }, {}, person);
    await e.save({ text: ATLAS_PRICE }, { room: ATLAS.id, roomName: ATLAS.name }, person);
    await e.save({ text: BIRCH_PRICE }, { room: BIRCH.id, roomName: BIRCH.name }, person);
    const first = await runTurn(p, { text: `Remember: ${BIRCH_PRICE}`, options: opts(inBirch) });
    expect(first.run.carrying?.room).toBe(BIRCH.id);
    p.script.push([text("ok"), done()]);
    const atlas = await runTurn(p, { text: "How many seats does Atlas have?", conversationId: first.conversation.id, options: opts(inAtlas) });
    const c = atlas.run.carrying;
    if (!c) throw new Error("the run records what it carried");
    expect(c.room).toBe(ATLAS.id);
    expect(c.here.messages).toBe(1); // the question just asked
    expect(c.here.notes).toBeGreaterThanOrEqual(1);
    expect(c.shared.notes).toBeGreaterThanOrEqual(1);
    expect(c.brought).toEqual([]);
    const s = JSON.stringify(c);
    for (const w of ["9%", "250", "Orion", "400"]) expect(s).not.toContain(w);
    // Birch's message and reply stayed at the border, and the panel says so with the stop.
    const { lines } = carryingLines(c, atlas.run.steps.flatMap((x: Step) => (x.customs ? [x.customs] : [])));
    expect(lines.some((l) => l.kind === "kept" && l.text.startsWith("Stayed in Client Birch:"))).toBe(true);
  });

  it("with no Room (the lab off): records nothing", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const r = await runTurn(p, { text: "Hello", options: opts() });
    expect(r.run.carrying).toBeUndefined();
  });
});

describe("the It carries panel", () => {
  const host = () => { const el = document.createElement("div"); document.body.appendChild(el); return el; };

  it("shows the lead and lines for a run with a Room, and nothing without one", () => {
    const el = host();
    const steps = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "n3" } }] as unknown as Step[];
    const carrying: Carrying = { room: ATLAS.id, roomName: ATLAS.name, here: { notes: 1, results: 0, replies: 0, messages: 1 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] };
    render(<CustomsCarrying run={{ carrying, steps }} />, el);
    const section = el.querySelector("section[aria-label='It carries']");
    expect(section).not.toBeNull();
    expect(el.textContent).toContain("This run read only what is kept in Client Atlas and what belongs to no room.");
    expect(el.textContent).toContain("Kept in Client Atlas: 1 note and 1 of your messages.");
    expect(el.textContent).toContain("Stayed in Client Birch: 1 note. The agent did not see it.");
    // It only shows: no buttons.
    expect(el.querySelectorAll("button")).toHaveLength(0);
    render(<CustomsCarrying run={{ steps }} />, el);
    expect(el.textContent).toBe("");
    render(<CustomsCarrying run={{ carrying: { room: "bad id!" } as unknown as Carrying, steps }} />, el);
    expect(el.textContent).toBe("");
  });
});

describe("the run page's panel follows the lab", () => {
  it("is gone from a run's page once the shell stops telling the window a Room (the lab turned off), back when it does", async () => {
    const kv = new Map<string, unknown>();
    let onRoom: ((r: unknown) => void) | undefined;
    const mini = {
      context: { workspace: "w" }, settings: {}, room: { id: ATLAS.id, name: ATLAS.name },
      on: (t: string, cb: (r: unknown) => void) => { if (t === "room") onRoom = cb; return () => {}; },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, capStream: async function* () {},
      cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap !== "storage.kv" || op !== "compareExchange") return {};
        if (JSON.stringify(kv.get(a.key)) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
        if (a.replacement.present) kv.set(a.key, structuredClone(a.replacement.value)); else kv.delete(a.key);
        return { swapped: true };
      },
      actions: { list: async () => [] }, activity: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const carrying: Carrying = { room: ATLAS.id, roomName: ATLAS.name, here: { notes: 1, results: 0, replies: 0, messages: 1 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] };
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "act", research: false, maxSteps: 10, steps: [], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], origin: "ui", context: { workspace: "w", room: ATLAS.id }, carrying } as unknown as Run;
    await c.store.saveRun(run);
    c.set({ runs: { run_1: run } });
    const el = document.createElement("div");
    document.body.append(el);
    const panel = () => el.querySelector("section[aria-label='It carries']");
    try {
      await act(async () => { render(<RunView c={c} runId="run_1" />, el); });
      await vi.waitFor(() => expect(panel()).not.toBeNull());
      await act(async () => { onRoom?.(null); });
      await vi.waitFor(() => expect(panel()).toBeNull());
      await act(async () => { onRoom?.({ id: ATLAS.id, name: ATLAS.name }); });
      await vi.waitFor(() => expect(panel()).not.toBeNull());
    } finally {
      render(null, el);
      el.remove();
      c.dispose();
    }
  }, 20_000);
});
