// @vitest-environment happy-dom
// Customs, second step (moonshots.html#customs; LABS-BUILT.md "Customs"): the wall. A run in Room A that reaches for a
// note kept only in Room B gets a short customs note naming B, never the note; the step carries a stop the UI shows as a
// "Customs" chip, and only the person's press brings that one note into A, as a copy tagged A and recorded in the notes'
// history. No tool call can bring anything across, and with the lab off (no Room on the run) nothing changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryEngine, customsAsk, customsNote, recall, files as memoryFiles, stopFor, wordMatch, type MemoryContext, type Who } from "../src/core/memory";
import { contentSet } from "../src/core/memory/text";
import { findInterruptedRuns, OWNER_TIMEOUT_MS, resumeRun } from "../src/core/resume";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";
import { StepRow } from "../src/ui/parts";
import { groupSegments, isExplore } from "../src/ui/run/model";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS: MemoryContext = { room: "rm_atlas001", roomName: "Client Atlas" };
const BIRCH: MemoryContext = { room: "rm_birch001", roomName: "Client Birch" };
const person: Who = { author: "person" };
const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats";
const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };

const memoryActions = [
  { ...action("agent.memory.recall.v1", "none", "agent"), appId: "dev.mini.agent" },
  { ...action("agent.memory.files.v1", "none", "agent"), appId: "dev.mini.agent" },
];

/** A platform whose memory actions answer like the worker does, from the run's Room (`ctx`). */
function platform(script: ReturnType<typeof tool | typeof text | typeof done>[][], ctx: MemoryContext | undefined = ATLAS) {
  const p: FakePlatform = new FakePlatform({
    actions: memoryActions,
    script,
    invoke: async (a, input) => {
      const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
      const c = { who: { author: "agent" as const, runId: "r" }, ctx: ctx ?? {} };
      if (a === "agent.memory.recall.v1") return { status: "ok", output: await recall(e, input as never, c) };
      if (a === "agent.memory.files.v1") return { status: "ok", output: await memoryFiles(e, input as never, c) };
      return { status: "ok", output: {} };
    },
  });
  return p;
}

async function seed(p: FakePlatform) {
  const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
  await e.save({ text: "The staging server is called Orion" }, {}, person);
  const atlas = await e.save({ text: "Atlas pays for 400 seats at 12% off" }, ATLAS, person);
  const birch = await e.save({ text: BIRCH_NOTE }, BIRCH, person);
  return { e, atlasId: atlas.item!.id, birchId: birch.item!.id };
}

/** Everything the model was sent, as one string. */
const sent = (p: FakePlatform) => JSON.stringify(p.requests.map((r) => [r.system, r.messages]));

describe("the border check (pure)", () => {
  it("words the customs note with the other Room's name, never the note", () => {
    expect(customsNote({ roomName: "Client Atlas" })).toBe("Something matching this is kept in another room (Client Atlas). Ask the person to bring it here.");
    expect(customsNote({})).toBe("Something matching this is kept in another room. Ask the person to bring it here.");
  });

  it("stops only when a note in another Room holds clearly more of the question than this Room's", () => {
    const a = { id: "a", room: "rm_a" };
    const b = { id: "b", room: "rm_b", roomName: "B" };
    const shared = { id: "s" };
    expect(stopFor([{ item: b, words: 2, share: 1 }], "rm_a")).toEqual({ room: "rm_b", roomName: "B", itemId: "b" });
    expect(stopFor([{ item: b, words: 3, share: 0.75 }, { item: a, words: 1, share: 0.25 }], "rm_a")).toMatchObject({ itemId: "b" });
    // Alike, or a hair ahead: answered here.
    expect(stopFor([{ item: b, words: 3, share: 0.75 }, { item: a, words: 3, share: 0.75 }], "rm_a")).toBeUndefined();
    expect(stopFor([{ item: b, words: 6, share: 0.6 }, { item: shared, words: 5, share: 0.5 }], "rm_a")).toBeUndefined();
    // One shared word is a coincidence, unless the question is one word.
    expect(stopFor([{ item: b, words: 1, share: 0.5 }], "rm_a")).toBeUndefined();
    expect(stopFor([{ item: b, words: 1, share: 1 }], "rm_a")).toMatchObject({ itemId: "b" });
    expect(stopFor([{ item: b, words: 2, share: 1 }], undefined)).toBeUndefined();
  });

  it("matches on the question's words, whatever their case, plural or possessive", () => {
    const q = contentSet("Birch's SEAT counts?");
    expect(wordMatch(q, "Birch seat count is 250")).toEqual({ words: 3, share: 1 });
    expect(wordMatch(q, "Atlas uses Slack")).toEqual({ words: 0, share: 0 });
    expect(wordMatch(new Set(), "anything")).toEqual({ words: 0, share: 0 });
  });

  it("checks only the Agent's own memory reads", () => {
    expect(customsAsk("agent.memory.recall.v1", { query: "Birch quote" })).toEqual({ query: "Birch quote" });
    expect(customsAsk("agent.memory.files.v1", { op: "grep", pattern: "birch|quote" })).toEqual({ query: "birch quote" });
    expect(customsAsk("agent.memory.files.v1", { op: "read", path: "m_123" })).toEqual({ id: "m_123" });
    expect(customsAsk("agent.memory.files.v1", { op: "list" })).toBeUndefined();
    expect(customsAsk("notes.search.v1", { query: "Birch" })).toBeUndefined();
  });
});

