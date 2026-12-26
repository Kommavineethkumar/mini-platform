// @vitest-environment happy-dom
// One surface, the store: views that said hello hear the state only while the lab is on; "Put on a canvas" asks an open Canvas
// to take the note (opening Canvas beside when none is open); edits reach every place; only the sender's own places change;
// leaving and deleting never touch the other item; turning the lab off tells the apps and forgets the links.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurfaceMessage, SurfaceState } from "@mini/types/oneSurface";
import { emptyBook, type SurfaceBook } from "./oneSurface";
import type { FrameCommandReply } from "./bridgeMsg";
import { onSurfaceMessage, resetSurfaceForTest, setSurfaceDepsForTest, surfaceBook, SURFACE_KEY, wireSurface } from "./oneSurfaceStore";
import { labSurface, labsKnown, resetLabsForTest } from "./labs";
import { HOLD_MS, PENDING_MS } from "./oneSurface";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard";
const place = { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } };
const sticky = { scope: "p:ws_1", item: "ab:1", where: "Launch canvas", params: { surfaceShape: "ab:1" } };
const card = { scope: "personal:board:ws_1", item: "tsk_1", where: "Personal board", params: { taskId: "tsk_1" } };

let frames: Map<string, { itemId: string; appId: string; ready: boolean }>;
let calls: { item: string; name: string; args: unknown; timeoutMs?: number }[];
let opened: { app: string; params?: Record<string, string> }[];
let toasts: string[];
let saved: SurfaceBook | null;
let take: (item: string) => FrameCommandReply;
let clock: number;
const workspaces = signal<ReadonlyMap<string, string> | null>(null);
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const from = (item: string, msg: SurfaceMessage) => onSurfaceMessage(item, need(frames.get(item), item).appId, msg);
const statesTo = (item: string) => calls.filter((c) => c.item === item && c.name === "surface.state").map((c) => c.args as SurfaceState);
const lastState = (item: string) => statesTo(item).at(-1);

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
beforeEach(() => {
  resetLabsForTest(); resetSurfaceForTest();
  frames = new Map([["n1", { itemId: "n1", appId: NOTES, ready: true }], ["c1", { itemId: "c1", appId: CANVAS, ready: true }], ["b1", { itemId: "b1", appId: "dev.mini.browser", ready: true }], ["t1", { itemId: "t1", appId: BOARD, ready: true }]]);
  calls = []; opened = []; toasts = []; saved = null; clock = 10_000; workspaces.value = null;
  take = (item) => ({ output: { place: item === "t1" ? card : sticky } });
  setSurfaceDepsForTest({
    frame: (item) => frames.get(item),
    call: async (item, name, args, timeoutMs) => { calls.push({ item, name, args, ...(timeoutMs ? { timeoutMs } : {}) }); return name === "surface.take" ? take(item) : { output: { ok: true } }; },
    visible: () => new Set(["n1", "c1"]),
    open: (app, params) => { opened.push({ app, ...(params ? { params } : {}) }); },
    installed: () => true,
    nameOf: (a) => (a === NOTES ? "Notes" : a === CANVAS ? "Canvas" : a === BOARD ? "Board" : a),
    toast: (t) => { toasts.push(t); },
    announce: () => {},
    now: () => clock,
    workspaces: () => workspaces.value,
    load: () => saved,
    save: (b) => { saved = b?.objects.length ? JSON.parse(JSON.stringify(b)) : null; return true; },
  });
  wireSurface();
});
afterEach(() => { resetSurfaceForTest(); setSurfaceDepsForTest(null); });

/** The lab on, both views listening, and the note on the canvas. */
async function linkedNote(): Promise<string | undefined> {
  labSurface.value = true;
  from("n1", { type: "surface.hello" });
  from("c1", { type: "surface.hello" });
  from("n1", { type: "surface.put", place, text: "Launch checklist", to: CANVAS });
  await flush();
  return surfaceBook.value.objects[0]?.id;
}

