// @vitest-environment happy-dom
// Customs, round nineteen (moonshots.html#customs: "edit the note before it crosses"; LABS-BUILT.md "Customs"): the
// customs note for bringing a note across. "Bring it into this room" opens the other Room's note for the person to read
// and edit; only what it holds when they press crosses, as a copy in the run's Room. An edit holds back: the words the
// person took out never reach the run, and nor do the note's aliases or "about", which they did not see. Unchanged, the
// whole note crosses as before. Only the person reads or brings: no author but the person, and no action, tool or run.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryEngine, broughtWords, recall, type MemoryContext, type Who } from "../src/core/memory";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text } from "./fake";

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
    expect(note.getAttribute("aria-label")).toBe("Customs note from Client Birch");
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
