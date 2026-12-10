// @vitest-environment happy-dom
// Customs, round thirty-five (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on what a run writes into Notes. A run
// in Client Atlas that writes Atlas's price into a Notes note used to leave it where a later run in Client Birch could
// search Notes and read it. Now the note is recorded as written in Atlas (the Agent's `stream:rooms` record), and a run in
// any other Room, or the hallway, never gets it from Notes and cannot read, change or delete it by its id.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { keptOut } from "../src/core/customs-carried";
import { NOTES_APP, UNKNOWN_ROOM, isNotesAction, notesCallStop, notesCustomsNote, readNotesRooms, recordNoteWrite, wallNotesOutput } from "../src/core/customs-notes";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import { ROOMS_KEY, roomsByNote } from "../src/core/stream/rooms";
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
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

/** A small Notes app: create, search, list, update and delete, on an in-memory list. */
function notesPlatform() {
  const notes: { id: string; text: string }[] = [{ id: "n_shared1", text: "Shared: Birch brief, last quote 9% off" }];
  let seq = 0;
  const p = new FakePlatform({
    actions: ["notes.create.v1", "notes.search.v1", "notes.list.v1", "notes.update.v1", "notes.delete.v1"].map((id) => action(id, id.includes("search") || id.includes("list") ? "none" : "local")),
    invoke: async (a, input) => {
      const i = (input ?? {}) as { id?: string; text?: string; query?: string };
      if (a === "notes.create.v1") {
        const n = { id: `n_new${++seq}`, text: i.text ?? "" };
        notes.push(n);
        return { status: "ok", output: { id: n.id, note: n } };
      }
      if (a === "notes.search.v1" || a === "notes.list.v1") return { status: "ok", output: { notes: notes.map((n) => ({ ...n })) } };
      if (a === "notes.update.v1") {
        const n = notes.find((x) => x.id === i.id);
        if (n && typeof i.text === "string") n.text = i.text;
        return { status: "ok", output: { note: n } };
      }
      if (a === "notes.delete.v1") return { status: "ok", output: { deleted: true } };
      return { status: "ok", output: {} };
    },
  });
  return { p, notes };
}

/** A run in Atlas writes Atlas's price into a new note. */
async function writeInAtlas(p: FakePlatform) {
  p.script.push([tool("t1", "notes__create__v1", { text: ATLAS_PRICE }), done("tool_use")], [text("Saved it."), done()]);
  return await runTurn(p, { text: "Save the Atlas pricing to Notes", options: opts(inAtlas) });
}

