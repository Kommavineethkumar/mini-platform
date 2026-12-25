// @vitest-environment happy-dom
// Consolidated Agent Customs test suite (helpers, notes, pane-apps, panes, paste-aside, paste-panes, paste, replies, results, send-note-back, stores, terminal).
import { compactConversation } from "../src/core/compact";
import { carriedWords, carryingLines, carryingNotice, cleanCarrying, keptOut, type Carrying } from "../src/core/customs-carried";
import { EDITOR_APP, FILES_ROOMS_KEY, roomsByFile } from "../src/core/customs-files";
import { helperBorderWords, helperCarry, helperStops } from "../src/core/customs-helpers";
import { NOTES_APP, UNKNOWN_ROOM, isNotesAction, notesCallStop, notesCustomsNote, readNotesRooms, recordNoteWrite, wallNotesOutput } from "../src/core/customs-notes";
import { asPaneStop, paneAppsCallStop, paneFileRooms, paneSessionRooms, reachedPaneFileNote, wallPaneAppsOutput } from "../src/core/customs-pane-apps";
import { PANES_BROWSER, PANES_KEY, PANES_NOTES, UNKNOWN_PANES_ROOM, notePanes, panesCallStop, panesCustomsNote, readPaneRooms, wallPanesOutput } from "../src/core/customs-panes";
import { PASTE_RUN, PasteProbe, matchSources, pasteCrossing, pasteCrossingWithPanes, pasteLine, pasteWords, turnSources, withPasteBack, withoutPaste, type PaneAnswer, type PasteMatches } from "../src/core/customs-paste";
import { admittedFrom, bringKeptAcross, bringResultsAcross, customsReplyNote, customsResultNote, movedWords, sendBack, tagMessage, tagReply, tagResults, undoSendBack, walledHistory } from "../src/core/customs-results";
import { STORES_ROOMS_KEY, UNKNOWN_STORES_ROOM, isStoreAction, isStoreWrite, readStoreRooms, readStoresRooms, recordStoreWrite, storesCallStop, storesCustomsNote, wallStoresOutput, writtenItems } from "../src/core/customs-stores";
import { TERMINAL_APP, TERMINAL_ROOMS_KEY, UNKNOWN_TERMINAL_ROOM, commandWords, isTerminalAction, namedWalledFile, readSessionRooms, readTerminalRooms, recordSessionUse, terminalCallStop, terminalCustomsNote, wallTerminalOutput } from "../src/core/customs-terminal";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, MemoryEngine, bringLabel, cleanStop, customsChipText, recall, sendBackLabel, stopKey, type MemoryContext, type Who } from "../src/core/memory";
import type { SideAnswer } from "../src/core/side-chat";
import { AgentStore, MemoryKv } from "../src/core/store";
import { ROOMS_KEY, roomsByNote } from "../src/core/stream/rooms";
import type { ContentBlock, Conversation, ModelMessage, Run, Step } from "../src/core/types";
import { CustomsCarrying } from "../src/ui/CustomsCarrying";
import { MemorySheet } from "../src/ui/MemorySheet";
import { SideChat } from "../src/ui/SideChat";
import { useCtl } from "../src/ui/common";
import { Controller, type UiState } from "../src/ui/controller";
import { Composer, StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, think, tool } from "./fake";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { must } from "./stainCardHarness";
describe("Customs · helpers", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const NONE = { notes: 0, results: 0, replies: 0, messages: 0 };
  const ATLAS_PRICE = "Atlas pricing: 400 seats at 12% off, renewal 1 June";

  const atlas = (over: Partial<Carrying> = {}): Carrying => ({ room: ATLAS.id, roomName: ATLAS.name, here: { ...NONE, notes: 1 }, shared: NONE, brought: [], ...over });
  const childIn = (room: { id: string; name?: string }, results: number, more: Record<string, unknown> = {}) => ({ carrying: { room: room.id, roomName: room.name, here: NONE, shared: NONE, brought: [], read: { ...NONE, results }, ...more } });

  describe("helperCarry (pure)", () => {
    it("folds a helper's reads into the parent's record and leaves the record given as it was", () => {
      const parent = atlas();
      const next = helperCarry(parent, childIn(ATLAS, 3));
      expect(next.helpers).toEqual({ runs: 1, read: { ...NONE, results: 3 } });
      expect(parent.helpers).toBeUndefined();
      const two = helperCarry(next, childIn(ATLAS, 2));
      expect(two.helpers).toEqual({ runs: 2, read: { ...NONE, results: 5 } });
      expect(two.here).toEqual(parent.here);
    });

    it("counts a helper's own helpers too, so the count reaches the top", () => {
      const child = childIn(ATLAS, 1, { helpers: { runs: 2, read: { ...NONE, results: 4 } } });
      expect(helperCarry(atlas(), child).helpers).toEqual({ runs: 3, read: { ...NONE, results: 5 } });
    });

    it("says nothing for a helper in another Room or with no record", () => {
      const parent = atlas();
      expect(helperCarry(parent, childIn(BIRCH, 3))).toBe(parent);
      expect(helperCarry(parent, {})).toBe(parent);
      expect(helperCarry(parent, { carrying: "lots" })).toBe(parent);
      expect(helperCarry(parent, { carrying: { room: 7 } })).toBe(parent);
    });

    it("keeps the record through storage, and drops a broken one", () => {
      const stored = cleanCarrying(JSON.parse(JSON.stringify(helperCarry(atlas(), childIn(ATLAS, 2)))));
      expect(stored?.helpers).toEqual({ runs: 1, read: { ...NONE, results: 2 } });
      expect(cleanCarrying({ ...atlas(), helpers: { runs: 0, read: { results: 9 } } })?.helpers).toBeUndefined();
      expect(cleanCarrying({ ...atlas(), helpers: { runs: 2, read: { results: -1, notes: "x" } } })?.helpers).toEqual({ runs: 2, read: NONE });
      expect(cleanCarrying({ ...atlas(), helpers: "many" })?.helpers).toBeUndefined();
    });
  });

  describe("helperStops (pure)", () => {
    it("lifts only the stops that never offer a bring, cleaned", () => {
      const steps = [
        { customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "n_b1", kind: "notes", count: 1 } },
        { customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "f1a2b3", kind: "files", count: 2 } },
        { customs: { room: BIRCH.id, itemId: "n_mem1" } },
        { customs: { room: BIRCH.id, itemId: "conv_1", kind: "results", count: 1 } },
        { customs: { room: "bad id!", itemId: "x", kind: "notes" } },
        {},
      ];
      expect(helperStops({ steps }).map((s) => s.kind)).toEqual(["notes", "files"]);
      expect(helperStops({})).toEqual([]);
    });

    it("says that a helper reached for it, by count and Room only", () => {
      expect(helperBorderWords({ room: BIRCH.id, roomName: BIRCH.name, itemId: "f1a2b3", kind: "files", count: 2 })).toBe("A helper reached for 2 workspace files kept in Client Birch");
      expect(helperBorderWords({ room: BIRCH.id, itemId: "n_b1", kind: "notes", count: 1 })).toBe("A helper reached for 1 note kept in another room");
    });
  });

  describe("the words", () => {
    it("the panel has a line for the helpers", () => {
      const c = helperCarry(helperCarry(atlas(), childIn(ATLAS, 3)), childIn(ATLAS, 9));
      expect(carryingLines(c).lines.find((l) => l.kind === "helpers")?.text).toBe("2 helpers read as they worked: 12 tool results, kept in Client Atlas.");
      expect(carryingLines(helperCarry(atlas(), childIn(ATLAS, 0))).lines.find((l) => l.kind === "helpers")?.text).toBe("1 helper worked in Client Atlas and read nothing.");
      const hall: Carrying = { room: HALLWAY, here: NONE, shared: NONE, brought: [], helpers: { runs: 1, read: { ...NONE, results: 1 } } };
      expect(carryingLines(hall).lines.map((l) => l.text)).toEqual(["1 helper read as it worked: 1 tool result, kept in no room."]);
      expect(carryingLines(atlas()).lines.some((l) => l.kind === "helpers")).toBe(false);
    });

    it("the composer's notice leaves the helpers' counts to the run page", () => {
      const c = helperCarry(atlas({ read: { ...NONE, results: 1 } }), childIn(ATLAS, 3));
      expect(carryingLines(c).lines.some((l) => l.kind === "helpers")).toBe(true);
      expect(carryingNotice(c)).toBe("This run is using only Client Atlas and things not in any room.");
      expect(carryingNotice(helperCarry(atlas(), childIn(ATLAS, 0)))).toBe("This run is using only Client Atlas and things not in any room.");
    });

    it("the run page shows the helpers' line and the lifted stop", () => {
      const el = document.createElement("div");
      document.body.append(el);
      try {
        const steps = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "n_b1", kind: "notes", count: 1 } }] as unknown as Step[];
        render(<CustomsCarrying run={{ carrying: helperCarry(atlas(), childIn(ATLAS, 2)), steps }} />, el);
        expect(el.textContent).toContain("1 helper read as it worked: 2 tool results, kept in Client Atlas.");
        expect(el.textContent).toContain("Stayed in Client Birch: 1 note. The agent did not see it.");
      } finally {
        render(null, el);
        el.remove();
      }
    });
  });

  describe("a run that delegates", () => {
    /** Notes with one shared note; a run in Birch writes Birch's price into a new one. */
    function notesPlatform() {
      const notes: { id: string; text: string }[] = [{ id: "n_shared1", text: "Shared: team holidays" }];
      let seq = 0;
      return new FakePlatform({
        actions: [action("notes.create.v1", "local"), action("notes.search.v1", "none"), action("web.fetch.v1", "none", "web")],
        invoke: async (a, input) => {
          const i = (input ?? {}) as { text?: string };
          if (a === "notes.create.v1") {
            const n = { id: `n_new${++seq}`, text: i.text ?? "" };
            notes.push(n);
            return { status: "ok", output: { id: n.id, note: n } };
          }
          if (a === "notes.search.v1") return { status: "ok", output: { notes: notes.map((n) => ({ ...n })) } };
          return { status: "ok", output: { text: "a page" } };
        },
      });
    }
    it("in a Room: the helper's reads and its stop at the border join the parent, and nothing of the other Room reaches either", async () => {
      const p = notesPlatform();
      p.script.push([tool("w1", "notes__create__v1", { text: ATLAS_PRICE.replace("Atlas", "Birch") }), done("tool_use")], [text("Saved."), done()]);
      await runTurn(p, { text: "Save the Birch pricing", options: opts(inBirch) });

      const from = p.requests.length;
      p.script.push(
        [tool("d1", "delegate", { task: "Search my notes for pricing and fetch the Atlas portal" }), done("tool_use")],
        [tool("c1", "notes__search__v1", { query: "pricing" }), tool("c2", "web__fetch__v1", { url: "https://atlas.example" }), done("tool_use")],
        [text("Found the shared note and the page."), done()],
        [text("Done."), done()],
      );
      const r = await runTurn(p, { text: "Compare pricing", options: opts(inAtlas) });
      const child = r.run.steps.find((s) => s.subRunId);
      expect(child).toBeDefined();
      expect(r.run.carrying?.helpers).toEqual({ runs: 1, read: { ...NONE, results: 2 } });
      // The helper's stop is the parent's own chip now, once, saying a helper reached for it.
      const border = r.run.steps.filter((s) => s.customs);
      expect(border).toHaveLength(1);
      expect(border[0]?.customs).toMatchObject({ room: BIRCH.id, roomName: BIRCH.name, kind: "notes", count: 1 });
      expect(border[0]?.summary).toBe("A helper reached for 1 note kept in Client Birch");
      expect(carryingNotice(r.run.carrying as Carrying, r.run.steps.map((s) => s.customs).filter(Boolean), true)).toBe(
        "Kept out: 1 note from Client Birch. The agent did not see it. This run used only Client Atlas and things not in any room.",
      );
      // Nothing of Birch's note reached the helper's model, the parent's, or the record.
      const sent = JSON.stringify(p.requests.slice(from).map((q) => [q.system, q.messages]));
      expect(sent).not.toContain("12% off");
      expect(JSON.stringify(r.run.carrying)).not.toContain("12%");
    });

    it("with no Room (the lab off): nothing is recorded and no chip is added", async () => {
      const p = notesPlatform();
      p.script.push(
        [tool("d1", "delegate", { task: "Fetch the portal" }), done("tool_use")],
        [tool("c1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")],
        [text("Fetched."), done()],
        [text("Done."), done()],
      );
      const r = await runTurn(p, { text: "Look", options: opts() });
      expect(r.run.steps.some((s) => s.subRunId)).toBe(true);
      expect(r.run.carrying).toBeUndefined();
      expect(r.run.steps.some((s) => s.customs)).toBe(false);
    });
  });
});

describe("Customs · notes", () => {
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
});

