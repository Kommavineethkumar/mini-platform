// @vitest-environment happy-dom
// Consolidated Agent Customs test suite (arrival, aside, background, botmem-rooms, botmem, bring-edit, bring-scope.ui, carrying-live, carrying, crossing-scope.ui, files, hallway).
import { SEALED_BOTMEM_ROOM, botMemoryKey, botMemorySlots, deleteBotMemoryEntry, flattenBotMemory, patchBotMemoryObject, readBotMemoryDoc, readableSlot, setBotMemoryEntry } from "../src/core/bot-state";
import { ARRIVALS_KEY, CROSSINGS_KEY, MAX_CROSSINGS, arrivalLine, claimCrossing, cleanArrival, crossedLine, crossingOf, freshDoneText, freshLabel, readArrival, recordArrival } from "../src/core/customs-arrival";
import { ASIDE_UNPLACED, asideHeldLine, asideWall } from "../src/core/customs-aside";
import { botMemCustomsNote, botMemStop, botMemoryFor, walledKey } from "../src/core/customs-botmem";
import { MAX_CARRIED_READ, MAX_CARRIED_ROOMS, carriedRead, carriedSet, carriedWords, carryingLines, carryingMatters, carryingNotice, cleanCarrying, keptOut, type Carrying } from "../src/core/customs-carried";
import { EDITOR_APP, FILES_APP, FILES_ROOMS_KEY, UNKNOWN_FILES_ROOM, cleanFilePath, fileItemId, filesCallStop, filesCustomsNote, isFilesAction, moveFileRooms, readFileRooms, readFilesRooms, recordFileWrite, roomsByFile, wallFilesOutput } from "../src/core/customs-files";
import { BACKGROUND_WALL, CUSTOMS_LAB_KEY, backgroundRoom, backgroundRoomFields, customsLabOn, noteCustomsLab } from "../src/core/customs-lab";
import { HALLWAY_ASK, bringKeptAcross, customsResultNote, tagMessage, tagReply, tagResults, walledHistory } from "../src/core/customs-results";
import { hasLaunch, parseLaunch } from "../src/core/launch";
import { runTurn } from "../src/core/loop";
import { DEFAULT_MEMORY_CONFIG, HALLWAY, HALLWAY_REFUSAL, HALLWAY_ROOM, MemoryEngine, broughtWords, cleanStop, customsChipText, customsNote, inRoom, isHallway, recall, roomFromShell, roomTag, sameRoom, stopKey, writeRoom, type MemoryContext, type Who } from "../src/core/memory";
import { SIDE_CONTEXT_MAX, askAside, sideTranscript, type SideAnswer } from "../src/core/side-chat";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { BotMemoryDoc, CompleteRequest, ContentBlock, ConvItem, ModelChunk, ModelMessage, Run, Step } from "../src/core/types";
import { execBotMemoryTool } from "../src/core/virtual";
import { createWorkerPlatform } from "../src/platform/worker";
import { Chat } from "../src/ui/Chat";
import { CustomsBring } from "../src/ui/CustomsBring";
import { CustomsArrivalLine, CustomsCarrying, CustomsCarryingLine } from "../src/ui/CustomsCarrying";
import { CustomsNote } from "../src/ui/CustomsNote";
import { RunView } from "../src/ui/RunView";
import { SideChat } from "../src/ui/SideChat";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { runMayShare } from "../src/ui/sidebar";
import type { CustomsBring as BringDraft } from "../src/ui/uiState";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { must } from "./stainCardHarness";
import { MemoryInspector } from "../src/ui/bots/Memory";
describe("Customs · arrival", () => {
  const Q = "What was Birch's last quote, and for how many seats?";
  const ID = "cx_abcdefghij012345";
  const ID2 = "cx_zzzzzzzzzz999999";
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };

  function memKv() {
    const m = new Map<string, unknown>();
    return { m, get: async <T,>(k: string) => m.get(k) as T | undefined, set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)) };
  }

  function makeController(o: { answer?: { ok: true } | { ok: false; reason: "declined" | "refused" | "busy" | "failed" } } = {}) {
    const kv = new Map<string, unknown>();
    const commands: ((cmd: { name: string; args?: unknown }) => void)[] = [];
    const askInRoom = vi.fn(async (..._a: unknown[]) => o.answer ?? { ok: true as const });
    const mini = {
      context: { workspace: "w" }, settings: {}, room: { id: "rm_atlas001", name: "Client Atlas" },
      on: (type: string, cb: (cmd: { name: string; args?: unknown }) => void) => { if (type === "command") commands.push(cb); return () => {}; },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const command = (name: string, args: unknown) => { for (const cb of commands) cb({ name, args }); };
    return { c, mini, askInRoom, command };
  }

  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

  describe("reading a crossing from the hand-off (pure)", () => {
    it("only from source customs, only with a well-formed id; counts the question's characters", () => {
      expect(crossingOf({ source: "customs", crossing: ID, from: "Client Atlas" }, Q)).toEqual({ id: ID, from: "Client Atlas", chars: [...Q].length, fresh: false });
      expect(crossingOf({ source: "cable", crossing: ID }, Q)).toBeUndefined();
      expect(crossingOf({ source: "customs", crossing: "cx_short" }, Q)).toBeUndefined();
      expect(crossingOf({ source: "customs", crossing: ID, from: "Client\u0000 Atlas‮" }, Q)?.from).toBe("Client Atlas");
      expect(crossingOf({ source: "customs", crossing: ID }, Q)).not.toHaveProperty("from");
    });

    it("a fresh start carries nothing at all, whatever else the params say, and is still never sent", () => {
      const l = parseLaunch({ source: "customs", crossing: ID, fresh: true, prefill: Q, attachments: [{ kind: "text", text: "Atlas pays 12% off" }], send: true });
      expect(l).toMatchObject({ prefill: "", attachments: [], send: false, crossing: { id: ID, chars: 0, fresh: true } });
      expect(hasLaunch(l)).toBe(true);
      expect(hasLaunch(parseLaunch({ source: "customs", fresh: true }))).toBe(false);
      expect(parseLaunch({ source: "customs", crossing: ID, prefill: Q, send: true })).toMatchObject({ prefill: Q, send: false, crossing: { id: ID, fresh: false } });
    });

    it("an arrival from a record: words cross with characters, a fresh start with none", () => {
      expect(cleanArrival({ from: "Client Atlas", chars: 42, fresh: false })).toEqual({ from: "Client Atlas", chars: 42, fresh: false });
      expect(cleanArrival({ chars: 0, fresh: false })).toBeUndefined();
      expect(cleanArrival({ chars: 9, fresh: true })).toEqual({ chars: 0, fresh: true });
      expect(cleanArrival({ chars: -1, fresh: false })).toBeUndefined();
      expect(cleanArrival({ chars: 1.5, fresh: false })).toBeUndefined();
      expect(cleanArrival("x")).toBeUndefined();
    });

    it("says where it came from in plain words", () => {
      expect(arrivalLine({ from: "Client Atlas", chars: 42, fresh: false })).toBe("Crossed from Client Atlas: only your question, 42 characters. This chat has read nothing else from there.");
      expect(arrivalLine({ chars: 0, fresh: true })).toBe("Started fresh from outside your rooms. Nothing crossed, not even your question.");
      expect(crossedLine({ from: "Client Atlas", chars: 1, fresh: false })).toBe("This chat began with your note from Client Atlas: 1 character, and nothing else from there.");
      expect(crossedLine({ from: "Client Atlas", chars: 0, fresh: true })).toBe("This chat began fresh from Client Atlas: nothing crossed.");
      expect(freshLabel({ roomName: "Client Birch" })).toBe("Start fresh in Client Birch");
      expect(freshDoneText({ roomName: "Client Birch" })).toContain("not even your question");
    });
  });

  describe("a crossing is used once", () => {
    it("the first claim wins, a second is refused, and the record stays bounded", async () => {
      const kv = memKv();
      expect(await claimCrossing(kv, ID)).toBe(true);
      expect(await claimCrossing(kv, ID)).toBe(false);
      for (let i = 0; i < MAX_CROSSINGS + 5; i++) await claimCrossing(kv, `cx_${String(i).padStart(16, "0")}`);
      expect((kv.m.get(CROSSINGS_KEY) as string[]).length).toBe(MAX_CROSSINGS);
    });

    it("a record that cannot be read still lets the question arrive, as a draft only", async () => {
      expect(await claimCrossing({ get: async () => { throw new Error("down"); }, set: async () => {} }, ID)).toBe(true);
    });

    it("a Room reopened with the same params opens as it would and puts nothing in the message box", async () => {
      const { c, command } = makeController();
      c.watchHandoffs();
      command("view.params", { params: { prefill: Q, source: "customs", crossing: ID, from: "Client Atlas" } });
      await settle();
      expect(c.state.prefill?.text).toBe(Q);
      expect(c.state.customsArrival).toEqual({ from: "Client Atlas", chars: [...Q].length, fresh: false });
      c.set({ prefill: undefined, customsArrival: undefined, conv: { id: "c_birch", title: "Birch" } as never });
      // The same hand-off again (the Room's saved arrangement reopened): nothing happens.
      expect(await c.claimArrival(parseLaunch({ prefill: Q, source: "customs", crossing: ID }))).toEqual(parseLaunch({}));
      command("view.params", { params: { prefill: Q, source: "customs", crossing: ID, from: "Client Atlas" } });
      await settle();
      expect(c.state.prefill).toBeUndefined();
      expect(c.state.customsArrival).toBeUndefined();
      expect(c.state.conv?.id).toBe("c_birch");
    });

    it("a fresh start opens an empty new chat: the chat on screen goes, nothing is put in the box or sent", async () => {
      const { c, command } = makeController();
      c.watchHandoffs();
      c.set({ conv: { id: "c_old", title: "Old" } as never, attachments: [{ kind: "text", label: "Atlas notes", text: "Atlas pays 12% off" }] });
      const send = vi.spyOn(c, "send");
      command("view.params", { params: { source: "customs", crossing: ID2, from: "Client Atlas", fresh: true } });
      await settle();
      expect(c.state.conv).toBeUndefined();
      expect(c.state.prefill).toBeUndefined();
      expect(JSON.stringify(c.state.attachments)).not.toContain("12% off");
      expect(c.state.customsArrival).toEqual({ from: "Client Atlas", chars: 0, fresh: true });
      expect(send).not.toHaveBeenCalled();
      // Leaving for another new chat drops the mark.
      c.newChat();
      expect(c.state.customsArrival).toBeUndefined();
    });
  });

  describe("the chat's runs record how it began", () => {
    it("the first run in a Room keeps the arrival on the chat, and the next run says it too, with no words", async () => {
      const p = new FakePlatform({ script: [[text("ok"), done()], [text("ok"), done()]] });
      const ctx = { room: BIRCH.id, roomName: BIRCH.name };
      const first = await runTurn(p, { text: Q, options: opts({ context: { ...ctx, customsCrossed: { from: "Client Atlas", chars: 51, fresh: false } } }) });
      expect(first.run.carrying?.crossed).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
      expect(await readArrival(p.store, first.conversation.id)).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
      const next = await runTurn(p, { text: "And the renewal date?", conversationId: first.conversation.id, options: opts({ context: ctx }) });
      expect(next.run.carrying?.crossed).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
      const c = cleanCarrying(next.run.carrying);
      if (!c) throw new Error("missing carrying");
      expect(carryingLines(c).lines[0]).toEqual({ kind: "crossed", text: "This chat began with your note from Client Atlas: 51 characters, and nothing else from there." });
      expect(carryingNotice(c)).toContain("This chat started with only your note from Client Atlas.");
    });

    it("a chat begins once: a later claim does not change it, and a worker run cannot name one", async () => {
      const kv = memKv();
      await recordArrival(kv, "c1", { from: "Client Atlas", chars: 5, fresh: false });
      await recordArrival(kv, "c1", { from: "Elsewhere", chars: 0, fresh: true });
      expect(await readArrival(kv, "c1")).toEqual({ from: "Client Atlas", chars: 5, fresh: false });
      expect(Object.keys(kv.m.get(ARRIVALS_KEY) as object)).toEqual(["c1"]);
      const p = new FakePlatform({ script: [[text("ok"), done()]] });
      const w = await runTurn(p, { text: "hi", options: opts({ origin: "worker", context: { room: BIRCH.id, roomName: BIRCH.name, customsCrossed: { from: "Client Atlas", chars: 5, fresh: false } } }) });
      expect(w.run.carrying?.crossed).toBeUndefined();
    });

    it("with no Room (the lab off) nothing is recorded", async () => {
      const p = new FakePlatform({ script: [[text("ok"), done()]] });
      const r = await runTurn(p, { text: Q, options: opts({ context: { customsCrossed: { from: "Client Atlas", chars: 5, fresh: false } } }) });
      expect(r.run.carrying).toBeUndefined();
      expect(await readArrival(p.store, r.conversation.id)).toBeUndefined();
    });
  });

  describe("Start fresh in the other Room", () => {
    const run = (): Run => ({
      id: "run_1", conversationId: "c1", title: "t", prompt: Q, origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10,
      steps: [stopStep()], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [],
      context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" },
    }) as unknown as Run;
    function stopStep(): Step {
      return { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: {}, output: {}, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
    }

    it("asks Mini for an empty chat there, with no words at all", async () => {
      const { c, askInRoom, mini } = makeController();
      c.set({ runs: { run_1: run() } });
      await c.openCrossing("run_1", "step_1");
      expect(await c.startFresh()).toBe(true);
      expect(askInRoom).toHaveBeenCalledWith(BIRCH.id, "", { fresh: true });
      expect(c.state.customsCrossing).toMatchObject({ state: "started", fresh: true });
      expect(mini.invoke).not.toHaveBeenCalled();
    });

    it("a Cancel on Mini's card leaves the note as it was", async () => {
      const { c } = makeController({ answer: { ok: false, reason: "declined" } });
      c.set({ runs: { run_1: run() } });
      await c.openCrossing("run_1", "step_1");
      expect(await c.startFresh()).toBe(false);
      expect(c.state.customsCrossing).toMatchObject({ state: "editing", declined: true, text: Q });
    });

    let root: HTMLElement;
    beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
    afterEach(() => { render(null, root); root.remove(); });

    it("the customs note offers it beside Ask and Copy, and says what happened", async () => {
      const fake = (crossing: object) => ({
        state: { runs: { run_1: { id: "run_1", steps: [stopStep()] } }, customs: {}, customsCrossing: crossing },
        bringAcross: vi.fn(), openCrossing: vi.fn(async () => true), editCrossing: vi.fn(), crossOver: vi.fn(async () => true), copyCrossing: vi.fn(async () => true), closeCrossing: vi.fn(),
        startFresh: vi.fn(async () => true), canAskAcross: vi.fn(() => true),
      });
      const base = { runId: "run_1", stepId: "step_1", room: BIRCH.id, roomName: BIRCH.name, text: Q };
      const c = fake({ ...base, state: "editing" });
      await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
      const buttons = () => [...root.querySelectorAll(".customs-note button")] as HTMLButtonElement[];
      expect(buttons().map((b) => b.textContent)).toEqual(["Ask in Client Birch", "Copy", "Start fresh in Client Birch", "Cancel"]);
      await act(() => buttons()[2]?.click());
      expect(c.startFresh).toHaveBeenCalledTimes(1);
      const done2 = fake({ ...base, state: "started", fresh: true });
      await act(() => render(<StepRow step={stopStep()} c={done2 as never} />, root));
      expect(root.querySelector(".customs-note [role=status]")?.textContent).toBe(freshDoneText({ roomName: "Client Birch" }));
    });

    it("the arrival line over the new chat", async () => {
      await act(() => render(<CustomsArrivalLine arrival={{ from: "Client Atlas", chars: 0, fresh: true }} />, root));
      expect(root.textContent).toBe("Started fresh from Client Atlas. Nothing crossed, not even your question.");
    });
  });
});

