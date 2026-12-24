// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the scrubber's Rewind to here, through the apps too. Previewing a turn checks,
// read only, the later steps whose app named its own way back (here a note Notes made): they are listed with a ticked box
// instead of under "Can't be taken back". Nothing runs until the scrubber's own press, which sets the turns aside, puts
// the files back and moves the note to Trash through Notes; "Undo rewind" brings the note back through Notes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appsStatus } from "../src/ui/ReplayScrubber";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { pickMore } from "./headerMore";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The parts of a capability call's argument this stub reads. */
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface EditorInput { path: string; content: string }
interface InvokeArg { action: string; input: EditorInput }

const ACTIONS = [
  { id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" },
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Make a note", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
  { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const writes: [string, unknown][] = [];
  /** Notes' notes: id to "live" or "trash". */
  const notes = new Map<string, string>([["n_plan", "live"]]);
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  /** Actions that wait for the person's OK in Requests. */
  const pending = new Set<string>();
  const invoke = async (action: string, input: EditorInput) => {
    if (pending.has(action)) return { status: "pending", request: "q1", expiresAt: 1 };
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
    const id = (input as unknown as { id: string }).id;
    if (action === "notes.delete.v1") { writes.push([action, input]); notes.set(id, "trash"); return { status: "ok", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id }, title: "Take “Plan” out of Trash" } } }; }
    if (action === "notes.restore.v1") { writes.push([action, input]); notes.set(id, "live"); return { status: "ok", output: { restored: true, undo: { action: "notes.delete.v1", input: { id } } } }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(cb);
      return () => must(listeners.get(ev), "listeners").delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, raw: unknown) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const arg = raw as KvSwap;
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, files, writes, notes, pending };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
// r2 rewrote src/a.ts ("v1" → "v2"), made the note "Plan" through Notes (no copy kept, but Notes named its way back), then rewrote src/a.ts again ("v2" → "v3").
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const again = { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 };
const runs = () => [
  run("r1"),
  run("r2", [
    tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
    tool("n1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", startedAt: 1600, endedAt: 1700,
      output: { id: "n_plan", undo: { action: "notes.delete.v1", input: { id: "n_plan", expectedUpdatedAt: 5 }, title: "Move “Plan” to Trash" } } }),
    tool("w2", "editor.write.v1", { title: "Tidy a.ts", risk: "write_local", input: { path: "src/a.ts" }, startedAt: 1800, endedAt: 1900 }),
  ]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, again] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v3");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const undoNow = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-toasts button")].find((b) => b.textContent?.trim() === "Undo");
const toastText = () => document.querySelector(".mini-toasts")?.textContent ?? "";
const ids = (c: Controller) => must(c.state.conv, "conv").items.map((i) => i.id);
const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
const side = () => root.querySelector<HTMLElement>(".ag-replay-side");
const status = () => root.querySelector(".ag-replay-scrub [role=status]")?.textContent ?? "";
const rewindBtn = () => [...root.querySelectorAll<HTMLButtonElement>(".ag-replay-scrub .mk-rewind button")].find((b) => b.textContent?.trim() === "Rewind to here");
const stepBox = () => side()?.querySelector<HTMLInputElement>('ul[aria-label="Steps their apps take back"] input[type="checkbox"]');
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
/** Open the scrubber and move it to turn 1, where a rewind sets "Rewrite it" aside. */
const toTurnOne = async (c: Controller) => {
  await show(c);
  await pickMore("Replay");
  await settleUntil(() => !!slider());
  await key(must(slider(), "slider"), "ArrowLeft");
  expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
};

