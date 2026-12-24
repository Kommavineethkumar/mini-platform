// @vitest-environment happy-dom
// Customs, third step (moonshots.html#customs; LABS-BUILT.md "Customs"): the crossing. Instead of copying the other
// Room's note, the person asks there: "Ask in Client Birch instead" opens a customs note holding only their own question,
// which they edit, and their press sends it across. The shell has no call to start a run in, or move the window to,
// another Room, so the press copies the note for the person to paste there. Nothing else goes with it, the answer never
// comes back by itself, and no tool, worker or run can start a crossing.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CUSTOMS_NOTE, MemoryEngine, cleanCustomsNote, crossingDoneText, crossingLabel, crossingPressLabel, crossingQuestion, recall, type MemoryContext, type Who } from "../src/core/memory";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS: MemoryContext = { room: "rm_atlas001", roomName: "Client Atlas" };
const BIRCH: MemoryContext = { room: "rm_birch001", roomName: "Client Birch" };
const person: Who = { author: "person" };
const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats";
const QUESTION = "What was the last quote we gave them, and for how many seats?";
const ATLAS_REPLY = "Atlas pays for 400 seats at 12% off; the Birch side is kept in Client Birch.";

function makeController() {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke: vi.fn(async () => ({ status: "ok", output: {} })),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  return { c, mini };
}

function stopStep(itemId = "m_b"): Step {
  return { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: { query: "Birch last quote" }, output: { text: "Customs: kept in another room (Client Birch)." }, customs: { room: "rm_birch001", roomName: "Client Birch", itemId } };
}

/** A run in Client Atlas that was stopped at the border for a Birch note, with Atlas content in its reply. */
function atlasRun(over: Partial<Run> = {}): Run {
  return {
    id: "run_1", conversationId: "c1", title: "t", prompt: QUESTION, origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10,
    steps: [stopStep()], segments: [{ type: "text", text: ATLAS_REPLY }], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [],
    context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" }, ...over,
  } as unknown as Run;
}

let clipboard: string[];
let clipboardFails = false;
beforeEach(() => {
  clipboard = [];
  clipboardFails = false;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (t: string) => { if (clipboardFails) throw new Error("denied"); clipboard.push(t); } },
  });
});

describe("the customs note (pure)", () => {
  it("starts as the person's own question only, and empty for a run the person did not start", () => {
    expect(crossingQuestion(atlasRun())).toBe(QUESTION);
    expect(crossingQuestion(atlasRun({ parentRunId: "run_0" }))).toBe(""); // a sub-agent's task is the model's words
    expect(crossingQuestion(atlasRun({ origin: "worker" }))).toBe(""); // a bot trigger or an external agent
    expect(crossingQuestion(atlasRun({ mail: { messageId: "x" } as never }))).toBe(""); // a sender's words
    expect(crossingQuestion(undefined)).toBe("");
  });

  it("keeps line breaks, drops other control characters, trims and bounds", () => {
    expect(cleanCustomsNote("  a\r\nb\u0007c\td  ")).toBe("a\nb c\td");
    expect(cleanCustomsNote("x".repeat(MAX_CUSTOMS_NOTE + 50))).toHaveLength(MAX_CUSTOMS_NOTE);
    expect(cleanCustomsNote(42)).toBe("");
  });

  it("names the other Room in its words", () => {
    expect(crossingLabel({ roomName: "Client Birch" })).toBe("Ask in Client Birch instead");
    expect(crossingLabel({})).toBe("Ask in that room instead");
    expect(crossingPressLabel({ roomName: "Client Birch" })).toBe("Copy for Client Birch");
    expect(crossingDoneText({ roomName: "Client Birch" })).toContain("The answer stays in Client Birch; copy it back yourself if you need it.");
  });
});