describe("Customs · pane-apps", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name, workspace: "w" } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name, workspace: "w" } };
  const inHallway = { context: { room: HALLWAY, workspace: "w" } };
  const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
  const PINNED = "briefs/Atlas pricing.md";
  /** The shell's `room` message: the window in Birch; Atlas holds a pinned Editor file and a Terminal session. */
  const SHELL_ROOM = {
    ...BIRCH,
    panes: [
      { ...ATLAS, items: [{ app: EDITOR_APP, id: PINNED }, { app: TERMINAL_APP, id: "pty_atlas" }] },
      { ...BIRCH, items: [{ app: EDITOR_APP, id: "briefs/birch-brief.md" }, { app: TERMINAL_APP, id: "pty_birch" }] },
    ],
  };
  const here = (room: { id: string; name?: string }) => ({ room, workspace: "w" });
  const sent = (p: FakePlatform) => JSON.stringify(p.requests.map((r) => [r.system, r.messages]));
  /** The calls the model made: the loop's own look for instruction files (AGENTS.md and the like) and hooks left out. */
  const calls = (p: FakePlatform) => p.invocations.filter((x) => !/((AGENTS?|CLAUDE)\.md|\.mini\/hooks\.json)$/.test(String((x.input as { path?: unknown } | undefined)?.path ?? ""))).map((x) => x.action);

  async function panes() {
    const kv = new MemoryKv();
    await notePanes(kv, SHELL_ROOM);
    const rooms = await readPaneRooms(kv); if (!rooms) throw new Error("no panes record"); return rooms;
  }

  /** Files, the Editor and the Terminal on fake data: Atlas's price is in the pinned file and in Atlas's shell. */
  function platform() {
    const files = new Map<string, string>([[PINNED, ATLAS_PRICE], ["briefs/birch-brief.md", "Birch brief: last quote 9% off"]]);
    const screens = new Map<string, string>([["pty_atlas", `$ cat "${PINNED}"\n${ATLAS_PRICE}\n`], ["pty_birch", "$ ls\nbirch-brief.md\n"]]);
    const p = new FakePlatform({
      actions: [
        action("files.list.v1"), action("files.read.v1"), action("editor.read.v1"),
        action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local"), action("terminal.clear.v1", "local"),
      ],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { path?: string; sessionId?: string; data?: string };
        if (a === "files.list.v1") return { status: "ok", output: { path: "briefs", entries: [...files.keys()].map((k) => ({ path: k, name: k.split("/").pop(), kind: "file", size: 1 })) } };
        if (a === "files.read.v1" || a === "editor.read.v1") return { status: "ok", output: { path: i.path, content: files.get(i.path ?? "") ?? "", size: 1 } };
        if (a === "terminal.sessions.v1") return { status: "ok", output: { sessions: [...screens.keys()].map((id) => ({ id, title: `shell ${id}`, cwd: "/w", status: "running" })) } };
        if (a === "terminal.output.v1") return { status: "ok", output: { sessionId: i.sessionId, text: screens.get(i.sessionId ?? "") ?? "" } };
        if (a === "terminal.input.v1") return { status: "ok", output: { ok: true, sessionId: i.sessionId } };
        if (a === "terminal.clear.v1") return { status: "ok", output: { cleared: true } };
        return { status: "ok", output: {} };
      },
    });
    return p;
  }

  describe("walls on Terminal and Editor panes (pure)", () => {
    it("reads the pinned files and the sessions each Room holds from the panes record, a path with spaces included", async () => {
      const rooms = await panes();
      const files = paneFileRooms(rooms); if (!files) throw new Error("no pinned files");
      expect([...files.values()]).toEqual(expect.arrayContaining([expect.objectContaining({ path: PINNED, room: ATLAS.id, roomName: ATLAS.name })]));
      const sessions = paneSessionRooms(rooms); if (!sessions) throw new Error("no sessions");
      expect(sessions.get("pty_atlas")).toMatchObject({ room: ATLAS.id });
      expect(paneFileRooms(undefined)).toBeUndefined();
      expect(paneSessionRooms(undefined)).toBeUndefined();
      // An id with a control character or a space at either end is still dropped.
      const kv = new MemoryKv();
      await notePanes(kv, { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: EDITOR_APP, id: " a.md" }, { app: EDITOR_APP, id: "b\n.md" }, { app: EDITOR_APP, id: "Résumé ok.md" }] }] });
      const kept = JSON.stringify(await kv.get(PANES_KEY));
      expect(kept).toContain("Résumé ok.md");
      expect(kept).not.toContain(" a.md");
      expect(kept).not.toContain("b\\n.md");
    });

    it("stops a Files, Editor or Terminal call that names a file or shell the person put in another Room, and nothing else", async () => {
      const rooms = await panes();
      const fileStop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 };
      expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: "briefs/atlas PRICING.md" }, here(BIRCH))).toEqual({ stop: fileStop });
      expect(paneAppsCallStop(rooms, { id: "editor.read.v1", appId: EDITOR_APP }, { path: PINNED }, here(HALLWAY_ROOM))).toEqual({ stop: fileStop });
      expect(paneAppsCallStop(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_atlas" }, here(BIRCH))).toEqual({ stop: { ...fileStop, itemId: "session" } });
      expect(paneAppsCallStop(rooms, { id: "terminal.input.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", data: `cat "Atlas pricing.md"` }, here(BIRCH))).toEqual({ stop: fileStop });
      expect(paneAppsCallStop(rooms, { id: "terminal.input.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", data: "grep -r seats ." }, here(BIRCH))).toEqual({ stop: fileStop, reached: true });
      expect(paneAppsCallStop(rooms, { id: "terminal.clear.v1", appId: TERMINAL_APP }, {}, here(BIRCH))).toEqual({ noSession: true });
      // Its own Room, what Birch holds, other apps, and a run with no Room: no stop.
      expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: PINNED }, here(ATLAS))).toBeUndefined();
      expect(paneAppsCallStop(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch" }, here(BIRCH))).toBeUndefined();
      expect(paneAppsCallStop(rooms, { id: "notes.get.v1", appId: "dev.mini.notes" }, { path: PINNED }, here(BIRCH))).toBeUndefined();
      expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: PINNED }, undefined)).toBeUndefined();
      // A record that cannot be read stops a call that names a path or a session, naming no Room.
      expect(paneAppsCallStop(undefined, { id: "files.read.v1", appId: "dev.mini.files" }, { path: "x.md" }, here(BIRCH))).toMatchObject({ stop: { room: UNKNOWN_PANES_ROOM } });
    });

    it("takes them out of what comes back, and leaves out output lines that name the file", async () => {
      const rooms = await panes();
      const list = wallPaneAppsOutput(rooms, { id: "files.list.v1", appId: "dev.mini.files" }, { entries: [{ path: PINNED }, { path: "briefs/birch-brief.md" }] }, here(BIRCH));
      expect(list.output).toEqual({ entries: [{ path: "briefs/birch-brief.md" }] });
      expect(list.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 }]);
      const read = wallPaneAppsOutput(rooms, { id: "editor.read.v1", appId: EDITOR_APP }, { path: PINNED, content: ATLAS_PRICE }, here(BIRCH));
      expect(JSON.stringify(read.output)).not.toContain("400 seats");
      const sessions = wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, { sessions: [{ id: "pty_atlas", title: "Atlas" }, { id: "pty_birch" }] }, here(BIRCH));
      expect(sessions.output).toEqual({ sessions: [{ id: "pty_birch" }] });
      expect(sessions.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "panes", count: 1 }]);
      const lines = wallPaneAppsOutput(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", text: "briefs/Atlas pricing.md\nbriefs/birch-brief.md" }, here(BIRCH));
      expect((lines.output as { text: string }).text).toBe("briefs/birch-brief.md");
      // In Atlas, and with no Room, nothing changes.
      const same = { sessions: [{ id: "pty_atlas" }] };
      expect(wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, same, here(ATLAS)).output).toBe(same);
      expect(wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, same, undefined).output).toBe(same);
    });

    it("is a panes stop with its own words: the chip, the run page, the model and storage", () => {
      const file = asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "f_123", kind: "files", count: 2 });
      const session = asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 });
      expect(file).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 2 });
      expect(stopKey(file)).not.toBe(stopKey(session));
      expect(cleanStop(JSON.parse(JSON.stringify(session)))).toEqual(session);
      expect(customsChipText(file)).toBe("2 workspace files you put in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText(session)).toBe("1 terminal session you put in Client Atlas stays there. The agent did not see it.");
      expect(carriedWords(keptOut([file, session])[0])).toBe("2 workspace files and 1 terminal session");
      expect(panesCustomsNote(session, { refused: true })).toBe("This terminal session is one the person put in another room (Client Atlas), so the call was not made. Do not try to reach it another way; suggest the person ask in that room, or start a session of your own.");
      expect(panesCustomsNote(file)).toContain("2 workspace files the person put in another room (Client Atlas) were left out");
      expect(reachedPaneFileNote(file)).toContain("Name the files this task needs instead.");
      expect(JSON.stringify([file, session])).not.toContain("pricing");
    });

    it("draws the chip with Ask in that Room instead and no bring", () => {
      const step = { id: "s1", kind: "tool", action: "files.read.v1", title: "Kept at the border", status: "ok", summary: "Kept at the border", customs: asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "f_1", kind: "files", count: 1 }) } as unknown as Step;
      const root = document.createElement("div");
      render(<StepRow step={step} />, root);
      expect(root.querySelector("[aria-label='Workspace files you put in another room']")).not.toBeNull();
      expect(root.textContent).toContain("1 workspace file you put in Client Atlas stays there.");
      expect(root.textContent).not.toContain("Bring");
    });
  });

  describe("walls on Terminal and Editor panes in a run", () => {
    it("keeps Atlas's pinned file and shell from a Birch run: listed out, reads never sent", async () => {
      const p = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push(
        [tool("t1", "files__list__v1", {}), done("tool_use")],
        [tool("t2", "editor__read__v1", { path: PINNED }), done("tool_use")],
        [tool("t3", "terminal__sessions__v1", {}), done("tool_use")],
        [tool("t4", "terminal__output__v1", { sessionId: "pty_atlas" }), done("tool_use")],
        [tool("t5", "terminal__input__v1", { sessionId: "pty_birch", data: "cat 'briefs/Atlas pricing.md'" }), done("tool_use")],
        [text("I can only see Birch's brief."), done()],
      );
      const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
      const out = sent(p);
      expect(out).not.toContain("400 seats");
      expect(out).not.toContain("pty_atlas\\\",\\\"title");
      expect(out).toContain("birch-brief.md");
      expect(out).toContain("1 workspace file the person put in another room (Client Atlas) was left out of this result.");
      expect(out).toContain("This workspace file is one the person put in another room (Client Atlas), so the call was not made.");
      expect(out).toContain("This terminal session is one the person put in another room (Client Atlas), so the call was not made.");
      expect(calls(p)).toEqual(["files.list.v1", "terminal.sessions.v1"]);
      const chips = r.run.steps.filter((s) => s.customs).map((s) => s.customs);
      expect(chips).toEqual([
        { room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 },
        { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "panes", count: 1 },
      ]);
      expect(JSON.stringify(r.run.steps)).not.toContain("400 seats");
    });

    it("walls them from the hallway too, and lets Atlas and a run with no Room reach them", async () => {
      const hall = platform();
      await notePanes(hall.store, SHELL_ROOM);
      hall.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
      await runTurn(hall, { text: "Read the pricing file", options: opts(inHallway) });
      expect(calls(hall)).toEqual([]);
      expect(sent(hall)).not.toContain("400 seats");

      const own = platform();
      await notePanes(own.store, SHELL_ROOM);
      own.script.push([tool("t1", "terminal__output__v1", { sessionId: "pty_atlas" }), done("tool_use")], [text("ok"), done()]);
      await runTurn(own, { text: "Read the shell", options: opts(inAtlas) });
      expect(sent(own)).toContain("400 seats");

      const off = platform();
      await notePanes(off.store, SHELL_ROOM);
      off.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
      await runTurn(off, { text: "Read the pricing file", options: opts({ context: { workspace: "w" } }) });
      expect(sent(off)).toContain("400 seats");
    });

    it("follows the pane: moved out of Atlas, the file is no longer walled", async () => {
      const p = platform();
      await notePanes(p.store, SHELL_ROOM);
      await notePanes(p.store, { ...BIRCH, panes: [{ ...BIRCH, items: [{ app: EDITOR_APP, id: PINNED }] }] });
      p.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
      await runTurn(p, { text: "Read the pricing file", options: opts(inBirch) });
      expect(calls(p)).toEqual(["files.read.v1"]);
    });
  });
});