describe("Replay: the scrubber's rewind through the apps", () => {
  it("words the status line", () => {
    expect(appsStatus(0)).toBe("");
    expect(appsStatus(1)).toBe("; 1 step goes back through its app");
    expect(appsStatus(2)).toBe("; 2 steps go back through their apps");
  });

  it("lists the note with a ticked box once checked, reading only, and not as something that can't be taken back", async () => {
    const s = await setup();
    await toTurnOne(s.c);
    expect(side()?.textContent).toContain("Checking which later steps their apps can take back…");
    await settleUntil(() => !!stepBox());
    const text = side()?.textContent ?? "";
    expect(text).toContain("Taken back through their apps");
    expect(text).toContain("“Make “Plan”” in turn 2");
    expect(text).toContain("Notes takes it back with its own action, Move a note to Trash: Move “Plan” to Trash.");
    expect(text).toContain("It removes or overwrites something in Notes.");
    expect(text).not.toContain("Can't be taken back");
    expect(stepBox()?.checked).toBe(true);
    expect(status()).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back; 1 step goes back through its app.");
    // The check only read.
    expect(s.writes).toEqual([]);
    expect(s.notes.get("n_plan")).toBe("live");
    expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
    // Back at the newest turn there is nothing to rewind and nothing to check.
    await key(must(slider(), "slider"), "ArrowRight");
    expect(stepBox()).toBeFalsy();
    expect(side()?.textContent).not.toContain("Taken back through their apps");
  });

  it("the press takes the note back after the files, and Undo rewind puts both back", async () => {
    const s = await setup();
    await toTurnOne(s.c);
    await settleUntil(() => !!stepBox());
    await click(rewindBtn());
    await settleUntil(() => s.notes.get("n_plan") === "trash" && toastText().includes("Undid 1 change"));
    expect(s.files.get("src/a.ts")).toBe("v1");
    expect(ids(s.c)).toEqual(["m1", "i1"]);
    expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1"]);
    expect(root.querySelector(".ag-replay-scrub")).toBeNull();
    expect(must(s.c.state.conv, "conv").replayUndo?.apps?.map((d) => d.id)).toEqual(["r2:n1"]);
    s.writes.length = 0;
    await click(undoNow());
    await settleUntil(() => toastText().includes("The chat is back"));
    expect(s.notes.get("n_plan")).toBe("live");
    expect(s.files.get("src/a.ts")).toBe("v3");
    expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(s.writes.map(([a]) => a)).toEqual(["notes.restore.v1", "editor.write.v1"]);
  });

  it("unticked, the note stays and only the files go back", async () => {
    const s = await setup();
    await toTurnOne(s.c);
    await settleUntil(() => !!stepBox());
    await act(async () => { must(stepBox(), "box").click(); await Promise.resolve(); });
    expect(stepBox()?.checked).toBe(false);
    expect(status()).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
    await click(rewindBtn());
    await settleUntil(() => !!undoNow());
    expect(s.notes.get("n_plan")).toBe("live");
    expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    expect(must(s.c.state.conv, "conv").replayUndo?.apps).toBeUndefined();
  });

  it("a press before the check is done changes nothing and says why", async () => {
    const s = await setup();
    await toTurnOne(s.c);
    await click(rewindBtn());
    expect(root.querySelector(".ag-replay-scrub [role=alert]")?.textContent).toBe("Still checking which steps their apps can take back. Try again in a moment.");
    expect(s.writes).toEqual([]);
    expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
    // Once listed, the same press works.
    await settleUntil(() => !!stepBox());
    await click(rewindBtn());
    await settleUntil(() => s.notes.get("n_plan") === "trash");
    expect(s.files.get("src/a.ts")).toBe("v1");
  });

  it("a step its app no longer offers is named as staying, and nothing runs through Notes", async () => {
    const s = await setup();
    const at = ACTIONS.findIndex((a) => a.id === "notes.delete.v1");
    const [gone] = ACTIONS.splice(at, 1);
    try {
      await toTurnOne(s.c);
      await settleUntil(() => !!side()?.querySelector('ul[aria-label="Steps their apps can\'t take back"]'));
      expect(stepBox()).toBeFalsy();
      expect(side()?.textContent).toContain("“Make “Plan”” in turn 2 stays:");
      expect(side()?.textContent).not.toContain("Can't be taken back");
      await click(rewindBtn());
      await settleUntil(() => !!undoNow());
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
      expect(s.notes.get("n_plan")).toBe("live");
    } finally {
      ACTIONS.splice(at, 0, must(gone, "action"));
    }
  });

  it("with the lab off the check is the Go back window's, and still only reads", async () => {
    const s = await setup({});
    expect((await s.c.checkRewindApps("m2")).ready.map((a) => a.id)).toEqual(["r2:n1"]);
    expect(s.writes).toEqual([]);
  });

  it("Scrub the steps moves the turn scrubber with it across turns, and only reads", async () => {
    const withRead = [run("r1", [tool("p1", "browser.read.v1", { title: "Read the brief", risk: "read" })]), ...runs().slice(1)];
    const s = await setup({ labsReplay: true }, { runs: withRead });
    await show(s.c);
    await pickMore("Replay");
    await settleUntil(() => !!slider());
    const steps = () => must(root.querySelector<HTMLElement>('.ag-replay-steps-scrub [role="slider"]'), "step slider");
    await settleUntil(() => !!root.querySelector(".ag-replay-steps-scrub"));
    expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 2 of 2: ‘Rewrite it’");
    expect(steps().getAttribute("aria-valuetext")).toBe("Step 4 of 4, turn 2: “Tidy a.ts”, can be taken back");
    // Home lands on the read in turn 1: the turn scrubber follows and the thread dims from "Rewrite it" on.
    await key(steps(), "Home");
    await settleUntil(() => slider()?.getAttribute("aria-valuetext") === "Turn 1 of 2: ‘Start the doc’");
    expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
    expect(steps().getAttribute("aria-valuetext")).toBe("Step 1 of 4, turn 1: “Read the brief”, read only");
    expect(root.querySelector(".ag-replay-steps-scrub [role=status]")?.textContent).toBe("After step 1 of 4, in turn 1. 2 later steps changed files that can go back; 1 later step can be taken back through its app.");
    // Moving the turn scrubber back to turn 2 puts the timeline at that turn's last step.
    await key(must(slider(), "slider"), "ArrowRight");
    expect(steps().getAttribute("aria-valuenow")).toBe("4");
    // Scrubbing only read: nothing was written and the chat is whole.
    expect(s.writes).toEqual([]);
    expect(s.notes.get("n_plan")).toBe("live");
    expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
  });
});
