// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Take back this step" in the world view. Picking a step offers it; the first
// press only checks, the second puts back only that step's files with Undo, and the chat and other steps stay as they are.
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

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const writes: [string, unknown][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string, input: EditorInput) => {
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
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
  return { mini, files, writes };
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
// r2 rewrote src/a.ts ("v1" → "v2") and sent a mail, which no rewind can take back.
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const runs = () => [
  run("r1"),
  run("r2", [tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2");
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
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-takeback");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

describe("Replay: take back this step", () => {
  it("checks first, then puts back only that step's file on the second press, with Undo", async () => {
    const { c, files, writes } = await setup();
    await show(c);
    await open();
    // Without a picked step there is nothing to take back from the world view.
    expect(panel()).toBeFalsy();
    await pickStep(0, "Edit a.ts");
    const start = inPanel("Take back this step");
    expect(start).toBeTruthy();
    expect(panel()?.textContent).toContain("Only this step's file changes; the chat and the other steps stay.");
    start!.focus();
    await click(start);
    await settleUntil(() => !!inPanel("Take back 1 file"));
    expect(panel()?.tagName).toBe("FIELDSET");
    expect(panel()?.textContent).toContain("Take back “Edit a.ts” only");
    expect(panel()?.textContent).toContain("src/a.ts: goes back to how it was just before this step");
    expect(document.activeElement).toBe(inPanel("Take back 1 file"));
    // The check only read.
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");

    await click(inPanel("Take back 1 file"));
    await settleUntil(() => !!panel()?.textContent?.includes("Put back: src/a.ts."));
    expect(files.get("src/a.ts")).toBe("v1");
    // The chat is untouched: no turn was set aside.
    expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(document.activeElement).toBe(inPanel("Undo"));

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
    expect(panel()?.textContent).toContain("Undone: src/a.ts is as the step left it again.");
    expect(files.get("src/a.ts")).toBe("v2");
    await click(inPanel("Done"));
    await settleUntil(() => !!inPanel("Take back this step"));
    expect(inPanel("Take back this step")).toBeTruthy();
  });

  it.each(["open", "move", "refusal", "unowned"] as const)(
    "keeps keyboard focus with the owned control while the single-step preview checks (%s)", async mode => {
      const { c, files, writes } = await setup();
      const actualCheck = c.replayStepCheck.bind(c);
      let finish!: () => void;
      const held = new Promise<void>(resolve => { finish = resolve; });
      const read = vi.spyOn(c, "replayStepCheck").mockImplementationOnce(async (conv, id) => {
        await held;
        return mode === "refusal" ? { ok: false, reason: "Synthetic preview refusal" } : actualCheck(conv, id);
      });
      const takeBack = vi.spyOn(c, "replayTakeBackStep");
      const undo = vi.spyOn(c, "replayUndoStep");
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      const outside = document.createElement("button");
      document.body.append(outside);
      try {
        const start = must(inPanel("Take back this step"), "initial preview control");
        (mode === "unowned" ? outside : start).focus();
        await click(start);
        expect(inPanel("Checking")).toBe(start);
        expect(start.disabled).toBe(false);
        expect(start.getAttribute("aria-busy")).toBe("true");
        if (mode === "move" || mode === "refusal") outside.focus();
        await click(start);
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => finish());
        const final = mode === "refusal" ? "Done" : "Take back 1 file";
        await settleUntil(() => !!inPanel(final));
        expect(inPanel(final)).toBeTruthy();
        expect(document.activeElement).toBe(mode === "open" ? inPanel(final) : outside);
        expect(takeBack).not.toHaveBeenCalled();
        expect(undo).not.toHaveBeenCalled();
        expect(writes).toEqual([]);
        expect(files.get("src/a.ts")).toBe("v2");
      } finally {
        finish();
        outside.remove();
      }
    },
  );

  it("Cancel changes nothing, and a file edited since the step is left alone and named", async () => {
    const { c, files, writes } = await setup();
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Cancel"));
    await click(inPanel("Cancel"));
    await settleUntil(() => !!inPanel("Take back this step"));
    expect(writes).toEqual([]);

    files.set("src/a.ts", "v2 and a hand edit");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!panel()?.textContent?.includes("stays as it is"));
    expect(panel()?.textContent).toContain("src/a.ts: stays as it is. It was changed after this step.");
    expect(panel()?.textContent).toContain("Nothing this step changed can go back on its own.");
    expect(inPanel("Take back 1 file")).toBeFalsy();
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2 and a hand edit");
  });

  it("never takes back a canceled step and accepts a fresh double-click only once", async () => {
    const { c, files, writes } = await setup();
    const takeBack = vi.spyOn(c, "replayTakeBackStep");
    const undo = vi.spyOn(c, "replayUndoStep");
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take back 1 file"));
    const old = must(inPanel("Take back 1 file"), "old confirmation");
    const cancel = must(inPanel("Cancel"), "Cancel");
    await act(() => { cancel.click(); old.click(); });
    expect(takeBack).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take back 1 file"));
    const fresh = must(inPanel("Take back 1 file"), "fresh confirmation");
    await act(() => { fresh.click(); fresh.click(); });
    expect(takeBack).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!inPanel("Undo"));
    expect(files.get("src/a.ts")).toBe("v1");
    expect(writes).toHaveLength(1);
    const putBack = must(inPanel("Undo"), "Undo");
    await act(() => { putBack.click(); putBack.click(); });
    expect(undo).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
    expect(files.get("src/a.ts")).toBe("v2");
    expect(writes).toHaveLength(2);
    expect(must(c.state.conv, "conv").items.map(i => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("marks a step done outside Mini and offers nothing for it", async () => {
    const { c, writes } = await setup();
    await show(c);
    await open();
    await pickStep(1, "Send mail to Dana");
    expect(panel()?.getAttribute("role")).toBe("note");
    expect(panel()?.textContent).toContain("Done outside Mini: no take-back or rewind can undo this step.");
    expect(must(panel(), "panel").querySelector("button")).toBeNull();
    expect(writes).toEqual([]);
  });

  it("is refused by the controller when Replay is off or a run is going", async () => {
    const off = await setup({});
    const conv = must(off.c.state.conv, "conv");
    expect(await off.c.replayStepCheck(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await off.c.replayTakeBackStep(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
    const on = await setup();
    on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
    expect(await on.c.replayTakeBackStep(must(on.c.state.conv, "conv"), "r2:w1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(on.writes).toEqual([]);
    expect(on.files.get("src/a.ts")).toBe("v2");
  });
});