describe("Customs · aside", () => {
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
});

describe("Customs · background", () => {
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const BIRCH_PRICE = "Birch was last quoted 9% off for 250 seats";

  /** A worker ctx like the host's: kv through `storage.kv`, a scripted model, one Notes action. */
  type Slot = { present: boolean; value?: unknown };
  type CapArgs = { key: string; value?: unknown; prefix?: string; expected: Slot; replacement: Slot; system?: unknown; messages?: unknown };

  function fakeCtx(script: unknown[][], actor: { kind: string } = { kind: "user" }) {
    const kv = new Map<string, unknown>();
    const calls: { cap: string; op: string; args: Record<string, unknown> }[] = [];
    let n = 0;
    const ctx = {
      actor,
      context: { workspace: "local:ws_1" },
      settings: { defaultMode: "full", maxSteps: 25 },
      log() {},
      async invoke() { throw new Error("use actions.invoke cap"); },
      async cap(cap: string, op: string, args: CapArgs = {} as CapArgs) {
        calls.push({ cap, op, args });
        if (cap === "storage.kv" && op === "compareExchange") {
          const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
          if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
          if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
          return { swapped: true };
        }
        if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
        if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
        if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
        if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        if (cap === "model" && op === "complete") return script[n++];
        if (cap === "model" && op === "models") return [];
        if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local")] };
        if (cap === "actions.invoke" && op === "invoke") return { status: "ok", output: {}, invocation: "i" };
        if (cap === "actions.invoke" && op === "endTask") return {};
        if (cap === "notify") return {};
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
    return { ctx, calls, kv, store: createWorkerPlatform(ctx as never).store };
  }

  const answer = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } }];
  const sentToModel = (calls: { cap: string; op: string; args: Record<string, unknown> }[]) => JSON.stringify(calls.filter((c) => c.cap === "model" && c.op === "complete").map((c) => [c.args.system, c.args.messages]));

  /** A chat whose first turn was in Client Birch: the person's message and the reply are kept there. */
  async function birchChat(store: ReturnType<typeof fakeCtx>["store"]) {
    const t = 1000;
    await new AgentStore(store).saveConversation({
      id: "conv_birch", title: "Birch", createdAt: t, updatedAt: t, items: [],
      history: [
        { role: "user", content: tagMessage(`Remember: ${BIRCH_PRICE}`, BIRCH) },
        { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Noted the 9% quote." }], BIRCH) },
      ],
    } as never);
  }

  describe("the record of the lab", () => {
    it("writes only a change, never an off where nothing was recorded, and reads only on as on", async () => {
      const kv = new MemoryKv();
      expect(await noteCustomsLab(kv, false, 1)).toBe(false);
      expect(await kv.get(CUSTOMS_LAB_KEY)).toBeUndefined();
      expect(await customsLabOn(kv)).toBe(false);
      expect(await backgroundRoom(kv)).toBeUndefined();
      expect(await backgroundRoomFields(kv)).toEqual({});
      expect(await noteCustomsLab(kv, true, 2)).toBe(true);
      expect(await noteCustomsLab(kv, true, 3)).toBe(false);
      expect(await kv.get(CUSTOMS_LAB_KEY)).toEqual({ on: true, at: 2 });
      expect(await customsLabOn(kv)).toBe(true);
      expect(await backgroundRoom(kv)).toEqual(HALLWAY_ROOM);
      expect(await backgroundRoomFields(kv)).toEqual({ room: HALLWAY });
      expect(await noteCustomsLab(kv, false, 4)).toBe(true);
      expect(await customsLabOn(kv)).toBe(false);
      expect(await noteCustomsLab(kv, false, 5)).toBe(false);
      // Anything but a record of on is off; a store that cannot be read keeps the wall up.
      for (const odd of [{ on: "yes" }, "on", 1, null]) { await kv.set(CUSTOMS_LAB_KEY, odd); expect(await customsLabOn(kv)).toBe(false); }
      expect(await customsLabOn({ get: async () => { throw new Error("down"); } })).toBe(true);
    });
  });

  describe("a run no Agent window started", () => {
    it("reads every Room with the lab off, as before", async () => {
      const { ctx, calls, store } = fakeCtx([answer("ok")]);
      await birchChat(store);
      const out = await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch" }, ctx as never);
      expect(sentToModel(calls)).toContain("9% off");
      const run = await new AgentStore(store).getRun(out.runId);
      expect(run?.context).not.toHaveProperty("room");
    });

    it("keeps to the hallway with the lab on: Birch's words never reach the model, and what it writes stays shared", async () => {
      const { ctx, calls, store } = fakeCtx([answer("Scheduled summary: nothing shared yet.")]);
      await birchChat(store);
      await noteCustomsLab(store, true);
      const out = await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch" }, ctx as never);
      const seen = sentToModel(calls);
      expect(seen).not.toContain("9% off");
      expect(seen).not.toContain("250 seats");
      expect(seen).not.toContain(BIRCH.id);
      expect(seen).toContain("What did we say?");
      const s = new AgentStore(store);
      const run = await s.getRun(out.runId);
      expect(run?.context).toMatchObject({ room: HALLWAY });
      expect(run?.steps.some((st) => st.customs?.kind === "results" && st.customs.room === BIRCH.id)).toBe(true);
      // The new turns carry no Room: every Room may read what the hallway said.
      const history = (await s.getConversation("conv_birch"))?.history ?? [];
      expect(JSON.stringify(history.slice(2))).not.toContain("rm_");
      expect(JSON.stringify(history.slice(2))).not.toContain(HALLWAY);
    });

    it("cannot be talked into a Room by its caller", async () => {
      const { ctx, calls, store } = fakeCtx([answer("ok")]);
      await birchChat(store);
      await noteCustomsLab(store, true);
      // An input that names a Room is not a way in: the action takes no Room at all.
      await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch", room: BIRCH.id, context: { room: BIRCH.id } } as never, ctx as never);
      expect(sentToModel(calls)).not.toContain("9% off");
    });

    it("walls a memory action another app or the person calls directly", async () => {
      const { ctx, store } = fakeCtx([]);
      const e = new MemoryEngine({ kv: store });
      await e.save({ text: "The staging server is called Orion" }, { workspace: "local:ws_1" }, { author: "person" });
      await e.save({ text: "Birch renews on 3 March" }, { workspace: "local:ws_1", room: BIRCH.id, roomName: BIRCH.name }, { author: "person" });
      const recall = async (query: string) => JSON.stringify(await worker["agent.memory.recall.v1"]({ query }, ctx as never));
      expect(await recall("When does Birch renew")).toContain("3 March");
      await noteCustomsLab(store, true);
      expect(await recall("When does Birch renew")).not.toContain("3 March");
      expect(await recall("staging server")).toContain("Orion");
      // A note it saves is shared.
      await worker["agent.memory.remember.v1"]({ text: "Stand-up is at nine" } as never, ctx as never);
      const all = await e.items({ workspace: "local:ws_1" });
      expect(all.find((i) => i.text === "Stand-up is at nine")).not.toHaveProperty("room");
    });
  });

  describe("the Agent's window records the lab", () => {
    function makeController(room: unknown) {
      const kv = new Map<string, unknown>();
      let onRoom: ((r: unknown) => void) | undefined;
      const mini = {
        context: { workspace: "w" }, settings: {}, room,
        on: (t: string, cb: (r: unknown) => void) => { if (t === "room") onRoom = cb; return () => {}; },
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
        actions: { list: async () => [] },
        ui: { setTitle() {}, island() {}, openView: vi.fn() },
        invoke: vi.fn(async () => ({ status: "ok", output: {} })),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      const record = () => [...kv.entries()].find(([k]) => k.endsWith(CUSTOMS_LAB_KEY))?.[1] as { on: boolean } | undefined;
      return { c, record, room: (r: unknown) => onRoom?.(r) };
    }
    const settle = () => new Promise((r) => setTimeout(r, 0));

    it("records nothing while the lab stays off", async () => {
      const m = makeController(null);
      await settle();
      expect(m.record()).toBeUndefined();
    });

    it("records on from a Room or the hallway, and off when the shell says none", async () => {
      const m = makeController({ id: "", name: "", hallway: true });
      await settle();
      expect(m.record()).toMatchObject({ on: true });
      m.room(null);
      await settle();
      expect(m.record()).toMatchObject({ on: false });
      m.room({ id: BIRCH.id, name: BIRCH.name });
      await settle();
      expect(m.record()).toMatchObject({ on: true });
      // The shell sends a payload only while the lab is on, so one that names no Room is read as the hallway
      // (roomFromShell): the record stays on and a background run keeps to the hallway.
      m.room(null);
      await settle();
      expect(m.record()).toMatchObject({ on: false });
      m.room({ id: "not a room!" });
      await settle();
      expect(m.record()).toMatchObject({ on: true });
    });

    it("says why on a background run's stop, and offers only asking in the Room that keeps it", async () => {
      const m = makeController({ id: "", name: "", hallway: true });
      const stop = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
      const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "When does Birch renew?", origin: "worker", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: HALLWAY } } as unknown as Run;
      m.c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={m.c} />, root); });
      expect(root.textContent).toContain(BACKGROUND_WALL);
      expect(root.textContent).not.toContain("A run outside your rooms reads only");
      const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
      expect(labels).toContain("Ask in Client Birch instead");
      expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
      render(null, root);
      root.remove();
    });
  });
});

