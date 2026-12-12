// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs", round sixty-nine): a memory note the person brought across
// can be sent back. "Bring it into this room" copies one note from Client Birch into Client Atlas; until now only the
// change log's Undo took that copy back. Now the chip, once the note is in, offers "Send it back to Client Birch", and so
// does the Memory sheet on the copy: the copy leaves Atlas (no run there reads it again), Birch's original stays as it
// was, and Undo puts exactly that copy back. Only the person may; it only narrows what a run in Atlas reads.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryEngine, recall, type MemoryContext, type Who } from "../src/core/memory";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { Controller, type UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";
import { StepRow } from "../src/ui/parts";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text } from "./fake";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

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