describe("Customs · panes", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const PORTAL = "https://atlas.example/portal";
  /** The shell's `room` message: the window in Birch; Atlas holds the portal tab and a note the person dragged in. */
  const SHELL_ROOM = {
    ...BIRCH,
    panes: [
      { ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_portal" }, { app: PANES_NOTES, id: "n_pricing" }] },
      { ...BIRCH, items: [{ app: PANES_BROWSER, id: "t_birch" }] },
    ],
  };
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  /** A Browser and a Notes app on fake data; the person's tabs are in Atlas, Birch and the hallway. */
  function platform() {
    const tabs = [
      { id: "t_portal", url: PORTAL, title: "Atlas portal: 400 seats, renews 1 June" },
      { id: "t_birch", url: "https://birch.example/quotes", title: "Birch quotes" },
      { id: "t_loose", url: "https://news.example", title: "Morning news" },
    ];
    const notes = [{ id: "n_pricing", text: "Atlas pricing: 400 seats at 12% off" }, { id: "n_shared", text: "Birch brief: last quote 9% off" }];
    const p = new FakePlatform({
      actions: [
        action("browser.tabs.list.v1", "none"), action("browser.read.v1", "none"), action("browser.tabs.group.v1", "local"),
        action("notes.list.v1", "none"), action("notes.get.v1", "none"),
      ],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { tabId?: string; id?: string };
        if (a === "browser.tabs.list.v1") return { status: "ok", output: { tabs: tabs.map((t) => ({ ...t })) } };
        if (a === "browser.read.v1") { const t = tabs.find((x) => x.id === i.tabId) ?? tabs[2]; return { status: "ok", output: { url: t.url, title: t.title, text: t.title } }; }
        if (a === "browser.tabs.group.v1") return { status: "ok", output: { grouped: 1 } };
        if (a === "notes.list.v1") return { status: "ok", output: { notes: notes.map((n) => ({ ...n })) } };
        if (a === "notes.get.v1") return { status: "ok", output: notes.find((n) => n.id === i.id) ?? {} };
        return { status: "ok", output: {} };
      },
    });
    return p;
  }

  describe("walls on panes (pure)", () => {
    it("records what each Room holds from the shell's room message only, and only a change", async () => {
      const kv = new MemoryKv();
      expect(await notePanes(kv, null)).toBe(false); // the lab off: nothing recorded
      expect(await notePanes(kv, { ...BIRCH })).toBe(false); // nothing in any Room, and nothing recorded before
      expect(await notePanes(kv, SHELL_ROOM, 5)).toBe(true);
      expect(await notePanes(kv, SHELL_ROOM, 6)).toBe(false);
      const map = await readPaneRooms(kv);
      expect(map?.get(`${PANES_BROWSER}\u0000t_portal`)).toEqual(ATLAS);
      expect(map?.get(`${PANES_NOTES}\u0000n_pricing`)).toEqual(ATLAS);
      expect(map?.has(`${PANES_BROWSER}\u0000t_loose`)).toBe(false);
      // The tab moved out of Atlas: the next message records less. A message with no Room (the lab off) changes nothing.
      expect(await notePanes(kv, { ...BIRCH, panes: [] }, 7)).toBe(true);
      expect(await notePanes(kv, null)).toBe(false);
      expect((await readPaneRooms(kv))?.size).toBe(0);
      expect(await readPaneRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
    });

    it("stops a call that names a tab or note in another Room, and nothing else", async () => {
      const kv = new MemoryKv();
      await notePanes(kv, SHELL_ROOM);
      const rooms = await readPaneRooms(kv);
      const browser = (id: string) => ({ id, appId: PANES_BROWSER });
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
      expect(panesCallStop(rooms, browser("browser.tabs.group.v1"), { groups: [{ name: "Work", tabIds: ["t_loose", "t_portal"] }] }, BIRCH)).toMatchObject({ room: ATLAS.id, itemId: "tab" });
      expect(panesCallStop(rooms, browser("browser.tabs.group.v1"), { ungroup: ["t_portal"] }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id });
      expect(panesCallStop(rooms, { id: "notes.get.v1", appId: PANES_NOTES }, { id: "n_pricing" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "note", kind: "panes", count: 1 });
      // Its own Room, the hallway's tab, a call naming none, another app, or no Room at all: no stop.
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, ATLAS)).toBeUndefined();
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_birch" }, BIRCH)).toBeUndefined();
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_loose" }, BIRCH)).toBeUndefined();
      expect(panesCallStop(rooms, browser("browser.read.v1"), {}, BIRCH)).toBeUndefined();
      expect(panesCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { id: "n_pricing" }, BIRCH)).toBeUndefined();
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, undefined)).toBeUndefined();
      // A Birch tab is walled from Atlas and from the hallway.
      expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_birch" }, HALLWAY_ROOM)).toMatchObject({ room: BIRCH.id });
      // A record that cannot be read stops a call that names a tab, naming no Room.
      expect(panesCallStop(undefined, browser("browser.read.v1"), { tabId: "t_x" }, BIRCH)).toMatchObject({ room: UNKNOWN_PANES_ROOM });
    });

    it("takes tabs and notes in another Room out of what the Browser and Notes return, counting them per Room", async () => {
      const kv = new MemoryKv();
      await notePanes(kv, SHELL_ROOM);
      const rooms = await readPaneRooms(kv);
      const list = { tabs: [{ id: "t_portal", url: PORTAL, title: "Atlas portal" }, { id: "t_loose", url: "https://news.example", title: "News" }] };
      const w = wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, BIRCH);
      expect(JSON.stringify(w.output)).not.toContain("atlas");
      expect(JSON.stringify(w.output)).toContain("News");
      expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 }]);
      expect(wallPanesOutput(rooms, { id: "notes.get.v1", appId: PANES_NOTES }, { id: "n_pricing", text: "12% off" }, HALLWAY_ROOM).output).toEqual({ customs: "This note is in another room." });
      // In its own Room, or with no Room, the output is the same object, untouched.
      expect(wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, ATLAS)).toEqual({ output: list, stops: [] });
      expect(wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, undefined)).toEqual({ output: list, stops: [] });
      // A record that cannot be read holds back what looks like a tab.
      const unread = wallPanesOutput(undefined, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, BIRCH);
      expect(unread.output).toEqual({ tabs: [] });
      expect(unread.stops).toEqual([{ room: UNKNOWN_PANES_ROOM, itemId: "tab", kind: "panes", count: 2 }]);
    });

    it("is a stop of its own kind: one chip per Room and app, read back from storage, counted at the border", () => {
      const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes" as const, count: 2 };
      expect(stopKey(stop)).toBe(`panes:${ATLAS.id}:tab`);
      expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
      expect(customsChipText(stop)).toBe("2 tabs you put in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText({ ...stop, itemId: "note", count: 1 })).toBe("1 note you put in Client Atlas stays there. The agent did not see it.");
      const kept = keptOut([stop, { ...stop, itemId: "note", count: 1 }]);
      expect(kept).toEqual([expect.objectContaining({ room: ATLAS.id, tabs: 2, notes: 1 })]);
      expect(carriedWords(kept[0])).toBe("1 note and 2 tabs");
      expect(panesCustomsNote(stop)).toContain("2 tabs the person put in another room (Client Atlas) were left out");
      expect(panesCustomsNote({ ...stop, count: 1 }, { refused: true })).toContain("so the call was not made");
    });
  });

  describe("walls on panes in a run", () => {
    it("keeps the Atlas portal tab out of a Birch run's tab list and never sends a read of it", async () => {
      const p = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push(
        [tool("t1", "browser__tabs__list__v1", {}), done("tool_use")],
        [tool("t2", "browser__read__v1", { tabId: "t_portal" }), done("tool_use")],
        [text("I can only see Birch's quotes."), done()],
      );
      const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
      const out = sent(p);
      expect(out).not.toContain("atlas.example");
      expect(out).not.toContain("400 seats");
      expect(out).not.toContain("t_portal\\\",\\\"url"); // the tab never reached the model as a row
      expect(out).toContain("Birch quotes");
      expect(out).toContain("1 tab the person put in another room (Client Atlas) was left out of this result.");
      expect(out).toContain("This tab is one the person put in another room (Client Atlas), so the call was not made.");
      expect(p.invocations.map((x) => x.action)).toEqual(["browser.tabs.list.v1"]);
      const stops = r.run.steps.filter((s) => s.customs);
      expect(stops).toHaveLength(1); // one chip per Room and app per run
      expect(stops[0].customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(1);
      expect(JSON.stringify(r.run.steps)).not.toContain("atlas.example");
    });

    it("walls a note the person put in Atlas from the hallway, and lets Atlas and a run with no Room read everything", async () => {
      const p = platform();
      await notePanes(p.store, SHELL_ROOM);
      p.script.push([tool("t3", "notes__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
      let from = p.requests.length;
      await runTurn(p, { text: "List my notes", options: opts(inHallway) });
      expect(sent(p, from)).not.toContain("12% off");
      expect(sent(p, from)).toContain("9% off");

      p.script.push([tool("t4", "browser__read__v1", { tabId: "t_portal" }), done("tool_use")], [text("Read."), done()]);
      from = p.requests.length;
      const own = await runTurn(p, { text: "Read the portal", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("400 seats");
      expect(own.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t5", "browser__tabs__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
      from = p.requests.length;
      const off = await runTurn(p, { text: "List tabs", options: opts() });
      expect(sent(p, from)).toContain("atlas.example");
      expect(off.run.steps.some((s) => s.customs)).toBe(false);
    });
  });

  describe("the chip for what the person put in another Room", () => {
    function makeController() {
      const kv = new Map<string, unknown>();
      const askInRoom = vi.fn(async () => ({ ok: true }));
      const listeners: ((r: unknown) => void)[] = [];
      const mini = {
        context: { workspace: "w" }, settings: {}, room: SHELL_ROOM,
        on: (ev: string, f: (r: unknown) => void) => { if (ev === "room") listeners.push(f); return () => {}; },
        kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
        model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
        actions: { list: async () => [] },
        ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
        invoke: vi.fn(async () => ({ status: "ok", output: {} })),
      };
      const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
      return { c, askInRoom, kv, listeners };
    }
    const stop: Step = { id: "step_1", kind: "tool", action: "browser.read.v1", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 } } as Step;
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What does the Atlas portal say?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

    it("records the shell's panes, says what stayed, offers only asking in that Room, and refuses a bring", async () => {
      const { c, askInRoom, kv, listeners } = makeController();
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(JSON.stringify(kv.get(PANES_KEY))).toContain("t_portal");
      // The shell says the tab left Atlas: the record follows.
      for (const f of listeners) f({ ...BIRCH });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(JSON.stringify(kv.get(PANES_KEY))).not.toContain("t_portal");

      c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      expect(root.textContent).toContain("1 tab you put in Client Atlas stays there. The agent did not see it.");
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

describe("Customs · paste-aside", () => {
  const ATLAS = "rm_atlas001";
  const BIRCH = "rm_birch001";
  const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats, renewal on 1 June";
  const PASTE = "Can you check this: birch was LAST quoted 9% off for 250 seats. Thanks";
  const ws: MemoryContext = { workspace: "w" };
  const IN_BIRCH: MemoryContext = { ...ws, room: BIRCH, roomName: "Client Birch" };
  const person: Who = { author: "person" };

  describe("the line's words for the side chat (pure)", () => {
    it("says the model answering here reads it, in a Room and in the hallway alike, never the words", () => {
      expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false }, "aside")).toBe("This paste matches a note kept in Client Birch. If you ask it, the model answering here reads it beside this chat.");
      // A side question is never kept, so the hallway's "every room can read it" does not apply.
      expect(pasteLine({ notes: 0, turns: 2, hallway: true }, "aside")).toBe("This paste matches words this chat kept in another room. If you ask it, the model answering here reads it beside this chat.");
      expect(pasteLine({ roomName: "Client Birch", notes: 0, turns: 0, hallway: false, selected: true }, "aside")).toBe("This paste matches text you selected in a pane in Client Birch. If you ask it, the model answering here reads it beside this chat.");
      // The message box keeps its own words.
      expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false })).toBe("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
    });
  });

  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => render(null, root));

  function stubMini(room?: { id: string; name: string; hallway?: true }) {
    const kv = new Map<string, unknown>();
    const sent: unknown[] = [];
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* (_c: string, _op: string, req: unknown) {
        sent.push(req);
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, sent };
  }
  const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" };

  function View({ c }: { c: Controller }) {
    useCtl(c);
    return <SideChat c={c} onClose={() => {}} />;
  }

  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const box = () => must(root.querySelector("textarea"), "question box");
  const line = () => root.querySelector("[data-customs-paste]");
  const press = async (label: string) => {
    const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
    await act(async () => { b.click(); });
  };
  const paste = async (words: string, at = box().value.length, end = at) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
    await act(async () => {
      box().setSelectionRange(at, end);
      box().dispatchEvent(e);
      box().setRangeText(words, at, end, "end");
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  };
  const typeIn = async (text: string) => {
    await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });
  };

  async function setup(room?: { id: string; name: string; hallway?: true }) {
    const { mini, sent } = stubMini(room);
    const c = new Controller(mini as never, init as never);
    await c.load({ openLast: false });
    await c.memory.save({ text: BIRCH_NOTE }, IN_BIRCH, person);
    await act(async () => { render(<View c={c} />, root); });
    return { c, sent };
  }

  describe("the side chat's question box (controller and SideChat)", () => {
    it("says so under the box in Atlas, takes it out and puts it back on the person's press, and sends nothing", async () => {
      const { c, sent } = await setup({ id: ATLAS, name: "Client Atlas" });
      await typeIn("Is this right? ");
      await paste(PASTE);
      const said = must(line(), "line").textContent ?? "";
      expect(said).toContain("This paste matches a note kept in Client Birch. If you ask it, the model answering here reads it beside this chat.");
      expect(said).not.toContain("250 seats");
      await press("Take it out");
      expect(box().value).toBe("Is this right? ");
      expect(must(line(), "line").textContent).toContain("Taken out of your question.");
      await press("Put it back");
      expect(box().value).toBe(`Is this right? ${PASTE}`);
      expect(must(line(), "line").textContent).toContain("Client Birch");
      await press("Keep it");
      expect(line()).toBeNull();
      expect(box().value).toBe(`Is this right? ${PASTE}`);
      // The check itself asks no model.
      expect(sent).toHaveLength(0);
      c.dispose();
    });

    it("removes only the exact new paste before identical words already in the draft", async () => {
      const { c, sent } = await setup({ id: ATLAS, name: "Client Atlas" });
      const head = "Please check: ";
      const tail = ` Notes already in the draft: ${PASTE}`;
      const before = `${head}[replace]${tail}`;
      await typeIn(before);
      try {
        await paste(PASTE, head.length, head.length + "[replace]".length);
        expect(box().value).toBe(`${head}${PASTE}${tail}`);
        expect(line()).not.toBeNull();
        await press("Take it out");
        expect(box().value).toBe(`${head}${tail}`);
        await press("Put it back");
        expect(box().value).toBe(`${head}${PASTE}${tail}`);
        expect(sent).toHaveLength(0);
      } finally { c.dispose(); }
    });

    it("goes once the person edits the paste away or asks, and the question is never held back", async () => {
      const { c } = await setup({ id: ATLAS, name: "Client Atlas" });
      await paste(PASTE);
      expect(line()).not.toBeNull();
      await typeIn("something else");
      expect(line()).toBeNull();
      await paste(PASTE);
      expect(line()).not.toBeNull();
      const asked: string[] = [];
      c.askAside = async (q: string): Promise<SideAnswer> => { asked.push(q); return { ok: true, text: "ok" }; };
      await act(async () => { must(root.querySelector("form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await settle();
      expect(asked).toEqual([`something else${PASTE}`]);
      expect(box().value).toBe("");
      expect(line()).toBeNull();
      c.dispose();
    });

    it("shows nothing with the lab off, in Birch itself, or for a paste that matches nothing kept elsewhere", async () => {
      const off = await setup();
      await paste(PASTE);
      expect(line()).toBeNull();
      off.c.dispose();
      render(null, root);
      const birch = await setup({ id: BIRCH, name: "Client Birch" });
      await paste(PASTE);
      expect(line()).toBeNull();
      birch.c.dispose();
      render(null, root);
      const atlas = await setup({ id: ATLAS, name: "Client Atlas" });
      await paste("Atlas pricing is 400 seats at 12% off with renewal on 1 June");
      expect(line()).toBeNull();
      atlas.c.dispose();
    });

    it("in the hallway, says the same: only the model answering here reads it", async () => {
      const { c } = await setup({ id: "", name: "", hallway: true });
      await paste(PASTE);
      expect(must(line(), "line").textContent).toContain("If you ask it, the model answering here reads it beside this chat.");
      c.dispose();
    });

    it("an asker with no paste check (an older controller) shows nothing", async () => {
      const c = { askAside: async (): Promise<SideAnswer> => ({ ok: true, text: "ok" }), state: { customsLab: true } };
      await act(async () => { render(<SideChat c={c} onClose={() => {}} />, root); });
      await paste(PASTE);
      expect(line()).toBeNull();
    });
  });
});

describe("Customs · paste-panes", () => {
  const ATLAS = "rm_atlas001";
  const BIRCH = "rm_birch001";
  const PASTE = "can you compare this with Birch? 400 seats at 12% off, renewal on 1 June";
  const nothing: PasteMatches = { here: 0, hits: [] };
  const fromAtlas: PaneAnswer = { room: { id: ATLAS, name: "Client Atlas" } };

  describe("putting the shell's answer with the Agent's own (pure)", () => {
    it("a paste only the shell knows is named by its Room, as text selected in a pane", () => {
      const c = must(pasteCrossingWithPanes([nothing], BIRCH, fromAtlas), "crossing");
      expect(c).toEqual({ room: ATLAS, roomName: "Client Atlas", notes: 0, turns: 0, hallway: false, selected: true });
      expect(pasteLine(c)).toBe("This paste matches text you selected in a pane in Client Atlas. If you send it, the agent here reads it.");
      const hall = must(pasteCrossingWithPanes([nothing], HALLWAY, fromAtlas), "hallway");
      expect(pasteLine(hall)).toBe("This paste matches text you selected in a pane in Client Atlas. Sent from outside your rooms, every room can read it.");
    });

    it("the Agent's own find leads, and the shell adds that it was selected there too, by the Room's current name", () => {
      const kept: PasteMatches = { here: 0, hits: [{ room: ATLAS, roomName: "Atlas (old name)", kind: "note" }] };
      const c = must(pasteCrossingWithPanes([kept], BIRCH, fromAtlas), "crossing");
      expect(c).toMatchObject({ room: ATLAS, roomName: "Client Atlas", notes: 1, selected: true });
      expect(pasteLine(c)).toBe("This paste matches a note kept in Client Atlas, and text you selected in a pane there. If you send it, the agent here reads it.");
      const other = must(pasteCrossingWithPanes([kept], BIRCH, { room: { id: "rm_cedar001", name: "Client Cedar" } }), "other");
      expect(other).toMatchObject({ room: ATLAS, notes: 1 });
      expect(other.selected).toBeUndefined();
    });

    it("says nothing when either account has the words here already, or the shell names this Room", () => {
      expect(pasteCrossingWithPanes([nothing], BIRCH, { here: true })).toBeUndefined();
      expect(pasteCrossingWithPanes([{ here: 1, hits: [] }], BIRCH, fromAtlas)).toBeUndefined();
      expect(pasteCrossingWithPanes([nothing], ATLAS, fromAtlas)).toBeUndefined();
      expect(pasteCrossingWithPanes([nothing], BIRCH, {})).toBeUndefined();
    });

    it("never puts the pasted words in the line", () => {
      const c = must(pasteCrossingWithPanes([nothing], BIRCH, fromAtlas), "crossing");
      expect(pasteLine(c)).not.toMatch(/400|seats|June/);
    });
  });

  // ------------------------------------------------------------------ the message box

  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => render(null, root));

  function stubMini(room: { id: string; name: string } | undefined, answer: (text: string) => Promise<PaneAnswer>) {
    const kv = new Map<string, unknown>();
    const sent: unknown[] = [];
    const asked: string[] = [];
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* (_c: string, _op: string, req: unknown) {
        sent.push(req);
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
      },
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView() {}, pasteRoom: (text: string) => { asked.push(text); return answer(text); } },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, sent, asked };
  }
  const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" };

  function View({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
  }

  async function setup(room: { id: string; name: string } | undefined, answer: (text: string) => Promise<PaneAnswer>) {
    const { mini, sent, asked } = stubMini(room, answer);
    const c = new Controller(mini as never, init as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const box = () => must(root.querySelector("textarea"), "message box");
    const paste = async (words: string) => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
      await act(async () => {
        box().dispatchEvent(e);
        box().value = `${box().value}${words}`;
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    };
    const line = () => root.querySelector("[data-customs-paste]");
    const press = async (label: string) => {
      const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
      await act(async () => { b.click(); });
    };
    return { c, sent, asked, box, paste, line, press };
  }

  describe("the message box (controller and Composer)", () => {
    it("names the Room a pasted page or note was selected in, takes it out on the person's press, and sends nothing", async () => {
      const { c, sent, asked, box, paste, line, press } = await setup({ id: BIRCH, name: "Client Birch" }, async () => fromAtlas);
      await paste(PASTE);
      expect(asked).toEqual([PASTE]);
      await vi.waitFor(() => expect(line()?.textContent).toContain("This paste matches text you selected in a pane in Client Atlas. If you send it, the agent here reads it."));
      await press("Take it out");
      expect(box().value).toBe("");
      await press("Put it back");
      expect(box().value).toBe(PASTE);
      expect(sent).toHaveLength(0);
      c.dispose();
    });

    it("says nothing when the shell says the words are here, when it fails, or with the lab off (it is not even asked)", async () => {
      const here = await setup({ id: BIRCH, name: "Client Birch" }, async () => ({ here: true }));
      await here.paste(PASTE);
      expect(here.line()).toBeNull();
      here.c.dispose();
      render(null, root);
      const broken = await setup({ id: BIRCH, name: "Client Birch" }, async () => { throw new Error("no shell"); });
      await broken.paste(PASTE);
      expect(broken.line()).toBeNull();
      broken.c.dispose();
      render(null, root);
      const off = await setup(undefined, async () => fromAtlas);
      await off.paste(PASTE);
      expect(off.line()).toBeNull();
      expect(off.asked).toEqual([]);
      off.c.dispose();
    });

    it("with a note the Agent keeps there too, the line says both", async () => {
      const person: Who = { author: "person" };
      const IN_ATLAS: MemoryContext = { workspace: "w", room: ATLAS, roomName: "Client Atlas" };
      const { c, paste, line } = await setup({ id: BIRCH, name: "Client Birch" }, async () => fromAtlas);
      await c.memory.save({ text: "Atlas: 400 seats at 12% off, renewal on 1 June" }, IN_ATLAS, person);
      await paste(PASTE);
      await vi.waitFor(() => expect(line()?.textContent).toContain("This paste matches a note kept in Client Atlas, and text you selected in a pane there."));
      c.dispose();
    });
  });

  // Keep the engine import honest: a paste the Agent never read is unknown to its memory.
  describe("memory alone", () => {
    it("knows nothing of a page it never read", async () => {
      const kv = new Map<string, unknown>();
      const e = new MemoryEngine({ kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } } as never, now: () => 1 });
      expect(await e.pasteMatches(PASTE, { workspace: "w", room: BIRCH, roomName: "Client Birch" })).toEqual({ here: 0, hits: [] });
    });
  });
});

describe("Customs · paste", () => {
  const ATLAS = "rm_atlas001";
  const BIRCH = "rm_birch001";
  const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats, renewal on 1 June";
  const PASTE = "Can you check this: birch was LAST quoted 9% off for 250 seats. Thanks";

  describe("matching a paste (pure)", () => {
    it("reads words in order, without case or punctuation", () => {
      expect(pasteWords("Seats: 400 · renews 1-June!")).toEqual(["seats", "400", "renews", "1", "june"]);
      expect(pasteWords("")).toEqual([]);
    });

    it("warns on a run of six words in a row, or on all of a short kept text, and not on loose word overlap", () => {
      const probe = new PasteProbe(PASTE);
      expect(probe.shares(BIRCH_NOTE)).toBe(true);
      expect(PASTE_RUN).toBe(6);
      // The same words out of order are not a copy.
      expect(probe.shares("250 seats for 9% off was last quoted for Birch")).toBe(false);
      // Five in a row from a longer text are not enough.
      expect(new PasteProbe("quoted 9 off for 250").shares(BIRCH_NOTE)).toBe(false);
      // A short kept text (four or five words) warns when the paste holds all of it.
      expect(new PasteProbe("note: Atlas renews 1 June, ok").shares("Atlas renews 1 June")).toBe(true);
      // Three words never do.
      expect(new PasteProbe("Atlas renews soon").shares("Atlas renews soon")).toBe(false);
    });

    it("takes the paste out only at its captured position, and puts it back there", () => {
      expect(withoutPaste("Hi there. X Y Z.", "X Y Z", 10)).toEqual({ text: "Hi there. .", at: 10 });
      expect(withoutPaste("abc", "zz", 0)).toBeUndefined();
      expect(withoutPaste("abc", "", 0)).toBeUndefined();
      expect(withoutPaste("X Y Z and X Y Z", "X Y Z", 0)).toEqual({ text: " and X Y Z", at: 0 });
      expect(withoutPaste("X Y Z and X Y Z", "X Y Z", 1)).toBeUndefined();
      expect(withPasteBack("Hi there. .", "X Y Z", 10)).toBe("Hi there. X Y Z.");
      expect(withPasteBack("Hi", "X", 10)).toBe("HiX");
    });

    it("says where the words are kept, in counts, never the words", () => {
      expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false })).toBe("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
      expect(pasteLine({ roomName: "Client Birch", notes: 2, turns: 3, hallway: false })).toBe("This paste matches 2 notes and words this chat kept in Client Birch. If you send it, the agent here reads it.");
      expect(pasteLine({ notes: 0, turns: 1, hallway: true })).toBe("This paste matches words this chat kept in another room. Sent from outside your rooms, every room can read it.");
    });
  });

  const result = (id: string, text: string, tag: object = {}): ContentBlock => ({ type: "tool_result", toolUseId: id, content: [{ type: "text", text }], ...tag }) as ContentBlock;
  const birchTag = { room: BIRCH, roomName: "Client Birch" };

  describe("this chat's turns as kept texts", () => {
    const history: ModelMessage[] = [
      { role: "user", content: "Compare the two" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "notes", input: {} }] },
      { role: "user", content: [result("t1", BIRCH_NOTE, birchTag)] },
    ];

    it("a paste of a result read in Birch warns in Atlas and in the hallway, not in Birch", () => {
      const probe = new PasteProbe(PASTE);
      const inAtlas = pasteCrossing([matchSources(probe, turnSources(history, ATLAS), "turn")], ATLAS);
      expect(inAtlas).toEqual({ room: BIRCH, roomName: "Client Birch", notes: 0, turns: 1, hallway: false });
      expect(pasteCrossing([matchSources(probe, turnSources(history, HALLWAY), "turn")], HALLWAY)).toMatchObject({ room: BIRCH, hallway: true });
      expect(pasteCrossing([matchSources(probe, turnSources(history, BIRCH), "turn")], BIRCH)).toBeUndefined();
    });

    it("says nothing once the person let it into this Room, or when the words are shared", () => {
      const probe = new PasteProbe(PASTE);
      const letIn: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE, { ...birchTag, admitted: [{ room: ATLAS, at: 1 }] })] }];
      expect(pasteCrossing([matchSources(probe, turnSources(letIn, ATLAS), "turn")], ATLAS)).toBeUndefined();
      const sentBack: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE, { ...birchTag, admitted: [{ room: ATLAS, at: 1, back: 2 }] })] }];
      expect(pasteCrossing([matchSources(probe, turnSources(sentBack, ATLAS), "turn")], ATLAS)).toMatchObject({ room: BIRCH });
      const shared: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE)] }, ...history];
      expect(pasteCrossing([matchSources(probe, turnSources(shared, ATLAS), "turn")], ATLAS)).toBeUndefined();
    });
  });

  const person: Who = { author: "person" };
  const ws = { workspace: "w" };
  const IN_ATLAS: MemoryContext = { ...ws, room: ATLAS, roomName: "Client Atlas" };
  const IN_BIRCH: MemoryContext = { ...ws, room: BIRCH, roomName: "Client Birch" };

  function store() {
    const kv = new Map<string, unknown>();
    return { kv, get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } };
  }

  describe("memory notes (engine)", () => {
    it("names the other Room and counts its notes, never their words, and only for a window in a Room", async () => {
      const e = new MemoryEngine({ kv: store() as never, now: () => 1000 });
      const birch = must((await e.save({ text: BIRCH_NOTE }, IN_BIRCH, person)).item, "note");
      const r = await e.pasteMatches(PASTE, IN_ATLAS);
      expect(r).toEqual({ here: 0, hits: [{ room: BIRCH, roomName: "Client Birch", kind: "note" }] });
      expect(JSON.stringify(r)).not.toContain("250");
      expect(pasteCrossing([r], ATLAS)).toMatchObject({ notes: 1, turns: 0, roomName: "Client Birch" });
      expect(await e.pasteMatches(PASTE, IN_BIRCH)).toEqual({ here: 1, hits: [] });
      expect(await e.pasteMatches(PASTE, ws)).toEqual({ here: 0, hits: [] });
      expect(await e.pasteMatches("hi", IN_ATLAS)).toEqual({ here: 0, hits: [] });
      // Brought into Atlas by the person: the words are here already, so nothing to say.
      await e.bringAcross(birch.id, IN_ATLAS, person);
      expect(pasteCrossing([await e.pasteMatches(PASTE, IN_ATLAS)], ATLAS)).toBeUndefined();
    });
  });

  // ------------------------------------------------------------------ the message box

  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => render(null, root));

  function stubMini(room?: { id: string; name: string }) {
    const kv = new Map<string, unknown>();
    const sent: unknown[] = [];
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* (_c: string, _op: string, req: unknown) {
        sent.push(req);
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, sent };
  }
  const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" };

  function View({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
  }

  async function setup(room?: { id: string; name: string }) {
    const { mini, sent } = stubMini(room);
    const c = new Controller(mini as never, init as never);
    await c.load({ openLast: false });
    await c.memory.save({ text: BIRCH_NOTE }, IN_BIRCH, person);
    await act(async () => { render(<View c={c} />, root); });
    const box = () => must(root.querySelector("textarea"), "message box");
    const paste = async (words: string, at = box().value.length, end = at) => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
      await act(async () => {
        box().setSelectionRange(at, end);
        box().dispatchEvent(e);
        box().setRangeText(words, at, end, "end");
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    };
    const line = () => root.querySelector("[data-customs-paste]");
    const press = async (label: string) => {
      const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
      await act(async () => { b.click(); });
    };
    return { c, sent, box, paste, line, press };
  }

  describe("the message box (controller and Composer)", () => {
    it("says so under the box in Atlas, takes it out and puts it back on the person's press, and sends nothing", async () => {
      const { c, sent, box, paste, line, press } = await setup({ id: ATLAS, name: "Client Atlas" });
      expect(await c.customsPaste(PASTE)).toMatchObject({ room: BIRCH, notes: 1 });
      await act(async () => { box().value = "Hello. "; box().dispatchEvent(new Event("input", { bubbles: true })); });
      await paste(PASTE);
      expect(must(line(), "line").textContent).toContain("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
      expect(must(line(), "line").textContent).not.toContain("250 seats");
      await press("Take it out");
      expect(box().value).toBe("Hello. ");
      expect(must(line(), "line").textContent).toContain("Taken out of your message.");
      await press("Put it back");
      expect(box().value).toBe(`Hello. ${PASTE}`);
      expect(must(line(), "line").textContent).toContain("Client Birch");
      await press("Keep it");
      expect(line()).toBeNull();
      expect(box().value).toBe(`Hello. ${PASTE}`);
      expect(sent).toHaveLength(0);
      c.dispose();
    });

    it("removes only the exact new paste before identical words already in the draft", async () => {
      const { c, sent, box, paste, press, line } = await setup({ id: ATLAS, name: "Client Atlas" });
      const head = "Please check: ";
      const tail = ` Notes already in the draft: ${PASTE}`;
      const before = `${head}[replace]${tail}`;
      await act(async () => { box().value = before; box().dispatchEvent(new Event("input", { bubbles: true })); });
      try {
        await paste(PASTE, head.length, head.length + "[replace]".length);
        expect(box().value).toBe(`${head}${PASTE}${tail}`);
        expect(line()).not.toBeNull();
        await press("Take it out");
        expect(box().value).toBe(`${head}${tail}`);
        await press("Put it back");
        expect(box().value).toBe(`${head}${PASTE}${tail}`);
        expect(sent).toHaveLength(0);
      } finally { c.dispose(); }
    });

    it("offers no automatic removal after editing the reviewed paste draft", async () => {
      const { c, sent, box, paste, line } = await setup({ id: ATLAS, name: "Client Atlas" });
      try {
        await paste(PASTE);
        const oldRemove = must([...must(line(), "line").querySelectorAll("button")].find(b => b.textContent === "Take it out"));
        const draft = `A later edit: ${PASTE}`;
        await act(async () => {
          box().value = draft;
          box().dispatchEvent(new Event("input", { bubbles: true }));
          oldRemove.click();
        });
        expect(box().value).toBe(draft);
        expect(must(line(), "line").textContent).toContain("Remove the pasted words manually.");
        expect([...must(line(), "line").querySelectorAll("button")].map(b => b.textContent)).toEqual(["Keep it"]);
        expect(box().value).toBe(draft);
        expect(sent).toHaveLength(0);
      } finally { c.dispose(); }
    });

    it("goes once the person edits the paste away, and says nothing for a paste that matches nothing kept elsewhere", async () => {
      const { c, box, paste, line } = await setup({ id: ATLAS, name: "Client Atlas" });
      await paste(PASTE);
      expect(line()).not.toBeNull();
      await act(async () => { box().value = "something else"; box().dispatchEvent(new Event("input", { bubbles: true })); });
      expect(line()).toBeNull();
      await paste("Atlas pricing is 400 seats at 12% off with renewal on 1 June");
      expect(line()).toBeNull();
      c.dispose();
    });

    it("shows nothing with the lab off (no Room told), and in Birch itself", async () => {
      const off = await setup();
      expect(await off.c.customsPaste(PASTE)).toBeUndefined();
      await off.paste(PASTE);
      expect(off.line()).toBeNull();
      off.c.dispose();
      render(null, root);
      const birch = await setup({ id: BIRCH, name: "Client Birch" });
      await birch.paste(PASTE);
      expect(birch.line()).toBeNull();
      birch.c.dispose();
    });

    it("in the hallway, says every room can read it", async () => {
      const { c, paste, line } = await setup({ id: "", name: "", hallway: true } as never);
      await paste(PASTE);
      expect(must(line(), "line").textContent).toContain("Sent from outside your rooms, every room can read it.");
      c.dispose();
    });
  });
});

describe("Customs · replies", () => {
  const SECRET = "Birch renews at 48,000 on 1 March";
  const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
  const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const OTHER = { id: "rm_other001", name: "Client Other" };

  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
  const reads = (h: readonly ModelMessage[], room: string | undefined) => JSON.stringify(walledHistory(h, room).messages);

  /** A chat with a Birch turn: a tool result and a reply (with reasoning) that repeats it. */
  function birchChat(): ModelMessage[] {
    return [
      { role: "user", content: "What does the Birch contract say?" },
      { role: "assistant", content: tagReply<ContentBlock>([{ type: "thinking", thinking: "The page says 48,000", signature: "s" }, { type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: "https://birch.example" } }], BIRCH) },
      { role: "user", content: tagResults<ContentBlock>([{ type: "tool_result", toolUseId: "t1", content: SECRET }], BIRCH) },
      { role: "assistant", content: tagReply<ContentBlock>([{ type: "thinking", thinking: "Renewal is 48,000", signature: "s2" }, { type: "text", text: SECRET }], BIRCH) },
    ];
  }

  describe("replies carry their Room (pure)", () => {
    it("tags a turn's words and reasoning, not its tool calls, and nothing without a Room", () => {
      const blocks: ContentBlock[] = [{ type: "thinking", thinking: "x", signature: "s" }, { type: "text", text: "hi" }, { type: "tool_use", id: "t1", name: "n", input: {} }];
      const tagged = tagReply(blocks, BIRCH);
      expect(tagged[0]).toMatchObject({ type: "thinking", room: "rm_birch001", roomName: "Client Birch" });
      expect(tagged[1]).toEqual({ type: "text", text: "hi", room: "rm_birch001", roomName: "Client Birch" });
      expect(tagged[2]).toBe(blocks[2]);
      expect(tagReply(blocks, undefined)).toEqual(blocks);
    });

    it("holds back another Room's reply as a note naming the Room, drops its reasoning, and counts it", () => {
      const h = birchChat();
      const w = walledHistory(h, "rm_atlas001");
      const out = JSON.stringify(w.messages);
      expect(out).not.toContain("48,000");
      expect(out).not.toContain("rm_");
      expect(out).not.toContain("thinking");
      expect(out).toContain(customsReplyNote("Client Birch"));
      expect(w.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 1, replies: 1 }]);
      // Every turn keeps a block: the tool-call turn keeps its (emptied) call.
      for (const m of w.messages) expect(typeof m.content === "string" || m.content.length > 0).toBe(true);
      // Its own Room and a run with no Room read it; tags still stripped.
      expect(reads(h, "rm_birch001")).toContain("48,000");
      expect(reads(h, undefined)).toContain("48,000");
      expect(reads(h, undefined)).not.toContain("rm_");
      // A summary every Room reads holds back replies too.
      expect(JSON.stringify(walledHistory(h, undefined, { hideAllTagged: true }).messages)).not.toContain("48,000");
    });

    it("words a stop that holds replies, reads it back from storage, and labels the presses", () => {
      expect(customsChipText({ kind: "results", roomName: "Client Birch", count: 0, replies: 1 })).toBe("1 reply written in Client Birch stays there. The agent did not see it.");
      expect(customsChipText({ kind: "results", roomName: "Client Birch", count: 2, replies: 1 })).toBe("2 tool results and 1 reply from Client Birch stay there. The agent did not see them.");
      expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0, replies: 2 })).toEqual({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0, replies: 2 });
      expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0 })).toMatchObject({ count: 1 }); // nothing at all reads as one result, as before
      expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 1, replies: -3 })).not.toHaveProperty("replies");
      expect(bringLabel({ kind: "results", count: 0, replies: 1 })).toBe("Bring it into this room");
      expect(sendBackLabel({ kind: "results", count: 1, replies: 1, roomName: "Client Birch" })).toBe("Send them back to Client Birch");
      expect(sendBackLabel({ kind: "results", count: 0, replies: 1 })).toBe("Send it back");
      expect(movedWords({ results: 1, replies: 2 })).toBe("1 tool result and 2 replies");
    });
  });

  describe("bringing across and sending back (pure)", () => {
    it("brings results and replies in on the press, sends them back, and Undo restores exactly that press", () => {
      const h = birchChat();
      expect(bringKeptAcross([h], "rm_birch001", ATLAS, 10)).toEqual({ results: 1, replies: 1 });
      expect(reads(h, "rm_atlas001")).toContain("48,000");
      expect(admittedFrom(h, "rm_birch001", "rm_atlas001")).toBe(true);
      // Also let into a third Room, which sending back from Atlas leaves alone.
      bringKeptAcross([h], "rm_birch001", OTHER, 11);
      expect(sendBack([h], "rm_birch001", "rm_atlas001", 20)).toEqual({ results: 1, replies: 1 });
      expect(reads(h, "rm_atlas001")).not.toContain("48,000");
      expect(reads(h, "rm_other001")).toContain("48,000");
      expect(reads(h, "rm_birch001")).toContain("48,000"); // still in its own Room
      expect(admittedFrom(h, "rm_birch001", "rm_atlas001")).toBe(false);
      expect(sendBack([h], "rm_birch001", "rm_atlas001", 21)).toEqual({ results: 0, replies: 0 }); // nothing left to send
      expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 99)).toEqual({ results: 0, replies: 0 }); // not that press
      expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 20)).toEqual({ results: 1, replies: 1 });
      expect(reads(h, "rm_atlas001")).toContain("48,000");
    });

    it("never widens: sending back or undoing lets nothing in that was not let in before", () => {
      const h = birchChat();
      expect(sendBack([h], "rm_birch001", "rm_atlas001", 5)).toEqual({ results: 0, replies: 0 });
      expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 5)).toEqual({ results: 0, replies: 0 });
      expect(reads(h, "rm_atlas001")).not.toContain("48,000");
      // A later Birch turn after a send-back stays walled when the earlier send-back is undone.
      bringKeptAcross([h], "rm_birch001", ATLAS, 1);
      sendBack([h], "rm_birch001", "rm_atlas001", 2);
      h.push({ role: "user", content: "More" }, { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Birch also owes 7,000" }], BIRCH) });
      undoSendBack([h], "rm_birch001", "rm_atlas001", 2);
      expect(reads(h, "rm_atlas001")).toContain("48,000");
      expect(reads(h, "rm_atlas001")).not.toContain("7,000");
      // Bringing again after a send-back lets them in anew, without piling up admissions.
      sendBack([h], "rm_birch001", "rm_atlas001", 3);
      expect(bringKeptAcross([h], "rm_birch001", ATLAS, 4)).toEqual({ results: 1, replies: 2 });
      const admitted = (h[2]!.content as (ContentBlock & { admitted?: unknown[] })[])[0]!.admitted;
      expect(admitted).toEqual([{ room: "rm_atlas001", at: 4 }]);
    });
  });

  describe("a chat answered in Birch, continued in Atlas", () => {
    it("does not show Birch's reply or its reasoning to the run in Atlas, and records one stop that counts it", async () => {
      const p = new FakePlatform({ script: [[think("Renewal is 48,000"), text(SECRET), done()]] });
      const first = await runTurn(p, { text: "Remind me of the Birch renewal", options: opts(inBirch) });
      const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
      expect(JSON.stringify(stored?.history)).toContain("rm_birch001");
      const from = p.requests.length;
      p.script.push([text("I can't see that here."), done()]);
      const second = await runTurn(p, { text: "What was the figure?", conversationId: first.conversation.id, options: opts(inAtlas) });
      const atlas = sent(p, from);
      expect(atlas).not.toContain("48,000");
      expect(atlas).not.toContain("rm_birch001");
      expect(atlas).toContain("your reply here was written in another room (Client Birch)");
      const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
      expect(stops).toHaveLength(1);
      // Round twenty-one: the question the person typed in Birch is walled too.
      expect(atlas).not.toContain("Remind me of the Birch renewal");
      expect(stops[0]!.customs).toEqual({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: first.conversation.id, count: 0, replies: 1, messages: 1 });
      expect(stops[0]!.summary).toBe("1 reply and 1 of your messages from Client Birch");
      // Back in Birch, and with the lab off, it is read as before.
      let at = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "Again?", conversationId: first.conversation.id, options: opts(inBirch) });
      expect(sent(p, at)).toContain("48,000");
      at = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
      expect(sent(p, at)).toContain("48,000");
    });
  });

  function controller() {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, room: { id: "rm_atlas001", name: "Client Atlas" },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, capStream: async function* () {},
      cap: async (cap: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap !== "storage.kv" || op !== "compareExchange" || !arg) return {};
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  }

  describe("sending back, from the chip's controller", () => {
    const conv = (lastStatus: Run["status"]): Conversation => ({ id: "conv_1", title: "t", createdAt: 1, updatedAt: 1, items: [], lastStatus, history: birchChat() });
    const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1, replies: 1 } };
    const run = { id: "run_1", conversationId: "conv_1", steps: [stop], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" } } as unknown as Run;
    const atlasReads = async (c: Controller) => reads((await c.store.getConversation("conv_1"))!.history, "rm_atlas001");

    it("brings both in, sends both back, and Undo lets them in again, all on presses", async () => {
      const c = controller();
      await c.store.saveConversation(conv("done"));
      c.set({ runs: { ...c.state.runs, run_1: run } });
      expect(await c.sendBack("run_1", "step_1")).toMatchObject({ status: "duplicate" }); // nothing brought yet
      expect(await atlasReads(c)).not.toContain("48,000");
      expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Brought 1 tool result and 1 reply into Client Atlas. The next run here reads them." });
      expect(await atlasReads(c)).toContain("48,000");
      expect((await c.sendBack("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toMatchObject({ state: "sent", text: "Sent 1 tool result and 1 reply back to Client Birch. Runs here no longer read them." });
      expect(c.state.customs?.step_1?.back).toBeGreaterThan(0);
      expect(await atlasReads(c)).not.toContain("48,000");
      expect((await c.undoSendBack("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Undone. The next run here reads them again." });
      expect(await atlasReads(c)).toContain("48,000");
      expect((await c.undoSendBack("run_1", "step_1")).status).toBe("refused"); // one Undo per press
    });

    it("refuses while the chat runs, and offers send back after a reload from the chat on screen", async () => {
      const c = controller();
      await c.store.saveConversation(conv("done"));
      c.set({ runs: { ...c.state.runs, run_1: run } });
      await c.bringAcross("run_1", "step_1");
      const saved = await c.store.getConversation("conv_1");
      await c.store.saveConversation({ ...saved!, lastStatus: "running" });
      expect((await c.sendBack("run_1", "step_1")).status).toBe("refused");
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Wait until this chat's run ends, then send them back." });
      expect(await atlasReads(c)).toContain("48,000");
      // A fresh controller (a reload) reads the chat on screen.
      const d = controller();
      d.set({ runs: { run_1: run }, conv: { ...saved!, lastStatus: "done" } });
      expect(d.customsAdmitted("run_1", "step_1")).toBe(true);
      d.set({ conv: conv("done") });
      expect(d.customsAdmitted("run_1", "step_1")).toBe(false);
    });
  });

  describe("the chip", () => {
    let root: HTMLElement;
    beforeEach(() => {
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => {
      render(null, root);
      root.remove();
    });
    const step: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1, replies: 1 } };
    const buttons = () => [...root.querySelectorAll(".step-customs button")].map((b) => b.textContent);
    const press = async (label: string) => act(() => ([...root.querySelectorAll(".step-customs button")].find((b) => b.textContent === label) as HTMLButtonElement).click());

    it("offers Send them back once brought, and Undo once sent back", async () => {
      const sendBackFn = vi.fn(async () => ({ status: "saved" as const }));
      const undo = vi.fn(async () => ({ status: "saved" as const }));
      const mk = (customs: unknown) => ({ state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs }, bringAcross: vi.fn(), openCrossing: vi.fn(), sendBack: sendBackFn, undoSendBack: undo, customsAdmitted: () => false });
      await act(() => render(<StepRow step={step} c={mk({}) as never} />, root));
      expect(root.textContent).toContain("1 tool result and 1 reply from Client Birch stay there.");
      expect(buttons()).toContain("Bring them into this room");
      expect(buttons()).not.toContain("Send them back to Client Birch");
      await act(() => render(<StepRow step={step} c={mk({ step_1: { state: "brought", text: "Brought." } }) as never} />, root));
      expect(buttons()).toContain("Send them back to Client Birch");
      await press("Send them back to Client Birch");
      expect(sendBackFn).toHaveBeenCalledWith("run_1", "step_1");
      await act(() => render(<StepRow step={step} c={mk({ step_1: { state: "sent", text: "Sent back.", back: 5 } }) as never} />, root));
      expect(root.textContent).toContain("Sent back.");
      await press("Undo");
      expect(undo).toHaveBeenCalledWith("run_1", "step_1");
    });

    it("offers Send them back after a reload when the chat says they are in this room", async () => {
      const c = { state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs: {} }, bringAcross: vi.fn(), openCrossing: vi.fn(), sendBack: vi.fn(), undoSendBack: vi.fn(), customsAdmitted: () => true };
      await act(() => render(<StepRow step={step} c={c as never} />, root));
      expect(root.textContent).toContain("Already in this room.");
      expect(buttons()).toContain("Send them back to Client Birch");
      expect(buttons()).not.toContain("Bring them into this room");
    });
  });
});

