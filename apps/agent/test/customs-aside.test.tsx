// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASIDE_UNPLACED, asideHeldLine, asideWall } from "../src/core/customs-aside";
import { HALLWAY } from "../src/core/memory/rooms";
import { askAside, sideTranscript, SIDE_CONTEXT_MAX, type SideAnswer } from "../src/core/side-chat";
import type { CompleteRequest, ConvItem, ModelChunk, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { SideChat } from "../src/ui/SideChat";

type R = Pick<Run, "segments" | "context">;
const answer = (text: string, context?: R["context"]): R => ({ segments: [{ type: "text", text }], ...(context ? { context } : {}) });
const ATLAS = { room: "r-atlas", roomName: "Client Atlas" };
const BIRCH = { room: "r-birch", roomName: "Client Birch" };

// A chat used in three places: with the lab off, in Client Atlas, then in Client Birch, plus a hallway turn and a gone run.
const items: ConvItem[] = [
  { kind: "user", id: "u0", text: "What is the plan", at: 1 },
  { kind: "run", id: "i0", runId: "r0", at: 2 },
  { kind: "user", id: "u1", text: "Atlas pays 400 seats at 12% off", at: 3 },
  { kind: "run", id: "i1", runId: "r1", at: 4 },
  { kind: "note", id: "n1", text: "Earlier messages were summarized", at: 5 },
  { kind: "user", id: "u2", text: "Birch quoted 9% off", at: 6 },
  { kind: "run", id: "i2", runId: "r2", at: 7 },
  { kind: "user", id: "u3", text: "Shared agenda for Monday", at: 8 },
  { kind: "run", id: "i3", runId: "r3", at: 9 },
  { kind: "user", id: "u4", text: "Lost words", at: 10 },
  { kind: "run", id: "i4", runId: "gone", at: 11 },
];
const runs: Record<string, R | undefined> = {
  r0: answer("Start with the brief."),
  r1: answer("Atlas renews 1 June at 12% off.", { workspace: "w", ...ATLAS }),
  r2: answer("Noted for Birch.", { workspace: "w", ...BIRCH }),
  r3: answer("Agenda drafted.", { room: HALLWAY }),
};

describe("Customs: the side chat reads only what this room may", () => {
  it("changes nothing while the lab is off", () => {
    expect(asideWall(items, runs, undefined)).toBeUndefined();
    const plain = sideTranscript(items, runs);
    expect(plain).toContain("Atlas pays 400 seats");
    expect(plain).toContain("Birch quoted 9% off");
  });

  it("holds another room's messages and answers in Birch, naming the room and never the words", () => {
    const wall = asideWall(items, runs, BIRCH.room);
    expect(wall).toBeDefined();
    const t = sideTranscript(items, runs, SIDE_CONTEXT_MAX, wall?.held);
    expect(t).not.toMatch(/400|12%|June|Atlas pays|Atlas renews/);
    expect(t).toContain("Person: (Customs: a message written in another room (Client Atlas) stays there.)");
    expect(t).toContain("Assistant: (Customs: an answer written in another room (Client Atlas) stays there.)");
    // Its own room, turns with no room and the hallway's turns are shared.
    for (const said of ["Person: What is the plan", "Assistant: Start with the brief.", "Person: Birch quoted 9% off", "Assistant: Noted for Birch.", "Person: Shared agenda for Monday", "Assistant: Agenda drafted."]) expect(t).toContain(said);
    // A message whose run is gone cannot be placed, so it stays out.
    expect(t).toContain(ASIDE_UNPLACED);
    expect(t).not.toContain("Lost words");
    expect(wall?.rooms).toEqual([
      { room: "r-atlas", roomName: "Client Atlas", messages: 1, answers: 1 },
      { room: "", messages: 1, answers: 0 },
    ]);
    expect(asideHeldLine(wall?.rooms ?? [])).toBe("Customs: this question does not read 1 message and 1 answer from Client Atlas and 1 message from a run that is gone.");
  });

  it("reads Atlas's own turns in Atlas and holds Birch's there", () => {
    const wall = asideWall(items, runs, ATLAS.room);
    const t = sideTranscript(items, runs, SIDE_CONTEXT_MAX, wall?.held);
    expect(t).toContain("Atlas pays 400 seats at 12% off");
    expect(t).not.toContain("9%");
    expect(t).not.toContain("Noted for Birch");
    expect(asideHeldLine((wall?.rooms ?? []).filter((r) => r.room))).toBe("Customs: this question does not read 1 message and 1 answer from Client Birch.");
  });

  it("reads only what belongs to no room in the hallway", () => {
    const wall = asideWall(items, runs, HALLWAY);
    const t = sideTranscript(items, runs, SIDE_CONTEXT_MAX, wall?.held);
    expect(t).not.toMatch(/400|12%|9%|Noted for Birch/);
    expect(t).toContain("Shared agenda for Monday");
    expect(t).toContain("Start with the brief.");
    expect(wall?.rooms.map((r) => r.roomName ?? r.room)).toEqual(["Client Atlas", "Client Birch", ""]);
  });

  it("says nothing when nothing is held", () => {
    const shared = items.slice(0, 2);
    const wall = asideWall(shared, runs, BIRCH.room);
    expect(wall?.rooms).toEqual([]);
    expect(asideHeldLine(wall?.rooms ?? [])).toBeUndefined();
  });

  it("sends the model no word kept in another room", async () => {
    const seen: CompleteRequest[] = [];
    const model = async function* (req: CompleteRequest): AsyncIterable<ModelChunk> { seen.push(req); yield { type: "text", text: "It is in Client Atlas." }; yield { type: "done" }; };
    const wall = asideWall(items, runs, BIRCH.room);
    const out = await askAside(model, { transcript: sideTranscript(items, runs, SIDE_CONTEXT_MAX, wall?.held), question: "What discount did Atlas get?" });
    expect(out).toEqual({ ok: true, text: "It is in Client Atlas." });
    expect(JSON.stringify(seen)).not.toMatch(/400 seats|12% off|1 June/);
  });
});

describe("Customs: the side chat panel says what stayed out", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const ask = async (): Promise<SideAnswer> => ({ ok: true, text: "ok" });

  it("shows the line only when the asker gives one", async () => {
    await act(() => { render(<SideChat c={{ askAside: ask, asideHeld: () => "Customs: this question does not read 1 answer from Client Atlas." }} onClose={() => {}} />, root); });
    expect((root.querySelector(".ag-aside-held") as HTMLElement).textContent).toBe("Customs: this question does not read 1 answer from Client Atlas.");
    render(null, root);
    await act(() => { render(<SideChat c={{ askAside: ask, asideHeld: () => undefined }} onClose={() => {}} />, root); });
    expect(root.querySelector(".ag-aside-held")).toBeNull();
    render(null, root);
    await act(() => { render(<SideChat c={{ askAside: ask }} onClose={() => {}} />, root); });
    expect(root.querySelector(".ag-aside-held")).toBeNull();
  });
});

