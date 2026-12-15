// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Rewind files to here" through the apps too. A later step with no kept copy
// whose app named its own way back (here a note Notes made) is listed in the check with a ticked box; nothing runs until
// the press, which puts the files back and takes the note back through Notes; Undo puts both back. Unticked, the note stays.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  const invoke = async (action: string, input: EditorInput) => {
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
  return { mini, files, writes, notes };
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

const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-tostep");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

describe("Replay: rewind to here through the apps", () => {
  it("checks first, lists the note with a ticked box, then takes it back with the files, with Undo for both", async () => {
    const { c, files, writes, notes } = await setup();
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    // click() in this fixture does not move focus from Replay’s slider, and the check only hands focus on from its own button.
    inPanel("Rewind files to here")?.focus();
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
    const text = panel()?.textContent ?? "";
    expect(text).toContain("Taken back through their apps, newest first.");
    expect(text).toContain("“Make “Plan”” in turn 2");
    expect(text).toContain("Notes takes it back with its own action, Move a note to Trash: Move “Plan” to Trash.");
    expect(text).toContain("It removes or overwrites something in Notes.");
    // Listed once: not also under what stays.
    expect(text).not.toContain("pick that step to do it on its own");
    const box = panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box?.checked).toBe(true);
    expect(document.activeElement).toBe(inPanel("Rewind 1 file, take back 1 step"));
    // The check only read.
    expect(writes).toEqual([]);

    await click(inPanel("Rewind 1 file, take back 1 step"));
    await settleUntil(() => !!panel()?.textContent?.includes("taken back through its app"));
    expect(files.get("src/a.ts")).toBe("v2");
    expect(notes.get("n_plan")).toBe("trash");
    expect(panel()?.textContent).toContain("Rewound: src/a.ts. 1 step taken back through its app.");
    expect(panel()?.textContent).toContain("“Make “Plan”” in turn 2: taken back by Notes.");
    expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("put back through its app"));
    expect(panel()?.textContent).toContain("Undone: src/a.ts is as the chat left it again. 1 step put back through its app.");
    expect(files.get("src/a.ts")).toBe("v3");
    expect(notes.get("n_plan")).toBe("live");
    // Notes first, then the file: the reverse of the rewind.
    expect(writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1", "notes.restore.v1", "editor.write.v1"]);
  });

  it("unticked, the note stays and only the files go back; a file edited since leaves only the note", async () => {
    const { c, files, writes, notes } = await setup();
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
    const box = must(panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "box");
    const rewind = must(inPanel("Rewind 1 file, take back 1 step"), "rewind");
    await act(() => { box.click(); rewind.click(); });
    await settleUntil(() => !!panel()?.textContent?.includes("Rewound: src/a.ts."));
    expect(notes.get("n_plan")).toBe("live");
    expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    await click(inPanel("Done"));
    await settleUntil(() => !!inPanel("Rewind files to here"));

    files.set("src/a.ts", "v3 and a hand edit");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Take back 1 step"));
    expect(panel()?.textContent).toContain("src/a.ts: stays as it is.");
    expect(panel()?.textContent).not.toContain("No file a later step changed can go back.");
    const appOnly = must(inPanel("Take back 1 step"), "app-only confirmation");
    const appOnlyBox = must(panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "app-only checkbox");
    await act(() => { appOnlyBox.click(); appOnly.click(); });
    await settleUntil(() => !inPanel("Take back 1 step"));
    expect(notes.get("n_plan")).toBe("live");
    expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    expect(inPanel("Close")).toBeTruthy();
    await click(appOnlyBox);
    await settleUntil(() => !!inPanel("Take back 1 step"));
    await click(inPanel("Take back 1 step"));
    await settleUntil(() => !!panel()?.textContent?.includes("taken back through its app"));
    expect(panel()?.textContent).toContain("1 file stayed as it was. 1 step taken back through its app.");
    expect(notes.get("n_plan")).toBe("trash");
    expect(files.get("src/a.ts")).toBe("v3 and a hand edit");
  });

  it("blocks canceled step rewind and runs its fresh confirmation and Undo once", async () => {
    const { c, files, writes, notes } = await setup();
    const rewind = vi.spyOn(c, "replayToStep");
    const undo = vi.spyOn(c, "replayUndoToStepApps");
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
    const old = must(inPanel("Rewind 1 file, take back 1 step"), "old confirmation");
    const cancel = must(inPanel("Cancel"), "Cancel");
    await act(() => { cancel.click(); old.click(); });
    expect(rewind).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(notes.get("n_plan")).toBe("live");
    expect(files.get("src/a.ts")).toBe("v3");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
    const fresh = must(inPanel("Rewind 1 file, take back 1 step"), "fresh confirmation");
    await act(() => { fresh.click(); fresh.click(); });
    expect(rewind).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!inPanel("Undo"));
    expect(files.get("src/a.ts")).toBe("v2");
    expect(notes.get("n_plan")).toBe("trash");
    const putBack = must(inPanel("Undo"), "Undo");
    await act(() => { putBack.click(); putBack.click(); });
    expect(undo).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!panel()?.textContent?.includes("put back through its app"));
    expect(notes.get("n_plan")).toBe("live");
    expect(files.get("src/a.ts")).toBe("v3");
    expect(writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1", "notes.restore.v1", "editor.write.v1"]);
  });

  it("the controller runs no app step that was not picked, and none while a run is going", async () => {
    const { c, writes, notes } = await setup();
    const conv = must(c.state.conv, "conv");
    const check = await c.replayToStepCheck(conv, "r2:w1");
    expect(check.ok && check.apps?.ready.map((a) => a.id)).toEqual(["r2:n1"]);
    const r = await c.replayToStep(conv, "r2:w1", { apps: ["r2:nope"] });
    expect(r.ok ? r.apps : "refused").toBeUndefined();
    expect(notes.get("n_plan")).toBe("live");
    c.state.sessions[conv.id] = { running: true } as never;
    expect(await c.replayToStep(conv, "r2:w1", { apps: ["r2:n1"] })).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
  });
});