describe("walls on Notes (pure)", () => {
  const rooms = roomsByNote([{ noteId: "n_a", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);

  it("covers only the Notes app's own actions", () => {
    expect(isNotesAction({ id: "notes.search.v1", appId: NOTES_APP })).toBe(true);
    expect(isNotesAction({ id: "notes.search.v1", appId: "dev.mini.other" })).toBe(false);
    expect(isNotesAction({ id: "web.fetch.v1", appId: NOTES_APP })).toBe(false);
  });

  it("stops a call by id on a note written in another Room, and nothing else", () => {
    expect(notesCallStop(rooms, "notes.update.v1", { id: "n_a", text: "x" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "n_a", kind: "notes", count: 1 });
    expect(notesCallStop(rooms, "notes.delete.v1", { id: "n_a" }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id, kind: "notes" });
    expect(notesCallStop(rooms, "notes.revisions.list.v1", { id: "n_a" }, BIRCH)).toMatchObject({ room: ATLAS.id });
    // Its own Room, a shared note, a call that names no note, or no Room at all: no stop.
    expect(notesCallStop(rooms, "notes.update.v1", { id: "n_a" }, ATLAS)).toBeUndefined();
    expect(notesCallStop(rooms, "notes.update.v1", { id: "n_other" }, BIRCH)).toBeUndefined();
    expect(notesCallStop(rooms, "notes.create.v1", { id: "n_a" }, BIRCH)).toBeUndefined();
    expect(notesCallStop(rooms, "notes.update.v1", { id: "n_a" }, undefined)).toBeUndefined();
    // A record that cannot be read stops every call by id, naming no Room.
    expect(notesCallStop(undefined, "notes.update.v1", { id: "n_x" }, BIRCH)).toMatchObject({ room: UNKNOWN_ROOM });
    expect(notesCallStop(undefined, "notes.update.v1", { id: "n_x" }, undefined)).toBeUndefined();
  });

  it("takes notes from another Room out of lists, widget items and fields, counting them per Room", () => {
    const out = { notes: [{ id: "n_a", text: ATLAS_PRICE }, { id: "n_s", text: "shared" }], total: 2 };
    const w = wallNotesOutput(rooms, out, BIRCH);
    expect(JSON.stringify(w.output)).not.toContain("12%");
    expect(JSON.stringify(w.output)).toContain("shared");
    expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "n_a", kind: "notes", count: 1 }]);
    const widget = { kind: "list", items: [{ id: "n_a", title: "Atlas pricing" }, { id: "n_s", title: "Shared" }] };
    expect(JSON.stringify(wallNotesOutput(rooms, widget, HALLWAY_ROOM).output)).not.toContain("Atlas");
    expect(wallNotesOutput(rooms, { note: { id: "n_a", text: ATLAS_PRICE } }, BIRCH).output).toEqual({});
    expect(wallNotesOutput(rooms, { id: "n_a", text: ATLAS_PRICE }, BIRCH).output).toEqual({ customs: "This note is kept in another room." });
    // In its own Room, or with no Room, the output is the same object, untouched.
    expect(wallNotesOutput(rooms, out, ATLAS)).toEqual({ output: out, stops: [] });
    expect(wallNotesOutput(rooms, out, undefined)).toEqual({ output: out, stops: [] });
    // A record that cannot be read holds back what looks like a note.
    const unread = wallNotesOutput(undefined, out, BIRCH);
    expect(unread.output).toEqual({ notes: [], total: 2 });
    expect(unread.stops).toEqual([{ room: UNKNOWN_ROOM, itemId: "n_a", kind: "notes", count: 2 }]);
  });

  it("records a write in a Room, never in the hallway or with no Room", async () => {
    const kv = new MemoryKv();
    expect(await recordNoteWrite(kv, "notes.create.v1", { text: "x" }, { id: "n_1" }, ATLAS, 5)).toBe("n_1");
    expect(await recordNoteWrite(kv, "notes.update.v1", { id: "n_2", text: "x" }, { note: { id: "n_2" } }, BIRCH, 6)).toBe("n_2");
    expect(await recordNoteWrite(kv, "notes.create.v1", { text: "x" }, { id: "n_3" }, HALLWAY_ROOM, 7)).toBeUndefined();
    expect(await recordNoteWrite(kv, "notes.create.v1", { text: "x" }, { id: "n_4" }, undefined, 8)).toBeUndefined();
    expect(await recordNoteWrite(kv, "notes.search.v1", { id: "n_5" }, {}, ATLAS, 9)).toBeUndefined();
    const map = await readNotesRooms(kv);
    expect([...(map?.keys() ?? [])].sort()).toEqual(["n_1", "n_2"]);
    expect(map?.get("n_1")).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
    expect(await readNotesRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
  });

  it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
    const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "n_a", kind: "notes" as const, count: 2 };
    expect(stopKey(stop)).toBe(`notes:${ATLAS.id}`);
    expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
    expect(cleanStop({ ...stop, kind: "other" })).toBeUndefined();
    expect(customsChipText(stop)).toBe("2 notes in Notes written in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText({ ...stop, count: 1 })).toBe("1 note in Notes written in Client Atlas stays there. The agent did not see it.");
    expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, notes: 2 })]);
    expect(notesCustomsNote(stop)).toContain("2 notes written in another room (Client Atlas) were left out");
    expect(notesCustomsNote(stop, { refused: true })).toContain("so the call was not made");
  });
});