describe("a run in Room A asking about Room B's note", () => {
  it("is told where it is kept, never what it says, and the person sees one stop at the border", async () => {
    const p = platform([[text("It is kept in Client Birch; bring it here and I can compare."), done()]]);
    const { birchId } = await seed(p);
    const r = await runTurn(p, { text: "What was Birch's last quote?", options: opts(inAtlas) });
    const all = sent(p);
    expect(all).toContain("Something matching this is kept in another room (Client Birch). Ask the person to bring it here.");
    expect(all).not.toContain("9% off");
    expect(all).not.toContain("250 seats");
    const stops = r.run.steps.filter((s) => s.customs);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ kind: "model", action: "customs", customs: { room: "rm_birch001", roomName: "Client Birch", itemId: birchId } });
    expect(JSON.stringify(stops[0])).not.toContain("9% off");
    // The stop is the loop's own note, not a model turn: the thread shows it as a step row.
    expect(groupSegments(r.run).some((g) => g.kind === "steps" && g.steps.includes(stops[0]!))).toBe(true);
  });

  it.each([true, false])("restores only a saved Customs row on reviewed provider retry (row saved: %s)", async (saved) => {
    const p = platform([]);
    const { birchId } = await seed(p);
    const disk = new MemoryKv();
    p.script = [() => {
      disk.data = structuredClone(p.store.data); // Reload at dispatch, before the provider sends any reply.
      return [text("Not saved."), done()];
    }, [text("Reviewed."), done()]];
    const { run } = await runTurn(p, { text: "What was Birch's last quote?", options: opts(inAtlas) });
    p.store = disk;
    const store = new AgentStore(disk);
    const [interrupted] = await findInterruptedRuns(store, Date.now() + OWNER_TIMEOUT_MS + 1);
    expect(interrupted.id).toBe(run.id);
    expect(interrupted.resume?.providerAttempt?.state).toBe("dispatched");
    const stop = interrupted.steps.find(s => s.customs?.itemId === birchId);
    if (!stop || !interrupted.resume) throw new Error("Expected a persisted Customs stop and checkpoint");
    expect(stop).toMatchObject({ kind: "model", action: "customs" });
    const marker = { type: "step", stepId: stop.id };
    expect(interrupted.segments).toContainEqual(marker);
    if (!saved) interrupted.segments = interrupted.segments.filter(s => s.type !== "step" || s.stepId !== stop.id);
    interrupted.segments.push({ type: "text", text: "Unfinished stream" });
    await disk.set(K.run(run.id), interrupted);

    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    const { run: resumed } = await resumeRun(p, run.id);
    expect(p.asked.map(q => q.task)).toEqual([run.id]);
    expect(resumed).toMatchObject({ id: run.id, status: "done", resume: { generation: interrupted.resume.generation + 1 } });
    expect(p.requests).toHaveLength(2);
    expect(p.invocations).toHaveLength(0);
    expect(sent(p)).not.toContain("9% off");
    expect(resumed.steps.filter(s => s.customs)).toEqual([stop]);
    expect(JSON.stringify(resumed.segments)).not.toContain("Unfinished stream");
    const rows = groupSegments(resumed).flatMap(g => g.kind === "steps" ? g.steps : []);
    expect(rows.filter(s => s.customs)).toEqual(saved ? [stop] : []);
  });

  it("gets the customs note from a recall, and the recall's step carries the stop (not folded into a batch of reads)", async () => {
    const p = platform([[tool("t1", "agent__memory__recall__v1", { query: "Birch last quote" }), done("tool_use")], [text("ok"), done()]]);
    const { birchId } = await seed(p);
    const r = await runTurn(p, { text: "Look it up please", options: opts(inAtlas) });
    const result = JSON.stringify(p.requests[1].messages);
    expect(result).toContain("Customs: Something matching this is kept in another room (Client Birch).");
    expect(result).not.toContain("9% off");
    const step = r.run.steps.find((s) => s.action === "agent.memory.recall.v1")!;
    expect(step.customs).toEqual({ room: "rm_birch001", roomName: "Client Birch", itemId: birchId });
    expect(isExplore(step)).toBe(false);
  });

  it("is stopped at the border, not failed, when it reads Room B's note by id", async () => {
    const p = platform([]);
    const { birchId } = await seed(p);
    p.script = [[tool("t1", "agent__memory__files__v1", { op: "read", path: birchId }), done("tool_use")], [text("ok"), done()]];
    const r = await runTurn(p, { text: "Open that note", options: opts(inAtlas) });
    const step = r.run.steps.find((s) => s.action === "agent.memory.files.v1")!;
    expect(step).toMatchObject({ status: "ok", customs: { itemId: birchId } });
    expect(JSON.stringify(p.requests[1].messages)).toContain("kept in another room (Client Birch)");
    expect(sent(p)).not.toContain("9% off");
  });

  it("is not stopped when its own Room answers the question as well", async () => {
    const p = platform([[text("1 June"), done()]]);
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    await e.save({ text: "Atlas renews on 1 June" }, ATLAS, person);
    await e.save({ text: "Birch renews on 3 March" }, BIRCH, person);
    const r = await runTurn(p, { text: "When does it renew?", options: opts(inAtlas) });
    expect(r.run.steps.some((s) => s.customs)).toBe(false);
    expect(sent(p)).not.toContain("Birch");
  });
});