describe("Customs · botmem-rooms", () => {
  type Slot = { present: boolean; value?: unknown };
  type KvArgs = { key?: string; value?: unknown; prefix?: string; expected?: Slot; replacement?: Slot };

  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS_PRICE = "400 seats at 12% off";

  /** Atlas's quote, Birch's quote and a shared quote, all under the one key "quote". */
  async function threeQuotes(kv = new MemoryKv()) {
    await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
    await setBotMemoryEntry(kv, "bot", "quote", "9% off", { room: BIRCH, now: 2 });
    await setBotMemoryEntry(kv, "bot", "quote", "none yet", { room: null, now: 3 });
    return kv;
  }

  describe("one key, a value per Room", () => {
    it("keeps Atlas's value when Birch and the hallway set the same key, and each reads its own", async () => {
      const kv = await threeQuotes();
      const doc = await readBotMemoryDoc(kv, "bot", 4);
      // The newest is the entry itself: a reader with no Room, the legacy copy and older code see it, as before.
      expect(doc.keys.quote).toMatchObject({ value: "none yet" });
      expect(doc.keys.quote?.room).toBeUndefined();
      expect(flattenBotMemory(doc)).toEqual({ quote: "none yet" });
      expect(botMemorySlots(doc.keys.quote).map((s) => [s.value, s.room ?? ""])).toEqual([["none yet", ""], ["9% off", BIRCH.id], [ATLAS_PRICE, ATLAS.id]]);
      expect(botMemoryFor(doc, ATLAS.id).doc.keys).toEqual({ quote: { value: ATLAS_PRICE, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name } });
      expect(botMemoryFor(doc, BIRCH.id).doc.keys.quote?.value).toBe("9% off");
      expect(botMemoryFor(doc, HALLWAY).doc.keys.quote?.value).toBe("none yet");
      // A Room with no value of its own reads the shared one, and nothing stays at its border for that key.
      expect(botMemoryFor(doc, "rm_cedar001")).toMatchObject({ doc: { keys: { quote: { value: "none yet" } } }, walled: [] });
      // Only another Room's values reach nobody else: no `others` in what a run reads.
      expect(JSON.stringify(botMemoryFor(doc, BIRCH.id).doc)).not.toContain("12%");
      expect(JSON.stringify(botMemoryFor(doc, HALLWAY).doc)).not.toContain("12%");
    });

    it("counts a key at the border only when every value of it sits in other Rooms", async () => {
      const kv = new MemoryKv();
      await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
      await setBotMemoryEntry(kv, "bot", "quote", "9% off", { room: BIRCH, now: 2 });
      const doc = await readBotMemoryDoc(kv, "bot", 3);
      const cedar = botMemoryFor(doc, "rm_cedar001");
      expect(cedar.doc.keys).toEqual({});
      expect(cedar.walled.map((w) => [w.roomName, w.count])).toEqual([[BIRCH.name, 1], [ATLAS.name, 1]]);
      expect(walledKey(doc, "quote", "rm_cedar001")).toMatchObject({ room: BIRCH.id });
      expect(walledKey(doc, "quote", ATLAS.id)).toBeUndefined();
      expect(readableSlot(doc.keys.quote, HALLWAY)).toBeUndefined();
    });

    it("deletes only the value the writer reads, and refuses a run's delete of a value kept in another Room", async () => {
      const kv = await threeQuotes();
      // Birch deletes its own value; Atlas's and the shared one stay.
      expect(await deleteBotMemoryEntry(kv, "bot", "quote", 5, undefined, { room: BIRCH })).toBe(true);
      let doc = await readBotMemoryDoc(kv, "bot", 6);
      expect(botMemorySlots(doc.keys.quote).map((s) => s.room ?? "")).toEqual(["", ATLAS.id]);
      // The hallway's delete (and a null in a patch) removes the shared value, never Atlas's.
      await patchBotMemoryObject(kv, "bot", { quote: null }, 7, null);
      doc = await readBotMemoryDoc(kv, "bot", 8);
      expect(doc.keys.quote).toMatchObject({ value: ATLAS_PRICE, room: ATLAS.id });
      expect(doc.keys.quote?.others).toBeUndefined();
      expect(await deleteBotMemoryEntry(kv, "bot", "quote", 9, undefined, { room: null })).toBe(false);
      // The bot_state tools in Birch: told it stays in Atlas, never the value, and nothing is removed.
      for (const [name, input] of [["bot_state_delete", { key: "quote" }], ["bot_state_set", { key: "quote", value: null }]] as const) {
        const r = await execBotMemoryTool(name, input, kv, "bot", 10, BIRCH);
        expect(r?.content).toBe("quote was written in another room (Client Atlas) and stays there. Customs: you cannot read it here; if the task needs it, suggest the person ask in that room.");
        expect(r?.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 1 }]);
        expect(r?.changed).toBeUndefined();
      }
      expect((await readBotMemoryDoc(kv, "bot", 11)).keys.quote?.value).toBe(ATLAS_PRICE);
      // Atlas reads and deletes its own; with no Room (the lab off) a delete takes the whole key, as before.
      expect((await execBotMemoryTool("bot_state_get", { key: "quote" }, kv, "bot", 12, ATLAS))?.content).toContain("12%");
      await threeQuotes(kv);
      expect(await deleteBotMemoryEntry(kv, "bot", "quote", 13)).toBe(true);
      expect((await readBotMemoryDoc(kv, "bot", 14)).keys).toEqual({});
    });

    it("answers bot_state_get with the run's own value when the key holds several", async () => {
      const kv = await threeQuotes();
      const birch = JSON.parse((await execBotMemoryTool("bot_state_get", { key: "quote" }, kv, "bot", 4, BIRCH))?.content ?? "{}");
      expect(birch).toMatchObject({ key: "quote", value: "9% off" });
      const hall = await execBotMemoryTool("bot_state_list", {}, kv, "bot", 4, HALLWAY_ROOM);
      expect(hall?.content).toContain("none yet");
      expect(hall?.content).not.toContain("9% off");
      expect(hall?.content).not.toContain("12%");
    });

    it("keeps an edit with no Room on the newest value, and the person's edit of one value on that value", async () => {
      const kv = await threeQuotes();
      // A run with the lab off (or another caller) changes the newest value and keeps its tag.
      await setBotMemoryEntry(kv, "bot", "quote", "still none", { now: 4 });
      let doc = await readBotMemoryDoc(kv, "bot", 5);
      expect(botMemorySlots(doc.keys.quote).map((s) => [s.value, s.room ?? ""])).toEqual([["still none", ""], ["9% off", BIRCH.id], [ATLAS_PRICE, ATLAS.id]]);
      // The person's edit of Atlas's value in the inspector keeps it in Atlas and makes it the newest.
      await setBotMemoryEntry(kv, "bot", "quote", "13% off", { slot: ATLAS.id, now: 6 });
      doc = await readBotMemoryDoc(kv, "bot", 7);
      expect(doc.keys.quote).toMatchObject({ value: "13% off", room: ATLAS.id, roomName: ATLAS.name });
      expect(botMemoryFor(doc, BIRCH.id).doc.keys.quote?.value).toBe("9% off");
      await expect(setBotMemoryEntry(kv, "bot", "quote", "x", { slot: "rm_gone0001", now: 8 })).rejects.toThrow("changed");
    });

    it("reads stored values safely: one value per Room, sealed tags walled, and an expired newest value gives way", async () => {
      const kv = new MemoryKv();
      await kv.set(botMemoryKey("bot"), { v: 2, updatedAt: 1, keys: {
        quote: { value: "old shared", updatedAt: 1, ttlMs: 10, others: [
          { value: ATLAS_PRICE, updatedAt: 5, room: ATLAS.id, roomName: ATLAS.name, others: [{ value: "nested", updatedAt: 9 }] },
          { value: "newer atlas", updatedAt: 6, room: ATLAS.id },
          { value: "odd", updatedAt: 4, room: "not a room!" },
          "not an entry",
        ] },
      } });
      const doc = await readBotMemoryDoc(kv, "bot", 100);
      const slots = botMemorySlots(doc.keys.quote);
      // The newest of the others takes the expired value's place; one value per Room (the newer), the odd tag sealed.
      expect(slots.map((s) => [s.value, s.room])).toEqual([["newer atlas", ATLAS.id], ["odd", "_unknown"]]);
      expect(slots[0]?.others).toBeUndefined();
      expect(botMemoryFor(doc, BIRCH.id).doc.keys).toEqual({});
    });
  });

  /** A worker ctx over a plain map, like the host's runtime (`test/worker.test.ts`). */
  function workerCtx() {
    const kv = new Map<string, unknown>();
    const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
    const ctx = {
      actor: { kind: "app" as const, appId: "dev.mini.board" },
      context: { workspace: "local:ws_1" },
      settings: {},
      log() {},
      async cap(cap: string, op: string, args: KvArgs = {}) {
        if (cap === "storage.kv" && op === "compareExchange") {
          const key = args.key ?? "", old = kv.get(key), expected = args.expected?.present ? args.expected.value : undefined;
          if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
          if (args.replacement?.present) kv.set(key, copy(args.replacement.value)); else kv.delete(key);
          return { swapped: true };
        }
        if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key ?? "")) };
        if (cap === "storage.kv" && op === "set") return void kv.set(args.key ?? "", copy(args.value));
        if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key ?? "");
        if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        return {};
      },
    };
    kv.set("conv:bot", { id: "bot", title: "Scout", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] });
    return { ctx, kv };
  }

  /** Put Atlas's quote and a shared cursor in the worker's storage, as runs would. */
  async function seed(kv: Map<string, unknown>, labOn: boolean) {
    const mem = new MemoryKv();
    await setBotMemoryEntry(mem, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
    await setBotMemoryEntry(mem, "bot", "cursor", 7, { room: null, now: 2 });
    kv.set(botMemoryKey("bot"), await mem.get(botMemoryKey("bot")));
    if (labOn) kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
  }

  const state = (r: unknown) => JSON.stringify(r);

  describe("agent.bot.state.v1 keeps to the hallway while the lab is on", () => {
    const call = (ctx: unknown, input: Record<string, unknown>) => worker["agent.bot.state.v1"]({ conversationId: "bot", ...input } as never, ctx as never) as Promise<Record<string, unknown>>;
    const atlasStays = async (kv: Map<string, unknown>) => {
      const doc = kv.get(botMemoryKey("bot")) as { keys: Record<string, unknown> };
      const atlas = botMemorySlots(doc.keys.quote as never).find((s) => s.room === ATLAS.id);
      expect(atlas?.value).toBe(ATLAS_PRICE);
    };

    it("reads only shared values, never one a run kept in a Room", async () => {
      const { ctx, kv } = workerCtx();
      await seed(kv, true);
      const plain = await call(ctx, {});
      expect(plain.state).toBe('{"cursor":7}');
      for (const input of [{ op: "get", key: "quote" }, { op: "get", keys: ["quote", "cursor"] }, { op: "list" }]) {
        const r = await call(ctx, input);
        expect(state(r)).not.toContain("12%");
        expect(state(r)).not.toContain(ATLAS.id);
        expect(r.customs).toContain("1 key of this bot's memory was written in another room (Client Atlas)");
      }
      expect(await call(ctx, { op: "get", key: "quote" })).toMatchObject({ found: false });
      const exported = await worker["agent.bot.export.v1"]({ botIds: ["bot"], includeState: true }, ctx as never);
      expect(JSON.stringify(exported)).not.toContain("12%");
      expect(JSON.stringify(exported)).toContain('"cursor":7');
    });

    it("writes, deletes, replaces and clears only shared values", async () => {
      const { ctx, kv } = workerCtx();
      await seed(kv, true);
      const set = await call(ctx, { op: "set", key: "quote", entryValue: "shared quote" });
      expect(state(set)).not.toContain("12%");
      await atlasStays(kv);
      const del = await call(ctx, { op: "delete", keys: ["quote"] });
      expect(del.deleted).toEqual(["quote"]);
      await atlasStays(kv);
      expect((await call(ctx, { op: "delete", key: "quote" })).deleted).toEqual([]);
      await call(ctx, { op: "patch", entryValue: { quote: "patched", cursor: null } });
      await atlasStays(kv);
      const replaced = await call(ctx, { value: '{"quote":"replaced"}' });
      expect(replaced.state).toBe('{"quote":"replaced"}');
      await atlasStays(kv);
      expect(await call(ctx, { clear: true })).toEqual({ conversationId: "bot", state: "{}" });
      await atlasStays(kv);
      expect(await call(ctx, { op: "clear" })).toMatchObject({ value: {} });
      await atlasStays(kv);
    });

    it("changes nothing with the lab off", async () => {
      const { ctx, kv } = workerCtx();
      await seed(kv, false);
      expect((await call(ctx, { op: "get", key: "quote" })).entryValue).toBe(ATLAS_PRICE);
      expect(JSON.parse(String((await call(ctx, {})).state))).toEqual({ quote: ATLAS_PRICE, cursor: 7 });
      await call(ctx, { clear: true });
      expect(kv.has(botMemoryKey("bot"))).toBe(false);
    });
  });

  describe("the memory inspector shows each Room's value of a key", () => {
    afterEach(() => { document.body.innerHTML = ""; });
    const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const byLabel = (t: string) => document.querySelector<HTMLElement>(`[aria-label="${t}"]`);
    const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);

    it("lists them apart, and deleting Atlas's value leaves the others", async () => {
      const kv = await threeQuotes();
      await setBotMemoryEntry(kv, "bot", "cursor", 7, { now: 4 });
      const c = { state: { sessions: {} }, store: { kv, withBotLock: (_id: string, fn: () => Promise<unknown>) => fn() } } as unknown as Controller;
      const root = document.createElement("div");
      document.body.appendChild(root);
      act(() => render(<MemoryInspector c={c} conv={{ id: "bot", title: "Scout", bot: true } as never} running={false} />, root));
      await tick();
      expect(root.querySelector(".bs-card-title")?.textContent).toContain("2 keys");
      expect(root.querySelectorAll('[data-key="quote"]').length).toBe(3);
      expect(root.querySelectorAll('[data-key="cursor"]').length).toBe(1);
      // A key with one value keeps its plain name.
      expect(byLabel("Delete memory key: cursor")).not.toBeNull();
      expect(byLabel("Delete memory key: quote (shared)")).not.toBeNull();
      expect(byLabel("Delete memory key: quote (kept in Client Birch)")).not.toBeNull();
      await act(() => { must(byLabel("Delete memory key: quote (kept in Client Atlas)")).click(); });
      await tick();
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Only the value kept in Client Atlas goes");
      await act(() => { must(button("Delete key")).click(); });
      await tick();
      const doc = await readBotMemoryDoc(kv, "bot", 10);
      expect(botMemorySlots(doc.keys.quote).map((s) => s.room ?? "")).toEqual(["", BIRCH.id]);
      expect(root.querySelectorAll('[data-key="quote"]').length).toBe(2);
      // Editing Birch's value keeps it in Birch.
      await act(() => { must(byLabel("Edit memory key: quote (kept in Client Birch)")).click(); });
      await tick();
      const box = byLabel("Value of quote (kept in Client Birch)") as HTMLTextAreaElement;
      await act(() => { box.value = "10% off"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => { must(button("Save value")).click(); });
      await tick();
      const after = await readBotMemoryDoc(kv, "bot", 11);
      expect(after.keys.quote).toMatchObject({ value: "10% off", room: BIRCH.id });
      expect(botMemorySlots(after.keys.quote).find((s) => !s.room)?.value).toBe("none yet");
    });
  });
});