describe("walls on Notes in a run", () => {
  it("records a note a run writes in Atlas, and keeps it from a run in Birch", async () => {
    const { p, notes } = notesPlatform();
    await writeInAtlas(p);
    expect(notes.at(-1)?.text).toBe(ATLAS_PRICE);
    expect(roomsByNote((await p.store.get(ROOMS_KEY)) as never).get("n_new1")).toMatchObject({ room: ATLAS.id });

    const from = p.requests.length;
    p.script.push([tool("t2", "notes__search__v1", { query: "pricing" }), done("tool_use")], [text("Found the Birch brief."), done()]);
    const r = await runTurn(p, { text: "Search my notes for pricing", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).not.toContain("n_new1");
    expect(out).toContain("9% off");
    expect(out).toContain("1 note written in another room (Client Atlas) was left out of this result.");
    const step = r.run.steps.find((s) => s.action === "notes.search.v1");
    expect(step?.customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "n_new1", kind: "notes", count: 1 });
    expect(JSON.stringify(step?.output)).not.toContain("12%");
  });

  it("never sends a change, delete or read by id on Atlas's note from Birch or the hallway", async () => {
    const { p, notes } = notesPlatform();
    await writeInAtlas(p);
    const before = p.invocations.length;
    p.script.push(
      [tool("t3", "notes__update__v1", { id: "n_new1", text: "Birch: 9% off" }), tool("t4", "notes__delete__v1", { id: "n_new1" }), done("tool_use")],
      [text("Could not."), done()],
    );
    const r = await runTurn(p, { text: "Overwrite the pricing note", options: opts(inBirch) });
    expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
    expect(notes.find((n) => n.id === "n_new1")?.text).toBe(ATLAS_PRICE);
    const stops = r.run.steps.filter((s) => s.customs);
    expect(stops).toHaveLength(1); // one chip per Room per run
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(2);
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This note was written in another room (Client Atlas) and stays there, so the call was not made.");

    p.script.push([tool("t5", "notes__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
    const from = p.requests.length;
    await runTurn(p, { text: "List my notes", options: opts(inHallway) });
    expect(sent(p, from)).not.toContain("12%");
  });

  it("lets Atlas read its own note, and changes nothing with no Room", async () => {
    const { p } = notesPlatform();
    await writeInAtlas(p);
    p.script.push([tool("t6", "notes__search__v1", { query: "pricing" }), done("tool_use")], [text("Here."), done()]);
    let from = p.requests.length;
    const own = await runTurn(p, { text: "Search my notes", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("12%");
    expect(own.run.steps.some((s) => s.customs)).toBe(false);

    p.script.push([tool("t7", "notes__search__v1", { query: "pricing" }), done("tool_use")], [text("Here."), done()]);
    from = p.requests.length;
    const off = await runTurn(p, { text: "Search my notes", options: opts() });
    expect(sent(p, from)).toContain("12%");
    expect(off.run.steps.some((s) => s.customs)).toBe(false);
  });

  it("does not record a note written in the hallway, so it stays shared", async () => {
    const { p } = notesPlatform();
    p.script.push([tool("t8", "notes__create__v1", { text: "A shared reminder" }), done("tool_use")], [text("Saved."), done()]);
    await runTurn(p, { text: "Save a reminder", options: opts(inHallway) });
    expect(await p.store.get(ROOMS_KEY)).toBeUndefined();
  });
});

describe("the chip for notes in Notes", () => {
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
  const stop: Step = { id: "step_1", kind: "tool", action: "notes.search.v1", title: "Search notes", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "n_new1", kind: "notes", count: 1 } } as Step;
  const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What did we quote Atlas?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

  it("says what stayed in Notes, offers only asking in that Room, and refuses a bring", async () => {
    const { c, askInRoom } = makeController();
    c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    expect(root.textContent).toContain("1 note in Notes written in Client Atlas stays there. The agent did not see it.");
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