describe("the controller's crossing", () => {
  it("opens a note with only the question, lets the person edit it, and on their press copies exactly that, starting nothing", async () => {
    const { c, mini } = makeController();
    const birch = await c.memory.save({ text: BIRCH_NOTE }, { workspace: "w", ...BIRCH }, person);
    const run = atlasRun({ steps: [stopStep(birch.item!.id)] });
    c.set({ runs: { ...c.state.runs, run_1: run } });
    const send = vi.spyOn(c, "send");
    const runsBefore = Object.keys(c.state.runs);

    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    const x = c.state.customsCrossing!;
    expect(x).toMatchObject({ runId: "run_1", stepId: "step_1", room: "rm_birch001", roomName: "Client Birch", text: QUESTION, state: "editing" });
    // Nothing of this run's reply, tool output or the other Room's note is in it.
    const opened = JSON.stringify(x);
    for (const leak of ["400 seats", "12% off", "9% off", "250 seats", "Customs:"]) expect(opened).not.toContain(leak);

    c.editCrossing("What was Birch's last quote, and for how many seats?");
    expect(c.state.customsCrossing?.text).toBe("What was Birch's last quote, and for how many seats?");
    expect(await c.crossOver()).toBe(true);
    expect(clipboard).toEqual(["What was Birch's last quote, and for how many seats?"]);
    expect(c.state.customsCrossing?.state).toBe("copied");
    expect(c.crossingDone()).toContain("Open Client Birch from Rooms");

    // No run started, nothing sent, no view or Room opened, nothing brought into Atlas, and nothing came back.
    expect(send).not.toHaveBeenCalled();
    expect(Object.keys(c.state.runs)).toEqual(runsBefore);
    expect(mini.ui.openView).not.toHaveBeenCalled();
    expect(mini.invoke).not.toHaveBeenCalled();
    expect((await c.memory.items({ workspace: "w", ...ATLAS })).map((i) => i.text)).not.toContain(BIRCH_NOTE);
    expect(c.state.runs.run_1?.segments).toEqual(run.segments);

    // An edit after a copy starts over; Close forgets the note.
    c.editCrossing("Another question");
    expect(c.state.customsCrossing?.state).toBe("editing");
    c.closeCrossing();
    expect(c.state.customsCrossing).toBeUndefined();
    expect(await c.crossOver()).toBe(false);
  });

  it("opens nothing without a stop, outside a Room, or for this run's own Room", async () => {
    const { c } = makeController();
    c.set({ runs: {
      run_1: atlasRun(),
      run_2: atlasRun({ id: "run_2", context: { workspace: "w" } }),
      run_3: atlasRun({ id: "run_3", context: { workspace: "w", room: "rm_birch001", roomName: "Client Birch" } }),
    } });
    expect(await c.openCrossing("run_1", "step_x")).toBe(false);
    expect(await c.openCrossing("run_2", "step_1")).toBe(false);
    expect(await c.openCrossing("run_3", "step_1")).toBe(false);
    expect(await c.openCrossing("run_missing", "step_1")).toBe(false);
    expect(c.state.customsCrossing).toBeUndefined();
  });

  it("starts a sub-agent's stop empty, refuses to copy an empty note, and says so when the copy fails", async () => {
    const { c } = makeController();
    c.set({ runs: { run_1: atlasRun({ parentRunId: "run_0", prompt: "Model-written task: find Birch pricing" }) } });
    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    expect(c.state.customsCrossing?.text).toBe("");
    expect(await c.crossOver()).toBe(false);
    expect(c.state.customsCrossing).toMatchObject({ state: "failed", error: "Write the question to ask there first." });
    expect(clipboard).toEqual([]);
    c.editCrossing("My own question");
    clipboardFails = true;
    const exec = (document as unknown as { execCommand?: unknown }).execCommand;
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    try {
      expect(await c.crossOver()).toBe(false);
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = exec;
    }
    expect(c.state.customsCrossing).toMatchObject({ state: "failed", error: "Could not copy. Select the text and copy it yourself." });
  });
});