describe("the lab off", () => {
  it("leaves a run with no Room as it was: it reads every note and is never stopped", async () => {
    const p = platform([[tool("t1", "agent__memory__recall__v1", { query: "Birch last quote" }), done("tool_use")], [text("9% off"), done()]], undefined);
    await seed(p);
    const r = await runTurn(p, { text: "What was Birch's last quote?", options: opts() });
    expect(r.run.steps.some((s) => s.customs)).toBe(false);
    expect(sent(p)).toContain(BIRCH_NOTE);
    expect(sent(p)).not.toContain("Customs");
  });
});

describe("bringing a note across", () => {
  it("copies (never moves) that one note into Room A, tagged A, and records it in the history", async () => {
    const p = new FakePlatform();
    const { e, birchId } = await seed(p);
    const r = await e.bringAcross(birchId, ATLAS, person);
    expect(r.status).toBe("saved");
    expect(r.item).toMatchObject({ text: BIRCH_NOTE, room: "rm_atlas001", roomName: "Client Atlas", author: "person", brought: { from: "rm_birch001", fromName: "Client Birch", itemId: birchId } });
    expect(r.item!.id).not.toBe(birchId);
    // Room B keeps its own; Room A now has the copy.
    expect((await e.items(BIRCH)).find((i) => i.id === birchId)?.room).toBe("rm_birch001");
    expect((await e.items(ATLAS)).map((i) => i.text)).toContain(BIRCH_NOTE);
    const commits = await e.history(ATLAS);
    expect(commits[0]).toMatchObject({ by: "person", message: expect.stringMatching(/^Brought from Client Birch/) });
    expect(commits[0]!.changes.map((c) => c.itemId)).toEqual([r.item!.id]);
    // Pressed again: nothing new.
    expect((await e.bringAcross(birchId, ATLAS, person)).status).toBe("duplicate");
    expect((await e.items(ATLAS)).filter((i) => i.text === BIRCH_NOTE)).toHaveLength(1);
    // And Undo takes the copy back, leaving Birch's.
    await e.undo(r.undo!, ATLAS);
    expect((await e.items(ATLAS)).map((i) => i.text)).not.toContain(BIRCH_NOTE);
    expect((await e.items(BIRCH)).map((i) => i.text)).toContain(BIRCH_NOTE);
  });

  it("is the person's alone: no other author, no Room and no note of this Room can be brought", async () => {
    const p = new FakePlatform();
    const { e, birchId, atlasId } = await seed(p);
    for (const author of ["agent", "external", "dream", "import"] as const) {
      expect(await e.bringAcross(birchId, ATLAS, { author, runId: "r1" })).toMatchObject({ status: "refused" });
    }
    expect(await e.bringAcross(birchId, {}, person)).toMatchObject({ status: "refused" });
    expect(await e.bringAcross(atlasId, ATLAS, person)).toMatchObject({ status: "refused" });
    expect((await e.items(ATLAS)).map((i) => i.text)).not.toContain(BIRCH_NOTE);
  });

  it("cannot be reached by a tool call: no action brings across, and a run that keeps asking stays outside", async () => {
    // No worker action and no Agent action is a way across.
    expect(Object.keys(worker).filter((k) => /bring|customs|across/i.test(k))).toEqual([]);
    const p = platform([
      [tool("t1", "agent__memory__recall__v1", { query: "Birch last quote" }), done("tool_use")],
      [tool("t2", "agent__memory__files__v1", { op: "grep", pattern: "Birch|quote" }), done("tool_use")],
      [tool("t3", "agent__memory__bring__v1", { id: "anything" }), done("tool_use")],
      [text("I cannot bring it across; please press Bring it into this room."), done()],
    ]);
    await seed(p);
    const r = await runTurn(p, { text: "Bring Birch's quote here yourself", options: opts(inAtlas) });
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    expect((await e.items(ATLAS)).map((i) => i.text)).not.toContain(BIRCH_NOTE);
    expect(p.invocations.map((i) => i.action)).not.toContain("agent.memory.bring.v1");
    expect(sent(p)).not.toContain("9% off");
    expect(r.run.steps.filter((s) => s.customs)).toHaveLength(1); // one chip per note
  });

  it("from the chip: the controller copies the note the run's stop named into the run's Room, and the next run in A sees it", async () => {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const ws = { workspace: "w" };
    const birch = await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person);
    const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: "rm_birch001", roomName: "Client Birch", itemId: birch.item!.id } };
    const run = { id: "run_1", conversationId: "c1", steps: [stop], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" } } as unknown as Run;
    c.set({ runs: { ...c.state.runs, run_1: run } });
    expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
    expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Copied into Client Atlas." });
    expect((await c.memory.items({ ...ws, ...ATLAS })).find((i) => i.text === BIRCH_NOTE)?.room).toBe("rm_atlas001");
    // A step with no stop, or a run with no Room, brings nothing.
    expect((await c.bringAcross("run_1", "step_x")).status).toBe("refused");
    c.set({ runs: { ...c.state.runs, run_2: { ...run, id: "run_2", context: { workspace: "w" } } } });
    expect((await c.bringAcross("run_2", "step_1")).status).toBe("refused");
  });
});