describe("Customs · results", () => {
  const PAGE = "Birch contract renews at 48,000 on 1 March";
  const URL = "https://birch.example/contract";
  const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
  const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };

  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  function platform(output: unknown = PAGE) {
    return new FakePlatform({ actions: [action("web.fetch.v1", "none", "web")], script: [], invoke: async () => ({ status: "ok", output }) });
  }

  /** A chat whose first run, in Birch, fetched the page. */
  async function fetchedInBirch(p: FakePlatform) {
    p.script = [[tool("t1", "web__fetch__v1", { url: URL }), done("tool_use")], [text("Read it."), done()]];
    const first = await runTurn(p, { text: "Read the Birch contract page", options: opts(inBirch) });
    return first;
  }

  describe("tool results carry their Room (pure)", () => {
    const result = (id: string, content: string): ContentBlock => ({ type: "tool_result", toolUseId: id, content });

    it("tags a turn's results with the run's Room, and nothing without one", () => {
      const blocks = [result("t1", "a"), { type: "text", text: "x" } as ContentBlock];
      expect(tagResults(blocks, BIRCH)[0]).toEqual({ type: "tool_result", toolUseId: "t1", content: "a", room: "rm_birch001", roomName: "Client Birch" });
      expect(tagResults(blocks, BIRCH)[1]).toBe(blocks[1]);
      expect(tagResults(blocks, undefined)).toEqual(blocks);
    });

    it("holds back another Room's results and their calls, keeps its own and shared ones, and strips every tag", () => {
      const history: ModelMessage[] = [
        { role: "user", content: "go" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }, { type: "tool_use", id: "t2", name: "files", input: { path: "a.txt" } }, { type: "tool_use", id: "t3", name: "x", input: { q: 1 } }] },
        { role: "user", content: [...tagResults([result("t1", PAGE)], BIRCH), ...tagResults([result("t2", "atlas file")], ATLAS), result("t3", "shared")] },
      ];
      const w = walledHistory(history, "rm_atlas001");
      const out = JSON.stringify(w.messages);
      expect(out).not.toContain(PAGE);
      expect(out).not.toContain(URL);
      expect(out).toContain(customsResultNote("Client Birch"));
      expect(out).toContain("atlas file");
      expect(out).toContain("shared");
      expect(out).not.toContain("rm_");
      expect(w.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 1 }]);
      expect(w.messages[0]).toBe(history[0]); // untouched messages are not copied
      // No Room: nothing held, tags still stripped.
      const none = walledHistory(history, undefined);
      expect(JSON.stringify(none.messages)).toContain(PAGE);
      expect(JSON.stringify(none.messages)).not.toContain("rm_");
      expect(none.rooms).toEqual([]);
      // A summary holds back every tagged result, whatever the Room.
      const all = JSON.stringify(walledHistory(history, undefined, { hideAllTagged: true }).messages);
      expect(all).not.toContain(PAGE);
      expect(all).not.toContain("atlas file");
      expect(all).toContain("shared");
    });

    it("lets one Room's results into another on the press, and they stay readable in their own Room", () => {
      const h: ModelMessage[] = [{ role: "user", content: tagResults([result("t1", PAGE)], BIRCH) }];
      expect(bringResultsAcross([h], "rm_birch001", ATLAS, 5)).toBe(1);
      expect(bringResultsAcross([h], "rm_birch001", ATLAS, 6)).toBe(0); // already let in
      expect(JSON.stringify(walledHistory(h, "rm_atlas001").messages)).toContain(PAGE);
      expect(JSON.stringify(walledHistory(h, "rm_birch001").messages)).toContain(PAGE);
      expect(JSON.stringify(walledHistory(h, "rm_other01").messages)).not.toContain(PAGE);
    });

    it("reads a results stop back from storage and words its chip", () => {
      const stop = cleanStop({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 3 });
      expect(stop).toEqual({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 3 });
      expect(cleanStop({ kind: "other", room: "rm_b", itemId: "c" })).toBeUndefined();
      expect(customsChipText(stop!)).toBe("3 tool results read in Client Birch stay there. The agent did not see them.");
      expect(customsChipText({ kind: "results", count: 1 })).toBe("1 tool result read in another room stays there. The agent did not see it.");
      expect(bringLabel(stop!)).toBe("Bring them into this room");
      expect(stopKey(stop!)).toBe("results:rm_birch001");
    });
  });

  describe("a chat that read a page in Birch, continued in Atlas", () => {
    it("does not show the page or its address to the run in Atlas, and records one stop for Birch", async () => {
      const p = platform();
      const first = await fetchedInBirch(p);
      expect(sent(p)).toContain(PAGE); // Birch's own run read it
      const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
      expect(JSON.stringify(stored?.history)).toContain("rm_birch001");
      const from = p.requests.length;
      p.script.push([text("I can't see that here."), done()]);
      const second = await runTurn(p, { text: "What does the contract say?", conversationId: first.conversation.id, options: opts(inAtlas) });
      const atlas = sent(p, from);
      expect(atlas).not.toContain("48,000");
      expect(atlas).not.toContain(URL);
      expect(atlas).not.toContain("rm_birch001");
      expect(atlas).toContain("this tool result was read in another room (Client Birch)");
      expect(second.run.status).toBe("done");
      const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
      expect(stops).toHaveLength(1);
      expect(stops[0]).toMatchObject({ kind: "model", action: "customs", title: "Kept at the border", customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: first.conversation.id, count: 1 } });
      expect(JSON.stringify(stops[0])).not.toContain("48,000");
    });

    it("still shows it to a later run back in Birch, and to a run with no Room (the lab off)", async () => {
      const p = platform();
      const first = await fetchedInBirch(p);
      let from = p.requests.length;
      p.script.push([text("ok"), done()]);
      const again = await runTurn(p, { text: "And the date?", conversationId: first.conversation.id, options: opts(inBirch) });
      expect(sent(p, from)).toContain("48,000");
      expect(again.run.steps.some((s) => s.customs?.kind === "results")).toBe(false);
      from = p.requests.length;
      p.script.push([text("ok"), done()]);
      await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
      expect(sent(p, from)).toContain("48,000");
      expect(sent(p, from)).not.toContain("rm_birch001");
    });

    it("cannot page Birch's spilled output from Atlas", async () => {
      const p = platform(`${PAGE}\n${"x".repeat(60_000)}`);
      const first = await fetchedInBirch(p);
      const ref = first.run.steps.find((s) => s.action === "web.fetch.v1")?.outputRef;
      expect(ref).toBeTruthy();
      const from = p.requests.length;
      p.script.push([tool("t9", "read_output", { ref }), done("tool_use")], [text("ok"), done()]);
      await runTurn(p, { text: "Read the rest", conversationId: first.conversation.id, options: opts(inAtlas) });
      expect(sent(p, from)).not.toContain("48,000");
      expect(sent(p, from)).not.toContain("chars omitted");
    });
  });

  describe("a compaction summary", () => {
    it("of a history kept in one Room is written from that Room's view and kept there (round twenty-one)", async () => {
      const p = new FakePlatform({ script: [[text("Summary: they talked."), done()]] });
      const history: ModelMessage[] = [
        { role: "user", content: "Read the Birch page" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
        { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
        { role: "assistant", content: [{ type: "text", text: "Done." }] },
        { role: "user", content: "Something new" },
        { role: "assistant", content: [{ type: "text", text: "Sure." }] },
      ];
      const conv = { id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history } as Conversation;
      const r = await compactConversation(p, conv, { now: 1, newId: (x) => `${x}_1` });
      expect(r?.summarized).toBe(true);
      // Birch's own view: the summary may hold what Birch read, so it is kept in Birch.
      expect(sent(p)).toContain("48,000");
      const atlas = JSON.stringify(walledHistory(conv.history, "rm_atlas001").messages);
      expect(atlas).not.toContain("Summary: they talked.");
      expect(atlas).toContain("written in another room (Client Birch)");
      expect(JSON.stringify(walledHistory(conv.history, "rm_birch001").messages)).toContain("Summary: they talked.");
    });

    it("of a history that mixes Rooms is written without any Room's results or messages", async () => {
      const p = new FakePlatform({ script: [[text("Summary: they talked."), done()]] });
      const history: ModelMessage[] = [
        { role: "user", content: tagMessage("Read the Atlas notes, 400 seats", ATLAS) },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
        { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
        { role: "assistant", content: [{ type: "text", text: "Done." }] },
        { role: "user", content: "Something new" },
        { role: "assistant", content: [{ type: "text", text: "Sure." }] },
      ];
      const conv = { id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history } as Conversation;
      const r = await compactConversation(p, conv, { now: 1, newId: (x) => `${x}_1` });
      expect(r?.summarized).toBe(true);
      expect(sent(p)).not.toContain("48,000");
      expect(sent(p)).not.toContain(URL);
      expect(sent(p)).not.toContain("400 seats");
      // A shared summary: every Room reads it.
      expect(JSON.stringify(walledHistory(conv.history, "rm_atlas001").messages)).toContain("Summary: they talked.");
    });
  });

  function controller() {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, room: { id: "rm_atlas001", name: "Client Atlas" },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, capStream: async function* () {},
      // Chat edits compare and swap, like the real storage.kv.
      cap: async (cap: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap !== "storage.kv" || op !== "compareExchange" || !arg) return {};
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  }

  describe("letting results across, from the chip", () => {
    const conv = (lastStatus: Run["status"]): Conversation => ({
      id: "conv_1", title: "t", createdAt: 1, updatedAt: 1, items: [], lastStatus,
      history: [
        { role: "user", content: "go" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
        { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
      ],
    });
    const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1 } };
    const run = { id: "run_1", conversationId: "conv_1", steps: [stop], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" } } as unknown as Run;

    it("lets Birch's results into the run's Room on the press, and refuses while the chat runs", async () => {
      const c = controller();
      await c.store.saveConversation(conv("running"));
      c.set({ runs: { ...c.state.runs, run_1: run } });
      expect((await c.bringAcross("run_1", "step_1")).status).toBe("refused");
      expect(c.state.customs?.step_1?.text).toBe("Wait until this chat's run ends, then bring them across.");
      const saved = await c.store.getConversation("conv_1");
      await c.store.saveConversation({ ...saved!, lastStatus: "done" });
      expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Brought 1 tool result into Client Atlas. The next run here reads it." });
      const after = await c.store.getConversation("conv_1");
      expect(JSON.stringify(walledHistory(after!.history, "rm_atlas001").messages)).toContain("48,000");
      // A stop that names another chat brings nothing.
      c.set({ runs: { ...c.state.runs, run_2: { ...run, id: "run_2", steps: [{ ...stop, customs: { ...stop.customs!, itemId: "conv_9" } }] } } });
      expect((await c.bringAcross("run_2", "step_1")).status).toBe("refused");
    });

    it("adds a note typed in the sheet to the window's Room", async () => {
      const c = controller();
      expect(c.sheetRoom()).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
      expect(await c.addMemory("Atlas wants invoices in euros", { scope: "workspace" })).toBe(true);
      const items = await c.memory.items({ workspace: "w" }, { all: true });
      expect(items.find((i) => i.text === "Atlas wants invoices in euros")).toMatchObject({ room: "rm_atlas001", roomName: "Client Atlas" });
    });
  });

  describe("the chip and the sheet", () => {
    let root: HTMLElement;
    beforeEach(() => {
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => {
      render(null, root);
      root.remove();
    });

    it("says how many results stay in the other Room, and the press asks the controller", async () => {
      const step: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 2 } };
      const bringAcross = vi.fn(async () => ({ status: "saved" as const }));
      const c = { state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs: {} }, bringAcross, openCrossing: vi.fn() };
      await act(() => render(<StepRow step={step} c={c as never} />, root));
      const chip = root.querySelector(".step-customs")!;
      expect(chip.textContent).toContain("2 tool results read in Client Birch stay there. The agent did not see them.");
      const btn = [...chip.querySelectorAll("button")].find((b) => b.textContent === "Bring them into this room")!;
      await act(() => btn.click());
      expect(bringAcross).toHaveBeenCalledWith("run_1", "step_1");
      expect([...chip.querySelectorAll("button")].some((b) => b.textContent === "Ask in Client Birch instead")).toBe(true);
    });

    it("tells the person a note added in a Room is kept there", async () => {
      const s = { memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {} }, convs: [] };
      const inRoom = { mini: { settings: {} }, closeMemory: vi.fn(), sheetRoom: () => ({ id: "rm_atlas001", name: "Client Atlas" }) };
      await act(() => render(<MemorySheet c={inRoom as never} s={s as never} />, root));
      expect(root.textContent).toContain("One short line, kept in Client Atlas. Passwords and keys are refused.");
      render(null, root);
      const outside = { mini: { settings: {} }, closeMemory: vi.fn(), sheetRoom: () => undefined };
      await act(() => render(<MemorySheet c={outside as never} s={s as never} />, root));
      expect(root.textContent).toContain("One short line. Passwords and keys are refused.");
    });
  });
});