describe("Customs: the Agent's view asks a side question from its room", () => {
  function makeController(room: unknown) {
    const mini = {
      context: { workspace: "w" }, settings: {}, room,
      on: () => () => {},
      kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn() },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const seen: CompleteRequest[] = [];
    (c as unknown as { platform: { complete: (req: CompleteRequest) => AsyncIterable<ModelChunk> } }).platform.complete = async function* (req) { seen.push(req); yield { type: "text", text: "ok" }; yield { type: "done" }; };
    c.set({ model: "p::m", modelsError: undefined, conv: { id: "c1", title: "t", items, history: [], createdAt: 1, updatedAt: 1 } as never, runs: runs as never });
    return { c, seen };
  }

  it("holds Atlas's words in Birch and says so, and reads everything with the lab off", async () => {
    const birch = makeController({ id: BIRCH.room, name: BIRCH.roomName });
    expect(birch.c.asideHeld()).toBe("Customs: this question does not read 1 message and 1 answer from Client Atlas and 1 message from a run that is gone.");
    expect(await birch.c.askAside("What did Atlas get?")).toEqual({ ok: true, text: "ok" });
    expect(JSON.stringify(birch.seen)).not.toMatch(/400 seats|12% off|1 June/);
    expect(JSON.stringify(birch.seen)).toContain("Birch quoted 9% off");

    const off = makeController(null);
    expect(off.c.asideHeld()).toBeUndefined();
    await off.c.askAside("What did Atlas get?");
    expect(JSON.stringify(off.seen)).toContain("Atlas pays 400 seats at 12% off");
  });
});
