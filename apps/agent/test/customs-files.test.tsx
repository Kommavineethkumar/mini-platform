// @vitest-environment happy-dom
// Customs, round thirty-eight (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on the workspace files a run writes.
// A run in Client Atlas that writes Atlas's price into a workspace file (Files or the Editor) used to leave it where a later
// run in Client Birch could list, search or read it. Now the file is recorded as written in Atlas (the Agent's
// `customs:files` record), and a run in any other Room, or the hallway, never gets it from Files or the Editor and cannot
// read, write, rename or restore it by its path.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { carryingNotice, keptOut } from "../src/core/customs-carried";
import {
  EDITOR_APP, FILES_APP, FILES_ROOMS_KEY, UNKNOWN_FILES_ROOM, cleanFilePath, fileItemId, filesCallStop, filesCustomsNote, isFilesAction,
  moveFileRooms, readFileRooms, readFilesRooms, recordFileWrite, roomsByFile, wallFilesOutput,
} from "../src/core/customs-files";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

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
    expect(root.querySelector('[aria-label="Customs: workspace files kept in another room"]')).not.toBeNull();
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