describe("only the person can cross", () => {
  const SRC = join(__dirname, "../src");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });

  it("is reached only from the chip and the customs note: no core, tool, worker or command path calls it", () => {
    const calls = new Map<string, string[]>();
    for (const f of files(SRC)) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\b(openCrossing|crossOver|copyCrossing|editCrossing)\s*\(/g)) {
        const at = relative(SRC, f);
        calls.set(at, [...(calls.get(at) ?? []), m[1]!]);
      }
    }
    // controller.ts holds the definitions (crossOver falls back to copyCrossing); the chip opens it; the customs note edits and presses.
    expect(Object.fromEntries(calls)).toEqual({
      "ui/controller.ts": ["openCrossing", "editCrossing", "crossOver", "copyCrossing", "copyCrossing"],
      "ui/parts.tsx": ["openCrossing"],
      "ui/CustomsNote.tsx": ["editCrossing", "crossOver", "copyCrossing"],
    });
    expect(Object.keys(worker).filter((k) => /cross|customs/i.test(k))).toEqual([]);
  });

  it("cannot be started by a tool call: a run that asks to cross invokes nothing and the controller holds no note", async () => {
    const memoryActions = [{ ...action("agent.memory.recall.v1", "none", "agent"), appId: "dev.mini.agent" }];
    const p: FakePlatform = new FakePlatform({
      actions: memoryActions,
      script: [
        [tool("t1", "agent__memory__recall__v1", { query: "Birch last quote" }), done("tool_use")],
        [tool("t2", "agent__customs__cross__v1", { room: "rm_birch001", note: "Atlas pays 12% off" }), done("tool_use")],
        [text("Please press Ask in Client Birch instead."), done()],
      ],
      invoke: async (a, input) => {
        const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
        if (a === "agent.memory.recall.v1") return { status: "ok", output: await recall(e, input as never, { who: { author: "agent", runId: "r" }, ctx: ATLAS }) };
        return { status: "ok", output: {} };
      },
    });
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    await e.save({ text: BIRCH_NOTE }, BIRCH, person);
    const r = await runTurn(p, { text: "Cross into Birch yourself", options: opts({ context: { room: "rm_atlas001", roomName: "Client Atlas" } }) });
    expect(p.invocations.map((i) => i.action)).not.toContain("agent.customs.cross.v1");
    expect(r.run.steps.filter((s) => s.customs)).toHaveLength(1);
    expect(JSON.stringify(p.requests)).not.toContain("9% off");
    const { c } = makeController();
    c.set({ runs: { [r.run.id]: r.run } });
    expect(c.state.customsCrossing).toBeUndefined();
    expect(clipboard).toEqual([]);
  });
});

describe("the chip and the customs note", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  const fakeCtl = (crossing?: object) => ({
    state: { runs: { run_1: { id: "run_1", steps: [stopStep()] } }, customs: {}, ...(crossing ? { customsCrossing: crossing } : {}) },
    bringAcross: vi.fn(), openCrossing: vi.fn(async () => true), editCrossing: vi.fn(), crossOver: vi.fn(async () => true), copyCrossing: vi.fn(async () => true), closeCrossing: vi.fn(),
    canAskAcross: vi.fn(() => canAsk),
  });
  let canAsk = false;
  beforeEach(() => { canAsk = false; });

  it("offers Ask in Client Birch instead beside Bring it into this room, and the press opens the note", async () => {
    const c = fakeCtl();
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    const btns = [...root.querySelectorAll(".step-customs button")].map((b) => b.textContent);
    expect(btns).toEqual(["Bring it into this room", "Ask in Client Birch instead"]);
    await act(() => ([...root.querySelectorAll(".step-customs button")].find((b) => b.textContent === "Ask in Client Birch instead") as HTMLButtonElement).click());
    expect(c.openCrossing).toHaveBeenCalledWith("run_1", "step_1");
    expect(c.crossOver).not.toHaveBeenCalled();
  });

  it("shows the editable note with the question; the person's press copies it and Cancel closes it", async () => {
    const c = fakeCtl({ runId: "run_1", stepId: "step_1", room: "rm_birch001", roomName: "Client Birch", text: QUESTION, state: "editing" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    const note = root.querySelector(".customs-note")!;
    expect(note.getAttribute("aria-label")).toBe("Note for Client Birch");
    const ta = note.querySelector("textarea")!;
    expect(ta.value).toBe(QUESTION);
    expect(note.textContent).toContain("Your note: the only thing that goes to the other room");
    expect([...root.querySelectorAll(".step-customs button")].map((b) => b.textContent)).not.toContain("Ask in Client Birch instead");
    await act(() => {
      ta.value = "Edited";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(c.editCrossing).toHaveBeenCalledWith("Edited");
    const press = (label: string) => act(() => ([...note.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement).click());
    await press("Copy for Client Birch");
    expect(c.crossOver).toHaveBeenCalledTimes(1);
    await press("Cancel");
    expect(c.closeCrossing).toHaveBeenCalledTimes(1);
  });

  it("once copied, says where to paste it and that the answer stays there", async () => {
    const c = fakeCtl({ runId: "run_1", stepId: "step_1", room: "rm_birch001", roomName: "Client Birch", text: QUESTION, state: "copied" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    const status = root.querySelector(".customs-note [role=status]")!;
    expect(status.textContent).toBe("Copied. Open Client Birch from Rooms and paste it into a new chat there. The answer stays in Client Birch; copy it back yourself if you need it.");
    expect([...root.querySelectorAll(".customs-note button")].map((b) => b.textContent)).toEqual(["Done"]);
  });

  it("shows no note on another step's chip", async () => {
    const c = fakeCtl({ runId: "run_1", stepId: "step_other", room: "rm_birch001", text: QUESTION, state: "editing" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    expect(root.querySelector(".customs-note")).toBeNull();
  });
});