describe("One surface, the store", () => {
  it("with the lab off nothing is acted on and no view is told anything", async () => {
    from("n1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: CANVAS });
    await flush();
    expect(calls).toEqual([]);
    expect(surfaceBook.value).toEqual(emptyBook());
    expect(opened).toEqual([]);
  });

  it("turning the lab on tells the views that already said hello", async () => {
    from("n1", { type: "surface.hello" });
    labSurface.value = true;
    await flush();
    expect(lastState("n1")).toEqual({ on: true, objects: [] });
  });

  it("puts a note on an open Canvas as the same object, and both views hear where it lives", async () => {
    const id = need(await linkedNote(), "linked object");
    expect(calls.find((c) => c.name === "surface.take")).toMatchObject({ item: "c1", args: { id, text: "Launch checklist" } });
    expect(lastState("n1")?.objects[0]).toMatchObject({ id, elsewhere: [{ app: CANVAS, where: "Launch canvas" }] });
    expect(lastState("c1")?.objects[0]).toMatchObject({ id, here: [{ item: "ab:1" }], elsewhere: [{ app: NOTES, where: "Notes" }] });
    expect(saved?.objects).toHaveLength(1);
    expect(opened).toEqual([]);
  });

  it("opens Canvas beside when none is open, and asks it once it says hello", async () => {
    labSurface.value = true;
    from("n1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: CANVAS });
    await flush();
    expect(opened).toEqual([{ app: CANVAS }]);
    expect(calls.some((c) => c.name === "surface.take")).toBe(false);
    from("c1", { type: "surface.hello" });
    await flush();
    expect(calls.filter((c) => c.name === "surface.take")).toHaveLength(1);
    expect(surfaceBook.value.objects[0]?.places.map((p) => p.app)).toEqual([NOTES, CANVAS]);
  });

  it("says why when Canvas does not take it, and keeps no link", async () => {
    take = () => ({ output: { refused: "This board is view only." } });
    await linkedNote();
    expect(toasts).toEqual(["Not put on Canvas: This board is view only."]);
    expect(surfaceBook.value.objects).toEqual([]);
  });

  it("an edit on the canvas reaches Notes", async () => {
    const id = need(await linkedNote(), "linked object");
    calls = [];
    from("c1", { type: "surface.edit", id, text: "Launch checklist, v2" });
    await flush();
    expect(lastState("n1")?.objects[0]).toMatchObject({ text: "Launch checklist, v2", rev: 2, here: [{ rev: 1 }] });
    from("n1", { type: "surface.seen", id, rev: 2 });
    expect(surfaceBook.value.objects[0]?.places.find((p) => p.app === NOTES)?.rev).toBe(2);
  });

  it("two places changed at once: both hear both versions, one line says so, and the choice reaches both", async () => {
    const id = need(await linkedNote(), "linked object");
    from("n1", { type: "surface.edit", id, text: "Launch checklist\nfrom the note" });
    from("c1", { type: "surface.edit", id, text: "Launch checklist\nfrom the sticky" });
    expect(toasts).toEqual(["“Launch checklist” was changed in two places at once. Both versions are kept: open it to choose one."]);
    for (const v of ["n1", "c1"]) expect(lastState(v)?.objects[0]).toMatchObject({ text: "Launch checklist\nfrom the sticky", rev: 3, others: [{ where: "Notes", text: "Launch checklist\nfrom the note" }] });
    // The note was typed in once more before the press arrived: the person has not seen that, so nothing is dropped.
    from("c1", { type: "surface.choose", id, rev: 2, pick: 1 });
    expect(toasts.at(-1)).toMatch(/^It changed again while you were choosing/);
    expect(surfaceBook.value.objects[0]?.others).toHaveLength(1);
    from("c1", { type: "surface.choose", id, rev: 3, pick: 1 });
    for (const v of ["n1", "c1"]) { expect(lastState(v)?.objects[0]).toMatchObject({ text: "Launch checklist\nfrom the note", rev: 4 }); expect(lastState(v)?.objects[0]?.others).toBeUndefined(); }
  });

  describe("two places changed clearly apart", () => {
    const start = "Launch checklist\nbook the room\nsend invites\norder food";
    const note = start.replace("checklist", "checklist, June"), stickyText = `${start} for 12`, both = `${note} for 12`;
    const SAID = "Your note and its sticky both changed, so Mini joined them.";
    let undo: (() => void) | undefined;
    async function joined(): Promise<string> {
      setSurfaceDepsForTest({
        frame: (item) => frames.get(item), visible: () => new Set(["n1", "c1"]), installed: () => true, now: () => clock, open: () => {}, announce: () => {}, workspaces: () => null,
        call: async (item, name, args) => { calls.push({ item, name, args }); return name === "surface.take" ? take(item) : { output: { ok: true } }; },
        nameOf: (a) => (a === NOTES ? "Notes" : "Canvas"), toast: (t, u) => { toasts.push(t); if (u) undo = u; }, load: () => saved, save: (b) => { saved = b; return true; },
      });
      const id = need(await linkedNote(), "linked object");
      from("n1", { type: "surface.edit", id, text: start });
      for (const v of ["c1", "n1"]) from(v, { type: "surface.seen", id, rev: 2 });
      from("n1", { type: "surface.edit", id, text: note });
      from("c1", { type: "surface.edit", id, text: stickyText });
      return id;
    }

    it("are joined: both views hear the joined text, one line says so, and nothing waits", async () => {
      const id = await joined();
      expect(toasts).toEqual([SAID]);
      for (const v of ["n1", "c1"]) { expect(lastState(v)?.objects[0]).toMatchObject({ id, text: both, rev: 4 }); expect(lastState(v)?.objects[0]?.others).toBeUndefined(); }
      // Written on before the canvas had followed: the same join, said once.
      from("c1", { type: "surface.edit", id, text: `${stickyText} people` });
      expect(surfaceBook.value.objects[0]?.text).toBe(`${both} people`);
      expect(toasts).toEqual([SAID]);
    });

    it("Undo gives the choice between the two versions, as they read by then, in both views", async () => {
      const id = await joined();
      from("c1", { type: "surface.edit", id, text: `${stickyText} people` });
      need(undo, "Undo")();
      for (const v of ["n1", "c1"]) expect(lastState(v)?.objects[0]).toMatchObject({ text: `${stickyText} people`, others: [{ where: "Notes", text: note }] });
      from("n1", { type: "surface.choose", id, rev: need(surfaceBook.value.objects[0], "object").rev, pick: 1 });
      expect(surfaceBook.value.objects[0]).toMatchObject({ text: note });
    });

    it("Undo with the lab off does nothing, and once nothing is linked it says why it stays joined", async () => {
      const id = await joined();
      from("c1", { type: "surface.unlink", id, why: "copy" });
      need(undo, "Undo")();
      expect(toasts.at(-1)).toBe("It stays joined: it is not in several places any more.");
      labSurface.value = false;
      const said = toasts.length;
      need(undo, "Undo")();
      expect(surfaceBook.value).toEqual(emptyBook());
      expect(toasts).toHaveLength(said);
    });
  });

  it("a view that sends its old text back has only not followed yet: it is told the newest again and nothing waits", async () => {
    const id = need(await linkedNote(), "linked object");
    from("n1", { type: "surface.edit", id, text: "Launch checklist, v2" });
    const before = statesTo("c1").length;
    from("c1", { type: "surface.edit", id, text: "Launch checklist" });
    expect(statesTo("c1").length).toBe(before + 1);
    expect(lastState("c1")?.objects[0]).toMatchObject({ text: "Launch checklist, v2" });
    expect(toasts).toEqual([]);
  });

  it("a note that grew too long: the canvas hears it", async () => {
    const id = need(await linkedNote(), "linked object");
    from("n1", { type: "surface.long", id, long: true });
    expect(lastState("c1")?.objects[0]?.elsewhere).toEqual([{ app: NOTES, appName: "Notes", where: "Notes", long: true }]);
    from("b1", { type: "surface.long", id, long: false });
    expect(surfaceBook.value.objects[0]?.places[0]?.long).toBe(true);
  });

  it("renaming the workspace renames its canvas in the note's 'Also on', and deleting it takes the link away, with Canvas closed", async () => {
    labSurface.value = true;
    workspaces.value = new Map([["local:ws_1", "Launch"]]);
    take = () => ({ output: { place: { ...sticky, scope: "p:local:ws_1" } } });
    await linkedNote();
    frames.delete("c1");
    workspaces.value = new Map([["local:ws_1", "Autumn plan"]]);
    expect(lastState("n1")?.objects[0]?.elsewhere).toEqual([{ app: CANVAS, appName: "Canvas", where: "Autumn plan canvas" }]);
    expect(saved?.objects[0]?.places[1]?.where).toBe("Autumn plan canvas");
    // Not known for a moment (a reload of the list): nothing is taken as deleted.
    workspaces.value = null;
    expect(surfaceBook.value.objects).toHaveLength(1);
    workspaces.value = new Map([["local:ws_2", "Other"]]);
    expect(lastState("n1")).toEqual({ on: true, objects: [] });
    expect(saved).toBeNull();
  });

  it("takes the app from the frame, never from the message: another app cannot edit, leave or open the object", async () => {
    const id = need(await linkedNote(), "linked object");
    const before = surfaceBook.value;
    from("b1", { type: "surface.edit", id, text: "hijack" });
    from("b1", { type: "surface.unlink", id, why: "deleted" });
    from("b1", { type: "surface.open", id, app: NOTES });
    expect(surfaceBook.value).toBe(before);
    expect(opened).toEqual([]);
  });

  it("deleting on the canvas leaves the note alone, tells Notes it is on no canvas now, and forgets the link once the hold runs out", async () => {
    const id = need(await linkedNote(), "linked object");
    calls = [];
    from("c1", { type: "surface.unlink", id, why: "deleted" });
    await flush();
    expect(lastState("n1")?.objects).toMatchObject([{ id, elsewhere: [] }]);
    expect(lastState("c1")).toEqual({ on: true, objects: [] });
    expect(calls.some((c) => c.name !== "surface.state")).toBe(false);
    clock += HOLD_MS + 1;
    from("n1", { type: "surface.hello" });
    await flush();
    expect(surfaceBook.value.objects).toEqual([]);
    expect(lastState("n1")).toEqual({ on: true, objects: [] });
  });

  it("the canvas's Undo of that delete brings the sticky back linked, and the note's edit made meanwhile reaches it", async () => {
    const id = need(await linkedNote(), "linked object");
    from("c1", { type: "surface.unlink", id, why: "deleted" });
    from("n1", { type: "surface.edit", id, text: "Launch checklist, v2" });
    await flush();
    calls = [];
    clock += 60_000;
    from("c1", { type: "surface.restore", id, place: sticky });
    await flush();
    expect(lastState("c1")?.objects[0]).toMatchObject({ id, text: "Launch checklist, v2", rev: 2, here: [{ item: "ab:1", rev: 1 }], elsewhere: [{ app: NOTES }] });
    expect(lastState("n1")?.objects[0]?.elsewhere).toEqual([{ app: CANVAS, appName: "Canvas", where: "Launch canvas" }]);
    expect(saved?.objects[0]?.gone).toBeUndefined();
    expect(toasts).toEqual([]);
  });

  it("an Undo after the hold ran out, of another sticky, or from another app links nothing and says so", async () => {
    const id = need(await linkedNote(), "linked object");
    from("c1", { type: "surface.unlink", id, why: "deleted" });
    await flush();
    const held = surfaceBook.value;
    from("b1", { type: "surface.restore", id, place: sticky });
    from("n1", { type: "surface.restore", id, place: sticky });
    from("c1", { type: "surface.restore", id, place: { ...sticky, item: "ab:7" } });
    expect(surfaceBook.value).toBe(held);
    expect(toasts.at(-1)).toBe("Back on Launch canvas, but not linked again: the link it had has run out.");
    clock += HOLD_MS + 1;
    from("c1", { type: "surface.restore", id, place: sticky });
    await flush();
    expect(surfaceBook.value.objects).toEqual([]);
    expect(lastState("c1")).toEqual({ on: true, objects: [] });
  });

  it("with the lab off an Undo's restore does nothing", async () => {
    const id = need(await linkedNote(), "linked object");
    from("c1", { type: "surface.unlink", id, why: "deleted" });
    labSurface.value = false;
    await flush();
    calls = [];
    from("c1", { type: "surface.restore", id, place: sticky });
    expect(surfaceBook.value).toEqual(emptyBook());
    expect(calls).toEqual([]);
  });

  it("'Open on Launch canvas' opens Canvas beside on that sticky", async () => {
    const id = need(await linkedNote(), "linked object");
    from("n1", { type: "surface.open", id, app: CANVAS });
    expect(opened).toEqual([{ app: CANVAS, params: { surfaceShape: "ab:1" } }]);
  });

  it("turning the lab off tells the views and forgets the links", async () => {
    await linkedNote();
    labSurface.value = false;
    await flush();
    expect(lastState("n1")).toEqual({ on: false, objects: [] });
    expect(lastState("c1")).toEqual({ on: false, objects: [] });
    expect(surfaceBook.value).toEqual(emptyBook());
    expect(saved).toBeNull();
  });

  describe("forgetting persisted links", () => {
    const diskBook = (id: string): SurfaceBook => ({
      v: 1,
      objects: [{
        id,
        text: "Fictional text",
        rev: 1,
        places: [{ ...place, app: NOTES, rev: 1 }, { ...sticky, app: CANVAS, rev: 1 }],
      }],
    });
    const storage = (allowWrite: boolean) => {
      const old = diskBook("obj_fixture");
      let persisted: SurfaceBook | null = old;
      const save = vi.fn((book: SurfaceBook | null) => {
        if (!allowWrite) return false;
        persisted = book?.objects.length ? book : null;
        return true;
      });
      const open = vi.fn();
      const frame = vi.fn(() => undefined);
      const call = vi.fn(async () => ({ output: { ok: true } }));
      setSurfaceDepsForTest({
        load: () => persisted,
        save, frame, call, open,
        visible: () => new Set(),
        installed: () => false,
        nameOf: (app) => app,
        toast: vi.fn(),
        announce: vi.fn(),
        now: () => 10_000,
      });
      return {
        old, save,
        read: () => persisted,
        publishFictionalSnapshot: (book: SurfaceBook) => {
          persisted = book;
          window.dispatchEvent(new StorageEvent("storage", { key: SURFACE_KEY }));
        },
        expectNoFrameWork: () => {
          expect(frame).not.toHaveBeenCalled();
          expect(call).not.toHaveBeenCalled();
          expect(open).not.toHaveBeenCalled();
        },
      };
    };
    const startupOn = () => {
      labSurface.value = true;
      labsKnown.value = true;
    };
    const noFetch = (check: () => void) => {
      const guard = vi.spyOn(globalThis, "fetch");
      try { check(); } finally {
        try { expect(guard).not.toHaveBeenCalled(); } finally { guard.mockRestore(); }
      }
    };

    it.each(["switch off", "start off"])("forgets links on store reload when removal throws but replacement works (%s)", (mode) => noFetch(() => {
      const old = diskBook("obj_fixture");
      const disk = new Map([[SURFACE_KEY, JSON.stringify(old)]]);
      const removeItem = vi.fn(() => { throw new Error("Removal unavailable"); });
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => disk.get(key) ?? null,
        removeItem,
        setItem: (key: string, value: string) => disk.set(key, value),
      });
      try {
        setSurfaceDepsForTest(null);
        if (mode === "switch off") {
          startupOn();
          expect(surfaceBook.value).toEqual(old);
          labSurface.value = false;
        } else {
          labsKnown.value = true;
        }
        expect(removeItem).toHaveBeenCalledWith(SURFACE_KEY);
        labSurface.value = true;
        expect(surfaceBook.value).toEqual(emptyBook());
        resetSurfaceForTest();
        wireSurface();
        expect(surfaceBook.value).toEqual(emptyBook());
        expect(disk.get(SURFACE_KEY)).toBe(JSON.stringify(emptyBook()));
      } finally {
        vi.unstubAllGlobals();
      }
    }));

    it("still fences the old book in this window if neither storage operation works", () => noFetch(() => {
      const old = diskBook("obj_fixture");
      const blocked = vi.fn(() => { throw new Error("Storage unavailable"); });
      vi.stubGlobal("localStorage", {
        getItem: () => JSON.stringify(old),
        removeItem: blocked,
        setItem: blocked,
      });
      try {
        setSurfaceDepsForTest(null);
        startupOn();
        expect(surfaceBook.value).toEqual(old);
        labSurface.value = false;
        expect(blocked).toHaveBeenCalledTimes(2);
        labSurface.value = true;
        window.dispatchEvent(new StorageEvent("storage", { key: SURFACE_KEY }));
        expect(surfaceBook.value).toEqual(emptyBook());
      } finally {
        vi.unstubAllGlobals();
      }
    }));

    it("does not revive forgotten links on re-enable if the local clear failed", () => noFetch(() => {
      const disk = storage(false);
      startupOn();
      expect(surfaceBook.value).toEqual(disk.old);
      expect(disk.save).not.toHaveBeenCalled();

      labSurface.value = false;
      expect(surfaceBook.value).toEqual(emptyBook());
      expect(disk.save).toHaveBeenCalledWith(emptyBook());
      expect(disk.read()).toBe(disk.old);

      labSurface.value = true;
      expect.soft(surfaceBook.value).toEqual(emptyBook());
      disk.expectNoFrameWork();
    }));

    it("does not accept the forgotten snapshot from a synthetic storage event", () => noFetch(() => {
      const disk = storage(false);
      startupOn();
      labSurface.value = false;
      expect(surfaceBook.value).toEqual(emptyBook());

      labSurface.value = true;
      // Isolate the storage event from the independent bad hydration on the baseline.
      surfaceBook.value = emptyBook();
      disk.publishFictionalSnapshot(disk.old);
      expect.soft(surfaceBook.value).toEqual(emptyBook());
      disk.expectNoFrameWork();
    }));

    it("restores on cold On and follows fresh snapshots after a successful clear", () => noFetch(() => {
      const disk = storage(true);
      startupOn();
      expect(surfaceBook.value).toEqual(disk.old);
      expect(disk.save).not.toHaveBeenCalled();

      labSurface.value = false;
      expect(surfaceBook.value).toEqual(emptyBook());
      expect(disk.save).toHaveBeenCalledWith(emptyBook());
      expect(disk.read()).toBeNull();

      labSurface.value = true;
      expect(surfaceBook.value).toEqual(emptyBook());
      const fresh = diskBook("obj_fresh");
      disk.publishFictionalSnapshot(fresh);
      expect(surfaceBook.value).toEqual(fresh);
      expect(disk.save).toHaveBeenCalledTimes(1);
      disk.expectNoFrameWork();
    }));
  });

  it("reads the links kept on this device when the lab comes on", async () => {
    const id = need(await linkedNote(), "linked object");
    expect(saved?.objects).toHaveLength(1);
    // A new window: nothing in memory, the lab already on, the links read back from this device.
    resetSurfaceForTest(); calls = [];
    expect(surfaceBook.value.objects).toEqual([]);
    wireSurface();
    from("n1", { type: "surface.hello" });
    await flush();
    expect(lastState("n1")?.objects[0]).toMatchObject({ id });
  });

  it("forgets links left on this device once the settings are read and the lab is off", async () => {
    await linkedNote();
    const left = saved;
    // A new window with the lab off: the links were never forgotten here (it went off while this device was closed).
    resetSurfaceForTest(); resetLabsForTest(); saved = left;
    wireSurface();
    expect(saved).toBe(left); // not read yet: off is not known, so nothing is touched
    labsKnown.value = true;
    expect(saved).toBeNull();
    labSurface.value = true;
    expect(surfaceBook.value.objects).toEqual([]);
  });

  it("keeps the links of a lab that is on when the settings arrive", async () => {
    await linkedNote();
    const left = saved;
    resetSurfaceForTest(); resetLabsForTest(); saved = left;
    wireSurface();
    labSurface.value = true; labsKnown.value = true; // the order labs.ts applies them in
    expect(saved).toBe(left);
    expect(surfaceBook.value.objects).toHaveLength(1);
  });

  it("writes nothing with the lab off when nothing was left", () => {
    let writes = 0;
    setSurfaceDepsForTest({ load: () => null, save: () => { writes++; return true; } });
    resetSurfaceForTest(); wireSurface();
    labsKnown.value = true;
    expect(writes).toBe(0);
  });

  it("a 'Put on' that ran out of time is dropped and the view that asked hears it", async () => {
    labSurface.value = true;
    take = () => new Promise(() => {}) as never; // Canvas never answers
    from("n1", { type: "surface.hello" });
    from("c1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: CANVAS });
    await flush();
    expect(lastState("n1")?.objects).toHaveLength(1);
    clock += PENDING_MS + 1;
    from("c1", { type: "surface.seen", id: "none", rev: 1 });
    expect(surfaceBook.value.objects).toEqual([]);
    expect(lastState("n1")?.objects).toEqual([]);
  });
});

describe("One surface, Board as the third view", () => {
  /** The note on the canvas, then on the board too. */
  async function onAllThree(): Promise<string> {
    const id = need(await linkedNote(), "linked object");
    from("t1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: BOARD });
    await flush();
    return id;
  }

  it("'Put on a board' asks an open Board to take the same object, and waits long enough for the person to pick", async () => {
    const id = await onAllThree();
    const ask = calls.filter((c) => c.name === "surface.take" && c.item === "t1");
    expect(ask).toHaveLength(1);
    expect(ask[0]).toMatchObject({ args: { id, text: "Launch checklist" }, timeoutMs: 120_000 });
    expect(surfaceBook.value.objects[0]?.places.map((p) => p.app)).toEqual([NOTES, CANVAS, BOARD]);
    expect(lastState("n1")?.objects[0]?.elsewhere.map((e) => e.where)).toEqual(["Launch canvas", "Personal board"]);
    expect(lastState("t1")?.objects[0]).toMatchObject({ id, here: [{ item: "tsk_1" }], elsewhere: [{ where: "Notes" }, { where: "Launch canvas" }] });
  });

  it("an edit on the board reaches Notes and the canvas", async () => {
    const id = await onAllThree();
    calls = [];
    from("t1", { type: "surface.edit", id, text: "Launch checklist\nbook the room" });
    await flush();
    for (const v of ["n1", "c1"]) expect(lastState(v)?.objects[0]).toMatchObject({ text: "Launch checklist\nbook the room", rev: 2 });
  });

  it("an edit made while the board was still asking reaches the new card next, never the other way round", async () => {
    const id = need(await linkedNote(), "linked object");
    let answer!: (r: FrameCommandReply) => void;
    setSurfaceDepsForTest({
      frame: (item) => frames.get(item), visible: () => new Set(["n1", "c1", "t1"]), installed: () => true, now: () => 10_000,
      nameOf: (a) => (a === NOTES ? "Notes" : a === CANVAS ? "Canvas" : "Board"), toast: (t) => { toasts.push(t); }, announce: () => {},
      load: () => saved, save: () => false, open: () => {},
      call: (item, name, args) => {
        calls.push({ item, name, args });
        return name === "surface.take" ? new Promise((res) => { answer = res; }) : Promise.resolve({ output: { ok: true } });
      },
    });
    from("t1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: BOARD });
    await flush();
    from("n1", { type: "surface.edit", id, text: "Launch checklist, v2" });
    answer({ output: { place: card } });
    await flush();
    const o = need(surfaceBook.value.objects[0], "object");
    expect(o).toMatchObject({ text: "Launch checklist, v2", rev: 2 });
    expect(o.places.find((p) => p.app === BOARD)?.rev).toBe(1);
  });

  it("refuses a second put while the first is still on its way", async () => {
    labSurface.value = true;
    from("n1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: CANVAS });
    await flush();
    expect(opened).toEqual([{ app: CANVAS }]);
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: BOARD });
    await flush();
    expect(toasts).toEqual(["It is still on its way to Canvas. Try again once it is there."]);
    expect(surfaceBook.value.objects[0]?.pending?.app).toBe(CANVAS);
  });

  it("says why when the board refuses (a team board), and keeps the note and canvas linked", async () => {
    take = (item) => (item === "t1" ? { output: { refused: "This board is shared with your team." } } : { output: { place: sticky } });
    await onAllThree();
    expect(toasts).toEqual(["Not put on Board: This board is shared with your team."]);
    expect(surfaceBook.value.objects[0]?.places.map((p) => p.app)).toEqual([NOTES, CANVAS]);
  });

  it("deleting the card leaves the note and the sticky linked to each other, and changes neither", async () => {
    const id = await onAllThree();
    calls = [];
    from("t1", { type: "surface.unlink", id, why: "deleted" });
    await flush();
    expect(surfaceBook.value.objects[0]?.places.map((p) => p.app)).toEqual([NOTES, CANVAS]);
    expect(lastState("n1")?.objects[0]?.elsewhere.map((e) => e.where)).toEqual(["Launch canvas"]);
    expect(lastState("t1")).toEqual({ on: true, objects: [] });
    expect(calls.some((c) => c.name !== "surface.state")).toBe(false);
  });

  it("'Open in Notes' from the card opens that note, and 'Open on Personal board' opens the card", async () => {
    const id = await onAllThree();
    from("t1", { type: "surface.open", id, app: NOTES });
    from("n1", { type: "surface.open", id, app: BOARD });
    expect(opened).toEqual([{ app: NOTES, params: { noteId: "n_1" } }, { app: BOARD, params: { taskId: "tsk_1" } }]);
  });

  it("with the lab off a Board view is told nothing and a put to it does nothing", async () => {
    from("t1", { type: "surface.hello" });
    from("n1", { type: "surface.put", place, text: "Launch checklist", to: BOARD });
    await flush();
    expect(calls).toEqual([]);
    expect(opened).toEqual([]);
  });

  it("a sticky put in Notes from the canvas's side asks an open Notes to take it, and both hear they are one object", async () => {
    labSurface.value = true;
    take = (item) => ({ output: { place: item === "n1" ? place : sticky } });
    from("n1", { type: "surface.hello" });
    from("c1", { type: "surface.hello" });
    from("c1", { type: "surface.put", place: sticky, text: "From the canvas", to: NOTES });
    await flush();
    const id = need(surfaceBook.value.objects[0]?.id, "object");
    expect(calls.find((c) => c.name === "surface.take")).toMatchObject({ item: "n1", args: { id, text: "From the canvas" } });
    expect(lastState("c1")?.objects[0]).toMatchObject({ id, elsewhere: [{ app: NOTES, where: "Notes" }] });
    expect(lastState("n1")?.objects[0]).toMatchObject({ id, here: [{ item: "n_1" }], elsewhere: [{ app: CANVAS, where: "Launch canvas" }] });
  });

  it("a card put in Notes from the board's side opens Notes beside when none is open, and asks it once it says hello", async () => {
    labSurface.value = true;
    take = () => ({ output: { place } });
    from("t1", { type: "surface.hello" });
    from("t1", { type: "surface.put", place: card, text: "Card", to: NOTES });
    await flush();
    expect(opened).toEqual([{ app: NOTES }]);
    from("n1", { type: "surface.hello" });
    await flush();
    expect(calls.filter((c) => c.name === "surface.take").map((c) => c.item)).toEqual(["n1"]);
    expect(lastState("t1")?.objects[0]?.elsewhere).toEqual([{ app: NOTES, appName: "Notes", where: "Notes" }]);
  });
});

it.each(["timeout", "copy made"] as const)("handles an old %s after a fresh One surface visit linked the note", async (oldResult) => {
  let finishOld: (r: FrameCommandReply) => void = () => {};
  const oldReply = new Promise<FrameCommandReply>(resolve => { finishOld = resolve; });
  let takes = 0;
  const save = vi.fn((book: SurfaceBook | null) => { saved = book?.objects.length ? structuredClone(book) : null; return true; });
  setSurfaceDepsForTest({
    frame: (item) => frames.get(item),
    call: async (item, name, args) => {
      calls.push({ item, name, args });
      if (name !== "surface.take") return { output: { ok: true } };
      if (++takes === 1) return oldReply;
      return { output: { place: sticky } };
    },
    visible: () => new Set(["n1", "c1"]),
    open: vi.fn(), installed: () => true, nameOf: (app) => app === CANVAS ? "Canvas" : "Notes",
    toast: (text) => { toasts.push(text); }, announce: vi.fn(), now: () => clock,
    load: () => saved, save,
  });
  labSurface.value = true;
  from("n1", { type: "surface.hello" });
  from("c1", { type: "surface.hello" });
  from("n1", { type: "surface.put", place, text: "Old fictional offer", to: CANVAS });
  await flush();
  const old = need(surfaceBook.peek().objects[0], "old pending offer");
  expect(old.pending?.app).toBe(CANVAS);

  labSurface.value = false;
  clock += 1;
  labSurface.value = true;
  from("n1", { type: "surface.put", place, text: "New fictional offer", to: CANVAS });
  await flush();
  const current = need(surfaceBook.peek().objects[0], "new offer");
  expect(current.id).not.toBe(old.id);
  expect(current.places.map((p) => p.app)).toEqual([NOTES, CANVAS]);
  expect(lastState("n1")?.objects[0]).toMatchObject({ id: current.id, text: "New fictional offer" });
  expect(takes).toBe(2);

  save.mockClear(); toasts.length = 0;
  const detached = { ...sticky, item: "cd:2", params: { surfaceShape: "cd:2" } };
  finishOld(oldResult === "timeout" ? { error: { code: "timeout", message: "Fixture only" } } : { output: { place: detached } });
  await flush();
  expect(surfaceBook.peek().objects).toEqual([current]);
  expect(save).not.toHaveBeenCalled();
  expect(toasts).toEqual(oldResult === "timeout" ? [] : ["Launch canvas keeps it as its own copy: it stopped being shared before it got there."]);
});
