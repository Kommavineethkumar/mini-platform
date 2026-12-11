// Customs, round forty (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on the workspace instruction files the Agent
// reads for itself. A run in Client Atlas that wrote Atlas's price into AGENTS.md used to put it in front of every later run in
// the workspace, in any Room, since the Agent loads AGENTS.md outside any tool call. Now a file the `customs:files` record
// says was written in another Room is left out of the instructions, and the run is told only how many stayed in which Room.
import { describe, expect, it } from "vitest";
import { previewContext } from "../src/core/context-preview";
import { UNKNOWN_FILES_ROOM, roomsByFile } from "../src/core/customs-files";
import { instructionsCustomsNote, walledInstruction, walledInstructions, wallInstructions } from "../src/core/customs-instructions";
import { runTurn } from "../src/core/loop";
import { HALLWAY } from "../src/core/memory";
import type { ProjectContextInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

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
