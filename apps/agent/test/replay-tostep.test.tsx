// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Rewind files to here" in the world view. Picking a step offers it; the first
// press only checks and names what stays (a later mail that left Mini), the second puts every file a later step changed
// back as it was right after the picked step, with Undo, and the chat stays as it is.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { worldSteps } from "../src/core/replay-world";
import { ReplayToStep, type ToStepSource } from "../src/ui/ReplayToStep";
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
// r2 rewrote src/a.ts ("v1" → "v2"), sent a mail, which no rewind can take back, then rewrote src/a.ts again ("v2" → "v3").
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const again = { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 };
const runs = () => [
  run("r1"),
  run("r2", [
    tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
    tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish", startedAt: 1600, endedAt: 1700 }),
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

const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-tostep");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

describe("Replay: rewind files to here", () => {
  it("checks first and names the mail that stays, then rewinds on the second press, with Undo", async () => {
    const { c, files, writes } = await setup();
    await show(c);
    await open();
    expect(panel()).toBeFalsy();
    await pickStep(0, "Edit a.ts");
    const start = inPanel("Rewind files to here");
    expect(start).toBeTruthy();
    expect(panel()?.textContent).toContain("Every file a later step changed goes back to right after this step; the chat stays.");
    // click() in this fixture does not move focus from Replay’s slider.
    start?.focus();
    await click(start);
    await settleUntil(() => !!inPanel("Rewind 1 file"));
    expect(panel()?.tagName).toBe("FIELDSET");
    expect(panel()?.textContent).toContain("Rewind files to right after “Edit a.ts”");
    expect(panel()?.textContent).toContain("2 later steps in this chat.");
    expect(panel()?.textContent).toContain("src/a.ts: goes back to how it was right after this step");
    expect(panel()?.textContent).toContain("“Send mail to Dana” in turn 2 stays done: it left Mini, so no rewind can take it back.");
    expect(document.activeElement).toBe(inPanel("Rewind 1 file"));
    // The check only read.
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v3");

    await click(inPanel("Rewind 1 file"));
    await settleUntil(() => !!panel()?.textContent?.includes("Rewound: src/a.ts."));
    expect(files.get("src/a.ts")).toBe("v2");
    // The chat is untouched: no turn was set aside.
    expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(document.activeElement).toBe(inPanel("Undo"));

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
    expect(panel()?.textContent).toContain("Undone: src/a.ts is as the chat left it again.");
    expect(files.get("src/a.ts")).toBe("v3");
    await click(inPanel("Done"));
    await settleUntil(() => !!inPanel("Rewind files to here"));
  });

  it("Cancel changes nothing, a file edited since is left alone, and the last step has nothing to rewind", async () => {
    const { c, files, writes } = await setup();
    await show(c);
    await open();
    await pickStep(0, "Edit a.ts");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!inPanel("Cancel"));
    await click(inPanel("Cancel"));
    await settleUntil(() => !!inPanel("Rewind files to here"));
    expect(writes).toEqual([]);

    files.set("src/a.ts", "v3 and a hand edit");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!panel()?.textContent?.includes("stays as it is"));
    expect(panel()?.textContent).toContain("src/a.ts: stays as it is. It was changed after the chat left it.");
    expect(panel()?.textContent).toContain("No file a later step changed can go back.");
    expect(inPanel("Rewind 1 file")).toBeFalsy();
    await click(inPanel("Close"));
    await settleUntil(() => !!inPanel("Rewind files to here"));

    await pickStep(2, "Tidy a.ts");
    await click(inPanel("Rewind files to here"));
    await settleUntil(() => !!panel()?.textContent?.includes("Nothing happened after this step"));
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v3 and a hand edit");
  });

  it("is refused by the controller when Replay is off or a run is going", async () => {
    const off = await setup({});
    const conv = must(off.c.state.conv, "conv");
    expect(await off.c.replayToStepCheck(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await off.c.replayToStep(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
    const on = await setup();
    on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
    expect(await on.c.replayToStep(must(on.c.state.conv, "conv"), "r2:w1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(on.writes).toEqual([]);
    expect(on.files.get("src/a.ts")).toBe("v3");
  });
});

it.each([
  ["outside", "checked"], ["opener", "checked"], ["outside", "refused"], ["opener", "refused"],
] as const)("keeps %s focus when a held Replay preview is %s", async (focus, result) => {
  const conv = chat(), savedRuns = Object.fromEntries(runs().map(r => [r.id, r]));
  const step = must(worldSteps(conv, savedRuns).find(s => s.stepId === "w1"), "fixture step");
  type Check = Awaited<ReturnType<ToStepSource["replayToStepCheck"]>>;
  const planned: Check = result === "refused" ? { ok: false, reason: "Fixture preview unavailable." } : {
    ok: true, scope: { step, later: 1, files: [], labels: [], outside: [], uncopied: [], inverseIds: [] },
    plan: { checkpointId: "fixture", plan: [{ path: "fixture.txt", op: "restore", action: "fixture.restore" }], restored: 0, deleted: 0,
      skipped: 0, conflicts: [], errors: [], changed: [] },
  };
  let finish!: () => void;
  const check = vi.fn<ToStepSource["replayToStepCheck"]>(() => new Promise(resolve => { finish = () => resolve(planned); }));
  const rewind = vi.fn<ToStepSource["replayToStep"]>(), undo = vi.fn<ToStepSource["replayUndoToStep"]>();
  const other = document.body.appendChild(document.createElement("button"));
  try {
    await act(() => render(<ReplayToStep c={{ replayToStepCheck: check, replayToStep: rewind, replayUndoToStep: undo }} conv={conv} step={step} />, root));
    const opener = must(root.querySelector(".ag-replay-tostep button"), "preview button") as HTMLButtonElement;
    opener.focus();
    await act(() => { opener.click(); opener.click(); });
    const busy = opener.getAttribute("aria-busy");
    const focusWhilePending = document.activeElement;
    if (focus === "outside") other.focus();
    await act(async () => { finish(); });
    const reviewButton = must(btn(result === "checked" ? "Rewind 1 file" : "Done"), "preview result button");
    expect(document.activeElement).toBe(focus === "outside" ? other : reviewButton);
    expect(focusWhilePending).toBe(opener);
    expect(busy).toBe("true");
    expect(check.mock.calls).toEqual([[conv, step.id]]);
    expect(rewind).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
  } finally { other.remove(); }
});