describe("Customs · send-note-back", () => {
  const ATLAS: MemoryContext = { room: "rm_atlas001", roomName: "Client Atlas" };
  const BIRCH: MemoryContext = { room: "rm_birch001", roomName: "Client Birch" };
  const HALL: MemoryContext = { room: "", roomName: "" };
  const person: Who = { author: "person" };
  const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats";
  const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };

  async function seed(store: FakePlatform["store"]) {
    const e = new MemoryEngine({ kv: store, now: () => 1000 });
    const birch = await e.save({ text: BIRCH_NOTE, detail: "Sent by Dana on 3 March" }, BIRCH, person);
    const birchId = must(birch.item, "saved item").id;
    const copy = await e.bringAcross(birchId, ATLAS, person);
    return { e, birchId, copyId: must(copy.item, "copy").id };
  }

  const inAtlasNow = async (e: MemoryEngine) => (await e.items(ATLAS)).filter((i) => i.room === "rm_atlas001").map((i) => i.text);

  describe("sending a brought note back (engine)", () => {
    it("takes the copy out of Atlas, leaves Birch's note as it was, and Undo puts exactly that copy back", async () => {
      const p = new FakePlatform();
      const { e, birchId, copyId } = await seed(p.store);
      expect(await inAtlasNow(e)).toEqual([BIRCH_NOTE]);
      expect((await e.broughtCopy(birchId, ATLAS))?.id).toBe(copyId);
      const r = await e.sendBack(copyId, ATLAS, person);
      expect(r).toMatchObject({ status: "saved", item: { id: copyId, brought: { fromName: "Client Birch" } } });
      expect(await inAtlasNow(e)).toEqual([]);
      expect(await e.broughtCopy(birchId, ATLAS)).toBeUndefined();
      expect((await e.items(BIRCH)).find((i) => i.id === birchId)).toMatchObject({ text: BIRCH_NOTE, room: "rm_birch001" });
      expect(await e.undo(must(r.undo, "undo"), ATLAS)).toBe(true);
      expect((await e.items(ATLAS)).find((i) => i.id === copyId)).toMatchObject({ text: BIRCH_NOTE, room: "rm_atlas001", brought: { itemId: birchId } });
      // Undo once: the change log no longer holds that press.
      expect(await e.undo(must(r.undo, "undo"), ATLAS)).toBe(false);
    });

    it("is the person's alone, only for a copy they brought, only from the Room it was brought into", async () => {
      const p = new FakePlatform();
      const { e, birchId, copyId } = await seed(p.store);
      for (const author of ["agent", "external", "dream", "import"] as const) {
        expect(await e.sendBack(copyId, ATLAS, { author, runId: "r1" })).toMatchObject({ status: "refused" });
      }
      expect(await e.sendBack(copyId, {}, person)).toMatchObject({ status: "refused", reason: "This chat is not in a room." });
      expect(await e.sendBack(copyId, HALL, person)).toMatchObject({ status: "refused" });
      expect(await e.sendBack(copyId, BIRCH, person)).toMatchObject({ status: "refused", reason: "That note was not brought into this room." });
      expect(await e.sendBack(birchId, BIRCH, person)).toMatchObject({ status: "refused", reason: "That note was not brought into this room." });
      const own = must((await e.save({ text: "Atlas pays for 400 seats" }, ATLAS, person)).item, "own note");
      expect(await e.sendBack(own.id, ATLAS, person)).toMatchObject({ status: "refused", reason: "That note was not brought into this room." });
      expect(await e.sendBack("m_gone", ATLAS, person)).toMatchObject({ status: "refused", reason: "That note is gone." });
      expect((await inAtlasNow(e)).sort()).toEqual(["Atlas pays for 400 seats", BIRCH_NOTE]);
    });

    it("an Undo after the note was brought again leaves one copy", async () => {
      const p = new FakePlatform();
      const { e, birchId, copyId } = await seed(p.store);
      const r = await e.sendBack(copyId, ATLAS, person);
      expect((await e.bringAcross(birchId, ATLAS, person)).status).toBe("saved");
      expect(await e.undo(must(r.undo, "undo"), ATLAS)).toBe(true);
      expect(await inAtlasNow(e)).toEqual([BIRCH_NOTE]);
    });

    it("is no action: nothing in the worker sends back", () => {
      expect(Object.keys(worker).filter((k) => /back|brought/i.test(k))).toEqual([]);
    });

    it("the next run in Atlas no longer reads the note and is stopped at the border again", async () => {
      const p: FakePlatform = new FakePlatform({
        actions: [{ ...action("agent.memory.recall.v1", "none", "agent"), appId: "dev.mini.agent" }],
        script: [[text("I can't see that here"), done()]],
        invoke: async (_a, input) => ({ status: "ok", output: await recall(new MemoryEngine({ kv: p.store, now: () => 1000 }), input as never, { who: { author: "agent", runId: "r" }, ctx: ATLAS }) }),
      });
      const { e, copyId } = await seed(p.store);
      await e.sendBack(copyId, ATLAS, person);
      const r = await runTurn(p, { text: "How many seats was Birch last quoted for?", options: opts(inAtlas) });
      const sent = JSON.stringify(p.requests.map((q) => [q.system, q.messages]));
      expect(sent).not.toContain("9% off");
      expect(sent).not.toContain("Dana");
      expect(r.run.steps.some((s) => s.customs?.room === "rm_birch001")).toBe(true);
    });
  });

  function makeController(room?: { id: string; name: string }) {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  }

  const stopStep = (itemId: string): Step => ({ id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: "rm_birch001", roomName: "Client Birch", itemId } });
  const atlasRun = (itemId: string, over: object = {}) => ({ id: "run_1", conversationId: "c1", steps: [stopStep(itemId)], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" }, ...over }) as unknown as Run;
  const ws = { workspace: "w" };
  const atlasTexts = async (c: Controller) => (await c.memory.items({ ...ws, ...ATLAS })).filter((i) => i.room === "rm_atlas001").map((i) => i.text);

  describe("sending a brought note back (controller)", () => {
    it("the chip's press sends the copy back, says so, and its Undo brings it in again", async () => {
      const c = makeController();
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
      expect(await atlasTexts(c)).toEqual([BIRCH_NOTE]);
      expect((await c.sendBack("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toEqual({ state: "sent", text: "Sent the note back to Client Birch. Runs here no longer read it.", undo: expect.any(String) });
      expect(await atlasTexts(c)).toEqual([]);
      expect((await c.memory.items({ ...ws, ...BIRCH })).some((i) => i.id === birchId)).toBe(true);
      expect((await c.undoSendBack("run_1", "step_1")).status).toBe("saved");
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Undone. The next run here reads it again." });
      expect(await atlasTexts(c)).toEqual([BIRCH_NOTE]);
    });

    it("says when nothing here was brought, and touches nothing for a run with no Room or in the hallway", async () => {
      const c = makeController();
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      expect((await c.sendBack("run_1", "step_1")).status).toBe("duplicate");
      expect(c.state.customs?.step_1).toEqual({ state: "sent", text: "Nothing here was brought from Client Birch." });
      for (const context of [{ workspace: "w" }, { workspace: "w", room: "", roomName: "" }]) {
        const d = makeController();
        d.set({ runs: { run_1: atlasRun(birchId, { context }) } });
        expect(await d.customsBroughtNote("run_1", "step_1")).toBe(false);
        expect((await d.sendBack("run_1", "step_1")).status).toBe("refused");
      }
    });

    it("after a reload the chip learns the note is here, reading only", async () => {
      const c = makeController();
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      c.set({ runs: { ...c.state.runs, run_1: atlasRun(birchId) } });
      expect(await c.customsBroughtNote("run_1", "step_1")).toBe(false);
      expect(c.state.customs?.step_1).toBeUndefined();
      await c.memory.bringAcross(birchId, { ...ws, ...ATLAS, chatId: "c1" }, person);
      expect(await c.customsBroughtNote("run_1", "step_1")).toBe(true);
      expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Already in this room." });
      expect(await atlasTexts(c)).toEqual([BIRCH_NOTE]);
    });

    it("the Memory sheet's press sends it back from the window's Room, with the sheet's Undo; with no Room it is refused", async () => {
      const c = makeController({ id: "rm_atlas001", name: "Client Atlas" });
      const birchId = must((await c.memory.save({ text: BIRCH_NOTE }, { ...ws, ...BIRCH }, person)).item, "saved item").id;
      const copyId = must((await c.memory.bringAcross(birchId, { ...ws, ...ATLAS }, person)).item, "copy").id;
      expect(await c.sendBackMemory(copyId)).toBe(true);
      expect(c.state.memory.notice).toBe("Sent back to Client Birch. Runs in this room no longer read it.");
      expect(await atlasTexts(c)).toEqual([]);
      await c.undoMemory();
      expect(await atlasTexts(c)).toEqual([BIRCH_NOTE]);
      const off = makeController();
      expect(await off.sendBackMemory(copyId)).toBe(false);
      expect(off.state.memory.error).toBe("This window is not in a room.");
    });
  });

  describe("sending a brought note back (UI)", () => {
    let root: HTMLElement;
    beforeEach(() => {
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => {
      render(null, root);
      root.remove();
    });

    const fakeCtl = (customs: object = {}) => ({
      state: { runs: { run_1: { id: "run_1", steps: [stopStep("m_b")], context: { room: "rm_atlas001", roomName: "Client Atlas" } } }, customs },
      bringAcross: vi.fn(), openBring: vi.fn(async () => true), openCrossing: vi.fn(), sendBack: vi.fn(), undoSendBack: vi.fn(), customsBroughtNote: vi.fn(async () => false),
    });
    const labels = () => [...root.querySelectorAll(".step-customs button")].map((b) => b.textContent);

    it("offers Send it back once the note is in, and asks memory only when the chip knows nothing yet", async () => {
      const fresh = fakeCtl();
      await act(() => render(<StepRow step={stopStep("m_b")} c={fresh as never} />, root));
      expect(fresh.customsBroughtNote).toHaveBeenCalledWith("run_1", "step_1");
      render(null, root);
      const c = fakeCtl({ step_1: { state: "brought", text: "Copied into Client Atlas." } });
      await act(() => render(<StepRow step={stopStep("m_b")} c={c as never} />, root));
      expect(c.customsBroughtNote).not.toHaveBeenCalled();
      expect(labels()).toEqual(["Send it back to Client Birch", "Ask in Client Birch instead"]);
      await act(() => ([...root.querySelectorAll("button")].find((b) => b.textContent === "Send it back to Client Birch") as HTMLButtonElement).click());
      expect(c.sendBack).toHaveBeenCalledWith("run_1", "step_1");
    });

    it("offers Undo after a send back, and Bring it into this room when nothing was here", async () => {
      const c = fakeCtl({ step_1: { state: "sent", text: "Sent the note back to Client Birch. Runs here no longer read it.", undo: "l_1" } });
      await act(() => render(<StepRow step={stopStep("m_b")} c={c as never} />, root));
      expect(labels()).toEqual(["Undo", "Ask in Client Birch instead"]);
      await act(() => ([...root.querySelectorAll("button")].find((b) => b.textContent === "Undo") as HTMLButtonElement).click());
      expect(c.undoSendBack).toHaveBeenCalledWith("run_1", "step_1");
      render(null, root);
      const none = fakeCtl({ step_1: { state: "sent", text: "Nothing here was brought from Client Birch." } });
      await act(() => render(<StepRow step={stopStep("m_b")} c={none as never} />, root));
      expect(labels()).toEqual(["Bring it into this room", "Ask in Client Birch instead"]);
      await act(() => ([...root.querySelectorAll("button")].find((b) => b.textContent === "Bring it into this room") as HTMLButtonElement).click());
      expect(none.openBring).toHaveBeenCalledWith("run_1", "step_1");
      expect(none.bringAcross).not.toHaveBeenCalled();
    });

    const T0 = 1_700_000_000_000;
    const item = (id: string, text: string, extra: object) => ({
      id, text, type: "fact", scope: "workspace", status: "active", author: "person", importance: 3, uses: 0, chats: [],
      createdAt: T0, updatedAt: T0, validFrom: T0, source: { kind: "sheet", at: T0 }, origin: {}, pinned: false, ...extra,
    });
    const sheet = async (room: { id: string; name?: string } | undefined) => {
      const items = [
        item("m_1", BIRCH_NOTE, { room: "rm_atlas001", roomName: "Client Atlas", brought: { from: "rm_birch001", fromName: "Client Birch", itemId: "m_b", at: T0 } }),
        item("m_2", "Atlas pays for 400 seats", { room: "rm_atlas001", roomName: "Client Atlas" }),
      ];
      const c = { mini: { settings: {} }, closeMemory: vi.fn(), sheetRoom: () => room, sendBackMemory: vi.fn(async () => true) };
      const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: false, ctx: {} }, convs: [] };
      await act(() => render(<MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} />, root));
      const press = (text: string) => [...document.querySelectorAll(".mem-item")].find((r) => r.querySelector(".mem-text")?.textContent === text)?.querySelector<HTMLButtonElement>('button[aria-label^="Send it back"]');
      return { c, press };
    };

    it("the Memory sheet offers Send it back on a brought note only in the Room it was brought into", async () => {
      const { c, press } = await sheet({ id: "rm_atlas001", name: "Client Atlas" });
      const b = must(press(BIRCH_NOTE), "send back button");
      expect(b.textContent).toBe("Send it back to Client Birch");
      expect(press("Atlas pays for 400 seats")).toBeFalsy();
      await act(() => b.click());
      expect(c.sendBackMemory).toHaveBeenCalledWith("m_1");
      render(null, root);
      for (const room of [undefined, { id: "rm_birch001", name: "Client Birch" }]) {
        const other = await sheet(room);
        expect(other.press(BIRCH_NOTE)).toBeFalsy();
        render(null, root);
      }
    });
  });
});

describe("Customs · stores", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "Atlas renewal: 400 seats at 12% off, renews 1 June";
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

  const board = { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", sideEffect: "external" as const };
  const list = { id: "teamboard.tasks.list.v1", appId: "dev.mini.teamboard", appName: "Board", sideEffect: "none" as const };

  /** A small Board app (create, list, update, comment, a widget) and a Capital that makes Board tasks, on one list. */
  function boardPlatform() {
    const tasks: { id: string; title: string; notes?: string }[] = [{ id: "task_shared01", title: "Birch brief: last quote 9% off" }];
    let seq = 0;
    const p = new FakePlatform({
      actions: [
        action("teamboard.task.create.v1", "external"), action("teamboard.tasks.list.v1"), action("teamboard.task.update.v1", "external"),
        action("teamboard.task.comment.v1", "external"), action("teamboard.widget.due.v1"),
      ].map((a) => ({ ...a, appName: "Board" })).concat(action("capital.promote.teamboard.v1", "local")),
      invoke: async (a, input) => {
        const i = (input ?? {}) as { id?: string; title?: string; notes?: string; body?: string };
        if (a === "teamboard.task.create.v1" || a === "capital.promote.teamboard.v1") {
          const t = { id: `task_new${String(++seq).padStart(4, "0")}`, title: i.title ?? "", ...(i.notes ? { notes: i.notes } : {}) };
          tasks.push(t);
          return { status: "ok", output: { task: { ...t } } };
        }
        if (a === "teamboard.tasks.list.v1") return { status: "ok", output: { board: { workspace: "w", columns: [{ id: "col_todo01", name: "To do" }] }, tasks: tasks.map((t) => ({ ...t })) } };
        if (a === "teamboard.widget.due.v1") return { status: "ok", output: { kind: "list", title: "Due soon", items: tasks.map((t) => ({ id: t.id, title: t.title })) } };
        if (a === "teamboard.task.update.v1") {
          const t = tasks.find((x) => x.id === i.id);
          if (t && typeof i.notes === "string") t.notes = i.notes;
          return { status: "ok", output: { task: t ? { ...t } : null } };
        }
        if (a === "teamboard.task.comment.v1") return { status: "ok", output: { comment: { id: "cmt_000001", taskId: i.id, body: i.body } } };
        return { status: "ok", output: {} };
      },
    });
    return { p, tasks };
  }

  /** A run in Atlas writes Atlas's price into a new Board task. */
  async function writeInAtlas(p: FakePlatform) {
    p.script.push([tool("t1", "teamboard__task__create__v1", { title: "Renew Atlas", notes: ATLAS_PRICE }), done("tool_use")], [text("Added it."), done()]);
    return await runTurn(p, { text: "Add a task to renew Atlas with the pricing", options: opts(inAtlas) });
  }

  describe("walls on other apps' stores (pure)", () => {
    const rooms = new Map(readStoreRooms([{ id: "task_atlas01", app: "dev.mini.teamboard", appName: "Board", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]).map((r) => [r.id, r]));

    it("covers other apps, not the Agent, Notes, Files, the Editor, the Terminal, the Browser or the Reader", () => {
      expect(isStoreAction(board)).toBe(true);
      expect(isStoreAction({ id: "capital.backlog.add.v1", appId: "dev.mini.capital" })).toBe(true);
      for (const appId of ["dev.mini.agent", "dev.mini.notes", "dev.mini.files", "dev.mini.editor", "dev.mini.terminal", "dev.mini.browser", "dev.mini.reader"]) {
        expect(isStoreAction({ id: "x.list.v1", appId })).toBe(false);
      }
      expect(isStoreAction({ id: "x.list.v1" })).toBe(false);
    });

    it("walls the retired Chromium spike's id and the Chromium engine pack like any other app: neither has a wall of its own", () => {
      expect(isStoreAction({ id: "x.list.v1", appId: "dev.mini.browser-chromium" })).toBe(true);
      expect(isStoreAction({ id: "x.list.v1", appId: "dev.mini.engine.chromium" })).toBe(true);
    });

    it("counts a call as a write only with a side effect and a writing word", () => {
      expect(isStoreWrite(board)).toBe(true);
      expect(isStoreWrite({ id: "capital.hour.close.v1", sideEffect: "local" })).toBe(true);
      expect(isStoreWrite(list)).toBe(false);
      expect(isStoreWrite({ id: "capital.backlog.complete.v1", sideEffect: "local" })).toBe(false);
      expect(isStoreWrite({ id: "recipes.run.v1", sideEffect: "local" })).toBe(false);
    });

    it("finds the item a write names or returns, never one it only refers to", () => {
      expect(writtenItems(board, { title: "x" }, { task: { id: "task_new0001" } })).toEqual(["task_new0001"]);
      expect(writtenItems({ id: "teamboard.task.comment.v1" }, { id: "task_atlas01", body: "x" }, { comment: { id: "cmt_000001" } }).sort()).toEqual(["cmt_000001", "task_atlas01"]);
      expect(writtenItems({ id: "recipes.save.v1" }, { recipe: {} }, { recipe: { id: "rcp_000001" } })).toEqual(["rcp_000001"]);
      expect(writtenItems({ id: "builder.draft.create.v1" }, {}, { draftId: "drf_000001" })).toEqual(["drf_000001"]);
      // A routine made for a recipe walls the routine, not the recipe.
      expect(writtenItems({ id: "recipes.routine.create.v1" }, { recipeId: "rcp_shared1" }, { routine: { id: "rtn_000001" }, timeZone: "UTC" })).toEqual(["rtn_000001"]);
      // Two objects back and neither under its noun: neither is taken (a board is not the item written).
      expect(writtenItems({ id: "x.thing.save.v1" }, {}, { board: { id: "brd_000001" }, column: { id: "col_000001" } })).toEqual([]);
      // Too short to name one item.
      expect(writtenItems(board, { id: "7" }, { id: "abc" })).toEqual([]);
    });

    it("stops a call that names an item written in another Room, and nothing else", () => {
      const update = { id: "teamboard.task.update.v1", appId: "dev.mini.teamboard", appName: "Board" };
      expect(storesCallStop(rooms, update, { id: "task_atlas01", notes: "x" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 });
      expect(storesCallStop(rooms, { id: "focus.session.start.v1", appId: "dev.mini.focus" }, { linkedTaskId: "task_atlas01" }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id, kind: "stores" });
      expect(storesCallStop(rooms, update, { id: "task_atlas01" }, ATLAS)).toBeUndefined();
      expect(storesCallStop(rooms, update, { id: "task_other01" }, BIRCH)).toBeUndefined();
      expect(storesCallStop(rooms, update, { title: "task_atlas01" }, BIRCH)).toBeUndefined();
      expect(storesCallStop(rooms, update, { id: "task_atlas01" }, undefined)).toBeUndefined();
      expect(storesCallStop(rooms, { id: "notes.update.v1", appId: "dev.mini.notes" }, { id: "task_atlas01" }, BIRCH)).toBeUndefined();
      // A record that cannot be read stops every call that names an id, naming no Room.
      expect(storesCallStop(undefined, update, { id: "task_x00001" }, BIRCH)).toMatchObject({ room: UNKNOWN_STORES_ROOM });
      expect(storesCallStop(undefined, update, { title: "x" }, BIRCH)).toBeUndefined();
    });

    it("takes items from another Room out of lists, widget items and fields, counting them per Room and app", () => {
      const out = { board: { columns: [] }, tasks: [{ id: "task_atlas01", title: "Renew", notes: ATLAS_PRICE }, { id: "task_shared01", title: "Shared" }] };
      const w = wallStoresOutput(rooms, list, out, BIRCH);
      expect(JSON.stringify(w.output)).not.toContain("12%");
      expect(JSON.stringify(w.output)).toContain("Shared");
      expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 }]);
      const widget = { kind: "list", items: [{ id: "task_atlas01", title: "Renew Atlas" }] };
      expect(JSON.stringify(wallStoresOutput(rooms, { id: "teamboard.widget.due.v1", appId: "dev.mini.teamboard" }, widget, HALLWAY_ROOM).output)).not.toContain("Atlas");
      expect(wallStoresOutput(rooms, list, { task: { id: "task_atlas01", notes: ATLAS_PRICE } }, BIRCH).output).toEqual({});
      expect(wallStoresOutput(rooms, list, { id: "task_atlas01", notes: ATLAS_PRICE }, BIRCH).output).toEqual({ customs: "This item is kept in another room." });
      expect(wallStoresOutput(rooms, list, out, ATLAS)).toEqual({ output: out, stops: [] });
      expect(wallStoresOutput(rooms, list, out, undefined)).toEqual({ output: out, stops: [] });
      // A record that cannot be read holds back what looks like an item with words.
      const unread = wallStoresOutput(undefined, list, out, BIRCH);
      expect(JSON.stringify(unread.output)).not.toContain("Shared");
      expect(unread.stops).toEqual([expect.objectContaining({ room: UNKNOWN_STORES_ROOM, kind: "stores", count: 2 })]);
    });

    it("records a write in a Room, never in the hallway, with no Room, or for a read", async () => {
      const kv = new MemoryKv();
      expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0001" } }, ATLAS, 5)).toEqual(["task_new0001"]);
      expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0002" } }, HALLWAY_ROOM, 6)).toEqual([]);
      expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0003" } }, undefined, 7)).toEqual([]);
      expect(await recordStoreWrite(kv, list, {}, { task: { id: "task_new0004" } }, ATLAS, 8)).toEqual([]);
      // The newest write decides the Room.
      expect(await recordStoreWrite(kv, { ...board, id: "teamboard.task.update.v1" }, { id: "task_new0001" }, {}, BIRCH, 9)).toEqual(["task_new0001"]);
      const map = await readStoresRooms(kv);
      expect([...(map?.keys() ?? [])]).toEqual(["task_new0001"]);
      expect(map?.get("task_new0001")).toMatchObject({ room: BIRCH.id, app: "dev.mini.teamboard", appName: "Board" });
      expect(await readStoresRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
      expect(readStoreRooms([{ id: "task_x00001", app: "dev.mini.teamboard", room: HALLWAY, at: 1 }, "junk", { id: "x", app: "a", room: ATLAS.id }])).toEqual([]);
    });

    it("is a stop of its own kind: one chip per Room and app, read back from storage, counted at the border", () => {
      const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores" as const, appName: "Board", count: 2 };
      expect(stopKey(stop)).toBe(`stores:${ATLAS.id}:teamboard`);
      expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
      expect(cleanStop({ ...stop, appName: "B\u0000oard" })).toMatchObject({ appName: "B oard" });
      expect(customsChipText(stop)).toBe("2 items in Board written in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText({ ...stop, count: 1, appName: undefined })).toBe("1 item in another app written in Client Atlas stays there. The agent did not see it.");
      expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, items: 2 })]);
      const lines = carryingLines({ room: BIRCH.id, roomName: BIRCH.name, here: { notes: 0, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] }, [stop]);
      expect(lines.lines.map((l) => l.text)).toContain("Stayed in Client Atlas: 2 items in other apps. The agent did not see them.");
      expect(storesCustomsNote(stop)).toContain("2 items in Board written in another room (Client Atlas) were left out");
      expect(storesCustomsNote(stop, { refused: true })).toContain("so the call was not made");
    });
  });

  describe("walls on other apps' stores in a run", () => {
    it("records a Board task a run writes in Atlas, and keeps it from a run in Birch", async () => {
      const { p, tasks } = boardPlatform();
      await writeInAtlas(p);
      expect(tasks.at(-1)?.notes).toBe(ATLAS_PRICE);
      expect(readStoreRooms(await p.store.get(STORES_ROOMS_KEY))).toEqual([expect.objectContaining({ id: "task_new0001", room: ATLAS.id, appName: "Board" })]);

      const from = p.requests.length;
      p.script.push([tool("t2", "teamboard__tasks__list__v1", {}), tool("t2b", "teamboard__widget__due__v1", {}), done("tool_use")], [text("Found the Birch brief."), done()]);
      const r = await runTurn(p, { text: "What is on the board?", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).not.toContain("task_new0001");
      expect(out).toContain("9% off");
      expect(out).toContain("1 item in Board written in another room (Client Atlas) was left out of this result.");
      expect(r.run.steps.filter((s) => s.customs)).toEqual([expect.objectContaining({ action: "teamboard.tasks.list.v1", customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 } })]);
      expect(JSON.stringify(r.run.steps.map((s) => s.output))).not.toContain("12%");
    });

    it("never sends an update or comment by id on Atlas's task from Birch or the hallway", async () => {
      const { p, tasks } = boardPlatform();
      await writeInAtlas(p);
      const before = p.invocations.length;
      p.script.push(
        [tool("t3", "teamboard__task__update__v1", { id: "task_new0001", notes: "Birch: 9% off" }), tool("t4", "teamboard__task__comment__v1", { id: "task_new0001", body: "?" }), done("tool_use")],
        [text("Could not."), done()],
      );
      const r = await runTurn(p, { text: "Change the renewal task", options: opts(inBirch) });
      expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
      expect(tasks.find((t) => t.id === "task_new0001")?.notes).toBe(ATLAS_PRICE);
      // One chip per Room and app in a run (the Agent's own memory may stop a note too; that is another wall).
      expect(r.run.steps.filter((s) => s.customs?.kind === "stores")).toHaveLength(1);
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(2);
      expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This item was written in another room (Client Atlas) and stays there, so the call was not made.");

      p.script.push([tool("t5", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
      const from = p.requests.length;
      await runTurn(p, { text: "List the board", options: opts(inHallway) });
      expect(sent(p, from)).not.toContain("12%");
    });

    it("walls a Board task another app made in Atlas, and a shared task Atlas wrote into", async () => {
      const { p } = boardPlatform();
      p.script.push(
        [tool("t6", "capital__promote__teamboard__v1", { title: "Atlas follow-up", notes: ATLAS_PRICE }), tool("t7", "teamboard__task__update__v1", { id: "task_shared01", notes: "Atlas seats: 400" }), done("tool_use")],
        [text("Done."), done()],
      );
      await runTurn(p, { text: "Promote it and note the seats", options: opts(inAtlas) });
      p.script.push([tool("t8", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
      const from = p.requests.length;
      const r = await runTurn(p, { text: "List the board", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      expect(out).not.toContain("400");
      // Named by the app it showed up in: a Board task Capital made is one of Board's items here.
      expect(r.run.steps.filter((s) => s.customs).map((s) => s.customs)).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 2 }]);
    });

    it("lets Atlas read its own task, changes nothing with no Room, and keeps hallway writes shared", async () => {
      const { p } = boardPlatform();
      await writeInAtlas(p);
      p.script.push([tool("t9", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Here."), done()]);
      let from = p.requests.length;
      const own = await runTurn(p, { text: "List the board", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("12%");
      expect(own.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t10", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Here."), done()]);
      from = p.requests.length;
      const off = await runTurn(p, { text: "List the board", options: opts() });
      expect(sent(p, from)).toContain("12%");
      expect(off.run.steps.some((s) => s.customs)).toBe(false);

      const { p: q } = boardPlatform();
      q.script.push([tool("t11", "teamboard__task__create__v1", { title: "A shared reminder" }), done("tool_use")], [text("Added."), done()]);
      await runTurn(q, { text: "Add a reminder", options: opts(inHallway) });
      expect(await q.store.get(STORES_ROOMS_KEY)).toBeUndefined();
    });
  });

  describe("the chip for items in another app", () => {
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
    const stop: Step = { id: "step_1", kind: "tool", action: "teamboard.tasks.list.v1", title: "List team board tasks", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 } } as Step;
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What is on the board?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

    it("says what stayed in the app, offers only asking in that Room, and refuses a bring", async () => {
      const { c, askInRoom } = makeController();
      c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      expect(root.textContent).toContain("1 item in Board written in Client Atlas stays there. The agent did not see it.");
      expect(root.querySelector('[aria-label="Items in Board kept in another room"]')).not.toBeNull();
      const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
      expect(labels).toContain("Ask in Client Atlas instead");
      expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
      expect(await c.openBring("run_1", "step_1")).toBe(false);
      expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
      // Asking there is still only the person's press, and the shell's own card.
      expect(await c.openCrossing("run_1", "step_1")).toBe(true);
      expect(askInRoom).not.toHaveBeenCalled();
      expect(await c.crossOver()).toBe(true);
      expect(askInRoom).toHaveBeenCalledWith(ATLAS.id, expect.any(String));
      render(null, root);
      root.remove();
    });
  });
});

describe("Customs · terminal", () => {
  const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
  const BIRCH = { id: "rm_birch001", name: "Client Birch" };
  const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
  const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
  const inHallway = { context: { room: HALLWAY } };
  const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
  const PATH = "briefs/atlas-pricing.md";
  const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
  const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });

  const sessionRooms = new Map([["pty_a", { session: "pty_a", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]]);
  const fileRooms = roomsByFile([{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);

  /** A small Terminal: start, list, type and read output, on an in-memory scrollback per session. */
  function terminalPlatform() {
    const screens = new Map<string, string>([["pty_shared", "$ "]]);
    let n = 0;
    let active = "pty_shared";
    const p = new FakePlatform({
      actions: [action("terminal.start.v1", "local"), action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local"), action("terminal.clear.v1", "local")],
      invoke: async (a, input) => {
        const i = (input ?? {}) as { sessionId?: string; data?: string };
        if (a === "terminal.start.v1") {
          const id = `pty_${++n}`;
          screens.set(id, "$ ");
          active = id;
          return { status: "ok", output: { sessionId: id } };
        }
        if (a === "terminal.sessions.v1") return { status: "ok", output: { sessions: [...screens.keys()].map((id) => ({ id, title: `shell ${id}`, cwd: "/w", status: "running", exitCode: null })) } };
        if (a === "terminal.input.v1") {
          const sid = i.sessionId ?? "";
          const said = (i.data ?? "").includes("cat") ? ATLAS_PRICE : "ok";
          screens.set(sid, `${screens.get(sid) ?? ""}${i.data}\n${said}\n`);
          active = sid;
          return { status: "ok", output: { ok: true, sessionId: sid, bytes: (i.data ?? "").length } };
        }
        if (a === "terminal.output.v1") {
          const sid = i.sessionId ?? active;
          return { status: "ok", output: { sessionId: sid, title: `shell ${sid}`, text: screens.get(sid) ?? "" } };
        }
        if (a === "terminal.clear.v1") return { status: "ok", output: { cleared: true } };
        return { status: "ok", output: {} };
      },
    });
    return { p, screens };
  }

  /** A run in Atlas starts a shell and prints Atlas's pricing into it. */
  async function workInAtlas(p: FakePlatform) {
    p.script.push(
      [tool("t1", "terminal__start__v1", {}), done("tool_use")],
      [tool("t2", "terminal__input__v1", { sessionId: "pty_1", data: "cat pricing.txt", appendNewline: true }), done("tool_use")],
      [text("Printed it."), done()],
    );
    return await runTurn(p, { text: "Show the Atlas pricing in a terminal", options: opts(inAtlas) });
  }

  describe("walls on the Terminal (pure)", () => {
    it("covers only the Terminal's own actions", () => {
      expect(isTerminalAction({ id: "terminal.output.v1", appId: TERMINAL_APP })).toBe(true);
      expect(isTerminalAction({ id: "terminal.output.v1", appId: "dev.mini.other" })).toBe(false);
      expect(isTerminalAction({ id: "files.read.v1", appId: TERMINAL_APP })).toBe(false);
    });

    it("stops reading or typing into a shell used in another Room, and nothing else", () => {
      const out = terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, here(BIRCH));
      expect(out).toEqual({ stop: { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 } });
      expect(JSON.stringify(out)).not.toContain("pty_a");
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.input.v1", { sessionId: "pty_a", data: "ls" }, here(HALLWAY_ROOM))).toMatchObject({ stop: { room: ATLAS.id } });
      // Its own Room, a shell no Room used, a list, a new shell, or no Room at all: no stop.
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, here(ATLAS))).toBeUndefined();
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.input.v1", { sessionId: "pty_b", data: "npm test" }, here(BIRCH))).toBeUndefined();
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.sessions.v1", {}, here(BIRCH))).toBeUndefined();
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.start.v1", {}, here(BIRCH))).toBeUndefined();
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, undefined)).toBeUndefined();
      // A record that cannot be read stops a call that names a shell, naming no Room.
      expect(terminalCallStop(undefined, fileRooms, "terminal.output.v1", { sessionId: "pty_b" }, here(BIRCH))).toMatchObject({ stop: { room: UNKNOWN_TERMINAL_ROOM } });
    });

    it("does not clear a screen while a shell used in another Room is open", () => {
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toEqual({ noSession: true });
      expect(terminalCallStop(sessionRooms, fileRooms, "terminal.clear.v1", {}, here(ATLAS))).toBeUndefined();
      expect(terminalCallStop(new Map(), fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toBeUndefined();
      expect(terminalCallStop(undefined, fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toEqual({ noSession: true });
    });

    it("stops a typed command that names a file written in another Room, by path, name or pattern", () => {
      const named = (data: string, at = here(BIRCH)) => namedWalledFile(fileRooms, data, at)?.path;
      expect(commandWords(`cat "briefs/atlas pricing.md" | grep 'x'`)).toContain("briefs/atlas pricing.md");
      expect(namedWalledFile(roomsByFile([{ path: "briefs/atlas pricing.md", room: ATLAS.id, at: 1 }]), `cat "atlas pricing.md"`, here(BIRCH))).toBeDefined();
      expect(named("cat briefs/atlas-pricing.md")).toBe(PATH);
      expect(named("less /Users/me/ws/briefs/Atlas-Pricing.md")).toBe(PATH);
      expect(named("cd briefs && cat ./atlas-pricing.md")).toBe(PATH);
      expect(named("head -n 5 atlas-pricing.md;echo done")).toBe(PATH);
      expect(named("cat briefs/*.md")).toBe(PATH);
      expect(named("cat atlas-*")).toBe(PATH);
      expect(named("cat **/atlas-pricing.?d")).toBe(PATH);
      expect(named("cat briefs/atlas\\-pricing.md")).toBe(PATH);
      // Another file, a pattern that cannot match, its own Room, another workspace: typed as asked.
      expect(named("cat briefs/birch-brief.md")).toBeUndefined();
      expect(named("ls *.ts")).toBeUndefined();
      expect(named("cat notes/*.md")).toBeUndefined();
      expect(named("cat briefs/atlas-pricing.md", here(ATLAS))).toBeUndefined();
      expect(namedWalledFile(roomsByFile([{ path: PATH, room: ATLAS.id, workspace: "ws_a", at: 1 }]), "cat atlas-pricing.md", here(BIRCH, "ws_b"))).toBeUndefined();
      const stop = terminalCallStop(new Map(), fileRooms, "terminal.input.v1", { sessionId: "pty_b", data: "cat briefs/atlas-pricing.md" }, here(BIRCH));
      expect(stop).toMatchObject({ stop: { room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 } });
      expect(JSON.stringify(stop)).not.toContain("atlas-pricing");
    });

    it("takes shells from another Room out of the list and the widget, and holds back their output", () => {
      const list = { sessions: [{ id: "pty_a", title: "atlas shell", cwd: "/clients/atlas" }, { id: "pty_b", title: "build", cwd: "/w" }] };
      const w = wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, BIRCH);
      expect(JSON.stringify(w.output)).not.toContain("atlas");
      expect(JSON.stringify(w.output)).toContain("pty_b");
      expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 }]);
      const widget = { kind: "list", title: "Running sessions", subtitle: "2 running", items: [{ id: "pty_a", title: "atlas shell" }, { id: "pty_b", title: "build" }], footer: { text: "Open Terminal" } };
      expect(wallTerminalOutput(sessionRooms, "terminal.widget.sessions.v1", widget, HALLWAY_ROOM).output).toEqual({ ...widget, subtitle: "1 running", items: [{ id: "pty_b", title: "build" }] });
      // The active shell's output, read with no id, is held back whole when it is Atlas's.
      const read = wallTerminalOutput(sessionRooms, "terminal.output.v1", { sessionId: "pty_a", text: ATLAS_PRICE }, BIRCH);
      expect(read.output).toEqual({ customs: "This terminal session was used in another room." });
      expect(read.stops).toEqual([expect.objectContaining({ room: ATLAS.id, kind: "terminal" })]);
      expect(wallTerminalOutput(sessionRooms, "terminal.output.v1", { text: ATLAS_PRICE }, BIRCH).output).toEqual({ customs: "This terminal session was used in another room." });
      // Another shell, its own Room, or no Room: untouched.
      const own = { sessionId: "pty_b", text: "ok" };
      expect(wallTerminalOutput(sessionRooms, "terminal.output.v1", own, BIRCH)).toEqual({ output: own, stops: [] });
      expect(wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, ATLAS)).toEqual({ output: list, stops: [] });
      expect(wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, undefined)).toEqual({ output: list, stops: [] });
      // A record that cannot be read holds back every shell.
      expect(wallTerminalOutput(undefined, "terminal.sessions.v1", list, BIRCH).output).toEqual({ sessions: [] });
    });

    it("records a shell a run starts or types into in a Room, never in the hallway or with no Room", async () => {
      const kv = new MemoryKv();
      expect(await recordSessionUse(kv, "terminal.start.v1", {}, { sessionId: "pty_1" }, ATLAS, 5)).toBe("pty_1");
      expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_2", data: "ls" }, { ok: true, sessionId: "pty_2" }, BIRCH, 6)).toBe("pty_2");
      expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_3", data: "ls" }, { ok: true, sessionId: "pty_3" }, HALLWAY_ROOM, 7)).toBeUndefined();
      expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_4", data: "ls" }, {}, undefined, 8)).toBeUndefined();
      expect(await recordSessionUse(kv, "terminal.output.v1", { sessionId: "pty_5" }, { sessionId: "pty_5", text: "" }, ATLAS, 9)).toBeUndefined();
      const map = await readTerminalRooms(kv);
      expect([...(map?.keys() ?? [])].sort()).toEqual(["pty_1", "pty_2"]);
      expect(map?.get("pty_1")).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
      expect(await readTerminalRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
      expect(readSessionRooms([{ session: "bad id!", room: ATLAS.id }, { session: "pty_x", room: HALLWAY }, "junk"])).toEqual([]);
    });

    it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
      const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal" as const, count: 2 };
      expect(stopKey(stop)).toBe(`terminal:${ATLAS.id}`);
      expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
      expect(customsChipText(stop)).toBe("2 terminal sessions used in Client Atlas stay there. The agent did not see them.");
      expect(customsChipText({ ...stop, count: 1 })).toBe("1 terminal session used in Client Atlas stays there. The agent did not see it.");
      expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, sessions: 2, notes: 0 })]);
      expect(carryingNotice({ room: BIRCH.id, roomName: BIRCH.name, here: { notes: 1, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] }, [stop]))
        .toBe("Kept out: 2 terminal sessions from Client Atlas. The agent did not see them. This run is using only Client Birch and things not in any room.");
      expect(terminalCustomsNote(stop)).toContain("2 terminal sessions used in another room (Client Atlas) were left out");
      expect(terminalCustomsNote(stop, { refused: true })).toContain("so the call was not made");
    });
  });

  describe("walls on the Terminal in a run", () => {
    it("records the shell a run uses in Atlas, and keeps it and its output from Birch", async () => {
      const { p, screens } = terminalPlatform();
      await workInAtlas(p);
      expect(screens.get("pty_1")).toContain("12% off");
      expect((await readTerminalRooms(p.store))?.get("pty_1")).toMatchObject({ room: ATLAS.id });

      const before = p.invocations.length;
      const from = p.requests.length;
      p.script.push(
        [tool("t3", "terminal__sessions__v1", {}), done("tool_use")],
        [tool("t4", "terminal__output__v1", { sessionId: "pty_1" }), tool("t5", "terminal__input__v1", { sessionId: "pty_1", data: "history", appendNewline: true }), done("tool_use")],
        [tool("t6", "terminal__output__v1", {}), done("tool_use")],
        [text("Only the shared shell."), done()],
      );
      const r = await runTurn(p, { text: "What is open in the terminal?", options: opts(inBirch) });
      const out = sent(p, from);
      expect(out).not.toContain("12%");
      // The model named that shell itself; the Terminal's list never did.
      expect(JSON.stringify(r.run.steps.find((s) => s.action === "terminal.sessions.v1")?.output)).not.toContain("pty_1");
      expect(out).toContain("pty_shared");
      expect(out).toContain("1 terminal session used in another room (Client Atlas) was left out of this result.");
      expect(out).toContain("This terminal session was used in another room (Client Atlas) and stays there, so the call was not made.");
      // The list and the active shell's read went (they only read, and came back walled); the read and the typing by id did not.
      expect(p.invocations.slice(before).map((x) => x.action)).toEqual(["terminal.sessions.v1", "terminal.output.v1"]);
      expect(r.run.steps.filter((s) => s.customs?.kind === "terminal")).toHaveLength(1); // one chip per Room per run
      expect(r.run.steps.filter((s) => s.summary === "Kept at the border" && s.action?.startsWith("terminal."))).toHaveLength(2);
      expect(JSON.stringify(r.run.steps)).not.toContain("12%");
    });

    it("never types a command naming a file written in Atlas, from Birch or the hallway", async () => {
      const { p, screens } = terminalPlatform();
      await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
      const before = p.invocations.length;
      p.script.push([tool("t7", "terminal__input__v1", { sessionId: "pty_shared", data: "cat briefs/atlas-pricing.md", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
      const r = await runTurn(p, { text: "Print the pricing brief", options: opts(inBirch) });
      expect(p.invocations.slice(before)).toEqual([]);
      expect(screens.get("pty_shared")).toBe("$ ");
      const step = r.run.steps.find((s) => s.action === "terminal.input.v1");
      expect(step?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
      expect(JSON.stringify(step?.input)).toBe("{}");
      expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This command names a workspace file written in another room (Client Atlas), which stays there, so it was not typed.");

      p.script.push([tool("t8", "terminal__input__v1", { sessionId: "pty_shared", data: "cat briefs/*", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
      await runTurn(p, { text: "Print the briefs", options: opts(inHallway) });
      expect(p.invocations.slice(before)).toEqual([]);
    });

    it("lets Atlas use its own shell, changes nothing with no Room, and keeps a hallway shell shared", async () => {
      const { p } = terminalPlatform();
      await workInAtlas(p);
      p.script.push([tool("t9", "terminal__output__v1", { sessionId: "pty_1" }), done("tool_use")], [text("Here."), done()]);
      let from = p.requests.length;
      const own = await runTurn(p, { text: "Read the shell", options: opts(inAtlas) });
      expect(sent(p, from)).toContain("12%");
      expect(own.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t10", "terminal__output__v1", { sessionId: "pty_1" }), done("tool_use")], [text("Here."), done()]);
      from = p.requests.length;
      const off = await runTurn(p, { text: "Read the shell", options: opts() });
      expect(sent(p, from)).toContain("12%");
      expect(off.run.steps.some((s) => s.customs)).toBe(false);

      p.script.push([tool("t11", "terminal__input__v1", { sessionId: "pty_shared", data: "npm test", appendNewline: true }), done("tool_use")], [text("Ran."), done()]);
      await runTurn(p, { text: "Run the tests", options: opts(inHallway) });
      expect((await readTerminalRooms(p.store))?.has("pty_shared")).toBe(false);
      expect(readSessionRooms(await p.store.get(TERMINAL_ROOMS_KEY)).map((r) => r.session)).toEqual(["pty_1"]);
    });
  });

  describe("the chip for terminal sessions", () => {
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
    const stop: Step = { id: "step_1", kind: "tool", action: "terminal.sessions.v1", title: "List terminal sessions", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 } } as Step;
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What is open in the terminal?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

    it("says what stayed in that Room, offers only asking there, and refuses a bring", async () => {
      const { c, askInRoom } = makeController();
      c.set({ runs: { run_1: run } });
      const root = document.createElement("div");
      document.body.appendChild(root);
      await act(async () => { render(<StepRow step={stop} c={c} />, root); });
      expect(root.textContent).toContain("1 terminal session used in Client Atlas stays there. The agent did not see it.");
      expect(root.querySelector('[aria-label="Terminal sessions kept in another room"]')).not.toBeNull();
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