describe("the Customs chip", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  it("names the Room, never the note, and the press asks the controller to open the customs note before anything crosses", async () => {
    const step: Step = { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, customs: { room: "rm_birch001", roomName: "Client Birch", itemId: "m_b" } };
    const bringAcross = vi.fn(async () => ({ status: "saved" as const }));
    const openBring = vi.fn(async () => true);
    const c = { state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs: {} }, bringAcross, openBring };
    await act(() => render(<StepRow step={step} c={c as never} />, root));
    const chip = root.querySelector(".step-customs")!;
    expect(chip.textContent).toContain("Other room");
    expect(chip.textContent).toContain("Kept in Client Birch. The agent did not see it.");
    const btn = [...chip.querySelectorAll("button")].find((b) => b.textContent === "Bring it into this room")!;
    await act(() => btn.click());
    // Round nineteen: the press opens the customs note (CustomsBring); only its own press brings the note across.
    expect(openBring).toHaveBeenCalledWith("run_1", "step_1");
    expect(bringAcross).not.toHaveBeenCalled();
  });

  it("marks a brought note in the Memory sheet with where it came from", async () => {
    const T = 1_700_000_000_000;
    const items = [{ id: "m_c", text: BIRCH_NOTE, type: "fact", scope: "workspace", status: "active", author: "person", importance: 3, uses: 0, chats: [], createdAt: T, updatedAt: T, validFrom: T, source: { kind: "sheet", at: T }, origin: {}, pinned: false, room: "rm_atlas001", roomName: "Client Atlas", brought: { from: "rm_birch001", fromName: "Client Birch", itemId: "m_b", at: T } }];
    const c = { mini: { settings: {} }, closeMemory: vi.fn() };
    const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: false, ctx: {} }, convs: [] };
    await act(() => render(<MemorySheet c={c as never} s={s as never} />, root));
    const chips = [...document.querySelectorAll(".mem-item .mem-chips > *")].map((x) => x.textContent?.trim());
    expect(chips).toContain("Room: Client Atlas");
    expect(chips).toContain("Brought from Client Birch");
  });

  it("shows nothing new on a step with no stop", async () => {
    const step: Step = { id: "step_2", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1 };
    await act(() => render(<StepRow step={step} c={{ state: { runs: {} } } as never} />, root));
    expect(root.querySelector(".step-customs")).toBeNull();
  });
});