describe("Customs · botmem", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "400 seats at 12% off, renews 1 June";
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages, r.tail]));

  const doc = (keys: BotMemoryDoc["keys"], seen?: BotMemoryDoc["seen"]): BotMemoryDoc => ({ v: 2, keys, ...(seen ? { seen } : {}), updatedAt: 1 });

  async function botPlatform() {
    const p = new FakePlatform({ script: [] });
    await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [] });
    return p;
  }

  describe("walls on a bot's memory (pure)", () => {
    const d = doc({
      atlas_quote: { value: ATLAS_PRICE, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name },
      atlas_seats: { value: 400, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name },
      birch_quote: { value: "9% off", updatedAt: 1, room: BIRCH.id, roomName: BIRCH.name },
      cursor: { value: 7, updatedAt: 1, kind: "cursor" },
    }, { mail: ["m1", "m2"] });

    it("reads a Room's own keys and the shared ones, the hallway only the shared ones, and no Room everything", () => {
      const birch = botMemoryFor(d, BIRCH.id);
      expect(Object.keys(birch.doc.keys).sort()).toEqual(["birch_quote", "cursor"]);
      expect(birch.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 2 }]);
      // The seen-lists are ids it handled, kept whole so a bot never handles one twice.
      expect(birch.doc.seen).toEqual({ mail: ["m1", "m2"] });
      const hall = botMemoryFor(d, HALLWAY);
      expect(Object.keys(hall.doc.keys)).toEqual(["cursor"]);
      expect(hall.walled.map((w) => [w.room, w.count])).toEqual([[ATLAS.id, 2], [BIRCH.id, 1]]);
      expect(botMemoryFor(d, undefined)).toEqual({ doc: d, walled: [] });
      expect(walledKey(d, "atlas_quote", BIRCH.id)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, count: 1 });
      expect(walledKey(d, "atlas_quote", ATLAS.id)).toBeUndefined();
      expect(walledKey(d, "missing", BIRCH.id)).toBeUndefined();
      expect(walledKey(d, "atlas_quote", undefined)).toBeUndefined();
    });

    it("tells the model counts and Room names, never a key or a value", () => {
      const note = botMemCustomsNote(botMemoryFor(d, BIRCH.id).walled, BIRCH.id);
      expect(note).toBe("Customs: 2 keys of this bot's memory were written in another room (Client Atlas) and stay there. If the task needs them, suggest the person ask in that room.");
      expect(note).not.toContain("atlas_");
      expect(botMemCustomsNote([], BIRCH.id)).toBe("");
      expect(botMemCustomsNote([{ room: BIRCH.id, count: 1 }], HALLWAY)).toContain("1 key of this bot's memory was written in another room and stays there. A run outside their rooms reads only");
    });

    it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
      const stop = botMemStop({ room: ATLAS.id, roomName: ATLAS.name, count: 2 }) ?? { room: "", itemId: "" };
      expect(stop).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 2 });
      expect(botMemStop({ room: SEALED_BOTMEM_ROOM, count: 1 })).toBeUndefined();
      expect(stopKey(stop)).toBe(`botmem:${ATLAS.id}`);
      expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
      expect(customsChipText(stop)).toBe("2 keys of the bot's memory written in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText({ ...stop, count: 1 })).toBe("1 key of the bot's memory written in Client Atlas stays there. The agent did not see it.");
      expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, keys: 2 })]);
      const none = { notes: 0, results: 0, replies: 0, messages: 0 };
      const lines = carryingLines({ room: BIRCH.id, roomName: BIRCH.name, here: none, shared: none, brought: [] }, [stop]);
      expect(lines.lines.map((l) => l.text)).toContain("Stayed in Client Atlas: 2 keys of the bot's memory. The agent did not see them.");
    });
  });

  describe("where a bot's memory keeps the Room", () => {
    it("keeps the tag on read, seals a tag it cannot read, and treats the hallway's as shared", async () => {
      const kv = new MemoryKv();
      await kv.set(botMemoryKey("bot"), { v: 2, updatedAt: 1, keys: {
        a: { value: 1, updatedAt: 1, room: ATLAS.id, roomName: "Client\u0000Atlas" },
        b: { value: 2, updatedAt: 1, room: "not a room id!" },
        c: { value: 3, updatedAt: 1, room: HALLWAY },
        d: { value: 4, updatedAt: 1 },
      } });
      const read = await readBotMemoryDoc(kv, "bot");
      expect(read.keys.a).toMatchObject({ room: ATLAS.id, roomName: "Client Atlas" });
      expect(read.keys.b).toMatchObject({ room: SEALED_BOTMEM_ROOM });
      expect(read.keys.c?.room).toBeUndefined();
      expect(read.keys.d?.room).toBeUndefined();
      expect(Object.keys(botMemoryFor(read, BIRCH.id).doc.keys)).toEqual(["c", "d"]);
    });

    it("writes the run's Room, the hallway as shared, and an edit with no Room keeps the tag it had", async () => {
      const kv = new MemoryKv();
      await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 2 });
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
      // The person's edit (or another caller's, or a run with the lab off) keeps the value in Atlas.
      await setBotMemoryEntry(kv, "bot", "quote", "12% off", { now: 3 });
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "12% off", room: ATLAS.id });
      await patchBotMemoryObject(kv, "bot", { quote: "13% off" }, 4);
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "13% off", room: ATLAS.id });
      // A run in Birch that sets the same key writes its own value (round sixty-three: Atlas's stays, under the same key).
      await patchBotMemoryObject(kv, "bot", { quote: "9% off" }, 5, BIRCH);
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "9% off", room: BIRCH.id });
      // The hallway writes a shared value.
      await setBotMemoryEntry(kv, "bot", "quote", "none yet", { room: HALLWAY_ROOM, now: 6 });
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote?.room).toBeUndefined();
      await setBotMemoryEntry(kv, "bot", "quote", "again", { room: null, now: 7 });
      expect((await readBotMemoryDoc(kv, "bot")).keys.quote?.room).toBeUndefined();
    });

    it("answers the bot_state tools from the run's Room", async () => {
      const kv = new MemoryKv();
      await setBotMemoryEntry(kv, "bot", "atlas_quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
      await setBotMemoryEntry(kv, "bot", "cursor", 7, { now: 1 });
      const get = await execBotMemoryTool("bot_state_get", { key: "atlas_quote" }, kv, "bot", 2, BIRCH);
      expect(get?.content).toBe("atlas_quote was written in another room (Client Atlas) and stays there. Customs: you cannot read it here; if the task needs it, suggest the person ask in that room.");
      expect(get?.content).not.toContain("12%");
      expect(get?.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 1 }]);
      const list = await execBotMemoryTool("bot_state_list", {}, kv, "bot", 2, HALLWAY_ROOM);
      expect(list?.content).not.toContain("atlas_quote");
      expect(list?.content).not.toContain("12%");
      expect(JSON.parse(list?.content ?? "{}")).toMatchObject({ keys: [{ key: "cursor" }], customs: expect.stringContaining("1 key of this bot's memory was written in another room (Client Atlas)") });
      expect((await execBotMemoryTool("bot_state_get", { key: "atlas_quote" }, kv, "bot", 2, ATLAS))?.content).toContain("12%");
      expect((await execBotMemoryTool("bot_state_list", {}, kv, "bot", 2))?.content).toContain("12%");
      await execBotMemoryTool("bot_state_set", { key: "birch_quote", value: "9% off" }, kv, "bot", 3, BIRCH);
      expect((await readBotMemoryDoc(kv, "bot")).keys.birch_quote).toMatchObject({ room: BIRCH.id });
    });
  });

  describe("walls on a bot's memory in a run", () => {
    it("keeps what the bot saved in Atlas from its runs in Birch and the hallway", async () => {
      const p = await botPlatform();
      p.script.push([tool("t1", "bot_state_set", { key: "atlas_quote", value: ATLAS_PRICE }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { conversationId: "bot", text: "Remember Atlas's renewal terms", options: opts(inAtlas) });
      expect((await readBotMemoryDoc(p.store, "bot")).keys.atlas_quote).toMatchObject({ value: ATLAS_PRICE, room: ATLAS.id, roomName: ATLAS.name });

      let from = p.requests.length;
      p.script.push([tool("t2", "bot_state_list", {}), tool("t3", "bot_state_get", { key: "atlas_quote" }), done("tool_use")], [text("Nothing for Birch yet."), done()]);
      const r = await runTurn(p, { conversationId: "bot", text: "What do you know about the renewal?", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).not.toContain("400 seats");
      expect(out).toContain("1 key of this bot's memory was written in another room (Client Atlas) and stays there.");
      const stops = r.run.steps.filter((s) => s.customs?.kind === "botmem");
      expect(stops).toEqual([expect.objectContaining({ title: "Kept at the border", summary: "a key of the bot's memory from Client Atlas", customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 1 } })]);
      expect(JSON.stringify(r.run.steps.map((s) => [s.input, s.output, s.summary]))).not.toContain("12%");

      from = p.requests.length;
      p.script.push([text("Nothing shared."), done()]);
      const h = await runTurn(p, { conversationId: "bot", text: "Any renewal notes?", options: opts(inHallway) });
      expect(sent(p, from)).not.toContain("12%");
      expect(h.run.steps.filter((s) => s.customs?.kind === "botmem")).toHaveLength(1);
    });

    it("walls a value the person put in Atlas, lets Atlas read it, and changes nothing with no Room", async () => {
      const p = await botPlatform();
      await setBotMemoryEntry(p.store, "bot", "atlas_quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
      await setBotMemoryEntry(p.store, "bot", "cursor", 7, { now: 1 });

      let from = p.requests.length;
      p.script.push([text("Here."), done()]);
      await runTurn(p, { conversationId: "bot", text: "Check in", options: opts(inBirch) });
      let out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).toContain('<bot_state>{\\"cursor\\":7}</bot_state>');

      from = p.requests.length;
      p.script.push([text("Here."), done()]);
      const own = await runTurn(p, { conversationId: "bot", text: "Check in", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("12%");
      // (The Birch turn before it is walled from Atlas by the chat's own wall; nothing of the bot's memory is.)
      expect(own.run.steps.some((s) => s.customs?.kind === "botmem")).toBe(false);

      from = p.requests.length;
      p.script.push([text("Here."), done()]);
      const off = await runTurn(p, { conversationId: "bot", text: "Check in", options: opts() });
      out = sent(p, from);
      expect(out).toContain("12%");
      expect(out).not.toContain("Customs:");
      expect(off.run.steps.some((s) => s.customs)).toBe(false);
    });
  });

  describe("the chip for a bot's memory", () => {
    function makeController() {
      const kv = new Map<string, unknown>();
      const askInRoom = vi.fn(async () => ({ ok: true }));
      const mini = {
        context: { workspace: "w" }, settings: {}, room: BIRCH,
        on: () => () => {},
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
        actions: { list: async () => [] },
        ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
        invoke: vi.fn(async () => ({ status: "ok", output: {} })),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      return { c, askInRoom };
    }
    const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", summary: "a key of the bot's memory from Client Atlas", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 1 } } as Step;
    const run = { id: "run_1", conversationId: "bot", title: "t", prompt: "What do you know about the renewal?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

    it("says what stayed in the bot's memory, offers only asking in that Room, and refuses a bring", async () => {
      const { c, askInRoom } = makeController();
      c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      expect(root.textContent).toContain("1 key of the bot's memory written in Client Atlas stays there. The agent did not see it.");
      expect(root.querySelector(`[aria-label="The bot's memory kept in another room"]`)).not.toBeNull();
      const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
      expect(labels).toContain("Ask in Client Atlas instead");
      expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
      expect(await c.openBring("run_1", "step_1")).toBe(false);
      expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
      // Asking there is still only the person's press, and the shell's own card.
      expect(await c.openCrossing("run_1", "step_1")).toBe(true);
      expect(askInRoom).not.toHaveBeenCalled();
      render(null, root);
      root.remove();
    });
  });
});

describe("Customs · bring-edit", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const ATLAS: MemoryContext = { room: "rm_atlas001", roomName: "Client Atlas" };
  const BIRCH: MemoryContext = { room: "rm_birch001", roomName: "Client Birch" };
  const person: Who = { author: "person" };
  const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats";
  const EDITED = "Birch was last quoted for 250 seats";
  const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };

  async function seed(store: FakePlatform["store"], ws: MemoryContext = {}) {
    const e = new MemoryEngine({ kv: store, now: () => 1000 });
    const birch = await e.save({ text: BIRCH_NOTE, detail: "Sent by Dana on 3 March", aliases: ["Birch Holdings"] }, { ...ws, ...BIRCH }, person);
    return { e, birchId: must(birch.item, "saved item").id };
  }

  const sent = (p: FakePlatform) => JSON.stringify(p.requests.map((r) => [r.system, r.messages]));

  describe("reading and bringing an edited note (engine)", () => {
    it("lets only the person read the other Room's note, for the customs note", async () => {
      const p = new FakePlatform();
      const { e, birchId } = await seed(p.store);
      expect(await e.peekAcross(birchId, ATLAS, person)).toEqual({ status: "ok", text: BIRCH_NOTE, detail: "Sent by Dana on 3 March" });
      for (const author of ["agent", "external", "dream", "import"] as const) {
        expect(await e.peekAcross(birchId, ATLAS, { author, runId: "r1" })).toMatchObject({ status: "refused" });
      }
      expect(await e.peekAcross(birchId, {}, person)).toMatchObject({ status: "refused" });
      expect(await e.peekAcross(birchId, BIRCH, person)).toMatchObject({ status: "refused", reason: "That note is not kept in another room." });
      expect(await e.peekAcross("m_gone", ATLAS, person)).toMatchObject({ status: "refused", reason: "That note is gone." });
    });

    it("copies only what the person wrote: no aliases or about, marked edited, Birch's note unchanged, Undo takes it back", async () => {
      const p = new FakePlatform();
      const { e, birchId } = await seed(p.store);
      const r = await e.bringAcross(birchId, ATLAS, person, { text: EDITED, detail: "" });
      expect(r.status).toBe("saved");
      expect(r.item).toMatchObject({ text: EDITED, room: "rm_atlas001", author: "person", brought: { from: "rm_birch001", fromName: "Client Birch", itemId: birchId, edited: true } });
      expect(must(r.item, "item").detail).toBeUndefined();
      expect(must(r.item, "item").aliases).toBeUndefined();
      expect(broughtWords(must(r.item, "item"))).toBe("Brought from Client Birch, edited");
      expect((await e.history(ATLAS))[0]).toMatchObject({ by: "person", message: expect.stringMatching(/^Brought from Client Birch, edited/) });
      expect((await e.items(BIRCH)).find((i) => i.id === birchId)).toMatchObject({ text: BIRCH_NOTE, detail: "Sent by Dana on 3 March" });
      // Pressed again: the note was brought already.
      expect((await e.bringAcross(birchId, ATLAS, person, { text: "Something else" })).status).toBe("duplicate");
      await e.undo(must(r.undo, "undo"), ATLAS);
      expect((await e.items(ATLAS)).map((i) => i.text)).not.toContain(EDITED);
    });

    it("brings the whole note, as before, when the person left it as it was", async () => {
      const p = new FakePlatform();
      const { e, birchId } = await seed(p.store);
      const r = await e.bringAcross(birchId, ATLAS, person, { text: ` ${BIRCH_NOTE} `, detail: "Sent by Dana on 3 March" });
      expect(r.item).toMatchObject({ text: BIRCH_NOTE, detail: "Sent by Dana on 3 March", aliases: ["birch holdings"] });
      expect(must(must(r.item, "item").brought, "brought").edited).toBeUndefined();
    });

    it("refuses an empty or overlong note, and anyone but the person, without copying", async () => {
      const p = new FakePlatform();
      const { e, birchId } = await seed(p.store);
      expect(await e.bringAcross(birchId, ATLAS, person, { text: "   " })).toMatchObject({ status: "refused", reason: "Write what should cross first." });
      expect(await e.bringAcross(birchId, ATLAS, person, { text: "x".repeat(501) })).toMatchObject({ status: "refused", reason: expect.stringMatching(/at most 500/) });
      expect(await e.bringAcross(birchId, ATLAS, { author: "agent", runId: "r" }, { text: EDITED })).toMatchObject({ status: "refused" });
      expect((await e.items(ATLAS)).filter((i) => i.room === "rm_atlas001")).toHaveLength(0);
    });

    it("is no action: nothing in the worker reads across or brings across", () => {
      expect(Object.keys(worker).filter((k) => /bring|customs|across|peek/i.test(k))).toEqual([]);
    });

    it("the next run in Atlas reads the edited note and never the words the person took out", async () => {
      const p: FakePlatform = new FakePlatform({
        actions: [{ ...action("agent.memory.recall.v1", "none", "agent"), appId: "dev.mini.agent" }],
        script: [[text("250 seats"), done()]],
        invoke: async (_a, input) => ({ status: "ok", output: await recall(new MemoryEngine({ kv: p.store, now: () => 1000 }), input as never, { who: { author: "agent", runId: "r" }, ctx: ATLAS }) }),
      });
      const { e, birchId } = await seed(p.store);
      await e.bringAcross(birchId, ATLAS, person, { text: EDITED });
      const r = await runTurn(p, { text: "How many seats was Birch quoted for?", options: opts(inAtlas) });
      expect(sent(p)).toContain(EDITED);
      expect(sent(p)).not.toContain("9% off");
      expect(sent(p)).not.toContain("Dana");
      expect(sent(p).toLowerCase()).not.toContain("birch holdings");
      // Its own Room answers it now: no stop at the border.
      expect(r.run.steps.some((s) => s.customs)).toBe(false);
    });
  });

  function makeController() {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  }

  const stopStep = (itemId: string): Step => ({ id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: "rm_birch001", roomName: "Client Birch", itemId } });
  const atlasRun = (itemId: string, over: object = {}) => ({ id: "run_1", conversationId: "c1", steps: [stopStep(itemId)], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" }, ...over }) as unknown as Run;

  describe("the customs note (controller)", () => {
    it("opens with the note for the person, copies nothing until the press, and brings across exactly the edit", async () => {
      const c = makeController();
      const ws = { workspace: "w" };
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE, detail: "Sent by Dana on 3 March" }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      expect(await c.openBring("run_1", "step_1")).toBe(true);
      expect(c.state.customsBring).toEqual({ runId: "run_1", stepId: "step_1", roomName: "Client Birch", hereName: "Client Atlas", text: BIRCH_NOTE, detail: "Sent by Dana on 3 March", state: "editing" });
      expect((await c.memory.items({ ...ws, ...ATLAS })).filter((i) => i.room === "rm_atlas001")).toHaveLength(0);
      c.editBring({ text: EDITED, detail: "" });
      const r = await c.bringNote();
      expect(r?.status).toBe("saved");
      expect(c.state.customsBring).toBeUndefined();
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Your edited note is now in Client Atlas." });
      const here = (await c.memory.items({ ...ws, ...ATLAS })).filter((i) => i.room === "rm_atlas001");
      expect(here.map((i) => [i.text, i.detail])).toEqual([[EDITED, undefined]]);
    });

    it("Cancel moves nothing; a results stop, a run with no Room or a step with no stop opens no note", async () => {
      const c = makeController();
      const ws = { workspace: "w" };
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      await c.openBring("run_1", "step_1");
      c.closeBring();
      expect(c.state.customsBring).toBeUndefined();
      expect((await c.memory.items({ ...ws, ...ATLAS })).filter((i) => i.room === "rm_atlas001")).toHaveLength(0);
      expect(await c.openBring("run_1", "step_x")).toBe(false);
      c.set({ runs: { ...c.state.runs, run_2: atlasRun(birchId, { id: "run_2", context: { workspace: "w" } }) } });
      expect(await c.openBring("run_2", "step_1")).toBe(false);
      const results: Step = { ...stopStep("c1"), customs: { room: "rm_birch001", roomName: "Client Birch", itemId: "c1", kind: "results", count: 2 } };
      c.set({ runs: { ...c.state.runs, run_3: atlasRun(birchId, { id: "run_3", steps: [results] }) } });
      expect(await c.openBring("run_3", "step_1")).toBe(false);
      expect(c.state.customsBring).toBeUndefined();
    });

    it("an emptied note is refused and stays open for the person", async () => {
      const c = makeController();
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { workspace: "w", ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      await c.openBring("run_1", "step_1");
      c.editBring({ text: "  " });
      expect((await c.bringNote())?.status).toBe("refused");
      expect(c.state.customsBring).toMatchObject({ state: "editing", text: "  " });
      expect(c.state.customs?.step_1).toEqual({ state: "failed", text: "Write what should cross first." });
    });
  });

  describe("the customs note (UI)", () => {
    let root: HTMLElement;
    beforeEach(() => {
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => {
      render(null, root);
      root.remove();
    });

    const fakeCtl = (bring?: object) => ({
      state: { runs: { run_1: { id: "run_1", steps: [stopStep("m_b")] } }, customs: {}, ...(bring ? { customsBring: bring } : {}) },
      bringAcross: vi.fn(), openBring: vi.fn(async () => true), editBring: vi.fn(), bringNote: vi.fn(async () => ({ status: "saved" })), closeBring: vi.fn(), openCrossing: vi.fn(),
    });
    const open = { runId: "run_1", stepId: "step_1", roomName: "Client Birch", hereName: "Client Atlas", text: BIRCH_NOTE, detail: "Sent by Dana", state: "editing" };

    it("shows the note to read and edit, focused, with the press naming this room", async () => {
      const c = fakeCtl(open);
      await act(() => render(<StepRow step={stopStep("m_b")} c={c as never} />, root));
      const note = must(root.querySelector(".customs-note"), "customs note");
      expect(note.getAttribute("aria-label")).toBe("Note from Client Birch");
      const [ta, detail] = [...note.querySelectorAll("textarea")];
      expect(must(ta, "note textarea").value).toBe(BIRCH_NOTE);
      expect(must(detail, "detail textarea").value).toBe("Sent by Dana");
      expect(document.activeElement).toBe(ta);
      expect(note.textContent).toContain("Only you see it here, not the agent.");
      // The chip's own Bring press is gone while the note is open.
      expect([...root.querySelectorAll(".step-customs button")].map((b) => b.textContent)).toEqual(["Ask in Client Birch instead", "Bring this into Client Atlas", "Cancel"]);
      await act(() => {
        must(ta, "note textarea").value = EDITED;
        must(ta, "note textarea").dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(c.editBring).toHaveBeenCalledWith({ text: EDITED });
      await act(() => ([...note.querySelectorAll("button")].find((b) => b.textContent === "Bring this into Client Atlas") as HTMLButtonElement).click());
      expect(c.bringNote).toHaveBeenCalledTimes(1);
      expect(c.bringAcross).not.toHaveBeenCalled();
    });

    it("Ctrl+Enter brings it, Escape cancels, and an empty note cannot be pressed", async () => {
      const c = fakeCtl(open);
      await act(() => render(<StepRow step={stopStep("m_b")} c={c as never} />, root));
      const ta = must(root.querySelector(".customs-note textarea"), "note textarea");
      await act(() => void ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })));
      expect(c.bringNote).toHaveBeenCalledTimes(1);
      await act(() => void ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect(c.closeBring).toHaveBeenCalledTimes(1);
      render(null, root);
      const empty = fakeCtl({ ...open, text: " ", detail: undefined });
      await act(() => render(<StepRow step={stopStep("m_b")} c={empty as never} />, root));
      const btn = [...root.querySelectorAll(".customs-note button")].find((b) => b.textContent === "Bring this into Client Atlas") as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(root.querySelectorAll(".customs-note textarea")).toHaveLength(1);
      await act(() => void must(root.querySelector(".customs-note textarea"), "note textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })));
      expect(empty.bringNote).not.toHaveBeenCalled();
    });
  });
});

describe("Customs · bring-scope.ui", () => {
  it("does not send or edit a replacement room note from controls showing the old note", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const original: BringDraft = { runId: "first", stepId: "first-step", state: "editing", text: "First room draft" };
    const replacement: BringDraft = { runId: "second", stepId: "second-step", state: "editing", text: "Replacement room draft" };
    const c = {
      state: { customsBring: original },
      bringNote: vi.fn(async () => undefined),
      editBring: vi.fn(),
      closeBring: vi.fn(),
    };
    const draw = () => act(() => { render(<CustomsBring c={c as unknown as Controller} />, root); });
    const press = () => {
      const button = root.querySelector("button");
      if (!button) throw new Error("Missing transfer button");
      button.click();
    };
    try {
      await draw();
      c.state.customsBring = replacement;
      await act(() => {
        const input = root.querySelector("textarea");
        if (!input) throw new Error("Missing transfer input");
        input.value = "Old input";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        press();
      });
      expect(c.bringNote).not.toHaveBeenCalled();
      expect(c.editBring).not.toHaveBeenCalled();
      await draw();
      await act(() => press());
      expect(c.bringNote).toHaveBeenCalledTimes(1);
    } finally {
      await act(() => { render(null, root); });
      root.remove();
    }
  });
});

describe("Customs · carrying-live", () => {
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const CEDAR = { id: "rm_cedar001", name: "Client Cedar" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inHall = { context: { room: HALLWAY } };
  const NONE = { notes: 0, results: 0, replies: 0, messages: 0 };
  const SECRET = "Atlas portal: 400 seats at 12% off";

  const atlas = (over: Partial<Carrying> = {}): Carrying => ({ room: ATLAS.id, roomName: ATLAS.name, here: { ...NONE, notes: 2, messages: 1 }, shared: { ...NONE, notes: 1 }, brought: [], ...over });
  const stopNote = (room: { id: string; name?: string }) => ({ room: room.id, ...(room.name ? { roomName: room.name } : {}), itemId: "n9" });

  describe("carriedRead (pure)", () => {
    it("counts only tool results, returns a new record and leaves the old one as it was", () => {
      const c = atlas();
      const next = carriedRead(c, [{ type: "tool_result" }, { type: "text" }, { type: "tool_result" }, { type: "image" }]);
      expect(next.read).toEqual({ ...NONE, results: 2 });
      expect(c.read).toBeUndefined();
      expect(next.here).toEqual(c.here);
      expect(carriedRead(next, [{ type: "tool_result" }]).read?.results).toBe(3);
      // Nothing to count: the same record back.
      expect(carriedRead(c, [{ type: "text" }])).toBe(c);
      expect(carriedRead(c, [])).toBe(c);
    });

    it("stops at a bound, and a stored record is cleaned on the way back", () => {
      const big = carriedRead(atlas({ read: { ...NONE, results: MAX_CARRIED_READ } }), [{ type: "tool_result" }]);
      expect(big.read?.results).toBe(MAX_CARRIED_READ);
      expect(cleanCarrying({ ...atlas(), read: { results: 3, notes: -1, replies: "x" } })?.read).toEqual({ ...NONE, results: 3 });
      expect(cleanCarrying({ ...atlas(), read: { results: 0 } })?.read).toBeUndefined();
      expect(cleanCarrying({ ...atlas(), read: "lots" })?.read).toBeUndefined();
    });
  });

  describe("the words", () => {
    it("the panel says what the run read as it worked, where it is kept", () => {
      const { lines } = carryingLines(atlas({ read: { ...NONE, results: 3 } }));
      expect(lines.find((l) => l.kind === "read")?.text).toBe("Read as it worked: 3 tool results, kept in Client Atlas.");
      const hall = carryingLines({ room: HALLWAY, here: NONE, shared: NONE, brought: [], read: { ...NONE, results: 1 } });
      expect(hall.lines.map((l) => l.text)).toEqual(["Read as it worked: 1 tool result, kept in no room."]);
    });

    it("the composer's notice speaks in plain words, with no counts list, and says what stayed out", () => {
      const c = atlas({ read: { ...NONE, results: 3 } });
      expect(carryingNotice(c)).toBe("This run is using only Client Atlas and things not in any room.");
      expect(carryingNotice(c, [], true)).toBe("This run used only Client Atlas and things not in any room.");
      expect(carryingNotice(c, [stopNote(BIRCH)], true)).toBe("Kept out: 1 note from Client Birch. The agent did not see it. This run used only Client Atlas and things not in any room.");
      expect(carryingNotice(c, [stopNote(BIRCH), stopNote(CEDAR)], true)).toBe("Kept out: things from 2 other rooms. The agent did not see them. This run used only Client Atlas and things not in any room.");
      const brought = atlas({ brought: [{ room: BIRCH.id, roomName: BIRCH.name, ...NONE, results: 2 }] });
      expect(carryingNotice(brought, [], true)).toBe("This run used only Client Atlas, things not in any room and what you brought in from Client Birch.");
      const crossed = atlas({ crossed: { from: "Client Birch", chars: 51, fresh: false } });
      expect(carryingNotice(crossed, [], true)).toBe("This run used only Client Atlas and things not in any room. This chat started with only your note from Client Birch.");
      expect(carryingNotice(atlas({ crossed: { from: "Client Birch", chars: 0, fresh: true } }), [], true)).toContain("This chat started fresh from Client Birch. Nothing came across.");
    });

    it("the notice never uses the panel's codenames or the counts the run page keeps", () => {
      const loud = atlas({ read: { ...NONE, results: 19 }, brought: [{ room: BIRCH.id, roomName: BIRCH.name, ...NONE, results: 2 }], crossed: { chars: 9, fresh: false } });
      for (const text of [carryingNotice(loud, [stopNote(BIRCH)], true), carryingNotice(loud, [stopNote(BIRCH)])]) {
        expect(text).not.toMatch(/hallway|belongs to no room|carried|carrying|\d+ tool results?/i);
      }
    });

    it("says nothing for a run in no room with nothing kept out, crossed or brought in", () => {
      const hall: Carrying = { room: HALLWAY, here: NONE, shared: { ...NONE, notes: 6, results: 19, replies: 5, messages: 2 }, brought: [] };
      expect(carryingMatters(hall, [])).toBe(false);
      expect(carryingNotice(hall, [], true)).toBeNull();
      expect(carryingNotice({ ...hall, read: { ...NONE, results: 4 } }, [])).toBeNull();
    });

    it("matters for a real room, anything kept out, a crossing, or something brought in", () => {
      const hall: Carrying = { room: HALLWAY, here: NONE, shared: NONE, brought: [] };
      expect(carryingMatters(atlas(), [])).toBe(true);
      expect(carryingMatters(hall, [stopNote(BIRCH)])).toBe(true);
      expect(carryingMatters({ ...hall, crossed: { from: "Client Atlas", chars: 5, fresh: false } }, [])).toBe(true);
      expect(carryingMatters({ ...hall, brought: [{ room: BIRCH.id, roomName: BIRCH.name, ...NONE, notes: 1 }] }, [])).toBe(true);
      expect(carryingNotice(hall, [stopNote(BIRCH)], true)).toBe("Kept out: 1 note from Client Birch. The agent did not see it.");
      expect(carryingNotice({ ...hall, crossed: { chars: 5, fresh: false } }, [], true)).toBe("This chat started with only your note.");
      expect(carryingNotice({ ...hall, brought: [{ room: BIRCH.id, roomName: BIRCH.name, ...NONE, notes: 1 }] }, [], true)).toBe("This run used only things not in any room and what you brought in from Client Birch.");
    });
  });

  describe("a run counts what its tools return", () => {
    const platform = () => new FakePlatform({ actions: [action("web.fetch.v1", "none", "web")], script: [], invoke: async () => ({ status: "ok", output: { text: SECRET } }) });

    it("in a Room: each result is counted as read, kept there, and none of it is in the record", async () => {
      const p = platform();
      p.script = [[tool("t1", "web__fetch__v1", { url: "https://atlas.example" }), done("tool_use")], [tool("t2", "web__fetch__v1", { url: "https://atlas.example/2" }), done("tool_use")], [text("Read both."), done()]];
      const r = await runTurn(p, { text: "Check the Atlas portal", options: opts(inAtlas) });
      expect(r.run.carrying?.read).toEqual({ ...NONE, results: 2 });
      const s = JSON.stringify(r.run.carrying);
      for (const w of ["400", "12%", "atlas.example"]) expect(s).not.toContain(w);
      expect(carryingLines(r.run.carrying as NonNullable<typeof r.run.carrying>).lines.some((l) => l.text === "Read as it worked: 2 tool results, kept in Client Atlas.")).toBe(true);
      // The record grew while the run worked: a run event before the end already counted the first result.
      const seen = p.events.flatMap((e) => (e && typeof e === "object" && (e as { type?: string }).type === "run" ? [(e as { run: Run }).run] : []));
      expect(seen.some((x) => x.status === "running" && x.carrying?.read?.results === 1)).toBe(true);
    });

    it("in the hallway: counted as kept in no room", async () => {
      const p = platform();
      p.script = [[tool("t1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")], [text("ok"), done()]];
      const r = await runTurn(p, { text: "Look", options: opts(inHall) });
      expect(r.run.carrying?.room).toBe(HALLWAY);
      expect(r.run.carrying?.read?.results).toBe(1);
      expect(r.run.carrying?.here).toEqual(NONE);
    });

    it("with no Room (the lab off): nothing is recorded", async () => {
      const p = platform();
      p.script = [[tool("t1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")], [text("ok"), done()]];
      const r = await runTurn(p, { text: "Look", options: opts() });
      expect(r.run.carrying).toBeUndefined();
    });
  });

  describe("the line beside the composer", () => {
    let el: HTMLElement | undefined;
    afterEach(() => { if (el) { render(null, el); el.remove(); el = undefined; } });
    const host = () => { el = document.createElement("div"); document.body.append(el); return el; };

    it("shows the notice with one Details press that opens the run page, and nothing without a Room", () => {
      const at = host();
      const opened = vi.fn();
      const steps = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: stopNote(BIRCH) }] as unknown as Step[];
      render(<CustomsCarryingLine run={{ carrying: atlas({ read: { ...NONE, results: 1 } }), steps, status: "running" }} onOpen={opened} />, at);
      expect(at.textContent).toContain("Kept out: 1 note from Client Birch. The agent did not see it. This run is using only Client Atlas and things not in any room.");
      expect(at.textContent).not.toContain("tool result");
      const buttons = at.querySelectorAll("button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0]?.textContent).toBe("Details");
      expect(buttons[0]?.getAttribute("aria-label")).toBe("Details of what this run used");
      buttons[0]?.click();
      expect(opened).toHaveBeenCalledTimes(1);
      render(<CustomsCarryingLine run={{ carrying: atlas(), steps: [], status: "done" }} />, at);
      expect(at.textContent).toContain("This run used only Client Atlas and things not in any room.");
      expect(at.querySelectorAll("button")).toHaveLength(0);
      render(<CustomsCarryingLine run={{ steps: [], status: "done" }} />, at);
      expect(at.textContent).toBe("");
    });

    it("renders nothing for a run in no room with nothing kept out, but the run page's panel still says it", () => {
      const at = host();
      const hall: Carrying = { room: HALLWAY, here: NONE, shared: { ...NONE, notes: 6, results: 19, replies: 5, messages: 2 }, brought: [] };
      render(<CustomsCarryingLine run={{ carrying: hall, steps: [], status: "done" }} onOpen={() => {}} />, at);
      expect(at.textContent).toBe("");
      expect(at.querySelector("[data-customs-carrying]")).toBeNull();
      expect(carryingLines(hall).lines.map((l) => l.text)).toEqual(["In no room: 6 notes, 19 tool results, 5 replies and 2 of your messages."]);
      const kept = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: stopNote(BIRCH) }] as unknown as Step[];
      render(<CustomsCarryingLine run={{ carrying: hall, steps: kept, status: "done" }} onOpen={() => {}} />, at);
      expect(at.textContent).toContain("Kept out: 1 note from Client Birch. The agent did not see it.");
    });

    it("sits in the chat while the shell tells the window a Room, and is gone when the lab is off", async () => {
      const kv = new Map<string, unknown>();
      let onRoom: ((r: unknown) => void) | undefined;
      const mini = {
        context: { workspace: "w" }, settings: {}, room: { id: ATLAS.id, name: ATLAS.name },
        on: (t: string, cb: (r: unknown) => void) => { if (t === "room") onRoom = cb; return () => {}; },
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
        capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
        cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
          if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
          if (JSON.stringify(kv.get(a.key)) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
          if (a.replacement.present) kv.set(a.key, structuredClone(a.replacement.value)); else kv.delete(a.key);
          return { swapped: true };
        },
        actions: { list: async () => [] }, activity: { list: async () => [] }, ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      const at = host();
      const line = () => at.querySelector("[data-customs-carrying]");
      try {
        await c.load();
        await act(async () => { render(<Chat c={c} />, at); });
        await act(async () => { await c.send("How many seats does Atlas have?"); });
        await vi.waitFor(() => expect(line()?.textContent).toContain("only Client Atlas and things not in any room"), { timeout: 5000 });
        expect(line()?.textContent).not.toContain("400");
        await act(async () => { onRoom?.(null); });
        await vi.waitFor(() => expect(line()).toBeNull());
      } finally {
        c.dispose();
      }
    }, 20_000);
  });
});

describe("Customs · carrying", () => {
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
});

describe("Customs · crossing-scope.ui", () => {
  it("cannot copy a different room's replacement note from a stale crossing form", async () => {
    const root = document.createElement("div");
    const draft = (room: string) => ({ runId: "r1", stepId: "same-step", room, roomName: room, text: "Fixture question", state: "editing" });
    const c = {
      state: { customsCrossing: draft("first") },
      canAskAcross: () => true,
      copyCrossing: vi.fn(async () => true),
      closeCrossing: vi.fn(),
    };
    const show = () => act(() => { render(<CustomsNote c={c as unknown as Controller} />, root); });
    const click = (text: string) => {
      const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
      if (!button) throw new Error(`Missing ${text} button`);
      button.click();
    };
    try {
      await show();
      c.state.customsCrossing = draft("replacement");
      await act(() => { click("Copy"); click("Cancel"); });
      expect(c.copyCrossing).not.toHaveBeenCalled();
      expect(c.closeCrossing).not.toHaveBeenCalled();
      await show();
      await act(() => { click("Copy"); });
      expect(c.copyCrossing).toHaveBeenCalledTimes(1);
    } finally {
      render(null, root);
    }
  });
});

describe("Customs · files", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "Atlas pricing: 400 seats at 12% off, renewal 1 June";
  const PATH = "briefs/atlas-pricing.md";
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
  const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });

  /** A small workspace: Files' list, search, read, write and rename, and the Editor's read and write, on an in-memory map. */
  function filesPlatform() {
    const files = new Map<string, string>([["briefs/birch-brief.md", "Shared: Birch brief, last quote 9% off"]]);
    let cp = 0;
    const p = new FakePlatform({
      actions: [
        action("files.list.v1"), action("files.search.v1"), action("files.read.v1"), action("files.write.v1", "local"), action("files.rename.v1", "local"),
        action("editor.read.v1"), action("editor.write.v1", "local"),
      ],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { path?: string; content?: string; name?: string; query?: string };
        const path = i.path ?? "";
        if (a === "files.write.v1" || a === "editor.write.v1") {
          files.set(path, i.content ?? "");
          return { status: "ok", output: { path: i.path, bytes: (i.content ?? "").length, ...(a === "files.write.v1" ? { checkpointId: `cp_${++cp}` } : {}) } };
        }
        if (a === "files.list.v1") return { status: "ok", output: { path: "briefs", entries: [...files.keys()].map((k) => ({ path: k, name: k.split("/").pop(), kind: "file", size: 1 })) } };
        if (a === "files.search.v1") {
          const q = (i.query ?? "").toLowerCase();
          return { status: "ok", output: { results: [...files].filter(([, t]) => t.toLowerCase().includes(q)).map(([k, t]) => ({ path: k, kind: "file", size: 1, snippet: t, match: "text" })), bytesScanned: 10, truncated: false } };
        }
        if (a === "files.read.v1" || a === "editor.read.v1") {
          const t = files.get(path) ?? "";
          return { status: "ok", output: { path: i.path, content: t, size: t.length } };
        }
        if (a === "files.rename.v1") {
          const to = `${path.split("/").slice(0, -1).join("/")}/${i.name}`;
          files.set(to, files.get(path) ?? "");
          files.delete(path);
          return { status: "ok", output: { path: to, from: i.path } };
        }
        return { status: "ok", output: {} };
      },
    });
    return { p, files };
  }

  /** A run in Atlas writes Atlas's price into a workspace file. */
  async function writeInAtlas(p: FakePlatform) {
    p.script.push([tool("t1", "files__write__v1", { path: PATH, content: ATLAS_PRICE }), done("tool_use")], [text("Saved it."), done()]);
    return await runTurn(p, { text: "Write the Atlas pricing brief", options: opts(inAtlas) });
  }

  describe("walls on workspace files (pure)", () => {
    const rooms = roomsByFile([{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, checkpoints: ["cp_9"], at: 1 }]);

    it("covers only Files' and the Editor's own actions", () => {
      expect(isFilesAction({ id: "files.read.v1", appId: FILES_APP })).toBe(true);
      expect(isFilesAction({ id: "editor.write.v1", appId: EDITOR_APP })).toBe(true);
      expect(isFilesAction({ id: "files.read.v1", appId: "dev.mini.other" })).toBe(false);
      expect(isFilesAction({ id: "notes.search.v1", appId: FILES_APP })).toBe(false);
    });

    it("reads a path the way the apps do, and matches it without regard to case", () => {
      expect(cleanFilePath("./briefs//Atlas.md")).toBe("briefs/Atlas.md");
      expect(cleanFilePath("$" + "{workspace}/briefs/a.md")).toBe("briefs/a.md");
      expect(cleanFilePath("briefs/x/../a.md")).toBe("briefs/a.md");
      expect(cleanFilePath("../a.md")).toBeUndefined();
      expect(cleanFilePath("")).toBeUndefined();
      expect(filesCallStop(rooms, "files.read.v1", { path: "Briefs/ATLAS-pricing.md" }, here(BIRCH))).toMatchObject({ room: ATLAS.id, kind: "files" });
      expect(filesCallStop(rooms, "editor.read.v1", { path: "/Users/me/ws/briefs/atlas-pricing.md" }, here(BIRCH))).toMatchObject({ room: ATLAS.id });
    });

    it("stops a call that names a file written in another Room, and nothing else", () => {
      const stop = filesCallStop(rooms, "files.write.v1", { path: PATH, content: "x" }, here(BIRCH));
      expect(stop).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: fileItemId(PATH), kind: "files", count: 1 });
      expect(JSON.stringify(stop)).not.toContain("atlas-pricing");
      expect(filesCallStop(rooms, "editor.write.v1", { path: PATH, content: "x" }, here(HALLWAY_ROOM))).toMatchObject({ room: ATLAS.id });
      // A folder holding it cannot be renamed, and a checkpoint its write made cannot be diffed or restored.
      expect(filesCallStop(rooms, "files.rename.v1", { path: "briefs", name: "old" }, here(BIRCH))).toMatchObject({ room: ATLAS.id });
      expect(filesCallStop(rooms, "files.checkpoint.restore.v1", { id: "cp_9" }, here(BIRCH))).toMatchObject({ room: ATLAS.id });
      expect(filesCallStop(rooms, "files.checkpoint.restore.v1", { id: "cp_1", review: { path: PATH } }, here(BIRCH))).toMatchObject({ room: ATLAS.id });
      // Its own Room, a shared file, a list of the folder, another workspace, or no Room at all: no stop.
      expect(filesCallStop(rooms, "files.read.v1", { path: PATH }, here(ATLAS))).toBeUndefined();
      expect(filesCallStop(rooms, "files.read.v1", { path: "briefs/birch-brief.md" }, here(BIRCH))).toBeUndefined();
      expect(filesCallStop(rooms, "files.list.v1", { path: "briefs" }, here(BIRCH))).toBeUndefined();
      expect(filesCallStop(rooms, "files.checkpoint.diff.v1", { id: "cp_1" }, here(BIRCH))).toBeUndefined();
      expect(filesCallStop(roomsByFile([{ path: PATH, room: ATLAS.id, workspace: "ws_a", at: 1 }]), "files.read.v1", { path: PATH }, here(BIRCH, "ws_b"))).toBeUndefined();
      expect(filesCallStop(rooms, "files.read.v1", { path: PATH }, undefined)).toBeUndefined();
      // A record that cannot be read stops every call that names a path, naming no Room.
      expect(filesCallStop(undefined, "files.read.v1", { path: "a.md" }, here(BIRCH))).toMatchObject({ room: UNKNOWN_FILES_ROOM });
      expect(filesCallStop(undefined, "files.list.v1", {}, here(BIRCH))).toBeUndefined();
    });

    it("takes files from another Room out of lists, search snippets, widgets and bookmarks, counting them per Room", () => {
      const list = { path: "briefs", entries: [{ path: PATH, name: "atlas-pricing.md" }, { path: "briefs/birch-brief.md", name: "birch-brief.md" }] };
      const w = wallFilesOutput(rooms, list, here(BIRCH));
      expect(JSON.stringify(w.output)).not.toContain("atlas");
      expect(JSON.stringify(w.output)).toContain("birch-brief");
      expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: fileItemId(PATH), kind: "files", count: 1 }]);
      const search = { results: [{ path: PATH, snippet: ATLAS_PRICE }], truncated: false };
      expect(JSON.stringify(wallFilesOutput(rooms, search, here(HALLWAY_ROOM)).output)).not.toContain("12%");
      const widget = { kind: "list", items: [{ id: PATH, title: "atlas-pricing.md", open: { app: FILES_APP, params: { path: PATH } } }] };
      expect(wallFilesOutput(rooms, widget, here(BIRCH)).output).toEqual({ kind: "list", items: [] });
      expect(wallFilesOutput(rooms, { bookmarks: [PATH, "notes.md"] }, here(BIRCH)).output).toEqual({ bookmarks: ["notes.md"] });
      // A checkpoint's diff names the file in a field: the whole result is held back, diff and all.
      expect(wallFilesOutput(rooms, { checkpoint: { id: "cp_1", path: PATH }, diff: "+12% off" }, here(BIRCH)).output).toEqual({ customs: "This file is kept in another room." });
      expect(wallFilesOutput(rooms, { path: PATH, content: ATLAS_PRICE }, here(BIRCH)).output).toEqual({ customs: "This file is kept in another room." });
      // In its own Room, or with no Room, the output is untouched.
      expect(wallFilesOutput(rooms, list, here(ATLAS))).toEqual({ output: list, stops: [] });
      expect(wallFilesOutput(rooms, list, undefined)).toEqual({ output: list, stops: [] });
      // A record that cannot be read holds back every item that names a path.
      const unread = wallFilesOutput(undefined, list, here(BIRCH));
      expect(unread.output).toEqual({ customs: "This file is kept in another room." });
      expect(unread.stops).toEqual([expect.objectContaining({ room: UNKNOWN_FILES_ROOM, kind: "files" })]);
      expect(wallFilesOutput(undefined, { entries: list.entries }, here(BIRCH)).output).toEqual({ entries: [] });
    });

    it("records a write in a Room, never in the hallway or with no Room, and moves the record with a rename", async () => {
      const kv = new MemoryKv();
      expect(await recordFileWrite(kv, "files.write.v1", { path: "a.md", content: "x" }, { path: "a.md", checkpointId: "cp_1" }, here(ATLAS, "ws"), 5)).toBe("a.md");
      expect(await recordFileWrite(kv, "editor.write.v1", { path: "dir/b.md", content: "x" }, { path: "dir/b.md" }, here(BIRCH), 6)).toBe("dir/b.md");
      expect(await recordFileWrite(kv, "files.write.v1", { path: "c.md", content: "x" }, { path: "c.md" }, here(HALLWAY_ROOM), 7)).toBeUndefined();
      expect(await recordFileWrite(kv, "files.write.v1", { path: "d.md", content: "x" }, { path: "d.md" }, undefined, 8)).toBeUndefined();
      expect(await recordFileWrite(kv, "files.read.v1", { path: "e.md" }, { path: "e.md" }, here(ATLAS), 9)).toBeUndefined();
      // A rename in the hallway keeps Birch's wall on the folder's file under its new name.
      expect(await recordFileWrite(kv, "files.rename.v1", { path: "dir", name: "old" }, { path: "old", from: "dir" }, here(HALLWAY_ROOM), 10)).toBe("old");
      const map = await readFilesRooms(kv);
      expect([...(map?.keys() ?? [])].sort()).toEqual(["a.md", "old/b.md"]);
      expect(map?.get("a.md")).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name, workspace: "ws", checkpoints: ["cp_1"] });
      expect(map?.get("old/b.md")).toMatchObject({ room: BIRCH.id });
      expect(await readFilesRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
      expect(readFileRooms([{ path: "../x", room: ATLAS.id }, { path: "y", room: HALLWAY }, "junk"])).toEqual([]);
      expect(moveFileRooms([{ path: "a/b.md", room: ATLAS.id, at: 1 }], "a", "z", 2)).toEqual([{ path: "z/b.md", room: ATLAS.id, at: 2 }]);
    });

    it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
      const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: fileItemId(PATH), kind: "files" as const, count: 2 };
      expect(stopKey(stop)).toBe(`files:${ATLAS.id}`);
      expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
      expect(customsChipText(stop)).toBe("2 workspace files written in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText({ ...stop, count: 1 })).toBe("1 workspace file written in Client Atlas stays there. The agent did not see it.");
      expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, files: 2, notes: 0 })]);
      expect(carryingNotice({ room: BIRCH.id, roomName: BIRCH.name, here: { notes: 1, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] }, [stop]))
        .toBe("Kept out: 2 workspace files from Client Atlas. The agent did not see them. This run is using only Client Birch and things not in any room.");
      expect(filesCustomsNote(stop)).toContain("2 files written in another room (Client Atlas) were left out");
      expect(filesCustomsNote(stop, { refused: true })).toContain("so the call was not made");
    });
  });

  describe("walls on workspace files in a run", () => {
    it("records a file a run writes in Atlas, and keeps it out of a search in Birch", async () => {
      const { p, files } = filesPlatform();
      await writeInAtlas(p);
      expect(files.get(PATH)).toBe(ATLAS_PRICE);
      expect(roomsByFile(readFileRooms(await p.store.get(FILES_ROOMS_KEY))).get(PATH)).toMatchObject({ room: ATLAS.id, checkpoints: ["cp_1"] });

      const from = p.requests.length;
      p.script.push([tool("t2", "files__search__v1", { query: "off" }), done("tool_use")], [text("Found the Birch brief."), done()]);
      const r = await runTurn(p, { text: "Search the workspace for discounts", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).not.toContain("atlas-pricing");
      expect(out).toContain("9% off");
      expect(out).toContain("1 file written in another room (Client Atlas) was left out of this result.");
      const step = r.run.steps.find((s) => s.action === "files.search.v1");
      expect(step?.customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: fileItemId(PATH), kind: "files", count: 1 });
      expect(JSON.stringify(step?.output)).not.toContain("12%");
    });

    it("never sends a read, write or rename of Atlas's file from Birch or the hallway", async () => {
      const { p, files } = filesPlatform();
      await writeInAtlas(p);
      const before = p.invocations.length;
      p.script.push(
        [tool("t3", "editor__read__v1", { path: PATH }), tool("t4", "files__write__v1", { path: PATH, content: "Birch: 9% off" }), tool("t5", "files__rename__v1", { path: PATH, name: "x.md" }), done("tool_use")],
        [text("Could not."), done()],
      );
      const r = await runTurn(p, { text: "Overwrite the pricing brief", options: opts(inBirch) });
      expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
      expect(files.get(PATH)).toBe(ATLAS_PRICE);
      expect(r.run.steps.filter((s) => s.customs?.kind === "files")).toHaveLength(1); // one chip per Room per run
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border" && (s.action?.startsWith("files.") || s.action === "editor.read.v1"))).toHaveLength(3);
      expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This file was written in another room (Client Atlas) and stays there, so the call was not made.");

      p.script.push([tool("t6", "files__list__v1", { path: "briefs" }), done("tool_use")], [text("Listed."), done()]);
      const from = p.requests.length;
      await runTurn(p, { text: "List the briefs", options: opts(inHallway) });
      expect(sent(p, from)).not.toContain("atlas-pricing");
    });

    it("lets Atlas read its own file, changes nothing with no Room, and keeps a hallway write shared", async () => {
      const { p } = filesPlatform();
      await writeInAtlas(p);
      p.script.push([tool("t7", "files__read__v1", { path: PATH }), done("tool_use")], [text("Here."), done()]);
      let from = p.requests.length;
      const own = await runTurn(p, { text: "Read the brief", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("12%");
      expect(own.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t8", "files__read__v1", { path: PATH }), done("tool_use")], [text("Here."), done()]);
      from = p.requests.length;
      const off = await runTurn(p, { text: "Read the brief", options: opts() });
      expect(sent(p, from)).toContain("12%");
      expect(off.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t9", "editor__write__v1", { path: "shared.md", content: "A shared reminder" }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { text: "Save a reminder", options: opts(inHallway) });
      expect((await readFilesRooms(p.store))?.has("shared.md")).toBe(false);
    });
  });

  describe("the chip for workspace files", () => {
    function makeController() {
      const kv = new Map<string, unknown>();
      const askInRoom = vi.fn(async () => ({ ok: true }));
      const mini = {
        context: { workspace: "w" }, settings: {}, room: BIRCH,
        on: () => () => {},
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
        actions: { list: async () => [] },
        ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
        invoke: vi.fn(async () => ({ status: "ok", output: {} })),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      return { c, askInRoom };
    }
    const stop: Step = { id: "step_1", kind: "tool", action: "files.search.v1", title: "Search workspace files", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: fileItemId(PATH), kind: "files", count: 1 } } as Step;
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What did we quote Atlas?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

    it("says what stayed in the workspace, offers only asking in that Room, and refuses a bring", async () => {
      const { c, askInRoom } = makeController();
      c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      expect(root.textContent).toContain("1 workspace file written in Client Atlas stays there. The agent did not see it.");
      expect(root.querySelector('[aria-label="Workspace files kept in another room"]')).not.toBeNull();
      const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
      expect(labels).toContain("Ask in Client Atlas instead");
      expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
      expect(await c.openBring("run_1", "step_1")).toBe(false);
      expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
      expect(await c.openCrossing("run_1", "step_1")).toBe(true);
      expect(await c.crossOver()).toBe(true);
      expect(askInRoom).toHaveBeenCalledWith(ATLAS.id, expect.any(String));
      render(null, root);
      root.remove();
    });
  });
});

describe("Customs · hallway", () => {
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inHallway = { context: { room: HALLWAY } };
  const BIRCH_PRICE = "Birch was last quoted 9% off for 250 seats";
  const person: Who = { author: "person" };
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  describe("the hallway (pure)", () => {
    it("is what the shell's hallway marker means, never a Room that claims its id", () => {
      expect(roomFromShell({ id: "", name: "", hallway: true })).toEqual(HALLWAY_ROOM);
      expect(roomFromShell({ hallway: true })).toEqual(HALLWAY_ROOM);
      expect(roomFromShell({ id: "rm_atlas001", name: "Client Atlas" })).toEqual(ATLAS);
      // A Room with an id wins over a stray flag, and a Room that names the hallway's own id is no Room.
      expect(roomFromShell({ id: "rm_atlas001", name: "Client Atlas", hallway: true })).toEqual(ATLAS);
      for (const none of [null, undefined, "rm_atlas001", 0]) expect(roomFromShell(none)).toBeUndefined();
      // A payload it cannot read is the hallway (walled), never "no Room told" (which would read every Room's memory).
      for (const bad of [{}, { id: "" }, { hallway: "yes" }, { id: HALLWAY }, { id: HALLWAY, hallway: true }, { id: "bad id!" }, { id: 5 }, { id: "r".repeat(200) }]) expect(roomFromShell(bad)).toEqual(HALLWAY_ROOM);
      expect(isHallway(HALLWAY)).toBe(true);
      expect(isHallway("rm_atlas001")).toBe(false);
    });

    it("reads only the shared items, and writes shared ones", () => {
      const shared = { room: undefined };
      const a = { room: ATLAS.id };
      expect([inRoom(shared, HALLWAY), inRoom(a, HALLWAY)]).toEqual([true, false]);
      expect([sameRoom(shared, HALLWAY), sameRoom(a, HALLWAY)]).toEqual([true, false]);
      expect(roomTag({ room: HALLWAY })).toEqual({});
      expect(writeRoom(HALLWAY_ROOM)).toBeUndefined();
      expect(writeRoom(ATLAS)).toEqual(ATLAS);
      expect(tagMessage("hi", HALLWAY_ROOM)).toBe("hi");
      const blocks: ContentBlock[] = [{ type: "tool_result", toolUseId: "t1", content: "x" }, { type: "text", text: "y" }];
      expect(tagResults(blocks, HALLWAY_ROOM)).toEqual(blocks);
      expect(tagReply(blocks, HALLWAY_ROOM)).toEqual(blocks);
    });

    it("walls every Room's blocks from a run in the hallway, telling it to ask there, and lets nothing in", () => {
      const h: ModelMessage[] = [
        { role: "user", content: tagMessage(`Remember: ${BIRCH_PRICE}`, BIRCH) },
        { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Noted the 9% quote." }], BIRCH) },
        { role: "user", content: "A shared question" },
      ];
      const w = walledHistory(h, HALLWAY);
      const out = JSON.stringify(w.messages);
      expect(out).not.toContain("9%");
      expect(out).not.toContain("rm_birch001");
      expect(out).toContain("A shared question");
      expect(out).toContain(HALLWAY_ASK);
      expect(out).not.toContain("bring it here");
      expect(w.rooms).toEqual([{ room: BIRCH.id, roomName: BIRCH.name, count: 0, replies: 1, messages: 1 }]);
      expect(customsResultNote("Client Birch", true)).toContain("suggest the person ask in that room");
      expect(bringKeptAcross([h], BIRCH.id, HALLWAY_ROOM, 1)).toEqual({ results: 0, replies: 0 });
      expect(JSON.stringify(walledHistory(h, HALLWAY).messages)).not.toContain("9%");
    });

    it("tells the model the hallway's way, and the sidebar may show what a hallway run found", () => {
      expect(customsNote({ roomName: "Client Birch" }, true)).toBe("Something matching this is kept in another room (Client Birch). A run outside their rooms reads only what belongs to no room, so suggest the person ask in that room.");
      expect(customsNote({ roomName: "Client Birch" })).toContain("Ask the person to bring it here.");
      const run = (context: unknown) => ({ id: "r", conversationId: "c", steps: [], sources: [], context }) as unknown as Parameters<typeof runMayShare>[0];
      expect(runMayShare(run({ room: HALLWAY }))).toBe(true);
      expect(runMayShare(run({ room: ATLAS.id }))).toBe(false);
    });
  });

  describe("the engine in the hallway", () => {
    const BASE: MemoryContext = { workspace: "w1", chatId: "c1" };
    const HALL: MemoryContext = { ...BASE, room: HALLWAY };
    function make() {
      return new MemoryEngine({ kv: new MemoryKv(), config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_700_000_000_000 });
    }

    it("reads shared notes only, saves shared notes, and stops at the border for a Room's note", async () => {
      const e = make();
      await e.save({ text: "The staging server is called Orion" }, BASE, person);
      const b = await e.save({ text: BIRCH_PRICE }, { ...BASE, room: BIRCH.id, roomName: BIRCH.name }, person);
      expect((await e.items(HALL)).map((i) => i.text)).toEqual(["The staging server is called Orion"]);
      expect((await e.recall("Birch quoted seats", HALL)).map((h) => h.item.text)).not.toContain(BIRCH_PRICE);
      expect(JSON.stringify(await e.files(HALL))).not.toContain("9%");
      const saved = await e.save({ text: "Stand-up is at nine" }, HALL, { author: "agent", runId: "r1", chatId: "c1" });
      expect(saved.item && "room" in saved.item).toBe(false);
      // Atlas reads what the hallway wrote, since the hallway read nothing kept in a Room.
      expect((await e.items({ ...BASE, room: ATLAS.id })).map((i) => i.text)).toContain("Stand-up is at nine");
      expect(await e.across(HALL, { query: "Birch last quoted seats" })).toEqual({ room: BIRCH.id, roomName: BIRCH.name, itemId: must(b.item).id });
      expect(await e.across(HALL, { id: must(b.item).id })).toMatchObject({ room: BIRCH.id });
      // It cannot forget Birch's note from the hallway either.
      expect((await e.forget(BIRCH_PRICE, HALL)).removed).toEqual([]);
    });

    it("brings nothing into the hallway, even on the person's press", async () => {
      const e = make();
      const b = await e.save({ text: BIRCH_PRICE }, { ...BASE, room: BIRCH.id, roomName: BIRCH.name }, person);
      expect(await e.bringAcross(must(b.item).id, HALL, person)).toEqual({ status: "refused", code: "invalid", reason: HALLWAY_REFUSAL });
      expect(await e.peekAcross(must(b.item).id, HALL, person)).toEqual({ status: "refused", reason: HALLWAY_REFUSAL });
      expect((await e.items(BASE)).filter((i) => i.text === BIRCH_PRICE)).toHaveLength(1);
    });
  });

  describe("a chat carried from Birch through the hallway into Atlas", () => {
    it("does not let Birch's words out through the hallway, and Atlas still reads what the hallway said", async () => {
      const p = new FakePlatform({ script: [[text("Noted the 9% quote."), done()]] });
      const first = await runTurn(p, { text: `Remember: ${BIRCH_PRICE}`, options: opts(inBirch) });
      let from = p.requests.length;
      p.script.push([text("Hallway reply: I can only see what belongs to no room."), done()]);
      const hall = await runTurn(p, { text: "Summarise this chat", conversationId: first.conversation.id, options: opts(inHallway) });
      const seen = sent(p, from);
      expect(seen).not.toContain("9%");
      expect(seen).not.toContain("250 seats");
      expect(seen).not.toContain("rm_birch001");
      expect(seen).toContain("Summarise this chat");
      expect(seen).toContain(HALLWAY_ASK);
      const stops = hall.run.steps.filter((s) => s.customs?.kind === "results");
      expect(stops.map((s) => s.customs)).toEqual([{ kind: "results", room: BIRCH.id, roomName: BIRCH.name, itemId: first.conversation.id, count: 0, replies: 1, messages: 1 }]);
      // What the hallway added is shared: no Room tag on it.
      const stored = (await new AgentStore(p.store).getConversation(first.conversation.id))?.history ?? [];
      expect(JSON.stringify(stored.slice(2))).not.toContain("rm_");
      expect(JSON.stringify(stored.slice(2))).not.toContain(HALLWAY);
      from = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "And here?", conversationId: first.conversation.id, options: opts(inAtlas) });
      const atlas = sent(p, from);
      expect(atlas).not.toContain("9%");
      expect(atlas).toContain("Hallway reply");
      expect(atlas).toContain("Summarise this chat");
    });

    it("keeps a Room's notes out of a hallway run's prompt, and names the stop the hallway's way", async () => {
      const p = new FakePlatform({ script: [[text("ok"), done()]] });
      const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
      await e.save({ text: "The staging server is called Orion" }, {}, person);
      await e.save({ text: "Birch renews on 3 March" }, { room: BIRCH.id, roomName: BIRCH.name }, person);
      const r = await runTurn(p, { text: "When does Birch renew?", options: opts(inHallway) });
      const all = sent(p);
      expect(all).toContain("Orion");
      expect(all).not.toContain("3 March");
      expect(all).toContain("A run outside their rooms reads only what belongs to no room");
      expect(r.run.steps.some((s) => s.customs?.room === BIRCH.id && !s.customs.kind)).toBe(true);
    });
  });

  describe("the Agent's view in the hallway", () => {
    function makeController(room: unknown) {
      const kv = new Map<string, unknown>();
      const askInRoom = vi.fn(async () => ({ ok: true }));
      const mini = {
        context: { workspace: "w" }, settings: {}, room,
        on: () => () => {},
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
        actions: { list: async () => [] },
        ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
        invoke: vi.fn(async () => ({ status: "ok", output: {} })),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      return { c, askInRoom };
    }
    const stop: Step = { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: { query: "Birch quote" }, output: { text: "Customs" }, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
    const hallRun = { id: "run_1", conversationId: "c1", title: "t", prompt: "What did we quote Birch?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: HALLWAY } } as unknown as Run;

    it("puts the hallway on a run started outside every Room, and nothing with the lab off", () => {
      const hall = makeController({ id: "", name: "", hallway: true }).c as unknown as { runOptions(): { context: Record<string, unknown> }; sheetRoom(): unknown };
      expect(hall.runOptions().context).toMatchObject({ room: HALLWAY });
      // A note typed in the Memory sheet in the hallway is shared.
      expect(hall.sheetRoom()).toBeUndefined();
      const off = makeController(null).c as unknown as { runOptions(): { context: Record<string, unknown> } };
      expect(off.runOptions().context).not.toHaveProperty("room");
    });

    it("offers only asking in the Room that keeps it, and refuses a bring", async () => {
      const { c, askInRoom } = makeController({ id: "", name: "", hallway: true });
      c.set({ runs: { run_1: hallRun } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
      expect(labels).toContain("Ask in Client Birch instead");
      expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
      expect(root.textContent).toContain("A run outside your rooms reads only what belongs to no room.");
      expect(await c.openBring("run_1", "step_1")).toBe(false);
      expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused", reason: HALLWAY_REFUSAL });
      // Asking there still goes through Mini's own card, from the hallway too.
      expect(await c.openCrossing("run_1", "step_1")).toBe(true);
      expect(c.canAskAcross()).toBe(true);
      expect(await c.crossOver()).toBe(true);
      expect(askInRoom).toHaveBeenCalledWith(BIRCH.id, expect.any(String));
      render(null, root);
      root.remove();
    });
  });
});
