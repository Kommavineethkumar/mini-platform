// Consolidated Agent Customs test suite (companions, instructions, latest-tab, mcp, messagesx, reach).
import { previewContext } from "../src/core/context-preview";
import { SEALED_ROOM, companionEntryRoom } from "../src/core/customs-companions";
import { FILES_ROOMS_KEY, UNKNOWN_FILES_ROOM, roomsByFile } from "../src/core/customs-files";
import { instructionsCustomsNote, wallInstructions, walledInstruction, walledInstructions } from "../src/core/customs-instructions";
import { CUSTOMS_LAB_KEY } from "../src/core/customs-lab";
import { IdFinder, isMcpAction, isMcpWrite, mcpCallNames, mcpToolWords, mcpWrittenItems, wallMcpResult } from "../src/core/customs-mcp";
import { LATEST_TAB_ACTIONS, NO_LATEST_TAB_ACTIONS, PANES_BROWSER, PANES_KEY, UNKNOWN_PANES_ROOM, notePanes, readPaneRooms, scopedTabCheck, walledTabsFor } from "../src/core/customs-panes";
import { commandParts, contentReach, lineNames, programOf, reachedFileCustomsNote, reachedWalledFile, rootReaches, wallOutputLines } from "../src/core/customs-reach";
import { bringKeptAcross, customsMessageNote, keptRooms, movedTotal, movedWords, sendBack, tagMessage, tagResults, undoSendBack, walledHistory } from "../src/core/customs-results";
import { STORES_ROOMS_KEY, UNKNOWN_STORES_ROOM, isStoreWrite, readStoreRooms, recordStoreWrite, storesCallStop, wallStoresOutput } from "../src/core/customs-stores";
import { terminalCallStop } from "../src/core/customs-terminal";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, bringLabel, cleanStop, customsChipText, sendBackLabel } from "../src/core/memory";
import { AgentStore, MemoryKv } from "../src/core/store";
import { REPLIES_KEY, STREAM_SWEEP_EVENT, companionCreateInput } from "../src/core/stream/companions";
import { ROOMS_KEY } from "../src/core/stream/rooms";
import type { ActionInfo, ContentBlock, Conversation, ModelMessage, ProjectContextInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
describe("Customs · companions", () => {
  const AGENT = { kind: "app", appId: "dev.mini.agent" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const ATLAS_NOTE = "Atlas pricing: 400 seats at 12% off, renewal 1 June";
  const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];

  /** The fields of a cap call's arguments that the fake reads. */
  type CapArgs = {
    key: string;
    prefix?: string;
    value?: unknown;
    expected: { present: boolean; value?: unknown };
    replacement: { present: boolean; value?: unknown };
    system?: unknown;
    messages?: unknown;
    action?: string;
  };

  function fakeCtx(o: { notes?: () => unknown[]; roomsUnreadable?: () => boolean } = {}) {
    const kv = new Map<string, unknown>();
    const prompts: string[] = [];
    const ctx: Record<string, unknown> = {
      actor: { kind: "user" },
      context: { workspace: "local:ws_1" },
      settings: { defaultMode: "full", maxSteps: 25, memory: false, labsStream: true },
      log() {},
      async invoke() { throw new Error("use actions.invoke cap"); },
      async cap(cap: string, op: string, args: CapArgs = {} as CapArgs) {
        const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
        if (cap === "storage.kv" && o.roomsUnreadable?.() && args.key === ROOMS_KEY && op === "get") throw new Error("storage is down");
        if (cap === "storage.kv" && op === "compareExchange") {
          const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
          if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
          if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
          return { swapped: true };
        }
        if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key)) };
        if (cap === "storage.kv" && op === "set") return void (args.value === undefined ? kv.delete(args.key) : kv.set(args.key, copy(args.value)));
        if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
        if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        if (cap === "model" && op === "complete") {
          prompts.push(JSON.stringify([args.system, args.messages]));
          return say(`Worth a look\n\nAbout note ${prompts.length}.`);
        }
        if (cap === "model" && op === "models") return [];
        if (cap === "actions.invoke" && op === "list") return { actions: [{ id: "notes.list.v1", title: "List notes", sideEffect: "none" }, { id: "notes.search.v1", title: "Search notes", sideEffect: "none" }] };
        if (cap === "actions.invoke" && op === "invoke") {
          if (args.action === "notes.list.v1") return { status: "ok", output: { notes: o.notes?.() ?? [] }, invocation: "i" };
          return { status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" };
        }
        if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
        if (cap === "notify") return {};
        if (cap === "schedule") return op === "list" ? { schedules: [] } : {};
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
    return { ctx, kv, prompts };
  }

  const as = (ctx: Record<string, unknown>, actor: unknown) => ({ ...ctx, actor }) as never;
  const trigger = (ctx: Record<string, unknown>, input: Record<string, unknown>, actor: unknown = AGENT) => worker["agent.bot.trigger.v1"](input as never, as(ctx, actor));

  async function makeCompanion(f: ReturnType<typeof fakeCtx>): Promise<string> {
    const out = (await worker["agent.bot.create.v1"](companionCreateInput("Scout", "spots risks") as never, as(f.ctx, AGENT))) as { conversationId: string };
    return out.conversationId;
  }

  /** One note jotted in Client Atlas, then one in no Room, both after the companion was made. */
  function twoNotes(f: { kv: Map<string, unknown> }, lab: boolean) {
    const at = Date.now() + 60_000;
    if (lab) f.kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
    f.kv.set(ROOMS_KEY, [{ noteId: "n_atlas", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
    return () => [
      { id: "n_atlas", text: ATLAS_NOTE, createdAt: at, updatedAt: at },
      { id: "n_shared", text: "Lunch with the team on Thursday", createdAt: at + 1, updatedAt: at + 1 },
    ];
  }

  const runOf = (kv: Map<string, unknown>, noteId: string) => {
    const reply = (kv.get(REPLIES_KEY) as { noteId: string; runId: string }[]).find((r) => r.noteId === noteId);
    if (!reply) throw new Error(`no reply for ${noteId}`);
    return kv.get(`run:${reply.runId}`) as { context?: Record<string, unknown> };
  };

  describe("Stream companions and the wall", () => {
    it("with the lab off, answer every note from no Room, as before (and the companion's chat carries one note into the next)", async () => {
      let notes: () => unknown[] = () => [];
      const f = fakeCtx({ notes: () => notes() });
      await makeCompanion(f);
      notes = twoNotes(f, false);
      expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: true, replies: 2 });
      expect(runOf(f.kv, "n_atlas").context).not.toHaveProperty("room");
      // This is the door the wall closes: the second answer is read with the first note in the companion's history.
      expect(f.prompts[1]).toContain("12% off");
    });

    it("with the lab on, answer a note written in a Room from that Room, and the next note never reads it", async () => {
      let notes: () => unknown[] = () => [];
      const f = fakeCtx({ notes: () => notes() });
      const bot = await makeCompanion(f);
      notes = twoNotes(f, true);
      expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: true, replies: 2 });
      expect(runOf(f.kv, "n_atlas").context).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
      expect(runOf(f.kv, "n_shared").context).toMatchObject({ room: HALLWAY });
      // The Atlas note reached the run that answered it, and only that one.
      expect(f.prompts[0]).toContain("12% off");
      expect(f.prompts[1]).toContain("Lunch with the team");
      expect(f.prompts[1]).not.toContain("12% off");
      expect(f.prompts[1]).not.toContain("400 seats");
      expect(f.prompts[1]).not.toContain(ATLAS.id);
      // The companion's chat keeps the Atlas turns in Atlas, and the hallway's turns in no Room.
      const history = JSON.stringify((f.kv.get(`conv:${bot}`) as Conversation).history);
      expect(history).toContain(ATLAS.id);
    });

    it("keeps what a companion hands on to another bot in the note's Room", async () => {
      let notes: () => unknown[] = () => [];
      const f = fakeCtx({ notes: () => notes() });
      const scout = await makeCompanion(f);
      const desk = (await worker["agent.bot.create.v1"](companionCreateInput("Desk", "files things") as never, as(f.ctx, AGENT)) as { conversationId: string }).conversationId;
      // Desk is a plain bot (no Stream trigger); Scout hands every answer on to it.
      f.kv.set(`conv:${desk}`, { ...(f.kv.get(`conv:${desk}`) as Conversation), botTriggers: [] });
      f.kv.set(`conv:${scout}`, { ...(f.kv.get(`conv:${scout}`) as Conversation), botHandoffs: [{ id: "h1", targetBotId: desk, on: "always" }] });
      const all = twoNotes(f, true);
      notes = () => all().slice(0, 1);
      await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
      const deskRuns = [...f.kv.entries()].filter(([k, v]) => k.startsWith("run:") && (v as { conversationId?: string }).conversationId === desk).map(([, v]) => v as { context?: Record<string, unknown> });
      expect(deskRuns).toHaveLength(1);
      expect(deskRuns[0]?.context).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
      expect(JSON.stringify((f.kv.get(`conv:${desk}`) as Conversation).history)).toContain(ATLAS.id);
    });

    it("keeps a firing another app asks for in the hallway, whatever note its payload names", async () => {
      const f = fakeCtx();
      const bot = await makeCompanion(f);
      twoNotes(f, true);
      const c = f.kv.get(`conv:${bot}`) as Conversation;
      const triggerId = c.botTriggers?.[0]?.id;
      if (!triggerId) throw new Error("the companion has no trigger");
      const out = await trigger(f.ctx, { conversationId: bot, triggerId, event: "stream.entry", payload: { noteId: "n_atlas", text: "What else is in this room?", createdAt: 5 } }, { kind: "app", appId: "dev.mini.board" });
      if (out.runId) expect((f.kv.get(`run:${out.runId}`) as { context?: Record<string, unknown> }).context).not.toMatchObject({ room: ATLAS.id });
      else expect(out.fired).toBe(false);
      expect(f.prompts.join("\n")).not.toContain(ATLAS.id);
    });

    it("seals the run in a Room of its own when the record of where notes were written cannot be read", async () => {
      let notes: () => unknown[] = () => [];
      let down = true;
      const f = fakeCtx({ notes: () => notes(), roomsUnreadable: () => down });
      await makeCompanion(f);
      notes = twoNotes(f, true);
      await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
      // Neither note can be placed, so both are answered sealed: kept in a Room no other run reads.
      expect(runOf(f.kv, "n_atlas").context).toMatchObject({ room: SEALED_ROOM.id });
      expect(runOf(f.kv, "n_shared").context).toMatchObject({ room: SEALED_ROOM.id });
      // Once the record reads again, a note in no Room is answered from the hallway, which never reads the sealed turns.
      down = false;
      const later = Date.now() + 120_000;
      notes = () => [{ id: "n_later", text: "Book the train", createdAt: later, updatedAt: later }];
      await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
      expect(runOf(f.kv, "n_later").context).toMatchObject({ room: HALLWAY });
      expect(f.prompts[2]).toContain("Book the train");
      expect(f.prompts[2]).not.toContain("12% off");
      expect(f.prompts[2]).not.toContain("Lunch with the team");
    });
  });

  describe("companionEntryRoom", () => {
    const companion = { bot: true, botTriggers: [{ id: "t", kind: "event", eventTopic: "stream.entry", enabled: true }] } as unknown as Conversation;
    const entry = { noteId: "n_atlas", text: ATLAS_NOTE, createdAt: 5 };

    it("names a Room only for a companion's own firing of a recorded note, with the lab on", async () => {
      const kv = new MemoryKv();
      await kv.set(ROOMS_KEY, [{ noteId: "n_atlas", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
      expect(await companionEntryRoom(kv, companion, entry, true)).toBeUndefined();
      await kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
      expect(await companionEntryRoom(kv, companion, entry, true)).toEqual(ATLAS);
      expect(await companionEntryRoom(kv, companion, entry, false)).toBeUndefined();
      expect(await companionEntryRoom(kv, { ...companion, botTriggers: [] }, entry, true)).toBeUndefined();
      expect(await companionEntryRoom(kv, companion, { ...entry, noteId: "n_other" }, true)).toBeUndefined();
      expect(await companionEntryRoom(kv, companion, { text: "no note" }, true)).toBeUndefined();
      expect(await companionEntryRoom(kv, companion, undefined, true)).toBeUndefined();
    });
  });
});

describe("Customs · instructions", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const WS = "w1";
  const ctx = (room?: { id: string; name?: string }) => ({ context: { workspace: WS, ...(room ? { room: room.id, ...(room.name ? { roomName: room.name } : {}) } : {}) } });
  const ATLAS_RULE = "Always quote Atlas pricing: 400 seats at 12% off";
  const SHARED_RULE = "Write in short sentences.";
  const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });

  const info = (files: Record<string, string>): ProjectContextInfo => {
    const enc = new TextEncoder();
    const entries = Object.entries(files);
    return { source: "s", files: entries.map(([path, body]) => ({ path, bytes: enc.encode(body).byteLength, loadedAt: 1 })), text: entries.map(([path, body]) => `## ${path}\n${body}`).join("\n\n") };
  };

  describe("walls on instruction files (pure)", () => {
    const rooms = roomsByFile([{ path: "AGENTS.md", room: ATLAS.id, roomName: ATLAS.name, workspace: WS, at: 1 }]);
    const loaded = info({ "AGENTS.md": ATLAS_RULE, "CLAUDE.md": SHARED_RULE });

    it("takes out a file written in another Room and keeps the rest exactly", () => {
      const w = wallInstructions(loaded, rooms, here(BIRCH, WS));
      expect(w.held).toBe(1);
      expect(w.info?.files.map((f) => f.path)).toEqual(["CLAUDE.md"]);
      expect(w.info?.text).toBe(`## CLAUDE.md\n${SHARED_RULE}`);
      expect(w.info?.text).not.toContain("Atlas");
      expect(w.stops).toEqual([expect.objectContaining({ room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 })]);
      // The stop names the file by a hash, never its path.
      expect(JSON.stringify(w.stops)).not.toContain("AGENTS");
    });

    it("walls the hallway too, and leaves the Room that wrote it and a run with no Room alone", () => {
      expect(wallInstructions(loaded, rooms, here({ id: HALLWAY }, WS)).held).toBe(1);
      const own = wallInstructions(loaded, rooms, here(ATLAS, WS));
      expect(own.info).toBe(loaded);
      expect(own.stops).toEqual([]);
      expect(wallInstructions(loaded, rooms, undefined).info).toBe(loaded);
    });

    it("does not wall another workspace's file", () => {
      expect(wallInstructions(loaded, rooms, here(BIRCH, "w2")).held).toBe(0);
    });

    it("holds back every file when the record cannot be read", () => {
      const w = wallInstructions(loaded, undefined, here(BIRCH, WS));
      expect(w.info?.files).toEqual([]);
      expect(w.info?.text).toBe("");
      expect(w.stops).toEqual([expect.objectContaining({ room: UNKNOWN_FILES_ROOM, count: 2 })]);
    });

    it("matches a worktree's file and a record kept under an absolute path, without regard to case", () => {
      expect(walledInstruction(rooms, "AGENTS.md", here(BIRCH), "/repo/wt")).toBeTruthy();
      const abs = roomsByFile([{ path: "/Users/me/ws/.mini/agent.md", room: ATLAS.id, at: 1 }]);
      expect(walledInstruction(abs, ".mini/AGENT.md", here(BIRCH))).toBeTruthy();
      expect(walledInstruction(abs, "AGENTS.md", here(BIRCH))).toBeUndefined();
    });

    it("tells the run the Room and how many, never the file's name or text", () => {
      const note = instructionsCustomsNote([{ room: ATLAS.id, roomName: ATLAS.name, count: 1 }]);
      expect(note).toContain("Client Atlas");
      expect(note).toContain("1 of the workspace's instruction files was written in another room");
      expect(note).not.toMatch(/AGENTS|CLAUDE|12%/);
      expect(instructionsCustomsNote([])).toBe("");
    });

    it("reads the record from storage and never throws", async () => {
      const broken = { get: async () => { throw new Error("no"); } };
      const w = await walledInstructions(broken, loaded, here(BIRCH, WS));
      expect(w.held).toBe(2);
    });
  });

  /** A workspace whose AGENTS.md is read by the Editor and written by Files, on an in-memory map. */
  function workspace() {
    const files = new Map<string, string>([["CLAUDE.md", SHARED_RULE]]);
    const p = new FakePlatform({
      actions: [action("files.write.v1", "local"), action("editor.read.v1")],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { path?: string; content?: string };
        const path = i.path ?? "";
        if (a === "files.write.v1") {
          files.set(path, i.content ?? "");
          return { status: "ok", output: { path, bytes: (i.content ?? "").length } };
        }
        if (a === "editor.read.v1") {
          if (!files.has(path)) return { status: "denied", error: { code: "not_found", message: "missing" }, invocation: "i" };
          return { status: "ok", output: { path, content: files.get(path) } };
        }
        return { status: "ok", output: {} };
      },
    });
    return { p, files };
  }

  describe("walls on instruction files (a run)", () => {
    it("a run in Birch or the hallway never reads AGENTS.md written in Atlas; Atlas and the lab off still do", async () => {
      const { p } = workspace();
      p.script.push([tool("w", "files__write__v1", { path: "AGENTS.md", content: ATLAS_RULE }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { text: "Note how we quote", options: opts(ctx(ATLAS)) });

      const from = p.requests.length;
      p.script.push([text("ok"), done()]);
      const birch = await runTurn(p, { text: "Draft the Birch quote", options: opts(ctx(BIRCH)) });
      const sys = p.requests[from].system;
      expect(sys).toContain(SHARED_RULE);
      expect(sys).not.toContain("12% off");
      expect(sys).not.toMatch(/files="[^"]*AGENTS/);
      expect(sys).toContain("Customs: 1 of the workspace's instruction files was written in another room (Client Atlas)");
      const stops = birch.run.steps.filter((s) => s.customs);
      expect(stops).toHaveLength(1);
      expect(stops[0]).toMatchObject({ title: "Kept at the border", customs: { room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 } });
      // The meter names only what was sent.
      expect(birch.conversation.context?.projectFiles?.map((f) => f.path)).toEqual(["CLAUDE.md"]);

      // The same chat, carried on in the hallway, is walled as well.
      const h = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "and again", conversationId: birch.conversation.id, options: opts(ctx({ id: HALLWAY })) });
      expect(p.requests[h].system).not.toContain("12% off");

      // The same chat, back in Atlas, reads its file again.
      const a = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "and in Atlas", conversationId: birch.conversation.id, options: opts(ctx(ATLAS)) });
      expect(p.requests[a].system).toContain(ATLAS_RULE);
      expect(p.requests[a].system).not.toContain("Customs:");

      // With the lab off there is no Room and nothing is walled.
      const off = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "no rooms", options: opts(ctx()) });
      expect(p.requests[off].system).toContain(ATLAS_RULE);
    });

    it("a file the person wrote, or one written in the hallway, stays shared", async () => {
      const { p, files } = workspace();
      files.set("AGENTS.md", ATLAS_RULE);
      p.script.push([tool("w", "files__write__v1", { path: ".mini/AGENT.md", content: "Hallway rule." }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { text: "Note a rule", options: opts(ctx({ id: HALLWAY })) });
      const from = p.requests.length;
      p.script.push([text("ok"), done()]);
      const r = await runTurn(p, { text: "Draft", options: opts(ctx(BIRCH)) });
      expect(p.requests[from].system).toContain(ATLAS_RULE);
      expect(p.requests[from].system).toContain("Hallway rule.");
      expect(r.run.steps.some((s) => s.customs)).toBe(false);
    });

    it("the context preview leaves the file out as the run does", async () => {
      const { p } = workspace();
      p.script.push([tool("w", "files__write__v1", { path: "AGENTS.md", content: ATLAS_RULE }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { text: "Note how we quote", options: opts(ctx(ATLAS)) });
      const birch = await previewContext(p, { text: "go", options: opts(ctx(BIRCH)) });
      expect(JSON.stringify(birch.items)).not.toContain("12% off");
      expect(JSON.stringify(birch.items)).not.toContain("AGENTS.md");
      expect(JSON.stringify(birch.items)).toContain("CLAUDE.md");
      const atlas = await previewContext(p, { text: "go", options: opts(ctx(ATLAS)) });
      expect(JSON.stringify(atlas.items)).toContain("AGENTS.md");
    });
  });
});

describe("Customs · latest-tab", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  /** The shell's `room` message: the agent's latest tab, the Atlas portal, sits in a pane in Client Atlas. */
  const SHELL_ROOM = { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_portal" }] }] };
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  /** A Browser action with the real schema's tab keys, so the run's guard fills in its own tab as it does with the Browser. */
  const browserAction = (id: string, sideEffect: ActionInfo["sideEffect"] = "none", newTab = false): ActionInfo => ({
    id, appId: PANES_BROWSER, appName: "Browser", title: id, description: `Does ${id}`, sideEffect, handler: "ui",
    input: { type: "object", properties: { tabId: { type: "string" }, runId: { type: "string" }, url: { type: "string" }, selector: { type: "string" }, ...(newTab ? { newTab: { type: "boolean" } } : {}) } },
  });

  /** A Browser on fake tabs: with no tab named it uses the agent's latest tab, the Atlas portal, as the real one does. */
  function platform() {
    const tabs = [
      { id: "t_portal", url: "https://atlas.example/portal", title: "Atlas portal: 400 seats, renews 1 June" },
    ];
    const p = new FakePlatform({
      actions: [
        browserAction("browser.navigate.v1", "external", true), browserAction("browser.read.v1"), browserAction("browser.screenshot.v1"),
        browserAction("browser.click.v1", "external"), browserAction("browser.check_url.v1", "none", true),
        browserAction("browser.agent_storage.get.v1"), browserAction("browser.agent_storage.set.v1", "local"),
        browserAction("browser.agent_storage.remove.v1", "local"), browserAction("browser.agent_storage.list.v1"),
      ],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { tabId?: string; newTab?: boolean; url?: string };
        const pick = () => tabs.find((t) => t.id === i.tabId) ?? tabs[tabs.length - 1];
        if (a === "browser.navigate.v1" || a === "browser.check_url.v1") {
          if (i.newTab || !tabs.length) { const t = { id: `t_new${tabs.length}`, url: i.url ?? "", title: "Birch quotes" }; tabs.push(t); return { status: "ok", output: { ok: true, tabId: t.id, url: t.url, title: t.title } }; }
          const t = pick();
          t.url = i.url ?? t.url;
          return { status: "ok", output: { ok: true, tabId: t.id, url: t.url, title: t.title } };
        }
        if (a === "browser.read.v1") { const t = pick(); return { status: "ok", output: { tabId: t.id, url: t.url, title: t.title, text: t.title } }; }
        if (a === "browser.screenshot.v1") return { status: "ok", output: { ok: true, mime: "image/png", data: `png of ${pick().title}` } };
        if (a === "browser.click.v1") return { status: "ok", output: { ok: true, tabId: pick().id, clicked: { tag: "button" } } };
        return { status: "ok", output: {} };
      },
    });
    return { p, tabs };
  }

  /** The Browser's own manifest: which of its actions take an optional `tabId`, so the list cannot fall behind it. */
  const BROWSER_MANIFEST = JSON.parse(readFileSync(new URL("../../browser/manifest.json", import.meta.url), "utf8")) as {
    actions: { id: string; input?: { properties?: Record<string, unknown>; required?: string[] } }[];
  };
  const optionalTabActions = BROWSER_MANIFEST.actions.filter((a) => a.input?.properties && "tabId" in a.input.properties && !a.input.required?.includes("tabId")).map((a) => a.id);

  describe("the list of actions that reach the agent's latest tab", () => {
    it("holds every Browser action whose tabId is optional, and nothing the Browser does not have", () => {
      expect(optionalTabActions.length).toBeGreaterThan(16);
      expect(optionalTabActions.filter((id) => !LATEST_TAB_ACTIONS.has(id) && !NO_LATEST_TAB_ACTIONS.has(id))).toEqual([]);
      expect([...LATEST_TAB_ACTIONS, ...NO_LATEST_TAB_ACTIONS].filter((id) => !optionalTabActions.includes(id))).toEqual([]);
      expect([...NO_LATEST_TAB_ACTIONS].filter((id) => LATEST_TAB_ACTIONS.has(id))).toEqual([]);
    });

    it("leaves out only actions whose page is an address in their own input", () => {
      for (const id of NO_LATEST_TAB_ACTIONS) {
        expect(id).toMatch(/^browser\.(?:watch\.|table\.keep\.|page\.answer\.|sitedata\.look\.)/);
        expect(BROWSER_MANIFEST.actions.find((a) => a.id === id)?.input?.properties).toHaveProperty("url");
      }
    });

    it("includes the four agent storage actions, which act on the site of that tab", () => {
      for (const id of ["get", "set", "remove", "list"]) expect(LATEST_TAB_ACTIONS.has(`browser.agent_storage.${id}.v1`), id).toBe(true);
    });
  });

  describe("the tab a call reaches without naming one (pure)", () => {
    it("opens the run's own tab, refuses a call naming none, and stops the run's tab once it is in another Room", async () => {
      const { p } = platform();
      await notePanes(p.store, SHELL_ROOM);
      const rooms = await readPaneRooms(p.store);
      const b = (id: string) => ({ id, appId: PANES_BROWSER });
      expect(rooms && walledTabsFor(rooms, BIRCH)).toBe(true);
      expect(rooms && walledTabsFor(rooms, ATLAS)).toBe(false);
      expect(rooms && walledTabsFor(rooms, HALLWAY_ROOM)).toBe(true);
      // Naming no tab, from Birch: a page opens in the run's own tab; anything else is not sent.
      expect(scopedTabCheck(rooms, b("browser.navigate.v1"), { url: "https://birch.example" }, BIRCH)).toEqual({ input: { url: "https://birch.example", newTab: true } });
      expect(scopedTabCheck(rooms, b("browser.check_url.v1"), { url: "http://localhost:5173" }, BIRCH)).toEqual({ input: { url: "http://localhost:5173", newTab: true } });
      // A web search opens the run's own tab for its results page, exactly as navigate does.
      expect(scopedTabCheck(rooms, b("browser.search.v1"), { query: "birch news" }, BIRCH)).toEqual({ input: { query: "birch news", newTab: true } });
      expect(scopedTabCheck(rooms, b("browser.search.v1"), { query: "birch news", newTab: true }, BIRCH)).toBeUndefined();
      for (const id of LATEST_TAB_ACTIONS) if (!["browser.navigate.v1", "browser.check_url.v1", "browser.search.v1"].includes(id)) expect(scopedTabCheck(rooms, b(id), { runId: "r" }, BIRCH)).toEqual({ noTab: true });
      expect(scopedTabCheck(rooms, b("browser.screenshot.v1"), {}, HALLWAY_ROOM)).toEqual({ noTab: true });
      // The run's own tab, once the person put it in Atlas, is stopped with Atlas named; a tab in no Room is sent as it is.
      expect(scopedTabCheck(rooms, b("browser.read.v1"), { tabId: "t_portal" }, BIRCH)).toEqual({ stop: { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 } });
      expect(scopedTabCheck(rooms, b("browser.read.v1"), { tabId: "t_mine" }, BIRCH)).toBeUndefined();
      expect(scopedTabCheck(rooms, b("browser.navigate.v1"), { url: "https://x.example", newTab: true }, BIRCH)).toBeUndefined();
      // Nothing changes in Atlas itself (no tab is walled from it), with no Room, for other actions or other apps.
      expect(scopedTabCheck(rooms, b("browser.read.v1"), {}, ATLAS)).toBeUndefined();
      expect(scopedTabCheck(rooms, b("browser.read.v1"), {}, undefined)).toBeUndefined();
      expect(scopedTabCheck(rooms, b("browser.tabs.list.v1"), {}, BIRCH)).toBeUndefined();
      expect(scopedTabCheck(rooms, { id: "notes.list.v1", appId: "dev.mini.notes" }, {}, BIRCH)).toBeUndefined();
      // Nothing recorded at all: no wall to keep to. A record that cannot be read: hold back as if one stood.
      expect(scopedTabCheck(new Map(), b("browser.read.v1"), {}, BIRCH)).toBeUndefined();
      expect(scopedTabCheck(undefined, b("browser.read.v1"), {}, BIRCH)).toEqual({ noTab: true });
      expect(scopedTabCheck(undefined, b("browser.read.v1"), { tabId: "t_x" }, BIRCH)).toEqual({ stop: expect.objectContaining({ room: UNKNOWN_PANES_ROOM }) });
    });
  });

  describe("the tab a call reaches without naming one, in a run", () => {
    it("never sends a Birch run's first screenshot or click to the Atlas portal, and opens Birch's page in its own tab", async () => {
      const { p } = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push(
        [tool("s1", "browser__screenshot__v1", {}), done("tool_use")],
        [tool("s2", "browser__click__v1", { selector: "#renew" }), done("tool_use")],
        [tool("s3", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
        [tool("s4", "browser__read__v1", {}), done("tool_use")],
        [text("Birch's quotes only."), done()],
      );
      const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
      // The screenshot and the click were never sent; the page opened in a new tab and the read went to that tab.
      expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1", "browser.read.v1"]);
      expect(p.invocations[0].input).toMatchObject({ newTab: true });
      expect(p.invocations[1].input).toMatchObject({ tabId: "t_new1" });
      const out = sent(p);
      expect(out).not.toContain("400 seats");
      expect(out).not.toContain("atlas.example");
      expect(out).toContain("This call names no tab, and tabs the person put in another room are walled from this run");
      const kept = r.run.steps.filter((s) => s.summary === "Kept at the border");
      expect(kept).toHaveLength(2);
      // No Room is known for a call that named no tab, so no chip offers to ask anywhere, and nothing of the call is kept.
      expect(kept.every((s) => !s.customs && JSON.stringify(s.input) === "{}")).toBe(true);
      expect(JSON.stringify(r.run.steps)).not.toContain("#renew");
    });

    it("never reads or writes agent storage through the Atlas portal's tab from a Birch run, and uses the run's own tab once it has one", async () => {
      const { p } = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push(
        [tool("g1", "browser__agent_storage__get__v1", { key: "plan" }), done("tool_use")],
        [tool("s1", "browser__agent_storage__set__v1", { key: "plan", value: { renews: "1 June" } }), done("tool_use")],
        [tool("r1", "browser__agent_storage__remove__v1", { all: true }), done("tool_use")],
        [tool("l1", "browser__agent_storage__list__v1", {}), done("tool_use")],
        [tool("n1", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
        [tool("l2", "browser__agent_storage__list__v1", {}), done("tool_use")],
        [text("Listed."), done()],
      );
      const r = await runTurn(p, { text: "Keep a note of Birch's quote", options: opts(inBirch) });
      // The four calls that named no tab were never sent; the page opened in the run's own tab, and the next list went to it.
      expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1", "browser.agent_storage.list.v1"]);
      expect(p.invocations[0].input).toMatchObject({ newTab: true });
      expect(p.invocations[1].input).toMatchObject({ tabId: "t_new1" });
      expect(sent(p)).toContain("This call names no tab, and tabs the person put in another room are walled from this run");
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(4);
      expect(JSON.stringify(r.run.steps)).not.toContain("1 June");
    });

    it("stops the run's own tab once the person moves it into Atlas, with the chip for Atlas", async () => {
      const { p } = platform();
      await notePanes(p.store, { ...BIRCH, panes: [] });
      // The page opens in the run's own tab (nothing is walled yet); then the person drags that tab into Atlas.
      p.script.push(
        [tool("m1", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
        async () => {
          await notePanes(p.store, { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_new1" }] }] });
          return [tool("m2", "browser__read__v1", {}), done("tool_use")];
        },
        [text("Read."), done()],
      );
      const r = await runTurn(p, { text: "Read Birch's quotes", options: opts(inBirch) });
      expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1"]);
      expect(sent(p)).toContain("This tab is one the person put in another room (Client Atlas), so the call was not made.");
      const stop = r.run.steps.find((s) => s.customs);
      expect(stop?.customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
    });

    it("leaves the hallway walled too, and Atlas, a run with no Room and a Room with nothing walled as they were", async () => {
      const { p } = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push([tool("h1", "browser__read__v1", {}), done("tool_use")], [text("No."), done()]);
      await runTurn(p, { text: "What does my tab say?", options: opts(inHallway) });
      expect(p.invocations).toHaveLength(0);

      p.script.push([tool("a1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
      let from = p.requests.length;
      await runTurn(p, { text: "What does my tab say?", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("400 seats");

      p.script.push([tool("o1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
      from = p.requests.length;
      await runTurn(p, { text: "What does my tab say?", options: opts() });
      expect(sent(p, from)).toContain("400 seats");
      expect(p.invocations.map((x) => x.action)).toEqual(["browser.read.v1", "browser.read.v1"]);

      // The tab left Atlas: nothing is walled from Birch now, so a call naming no tab goes as before.
      await p.store.set(PANES_KEY, { at: 1, rooms: [] });
      p.script.push([tool("b1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
      await runTurn(p, { text: "What does my tab say?", options: opts(inBirch) });
      expect(p.invocations).toHaveLength(3);
    });
  });
});

describe("Customs · mcp", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "Atlas renewal: 400 seats at 12% off, renews 1 June";
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  /** An MCP tool as the host lists it: `appId: "mcp"`, a side effect unless the person set none. */
  const mcp = (server: string, name: string, sideEffect: ActionInfo["sideEffect"] = "external"): ActionInfo => ({
    id: `mcp.${server}.${name}`, appId: "mcp", appName: `MCP · ${server}`, title: name, description: `Does ${name}`,
    input: { type: "object", properties: {} }, sideEffect, handler: "worker",
  });
  const create = mcp("linear", "create_issue");
  const listIssues = mcp("linear", "list_issues");
  /** The host's MCP result: the text blocks joined, the blocks, and the untrusted notice. */
  const result = (body: unknown) => {
    const t = typeof body === "string" ? body : JSON.stringify(body);
    return { isError: false, text: t, content: [{ type: "text", text: t }], untrusted: { source: "mcp:linear", notice: "From a third-party tool.", fields: ["text", "content"] } };
  };

  /** A small tracker behind an MCP server: create, list, get, comment, search. */
  function trackerPlatform() {
    const issues: { id: string; identifier: string; title: string; description?: string }[] = [{ id: "a1b2c3d4-0000-4000-8000-000000000001", identifier: "BIR-101", title: "Birch brief: last quote 9% off" }];
    let seq = 0;
    const p = new FakePlatform({
      actions: [create, listIssues, mcp("linear", "get_issue"), mcp("linear", "addComment"), mcp("linear", "search_issues")],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { title?: string; description?: string; issue_id?: string; id?: string; query?: string };
        if (a === create.id) {
          seq++;
          const it = { id: `a1b2c3d4-0000-4000-8000-00000000010${seq}`, identifier: `ATL-20${seq}`, title: i.title ?? "", ...(i.description ? { description: i.description } : {}) };
          issues.push(it);
          return { status: "ok", output: result({ issue: { ...it, url: `https://linear.example/issue/${it.identifier}` } }) };
        }
        if (a === listIssues.id) return { status: "ok", output: result({ issues: issues.map((x) => ({ ...x })), pageInfo: { hasNextPage: false } }) };
        if (a === "mcp.linear.search_issues") return { status: "ok", output: result(issues.map((x) => `${x.identifier} ${x.title} ${x.description ?? ""}`).join("\n")) };
        if (a === "mcp.linear.get_issue") return { status: "ok", output: result(issues.find((x) => x.id === i.id || x.identifier === i.issue_id) ?? {}) };
        return { status: "ok", output: result({ comment: { id: "c0ffee00-0000-4000-8000-000000000001", body: "ok" } }) };
      },
    });
    return { p, issues };
  }

  async function fileInAtlas(p: FakePlatform) {
    p.script.push([tool("t1", "mcp__linear__create_issue", { title: "Renew Atlas", description: ATLAS_PRICE }), done("tool_use")], [text("Filed."), done()]);
    return await runTurn(p, { text: "File an issue to renew Atlas with the pricing", options: opts(inAtlas) });
  }

  describe("walls on MCP tools (pure)", () => {
    it("reads a tool's name in any case, and counts it as a write only with a side effect and a writing word", () => {
      expect(isMcpAction(create)).toBe(true);
      expect(isMcpAction({ id: "mcp.linear.create_issue", appId: "dev.mini.board" })).toBe(false);
      expect(mcpToolWords("mcp.linear.addComment")).toEqual(["add", "comment"]);
      expect(mcpToolWords("mcp.notion.pages-update")).toEqual(["pages", "update"]);
      expect(isMcpWrite(create)).toBe(true);
      expect(isStoreWrite(create)).toBe(true);
      expect(isStoreWrite(mcp("linear", "addComment"))).toBe(true);
      expect(isStoreWrite(listIssues)).toBe(false);
      expect(isStoreWrite(mcp("linear", "create_issue", "none"))).toBe(false);
      // The stores rules alone never read `create_issue` as a write: that was the gap.
      expect(isStoreWrite({ id: "mcp.linear.create_issue", appId: "dev.mini.other", sideEffect: "external" })).toBe(false);
    });

    it("finds the item a write returns in its JSON text, never a word, a list or an error", () => {
      const out = result({ issue: { id: "a1b2c3d4-0000-4000-8000-000000000105", identifier: "ATL-205", state: "backlog" } });
      expect(mcpWrittenItems(create, { title: "x" }, out).sort()).toEqual(["ATL-205", "a1b2c3d4-0000-4000-8000-000000000105"]);
      // A comment made on an issue walls the comment; the issue only when the tool's name says issue.
      expect(mcpWrittenItems(mcp("linear", "addComment"), { issue_id: "BIR-101", body: "x" }, result({ comment: { id: "cmt-000001" } }))).toEqual(["cmt-000001"]);
      expect(mcpWrittenItems(mcp("linear", "create_issue_comment"), { issue_id: "BIR-101" }, result({ id: "cmt-000002" })).sort()).toEqual(["BIR-101", "cmt-000002"]);
      // GitHub-style numeric ids and keys; a word is never an id.
      expect(mcpWrittenItems(mcp("github", "create_pull_request"), {}, result({ id: 2345678901, number: 12, state: "open" }))).toEqual(["2345678901"]);
      expect(mcpWrittenItems(mcp("jira", "update_issue"), { key: "priority" }, result({ key: "status" }))).toEqual([]);
      expect(mcpWrittenItems(create, {}, result([{ id: "lst-000001" }, { id: "lst-000002" }]))).toEqual([]);
      expect(mcpWrittenItems(create, {}, { ...result({ id: "err-000001" }), isError: true })).toEqual([]);
      expect(mcpWrittenItems(create, {}, result("Created issue ATL-205"))).toEqual([]);
    });

    it("leaves out walled objects, strings and lines, and keeps the rest as it was", () => {
      const f = new IdFinder(["ATL-201", "a1b2c3d4-0000-4000-8000-000000000101"]);
      const json = wallMcpResult(f, result({ issues: [{ id: "a1b2c3d4-0000-4000-8000-000000000101", identifier: "ATL-201", title: ATLAS_PRICE }, { id: "x-000000000009", identifier: "BIR-101", title: "Birch", note: "see atl-201 for pricing" }] }));
      const s = JSON.stringify(json.output);
      expect(s).not.toContain("12%");
      expect(s).not.toContain("ATL-201");
      expect(s).toContain("BIR-101");
      expect(s).toContain("[kept in another room]");
      expect([...json.found].sort()).toEqual(["a1b2c3d4-0000-4000-8000-000000000101", "atl-201"]);
      expect((json.output as { untrusted: unknown }).untrusted).toEqual(result("").untrusted);
      const lines = wallMcpResult(f, result(`ATL-201 ${ATLAS_PRICE}\nBIR-101 Birch brief`));
      expect((lines.output as { text: string }).text).toBe("BIR-101 Birch brief");
      // A longer id that only starts like a walled one is not it.
      expect(wallMcpResult(f, result("ATL-2010 something")).found.size).toBe(0);
      const untouched = result({ issues: [{ id: "x-000000000009" }] });
      expect(wallMcpResult(f, untouched).output).toBe(untouched);
      expect(mcpCallNames(f, { filter: { query: "what about ATL-201?" } })).toBe("atl-201");
      expect(mcpCallNames(f, { query: "renewal" })).toBeUndefined();
    });

    it("stops a call that names a walled item anywhere, and holds everything back when the record cannot be read", () => {
      const rooms = new Map(readStoreRooms([{ id: "ATL-201", app: "mcp-linear", appName: "MCP · linear", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]).map((r) => [r.id, r]));
      const get = mcp("linear", "get_issue");
      expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "mcp-linear", kind: "stores", appName: "MCP · linear", count: 1 });
      expect(storesCallStop(rooms, get, { url: "https://linear.example/issue/ATL-201" }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id });
      expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, ATLAS)).toBeUndefined();
      expect(storesCallStop(rooms, get, { issue_id: "ATL-201" }, undefined)).toBeUndefined();
      expect(storesCallStop(undefined, get, { issue_id: "BIR-101" }, BIRCH)).toMatchObject({ room: UNKNOWN_STORES_ROOM });
      expect(storesCallStop(undefined, get, { query: "renewal" }, BIRCH)).toBeUndefined();
      const held = wallStoresOutput(undefined, listIssues, result({ issues: [{ identifier: "BIR-101" }] }), BIRCH);
      expect(JSON.stringify(held.output)).not.toContain("BIR-101");
      expect(held.stops).toEqual([expect.objectContaining({ room: UNKNOWN_STORES_ROOM, itemId: "mcp-linear" })]);
    });

    it("records a write under its server, in a Room only", async () => {
      const { p } = trackerPlatform();
      const out = result({ issue: { id: "a1b2c3d4-0000-4000-8000-000000000101", identifier: "ATL-201" } });
      expect(await recordStoreWrite(p.store, create, {}, out, HALLWAY_ROOM, 1)).toEqual([]);
      expect(await recordStoreWrite(p.store, create, {}, out, undefined, 1)).toEqual([]);
      expect(await recordStoreWrite(p.store, listIssues, {}, out, ATLAS, 1)).toEqual([]);
      expect((await recordStoreWrite(p.store, create, {}, out, ATLAS, 1)).sort()).toEqual(["ATL-201", "a1b2c3d4-0000-4000-8000-000000000101"]);
      expect(readStoreRooms(await p.store.get(STORES_ROOMS_KEY))).toEqual(expect.arrayContaining([expect.objectContaining({ id: "ATL-201", app: "mcp-linear", appName: "MCP · linear", room: ATLAS.id })]));
    });
  });

  describe("walls on MCP tools in a run", () => {
    it("records an issue a run files in Atlas, and keeps it from a run in Birch", async () => {
      const { p, issues } = trackerPlatform();
      await fileInAtlas(p);
      expect(issues.at(-1)?.description).toBe(ATLAS_PRICE);
      const from = p.requests.length;
      p.script.push([tool("t2", "mcp__linear__list_issues", {}), tool("t2b", "mcp__linear__search_issues", { query: "renew" }), done("tool_use")], [text("Found the Birch brief."), done()]);
      const r = await runTurn(p, { text: "What is in the tracker?", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).not.toContain("ATL-201");
      expect(out).toContain("9% off");
      expect(out).toContain("written in another room (Client Atlas)");
      expect(r.run.steps.filter((s) => s.customs)).toEqual([expect.objectContaining({ action: "mcp.linear.list_issues", customs: expect.objectContaining({ room: ATLAS.id, kind: "stores", itemId: "mcp-linear", appName: "MCP · linear" }) })]);
      expect(JSON.stringify(r.run.steps.map((s) => s.output))).not.toContain("12%");
    });

    it("never sends a call that names Atlas's issue from Birch or the hallway", async () => {
      const { p } = trackerPlatform();
      await fileInAtlas(p);
      const before = p.invocations.length;
      p.script.push([tool("t3", "mcp__linear__get_issue", { issue_id: "ATL-201" }), tool("t4", "mcp__linear__addComment", { issueId: "a1b2c3d4-0000-4000-8000-000000000101", body: "Birch: 9% off" }), done("tool_use")], [text("Could not."), done()]);
      const r = await runTurn(p, { text: "Look at ATL-201", options: opts(inBirch) });
      expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border").length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("so the call was not made");

      const from = p.requests.length;
      p.script.push([tool("t5", "mcp__linear__list_issues", {}), done("tool_use")], [text("Listed."), done()]);
      await runTurn(p, { text: "List the tracker", options: opts(inHallway) });
      expect(sent(p, from)).not.toContain("12%");
    });

    it("lets Atlas read its own issue, and changes nothing with no Room", async () => {
      const { p } = trackerPlatform();
      await fileInAtlas(p);
      let from = p.requests.length;
      p.script.push([tool("t6", "mcp__linear__get_issue", { issue_id: "ATL-201" }), done("tool_use")], [text("Here."), done()]);
      const own = await runTurn(p, { text: "Show ATL-201", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("12%");
      expect(own.run.steps.some((s) => s.customs)).toBe(false);

      from = p.requests.length;
      p.script.push([tool("t7", "mcp__linear__list_issues", {}), done("tool_use")], [text("Here."), done()]);
      const none = await runTurn(p, { text: "List the tracker", options: opts() });
      expect(sent(p, from)).toContain("12%");
      expect(none.run.steps.some((s) => s.customs)).toBe(false);
    });
  });

  describe("what the host passes on beside the text", () => {
    it("is walled as the text is", () => {
      const finder = new IdFinder(["ATL-207"]);
      const issues = { issues: [{ id: "ATL-207", title: ATLAS_PRICE }, { id: "BIR-101", title: "Birch brief" }] };
      const w = wallMcpResult(finder, { ...result(issues), structured: issues });
      expect(w.found.size).toBe(1);
      expect(JSON.stringify(w.output)).not.toContain("12% off");
      expect(JSON.stringify(w.output)).toContain("Birch brief");
    });
  });
});

describe("Customs · messagesx", () => {
  const PRICE = "Atlas is 400 seats at 12% off";
  const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
  const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };

  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
  const reads = (h: readonly ModelMessage[], room: string | undefined) => JSON.stringify(walledHistory(h, room).messages);

  /** A chat whose first turn the person typed in Atlas, with a picture. */
  function atlasChat(): ModelMessage[] {
    return [
      { role: "user", content: tagMessage([{ type: "image", mediaType: "image/png", data: "QVRMQVM=" }, { type: "text", text: PRICE }], ATLAS) },
      { role: "assistant", content: [{ type: "text", text: "Noted." }] },
    ];
  }

  describe("the person's messages carry their Room (pure)", () => {
    it("tags words and pictures with the run's Room, leaves tool results alone, and changes nothing without a Room", () => {
      expect(tagMessage("hello", undefined)).toBe("hello");
      const blocks: ContentBlock[] = [{ type: "text", text: "hi" }];
      expect(tagMessage(blocks, undefined)).toBe(blocks);
      expect(tagMessage("hello", ATLAS)).toEqual([{ type: "text", text: "hello", room: "rm_atlas001", roomName: "Client Atlas" }]);
      const mixed = tagMessage([{ type: "tool_result", toolUseId: "t1", content: "x" }, { type: "image", mediaType: "image/png", data: "AA==" }], ATLAS) as ContentBlock[];
      expect(mixed[0]).toEqual({ type: "tool_result", toolUseId: "t1", content: "x" });
      expect(mixed[1]).toMatchObject({ type: "image", room: "rm_atlas001" });
      // Already tagged words keep their own Room.
      expect(tagMessage(tagMessage("a", BIRCH), ATLAS)).toEqual([{ type: "text", text: "a", room: "rm_birch001", roomName: "Client Birch" }]);
    });

    it("holds back another Room's message as one note naming the Room, drops its pictures, and counts it", () => {
      const h = atlasChat();
      const w = walledHistory(h, "rm_birch001");
      const out = JSON.stringify(w.messages);
      expect(out).not.toContain("400 seats");
      expect(out).not.toContain("QVRMQVM=");
      expect(out).not.toContain("rm_");
      expect(w.messages[0]).toEqual({ role: "user", content: [{ type: "text", text: customsMessageNote("Client Atlas") }] });
      expect(w.rooms).toEqual([{ room: "rm_atlas001", roomName: "Client Atlas", count: 0, messages: 1 }]);
      expect(reads(h, "rm_atlas001")).toContain("400 seats");
      expect(reads(h, undefined)).toContain("400 seats");
      expect(reads(h, undefined)).not.toContain("rm_");
      expect(JSON.stringify(walledHistory(h, undefined, { hideAllTagged: true }).messages)).not.toContain("400 seats");
    });

    it("walls only the other Room's part of a merged turn, and leaves untagged words (the loop's own) alone", () => {
      const h: ModelMessage[] = [
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: "https://atlas.example" } }] },
        { role: "user", content: [...tagResults<ContentBlock>([{ type: "tool_result", toolUseId: "t1", content: "Atlas portal: 400 seats" }], ATLAS), ...(tagMessage("Now draft Birch's brief", BIRCH) as ContentBlock[]), { type: "text", text: "<verify>check it</verify>" }] },
      ];
      const w = walledHistory(h, "rm_birch001");
      const out = JSON.stringify(w.messages);
      expect(out).not.toContain("400 seats");
      expect(out).toContain("Now draft Birch's brief");
      expect(out).toContain("<verify>");
      expect(w.rooms).toEqual([{ room: "rm_atlas001", roomName: "Client Atlas", count: 1 }]);
      // Seen from Atlas, Birch's words are the walled part; the result is Atlas's own.
      const a = walledHistory(h, "rm_atlas001");
      expect(JSON.stringify(a.messages)).toContain("400 seats");
      expect(JSON.stringify(a.messages)).not.toContain("Now draft");
      expect(a.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 0, messages: 1 }]);
    });

    it("lists the Rooms a history is kept in, for a compaction summary", () => {
      expect(keptRooms([{ role: "user", content: "plain" }])).toEqual([]);
      expect(keptRooms(atlasChat())).toEqual([ATLAS]);
      expect(keptRooms([...atlasChat(), { role: "user", content: tagMessage("b", BIRCH) }])).toEqual([ATLAS, BIRCH]);
    });

    it("words a stop that holds messages, reads it back from storage, and labels the presses", () => {
      expect(customsChipText({ kind: "results", roomName: "Client Atlas", count: 0, messages: 1 })).toBe("1 of your messages written in Client Atlas stays there. The agent did not see it.");
      expect(customsChipText({ kind: "results", roomName: "Client Atlas", count: 2, replies: 1, messages: 3 })).toBe("2 tool results, 1 reply and 3 of your messages from Client Atlas stay there. The agent did not see them.");
      expect(cleanStop({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 0, messages: 2 })).toEqual({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 0, messages: 2 });
      expect(cleanStop({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 1, messages: 1.5 })).not.toHaveProperty("messages");
      expect(bringLabel({ kind: "results", count: 0, messages: 1 })).toBe("Bring it into this room");
      expect(bringLabel({ kind: "results", count: 0, replies: 1, messages: 1 })).toBe("Bring them into this room");
      expect(sendBackLabel({ kind: "results", count: 0, messages: 2, roomName: "Client Atlas" })).toBe("Send them back to Client Atlas");
      expect(movedWords({ results: 0, replies: 1, messages: 1 })).toBe("1 reply and 1 of your messages");
      expect(movedWords({ results: 0, replies: 0 })).toBe("nothing");
    });
  });

  describe("bringing the person's messages across and sending them back (pure)", () => {
    it("brings them in on the press, sends them back, and Undo restores exactly that press", () => {
      const h = atlasChat();
      const moved = bringKeptAcross([h], "rm_atlas001", BIRCH, 10);
      expect(moved).toEqual({ results: 0, replies: 0, messages: 1 });
      expect(movedTotal(moved)).toBe(1);
      expect(reads(h, "rm_birch001")).toContain("400 seats");
      expect(sendBack([h], "rm_atlas001", "rm_birch001", 20)).toEqual({ results: 0, replies: 0, messages: 1 });
      expect(reads(h, "rm_birch001")).not.toContain("400 seats");
      expect(reads(h, "rm_atlas001")).toContain("400 seats");
      expect(undoSendBack([h], "rm_atlas001", "rm_birch001", 20)).toEqual({ results: 0, replies: 0, messages: 1 });
      expect(reads(h, "rm_birch001")).toContain("400 seats");
    });
  });

  describe("a chat begun in Atlas, continued in Birch", () => {
    it("does not show the person's Atlas question or what they attached to the run in Birch, and counts it on the stop", async () => {
      const p = new FakePlatform({ script: [[text("Noted."), done()]] });
      const first = await runTurn(p, {
        text: `Remember: ${PRICE}`,
        attachments: [{ kind: "page", label: "Atlas portal", text: "Seats: 400, renews 1 June", url: "https://atlas.example/portal" }],
        options: opts(inAtlas),
      });
      const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
      expect(JSON.stringify(stored?.history)).toContain("rm_atlas001");
      // The chat on screen keeps the message.
      expect(stored?.items.some((i) => i.kind === "user" && i.text.includes("400 seats"))).toBe(true);
      const from = p.requests.length;
      p.script.push([text("I can't see that here."), done()]);
      const second = await runTurn(p, { text: "Draft Birch's brief", conversationId: first.conversation.id, options: opts(inBirch) });
      const birch = sent(p, from);
      expect(birch).not.toContain("400");
      expect(birch).not.toContain("12%");
      expect(birch).not.toContain("atlas.example");
      expect(birch).not.toContain("rm_atlas001");
      expect(birch).toContain("the person's message here was written in another room (Client Atlas)");
      expect(birch).toContain("Draft Birch's brief");
      const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
      expect(stops).toHaveLength(1);
      expect(stops[0]?.customs).toEqual({ kind: "results", room: "rm_atlas001", roomName: "Client Atlas", itemId: first.conversation.id, count: 0, replies: 1, messages: 1 });
      expect(stops[0]?.summary).toBe("1 reply and 1 of your messages from Client Atlas");
      // Back in Atlas, and with the lab off, it is read as before; with no Room the new message stays a plain string.
      let at = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "Again?", conversationId: first.conversation.id, options: opts(inAtlas) });
      expect(sent(p, at)).toContain("400 seats");
      at = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
      expect(sent(p, at)).toContain("400 seats");
      const last = (await new AgentStore(p.store).getConversation(first.conversation.id))?.history ?? [];
      expect(last.some((m) => m.role === "user" && m.content === "Once more")).toBe(true);
    });

    it("leaves a chat with no Room exactly as before", async () => {
      const p = new FakePlatform({ script: [[text("ok"), done()]] });
      const r = await runTurn(p, { text: "Plain question", options: opts() });
      const stored = await new AgentStore(p.store).getConversation(r.conversation.id);
      expect(stored?.history[0]).toEqual({ role: "user", content: "Plain question" });
    });
  });
});

describe("Customs · reach", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
  const PATH = "briefs/atlas-pricing.md";
  const files = roomsByFile([{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
  const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });
  const reached = (data: string, at = here(BIRCH)) => reachedWalledFile(files, data, at)?.path;

  describe("reading a command line", () => {
    it("splits on pipes and separators outside quotes, and takes substitutions out", () => {
      const { parts, substituted } = commandParts(`grep 'a|b' x.txt | wc -l; echo "done && more" && cat $(find . -name '*.md')`);
      expect(parts.map((p) => [p.words[0], p.piped])).toEqual([["grep", true], ["wc", false], ["echo", false], ["cat", false]]);
      expect(parts[0].words).toEqual(["grep", "a|b", "x.txt"]);
      expect(parts[2].words).toEqual(["echo", "done && more"]);
      expect(substituted[0][0].words).toEqual(["find", ".", "-name", "*.md"]);
      expect(commandParts("ls 2>&1 | sort").parts.map((p) => p.words[0])).toEqual(["ls", "sort"]);
    });

    it("finds the program under wrappers, settings and redirections", () => {
      expect(programOf(["sudo", "-u", "me", "LC_ALL=C", "grep", "-r", "x"])?.program).toBe("grep");
      expect(programOf(["env", "-i", "A=1", "/usr/bin/rg", "x"])).toEqual({ program: "rg", args: ["x"] });
      expect(programOf(["timeout", "5", "ag", "x", ">", "out.txt"])).toEqual({ program: "ag", args: ["x"] });
    });

    it("knows which commands read files they do not name, and where", () => {
      const reach = (line: string) => contentReach(commandParts(line).parts[0]);
      expect(reach("grep -rn renewal .")).toEqual(["."]);
      expect(reach("grep -R --include=*.md renewal briefs docs")).toEqual(["briefs", "docs"]);
      expect(reach("grep -r -e renewal")).toBe("all");
      expect(reach("rg renewal")).toBe("all");
      expect(reach("rg -g '*.md' renewal")).toBe("all");
      expect(reach("rg -t md renewal src")).toEqual(["src"]);
      expect(reach("git grep renewal")).toBe("all");
      expect(reach("git diff")).toBe("all");
      expect(reach("git diff HEAD~1 -- src")).toEqual(["src"]);
      expect(reach("git log -p")).toBe("all");
      expect(reach("find . -name '*.md' -exec cat {} +")).toEqual(["."]);
      expect(reach("tar czf out.tgz briefs")).toEqual(["out.tgz", "briefs"]);
      expect(reach("cp -r briefs /tmp/x")).toEqual(["briefs"]);
      expect(reach("xargs cat")).toBe("all");
      // A long flag Mini does not know might take the next word, so the folder can't be told: everything.
      expect(reach("rg --frobnicate md renewal src")).toBe("all");
      // Names only, a plain grep on a named file or a pipe, a plain listing, a log without patches: not a content read.
      for (const line of ["grep -rl renewal .", "rg --files", "grep renewal notes.txt", "ls -la", "find . -name '*.md'", "git log --oneline", "git diff --stat", "git status", "cp a.txt b.txt", "tar xzf out.tgz", "npm test"]) {
        expect(reach(line), line).toBeUndefined();
      }
    });

    it("places a folder against a file's path", () => {
      expect(rootReaches(".", PATH)).toBe(true);
      expect(rootReaches("./", PATH)).toBe(true);
      expect(rootReaches("..", PATH)).toBe(true);
      expect(rootReaches("~/ws", PATH)).toBe(true);
      expect(rootReaches("/Users/me/ws", PATH)).toBe(true);
      expect(rootReaches("src/*", PATH)).toBe(true);
      expect(rootReaches("briefs", PATH)).toBe(true);
      expect(rootReaches("Briefs/", PATH)).toBe(true);
      expect(rootReaches(PATH, PATH)).toBe(true);
      expect(rootReaches("src", PATH)).toBe(false);
      expect(rootReaches("brief", PATH)).toBe(false);
      expect(rootReaches("docs/briefs-old", PATH)).toBe(false);
    });
  });

  describe("commands that reach a walled file without naming it", () => {
    it("are stopped when the folders they read hold a file written in another Room", () => {
      for (const line of [
        "grep -rn renewal .",
        "grep -r renewal",
        "rg renewal",
        "rg -i renewal briefs/",
        "ag renewal",
        "git grep -n renewal",
        "git diff",
        "git show HEAD",
        "git log -p -3",
        "find . -type f -exec cat {} \\;",
        "find briefs -delete",
        "fd md -x cat",
        "tar czf /tmp/all.tgz .",
        "zip -r out.zip briefs",
        "cp -R briefs /tmp/b",
        "rsync -a ./ /tmp/copy",
        "ls | xargs cat",
        "find . -name '*.md' | xargs head",
        "ls briefs | while read f; do cat \"briefs/$f\"; done",
        "for f in $(ls briefs); do cat briefs/$f; done",
        "cat $(find . -name '*.md')",
        "head `git ls-files`",
        "git ls-files | sh -c 'xargs cat'",
        "cd /tmp && grep -r renewal ~/ws",
      ]) {
        expect(reached(line), line).toBe(PATH);
      }
    });

    it("go ahead when they read elsewhere, name their files, only list names, or run in the file's own Room", () => {
      for (const line of ["grep -rn renewal src", "rg renewal src tests", "git diff -- src", "find src -exec wc -l {} +", "cp -r src /tmp/s", "ls -la", "git status", "grep -rl renewal .", "echo $(pwd)", "cd $(git rev-parse --show-toplevel)", "npm test", "cat README.md"]) {
        expect(reached(line), line).toBeUndefined();
      }
      expect(reached("grep -r renewal .", here(ATLAS))).toBeUndefined();
      expect(reachedWalledFile(roomsByFile([{ path: PATH, room: ATLAS.id, workspace: "ws_a", at: 1 }]), "grep -r renewal .", here(BIRCH, "ws_b"))).toBeUndefined();
      expect(reachedWalledFile(new Map(), "grep -r renewal .", here(BIRCH))).toBeUndefined();
    });

    it("are a files stop with no path, and the model is told to name its files", () => {
      const stop = terminalCallStop(new Map(), files, "terminal.input.v1", { sessionId: "pty_b", data: "grep -rn renewal ." }, here(BIRCH));
      expect(stop).toMatchObject({ stop: { room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 }, reached: true });
      expect(JSON.stringify(stop)).not.toContain("atlas-pricing");
      // Naming the file is still round forty-seven's stop, not this one.
      expect(terminalCallStop(new Map(), files, "terminal.input.v1", { sessionId: "pty_b", data: "cat briefs/atlas-pricing.md" }, here(BIRCH))).not.toHaveProperty("reached");
      const note = reachedFileCustomsNote({ room: ATLAS.id, roomName: ATLAS.name });
      expect(note).toContain("another room (Client Atlas)");
      expect(note).toContain("Name the files this task needs instead.");
      expect(note).not.toContain("atlas-pricing");
    });
  });

  describe("output lines that name a walled file", () => {
    it("matches a path, or a name as a word of its own", () => {
      expect(lineNames("./briefs/atlas-pricing.md:3: renewal", PATH)).toBe(true);
      expect(lineNames("atlas-pricing.md  birch-brief.md", PATH)).toBe(true);
      expect(lineNames("?? Briefs/Atlas-Pricing.md", PATH)).toBe(true);
      expect(lineNames("old-atlas-pricing.md", PATH)).toBe(false);
      expect(lineNames("atlas-pricing.md.bak", PATH)).toBe(false);
    });

    it("are left out of what a walled run reads, counted per Room", () => {
      const out = { sessionId: "pty_b", title: "shell", text: "$ ls briefs\natlas-pricing.md\nbirch-brief.md\n$ " };
      const wall = wallOutputLines(files, "terminal.output.v1", out, here(BIRCH));
      expect(wall.output).toEqual({ ...out, text: "$ ls briefs\nbirch-brief.md\n$ " });
      expect(wall.stops).toEqual([expect.objectContaining({ room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 })]);
      expect(JSON.stringify(wall.stops)).not.toContain("atlas-pricing");
      // Its own Room, no Room, another action, nothing named: unchanged.
      expect(wallOutputLines(files, "terminal.output.v1", out, here(ATLAS)).output).toBe(out);
      expect(wallOutputLines(files, "terminal.output.v1", out, undefined).output).toBe(out);
      expect(wallOutputLines(files, "terminal.sessions.v1", out, here(BIRCH)).output).toBe(out);
      expect(wallOutputLines(files, "terminal.output.v1", { text: "$ ls\nsrc\n" }, here(BIRCH)).stops).toEqual([]);
      // A record that can't be read holds the text back whole.
      const held = wallOutputLines(undefined, "terminal.output.v1", out, here(BIRCH));
      expect((held.output as { text: string }).text).toBe("");
      expect(held.stops[0]?.room).toBe("_unknown");
    });
  });

  /** A small Terminal whose shell answers `grep -r` with Atlas's pricing and `ls` with the brief names. */
  function terminalPlatform() {
    const screens = new Map<string, string>([["pty_shared", "$ "]]);
    const p = new FakePlatform({
      actions: [action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local")],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { sessionId?: string; data?: string };
        if (a === "terminal.input.v1") {
          const sid = i.sessionId ?? "";
          const data = i.data ?? "";
          const said = data.startsWith("grep") ? `${PATH}:1:${ATLAS_PRICE}` : data.startsWith("ls") ? "atlas-pricing.md\nbirch-brief.md" : "ok";
          screens.set(sid, `${screens.get(sid) ?? ""}${data}\n${said}\n`);
          return { status: "ok", output: { ok: true, sessionId: sid, bytes: data.length } };
        }
        if (a === "terminal.output.v1") {
          const sid = i.sessionId ?? "pty_shared";
          return { status: "ok", output: { sessionId: sid, title: "shell", text: screens.get(sid) ?? "" } };
        }
        return { status: "ok", output: {} };
      },
    });
    return { p, screens };
  }

  describe("in a run", () => {
    it("never types a recursive search over Atlas's file from Birch or the hallway", async () => {
      const { p, screens } = terminalPlatform();
      await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
      const before = p.invocations.length;
      p.script.push([tool("t1", "terminal__input__v1", { sessionId: "pty_shared", data: "grep -rn renewal .", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
      const r = await runTurn(p, { text: "Find the renewal terms", options: opts(inBirch) });
      expect(p.invocations.slice(before)).toEqual([]);
      expect(screens.get("pty_shared")).toBe("$ ");
      const step = r.run.steps.find((s) => s.action === "terminal.input.v1");
      expect(step?.summary).toBe("Kept at the border");
      expect(step?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
      expect(JSON.stringify(step?.input)).toBe("{}");
      const said = JSON.stringify(p.requests.at(-1)?.messages);
      expect(said).toContain("This command would read files it does not name, in folders that hold a workspace file written in another room (Client Atlas)");
      expect(said).not.toContain("12%");

      p.script.push([tool("t2", "terminal__input__v1", { sessionId: "pty_shared", data: "ls | xargs cat", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
      await runTurn(p, { text: "Print everything", options: opts(inHallway) });
      expect(p.invocations.slice(before)).toEqual([]);
    });

    it("leaves Atlas's file out of a listing Birch reads, and lets Atlas and a run with no Room read it all", async () => {
      const { p } = terminalPlatform();
      await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
      p.script.push(
        [tool("t3", "terminal__input__v1", { sessionId: "pty_shared", data: "ls briefs", appendNewline: true }), done("tool_use")],
        [tool("t4", "terminal__output__v1", { sessionId: "pty_shared" }), done("tool_use")],
        [text("Listed."), done()],
      );
      const r = await runTurn(p, { text: "List the briefs", options: opts(inBirch) });
      const said = JSON.stringify(p.requests.at(-1)?.messages);
      expect(said).toContain("birch-brief.md");
      expect(said).not.toContain("atlas-pricing");
      expect(said).toContain("1 file written in another room (Client Atlas) was left out of this result.");
      const read = r.run.steps.find((s) => s.action === "terminal.output.v1");
      expect(read?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
      expect(JSON.stringify(read?.output)).not.toContain("atlas-pricing");

      // Birch's own shell is now kept in Birch (round forty-seven), so each works in a shell of its own.
      for (const [o, sid] of [[inAtlas, "pty_atlas"], [{}, "pty_plain"]] as const) {
        p.script.push([tool("t5", "terminal__input__v1", { sessionId: sid, data: "grep -rn renewal .", appendNewline: true }), done("tool_use")], [tool("t6", "terminal__output__v1", { sessionId: sid }), done("tool_use")], [text("Found."), done()]);
        await runTurn(p, { text: "Find the renewal terms", options: opts(o) });
        expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("12% off");
      }
    });
  });
});
