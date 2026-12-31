// @vitest-environment happy-dom
// Workspace 2.0 in a real DOM: reads folded into "Explored …" batches, parallel sub-agents, the blocked checklist, the
// full output viewer, Open in Editor, versions of a turn, rewinding files, per-file revert, project instructions, the
// unknown-command hint, editing the queue, and Markdown export.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_BRANCH_ID } from "../src/core/branch";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { SHORTCUTS, paletteCommands, shortcutFor } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { exportFileName } from "../src/ui/export";
import { DiffView, ExploreBatch, OutputNote, Queue, StepList, StepRow, TodoList, chatMarkdown, exploreCounts, groupSegments, groupSteps, openInEditor, runMarkdown, truncationLabel, unknownSlash } from "../src/ui/parts";
import { turnBranches } from "../src/ui/run/branches";
// The header's Details button opens the inspector; where the bar has no such button, it is a row under More.
import { headerAction } from "./headerMore";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const views: any[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const cleanups: (() => void)[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  cleanups.splice(0).forEach((f) => { f(); });
  controllers.splice(0).forEach((c) => { c.dispose(); });
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.setSelectionRange?.(v.length, v.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element | Document, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); await Promise.resolve(); }); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const byLabel = <T extends Element = HTMLElement>(label: string, within: ParentNode = document) => within.querySelector<T>(`[aria-label="${label}"]`);
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};
const input = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes and tag them", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const history: ModelMessage[] = [{ role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Done." }] }];
const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items: [user("m1", "Tidy my notes"), runItem("i1", "r1")], history, lastRunId: "r1", lastStatus: "done", ...o });

async function seed(c: Controller, conv: Conversation, runs: Run[] = [], open = true) {
  for (const r of runs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  if (open) await act(async () => { await c.open(conv.id); });
}

const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const diffStep = tool("st1", "editor.write.v1", { title: "Edit a.ts", input: { path: "src/a.ts", content: "a\nb\n" }, diff: { path: "src/a.ts", additions: 1, deletions: 0, unified: "@@ -1,1 +10,2 @@\n a\n+b\n" } });
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "before", afterContent: "after", at: 1 };
const checkpoint = { id: "cp_1", runId: "r1", label: "Before the edit", itemCount: 1, historyLength: 1, createdAt: 1, files: [snapshot] };
const editRun = () => run("r1", { steps: [diffStep], segments: [{ type: "step", stepId: "st1" }, { type: "text", text: "Edited." }], model: "fake" });

// ===========================================================================================================================

describe("1 · Run timeline: reads fold into one line, everything else stays a row", () => {
  const steps: Step[] = [
    tool("r1", "editor.read.v1", { input: { path: "src/a.ts" } }),
    tool("r2", "notes.search.v1", { input: { query: "tags" } }),
    diffStep,
    tool("c1", "terminal.run.v1", { title: "Run tests", input: { command: "pnpm test" } }),
    tool("w1", "notes.delete.v1", { title: "Delete a note", status: "waiting", endedAt: undefined }),
    tool("f1", "delegate_parallel", { title: "Research in parallel", virtualKind: "fanout", children: [{ id: "k1", subRunId: "sub1", task: "Look up A", status: "done", startedAt: 1, endedAt: 2 }] }),
    tool("r3", "editor.read.v1", { input: { path: "src/b.ts" } }),
  ];

  it("groupSteps batches consecutive reads and keeps edits, commands, approvals and fan-outs prominent", () => {
    const groups = groupSteps(steps);
    expect(groups.map((g) => (g.kind === "explore" ? `explore:${g.steps.length}` : g.step.id))).toEqual(["explore:2", "st1", "c1", "w1", "f1", "r3"]);
    expect(exploreCounts(steps.slice(0, 2))).toBe("1 file, 1 search");
    // A read that failed or was only simulated is never folded away.
    expect(groupSteps([steps[0], { ...steps[1], status: "error", error: "no" }]).map((g) => g.kind)).toEqual(["step", "step"]);
    expect(groupSteps([steps[0], { ...steps[1], simulated: true }]).map((g) => g.kind)).toEqual(["step", "step"]);
  });

  it("groupSegments orders reasoning, steps and text, with the reads of a turn batched", () => {
    const items = groupSegments({ steps, segments: [{ type: "thinking", text: "Let me look." }, { type: "step", stepId: "r1" }, { type: "step", stepId: "r2" }, { type: "step", stepId: "st1" }, { type: "notice", kind: "info", text: "Heads up" }, { type: "text", text: "Done." }] });
    expect(items.map((i) => i.kind)).toEqual(["thinking", "steps", "note", "text"]);
    const block = items[1] as Extract<(typeof items)[number], { kind: "steps" }>;
    expect(block.groups.map((g) => g.kind)).toEqual(["explore", "step"]);
  });

  it("ExploreBatch is one line that opens to its reads; the step list keeps the rest as rows", async () => {
    await act(() => render(<StepList steps={steps} />, root));
    const head = root.querySelector<HTMLButtonElement>(".explore-head")!;
    expect(head.textContent).toContain("Explored 1 file, 1 search");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    const rows = () => [...root.querySelectorAll<HTMLElement>("button.step")].map((b) => b.querySelector(".t")!.textContent);
    expect(rows()).toEqual(["Edit a.ts", "Run tests", "Wants to: Delete a note", "Research in parallel", "Step r3"]);
    expect(root.querySelector(".fan-card")).toBeTruthy();
    await click(head);
    expect(rows().slice(0, 2)).toEqual(["Step r1", "Step r2"]);
    expect(rows().length).toBe(7);

    await act(() => render(<ExploreBatch steps={[steps[0], { ...steps[1], status: "running", endedAt: undefined }]} />, root));
    expect(root.querySelector(".explore")!.getAttribute("aria-label")).toBe("Exploring 1 file, 1 search");
  });
});

describe("2 · Parallel sub-agents and the checklist", () => {
  it("a fan-out shows every child's role, status, tokens and time, and opens its trace", async () => {
    const { c, views } = await setup();
    const step = tool("f1", "delegate_parallel", { title: "Research in parallel", virtualKind: "fanout", children: [
      { id: "k1", subRunId: "sub1", task: "Look up A", role: "researcher", model: "deep", status: "done", summary: "A is fine.", tokens: { inputTokens: 1200, outputTokens: 300 }, startedAt: 1000, endedAt: 3500 },
      { id: "k2", subRunId: "sub2", task: "Look up B", role: "critic", status: "error", startedAt: 1000, endedAt: 2000 },
      { id: "k3", subRunId: "sub3", task: "Look up C", status: "running", lastAction: "Reading c.ts", startedAt: Date.now() },
    ] });
    await act(() => render(<StepRow step={step} c={c} />, root));
    // No parent run is linked here, so the running child is not confirmed as working.
    expect(root.querySelector(".fan-card")!.getAttribute("aria-label")).toBe("Helpers: 1 done · 1 failed · 1 unconfirmed");
    const kids = [...root.querySelectorAll<HTMLElement>(".fan-child")];
    expect(kids.map((k) => k.getAttribute("data-status"))).toEqual(["done", "error", "running"]);
    expect(kids[0].getAttribute("aria-label")).toBe("Researcher: Look up A");
    expect(kids[0].querySelector(".fan-status")!.textContent).toBeTruthy();
    expect(kids[0].querySelector(".fan-meta")!.textContent).toMatch(/1\.5k tokens/);
    expect(kids[0].querySelector(".fan-foot .fan-model")!.textContent).toBe("deep"); // the model is on the card's last row, beside the links
    // Its time in the Agents list's words (2.5 s): "2s", not a clock.
    expect(kids[0].querySelector(".fan-meta .run-clock")?.textContent).toBe("2s");
    expect(kids[0].querySelector(".fan-report")!.textContent).toBe("A is fine.");
    expect(kids[1].querySelector(".fan-report.error")!.textContent).toBe("The helper failed.");
    expect(kids[2].getAttribute("aria-label")).toBe("Helper: Look up C");
    expect(kids[2].querySelector(".fan-report")!.textContent).toBe("Reading c.ts");
    await click(byLabel("See steps of helper k1", root));
    expect(views[views.length - 1]).toMatchObject({ view: "run", params: { runId: "sub1" } });
  });

  it("the checklist shows blocked items with their reason and note", async () => {
    await act(() => render(<TodoList items={[
      { id: "a", text: "List the notes", status: "done" },
      { id: "b", text: "Tag each one", status: "blocked", blockedReason: "Needs the tag list", note: "Asked Priya", owner: "critic" },
      { id: "c", text: "Write the summary", status: "in_progress" },
    ]} />, root));
    expect(root.querySelector(".todo-head")!.textContent).toContain("1 of 3 done");
    expect(root.querySelector(".todo-blocked-count")!.textContent).toContain("1 blocked");
    const li = root.querySelector<HTMLElement>('li[data-status="blocked"]')!;
    expect(li.querySelector(".todo-reason")!.textContent).toBe("BlockedNeeds the tag list");
    expect(li.querySelector(".todo-note")!.textContent).toBe("Asked Priya");
    expect(li.querySelector(".todo-owner")!.textContent).toBe("critic");
  });
});

describe("3 · Full output viewer", () => {
  const VIEWER = "../src/ui/run/OutputViewer";
  const viewer = () => byLabel("Full output of Run tests");
  /** Waits for what arrives with fetched code: the viewer's module is loaded on the first press, not with the thread. */
  async function until<T>(get: () => T | null | undefined): Promise<T> {
    for (let i = 0; i < 300; i++) {
      const v = get();
      if (v) return v;
      await settle(10);
    }
    throw new Error("it never arrived");
  }
  /** An expanded step whose output was kept out of band; returns its "View full output" button. */
  async function spilled(text: string, chars = text.length) {
    const { c } = await setup();
    await c.store.kv.set("out:r1:c1", { v: 1, action: "terminal.run.v1", text, chars, truncated: chars > text.length });
    const step = tool("c1", "terminal.run.v1", { title: "Run tests", input: { command: "pnpm test" }, output: { stdout: "line 1\nline 2" }, outputRef: "out:r1:c1", outputChars: chars });
    await act(() => render(<StepRow step={step} c={c} />, root));
    await click(root.querySelector("button.step"));
    return root.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  }
  afterEach(() => { vi.doUnmock(VIEWER); });

  it("loads the spilled output, searches all of it, and says honestly what was cut", async () => {
    const text = Array.from({ length: 3000 }, (_, i) => (i === 2499 ? "the needle here" : `line ${i + 1}`)).join("\n");
    expect(truncationLabel(2000, 48213)).toBe("Showing first 2,000 of 48,213 chars");
    expect(truncationLabel(10, 10)).toBe("");
    const open = await spilled(text, 400_000);
    expect(root.querySelector(".out-trunc")!.textContent).toMatch(/^Showing first [\d,]+ of 400,000 chars$/);
    await click(open);
    const sheet = await until(viewer);
    await until(() => sheet.querySelector(".out-text"));
    expect(sheet.querySelector(".out-text")!.textContent.startsWith("line 1\nline 2\n")).toBe(true);
    expect(sheet.querySelector(".out-count")!.textContent).toBe("Showing first 20,000 of 400,000 chars");
    expect(sheet.querySelector(".mini-banner[role='note']")!.textContent).toBe(`Only the first ${text.length.toLocaleString("en-US")} of 400,000 chars of this output were kept.`);
    // The needle is beyond the first page: search still finds it.
    expect(sheet.querySelector(".out-text")!.textContent).not.toContain("needle");
    await type(byLabel<HTMLInputElement>("Search the full output", sheet)!, "NEEDLE");
    await settle(250);
    const hits = [...sheet.querySelectorAll<HTMLElement>(".out-match")];
    expect(hits.length).toBe(1);
    expect(hits[0].querySelector(".n")!.textContent).toBe("2500");
    expect(hits[0].querySelector("mark.out-hit")!.textContent).toBe("needle");
    await click(hits[0]);
    await settle(30);
    expect(sheet.querySelector(".out-focus")!.textContent).toBe("the needle here");
    await type(byLabel<HTMLInputElement>("Search the full output", sheet)!, "nothing-like-this");
    await settle(250);
    expect(sheet.querySelector(".out-search")!.textContent).toContain("No matches");
  });

  it("fetches the viewer on the press: the button says so and stays put, and takes focus back on Close and on Escape", async () => {
    let arrive = () => {};
    const fetched = new Promise<void>((r) => { arrive = r; });
    vi.doMock(VIEWER, async () => { await fetched; return vi.importActual(VIEWER); });
    const open = await spilled("all of it");
    open.focus();
    await click(open);
    expect(open.textContent).toBe("Opening…");
    expect(open.getAttribute("aria-busy")).toBe("true");
    expect(open.disabled).toBe(false);
    expect(viewer()).toBeNull();
    await click(open); // a second press while it is on its way opens nothing more
    arrive();
    const sheet = await until(viewer);
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
    expect(root.querySelector('button[aria-haspopup="dialog"]')).toBe(open);
    expect(open.textContent).toBe("View full output");
    expect(open.getAttribute("aria-busy")).not.toBe("true"); // LinkButton omits aria-busy when idle
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect((await until(() => sheet.querySelector(".out-text"))).textContent).toBe("all of it");
    await click(btn("Close", sheet));
    expect(viewer()).toBeNull();
    expect(document.activeElement).toBe(open);
    await click(open);
    const again = await until(viewer);
    expect(again.contains(document.activeElement)).toBe(true);
    await key(document, "Escape");
    expect(viewer()).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it("does not auto-open another Agent step when the viewer module arrives late", async () => {
    let arrive!: () => void;
    const fetching = new Promise<void>(resolve => { arrive = resolve; });
    vi.doMock(VIEWER, async () => { await fetching; return vi.importActual(VIEWER); });
    const { c } = await setup();
    const old = tool("one", "terminal.run.v1", { title: "Old step", outputRef: "out:r1:one" });
    const next = tool("two", "terminal.run.v1", { title: "New step", outputRef: "out:r1:two" });
    await c.store.kv.set("out:r1:two", "new output");
    const show = (step: Step) => act(() => render(<OutputNote step={step} shown={0} c={c} />, root));
    const open = () => root.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    try {
      await show(old);
      await click(open());
      expect(open()?.textContent).toBe("Opening…");
      await show(next);
      await act(async () => { arrive(); await import("../src/ui/run/OutputViewer"); });
      expect(byLabel("Full output of New step")).toBeNull();
      expect(open()?.textContent).toBe("View full output");
      await click(open());
      const sheet = await until(() => byLabel("Full output of New step"));
      expect((await until(() => sheet.querySelector(".out-text"))).textContent).toBe("new output");
    } finally { arrive(); }
  });

  it("says when the viewer could not be fetched, and the same button tries again", async () => {
    vi.doMock(VIEWER, () => { throw new Error("offline"); });
    const open = await spilled("all of it");
    open.focus();
    await click(open);
    const alert = await until(() => root.querySelector('[role="alert"]'));
    expect(alert.textContent).toBe("The full output could not be opened. Try again.");
    expect(viewer()).toBeNull();
    expect(root.querySelector('button[aria-haspopup="dialog"]')).toBe(open);
    expect(open.textContent).toBe("View full output");
    expect(open.getAttribute("aria-busy")).not.toBe("true"); // LinkButton omits aria-busy when idle
    expect(document.activeElement).toBe(open);
    vi.doUnmock(VIEWER);
    await click(open);
    const sheet = await until(viewer);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect((await until(() => sheet.querySelector(".out-text"))).textContent).toBe("all of it");
    await click(btn("Close", sheet));
    expect(document.activeElement).toBe(open);
  });
});

describe("4 · Diff: Open in Editor", () => {
  it("opens the file at the changed line, from the header and from a hunk", async () => {
    const open = vi.fn();
    await act(() => render(<DiffView diff={diffStep.diff!} onOpenInEditor={open} />, root));
    await click(byLabel("Open src/a.ts in Editor", root));
    expect(open).toHaveBeenLastCalledWith("src/a.ts", 10);
    await click(byLabel("Open src/a.ts in Editor at line 10", root));
    expect(open).toHaveBeenLastCalledWith("src/a.ts", 10);
    await act(() => render(<DiffView diff={diffStep.diff!} />, root));
    expect(byLabel("Open src/a.ts in Editor", root)).toBeNull();
  });

  it("asks the shell for the Editor's view, and the Editor's own action where there is no shell", async () => {
    const { c, views } = await setup();
    expect(openInEditor(c, "src/a.ts", 10)).toBe(true);
    expect(views[views.length - 1]).toMatchObject({ app: "dev.mini.editor", view: "main", params: { path: "src/a.ts", line: 10 } });
    const invoke = vi.fn(async () => ({ status: "ok" }));
    expect(openInEditor({ mini: { ui: { openView() { throw new Error("no shell"); } }, invoke } } as never, "src/a.ts", 10)).toBe(true);
    expect(invoke).toHaveBeenCalledWith("editor.open.v1", { path: "src/a.ts", line: 10 });
    expect(openInEditor(c, "")).toBe(false);
  });

  it("a step's diff in the thread opens the Editor through the controller", async () => {
    const { c, views } = await setup();
    await act(() => render(<StepRow step={diffStep} c={c} />, root));
    await click(root.querySelector("button.step"));
    await click(byLabel("Open src/a.ts in Editor", root));
    expect(views[views.length - 1]).toMatchObject({ app: "dev.mini.editor", params: { path: "src/a.ts", line: 10 } });
  });
});

describe("5 · Versions of a turn, rewind, per-file revert, project instructions", () => {
  const branched = (): Conversation => chat({
    items: [user("m1b", "Tidy my notes, briefly"), runItem("i2", "r2")], lastRunId: "r2", activeBranchId: "b2",
    branches: [
      { id: MAIN_BRANCH_ID, label: "Main", createdAt: 1, updatedAt: 1, items: [user("m1", "Tidy my notes"), runItem("i1", "r1")], history },
      { id: "b2", label: "Branch 2", parentBranchId: MAIN_BRANCH_ID, forkedAtItemId: "m1", createdAt: 2, updatedAt: 2, items: [], history: [] },
    ],
  });

  it("turnBranches finds the versions of a message at the point the chat forked", () => {
    const conv = branched();
    expect(turnBranches(conv, "m1b")).toMatchObject({ members: [{ id: MAIN_BRANCH_ID, label: "Main" }, { id: "b2", label: "Branch 2" }], index: 1 });
    expect(turnBranches(conv, "i2")).toBeUndefined();
    expect(turnBranches(chat(), "m1")).toBeUndefined();
  });

  it("the message shows ◀ 2/2 ▶ and steps to the other version", async () => {
    const { c } = await setup();
    await seed(c, branched(), [run("r1"), run("r2")]);
    await show(c);
    const sw = root.querySelector<HTMLElement>(".turn-branch")!;
    expect(sw.getAttribute("aria-label")).toBe("Version 2 of 2 of this message");
    expect(sw.querySelector(".num")!.textContent).toBe("2/2");
    expect(byLabel<HTMLButtonElement>("Next version", sw)!.disabled).toBe(true);
    const go = vi.spyOn(c, "switchChatBranch").mockResolvedValue(true as never);
    await click(byLabel("Previous version", sw));
    expect(go).toHaveBeenCalledWith(MAIN_BRANCH_ID);
    const step = vi.spyOn(c, "switchChatBranch");
    await c.stepChatBranch(-1);
    expect(step).toHaveBeenLastCalledWith(MAIN_BRANCH_ID);
  });

  it("Rewind previews what it would do without changing anything, and warns about files changed since", async () => {
    const { c } = await setup();
    await seed(c, chat({ checkpoints: [checkpoint] as never }), [editRun()]);
    const restore = vi.spyOn(c, "restoreCheckpointFiles").mockImplementation(async (id, opts) => (opts?.dryRun
      ? { checkpointId: id, plan: [], restored: 0, deleted: 0, skipped: 1, errors: [], conflicts: [{ path: "src/b.ts", action: "editor.write.v1", reason: "modified_since_run" }],
          reviewedFiles: [{ path: "src/b.ts", action: "editor.write.v1", sha256: "fixture-digest" }],
          steps: [{ path: "src/a.ts", action: "editor.write.v1", op: "restore" }, { path: "src/b.ts", action: "editor.write.v1", op: "skip", reason: "It was changed later." }] }
      : { restored: opts?.reviewed?.length ? 2 : 1, errors: [] }));
    await show(c);
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    await click(byLabel("Review what undoing would do: Before the edit", root));
    await settle();
    tall.mockRestore();
    const panel = document.querySelector<HTMLElement>(".ag-rewind")!;
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith("cp_1", { dryRun: true });
    const rows = [...byLabel("What undoing would do", panel)!.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows).toEqual(["Goes backsrc/a.ts", "Stayssrc/b.tsIt was changed later."]);
    // Longer than its box, the list takes the keyboard so that it can be scrolled.
    expect(byLabel("What undoing would do", panel)!.tabIndex).toBe(0);
    expect(panel.querySelector(".ag-rewind-conflict")!.textContent).toContain("1 file was changed later and is left alone");
    await click(btn("Undo", panel));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", { targets: [{ path: "src/a.ts", action: "editor.write.v1" }] });
    expect(panel.textContent).toContain("Put back 1 file.");
    await click(panel.querySelector('input[type="checkbox"]'));
    await click(btn("Undo", panel));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", {
      targets: [{ path: "src/a.ts", action: "editor.write.v1" }, { path: "src/b.ts", action: "editor.write.v1" }],
      reviewed: [{ path: "src/b.ts", action: "editor.write.v1", sha256: "fixture-digest" }],
    });
    expect(panel.textContent).toContain("Put back 2 files.");
    await act(async () => {
      need(panel.querySelector<HTMLInputElement>('input[type="checkbox"]'), "overwrite checkbox").click();
      need(btn("Undo", panel), "restore button").click();
    });
    expect(restore).toHaveBeenLastCalledWith("cp_1", { targets: [{ path: "src/a.ts", action: "editor.write.v1" }] });
  });

  it("a turn that changed files shows a receipt with line counts, and Undo asks once before putting files back", async () => {
    const { c } = await setup();
    await seed(c, chat({ checkpoints: [checkpoint] as never }), [editRun()]);
    const conflicts = [{ path: "src/b.ts", action: "editor.write.v1", reason: "modified_since_run" }];
    const restore = vi.spyOn(c, "restoreCheckpointFiles").mockImplementation((async (_id: string, o?: { dryRun?: boolean }) => (o?.dryRun
      ? { restored: 0, errors: [], steps: [{ path: "src/a.ts", action: "editor.write.v1", op: "restore" }], conflicts }
      : { restored: 1, errors: [] })) as never);
    await show(c);
    const row = need(root.querySelector<HTMLElement>(".ag-rewind-row"), "the rewind row");
    expect(row.querySelector(".ag-receipt")?.textContent).toBe("1 file +1 −1");
    await click(byLabel("Undo this reply's changes to 1 file: Before the edit", row));
    await settle();
    // Arming only checks: nothing is written, and the question names what edited-since files do to the count.
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenLastCalledWith("cp_1", { dryRun: true });
    expect(row.textContent).toContain("Put back 1 of 1 file? 1 edited since is left alone.");
    expect(document.activeElement).toBe(need(btn("Yes, undo", row), "Undo confirmation"));
    const keep = need(btn("Keep changes", row), "Keep changes");
    // Commit the button swap before the queued focus return runs.
    await act(() => keep.click());
    expect(restore).toHaveBeenCalledTimes(1);
    const undo = need(byLabel("Undo this reply's changes to 1 file: Before the edit", row), "Undo");
    expect(document.activeElement).toBe(undo);
    await click(undo);
    await settle();
    await click(btn("Yes, undo", row));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", { targets: [{ path: "src/a.ts", action: "editor.write.v1" }] });
    expect(row.textContent).toContain("Put back 1 file. 1 changed since and was left alone.");
    // One file stays as the person changed it, so the row still offers the rest: Review can put that one back too.
    expect(row.textContent).not.toContain("Undone");
    expect(byLabel("Review what undoing would do: Before the edit", row)).toBeTruthy();
  });

  it("rewindFiles through the controller: a file changed since the run is a conflict without a matching review", async () => {
    const { c, mini } = await setup();
    const calls: [string, unknown][] = [];
    const invoke = async (action: string, input: unknown) => {
      calls.push([action, input]);
      return action === "editor.read.v1" ? { status: "ok", output: { content: "changed by me" } } : { status: "ok", output: {} };
    };
    mini.actions.list = (async () => [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }]) as never;
    const storageCap = mini.cap;
    mini.cap = (async (cap: string, op: string, arg: any) => {
      // Storage keeps its real compare-and-swap: a swap that reports success without writing would lose every save.
      if (cap === "storage.kv" && op === "compareExchange") return storageCap(cap, op, arg);
      // A call that carries a mode (the read-back) goes through the capability, not the SDK's invoke.
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
      return { actions: [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }] };
    }) as never;
    mini.invoke = invoke as never;
    await seed(c, chat({ checkpoints: [checkpoint] as never }), [editRun()]);
    const dry = await c.restoreCheckpointFiles("cp_1", { dryRun: true });
    expect(dry.conflicts).toEqual([{ path: "src/a.ts", action: "editor.write.v1", reason: "modified_since_run" }]);
    expect(dry.steps).toMatchObject([{ path: "src/a.ts", op: "skip" }]);
    expect(dry.restored).toBe(0);
    expect(calls.some(([a]) => a === "editor.write.v1")).toBe(false);
    expect((await c.store.getConversation(need(c.state.conv, "the open chat").id))?.fileNotes).toBeUndefined();
    const forced = await c.restoreCheckpointFiles("cp_1", { reviewed: dry.reviewedFiles });
    expect(forced.errors).toEqual([]);
    expect(forced.restored).toBe(1);
    expect(calls).toContainEqual(["editor.write.v1", { path: "src/a.ts", content: "before" }]);
    expect((await c.store.getConversation(need(c.state.conv, "the open chat").id))?.fileNotes).toEqual([expect.stringContaining("src/a.ts")]);
    expect((await c.restoreCheckpointFiles("cp_gone")).errors).toEqual(["That checkpoint is no longer kept."]);
  });

  it.each([false, true])("the receipt's Undo keeps the excluded file untouched even if it becomes eligible: %s", async (becomesEligible) => {
    const { c, mini } = await setup();
    type Input = { path: string } & Record<string, unknown>;
    const calls: [string, Input][] = [];
    const current: Record<string, string> = { "src/a.ts": "after", "src/b.ts": "edited by hand" };
    const invoke = async (action: string, input: Input) => {
      calls.push([action, input]);
      return action === "editor.read.v1" ? { status: "ok", output: { content: current[input.path] } } : { status: "ok", output: {} };
    };
    mini.actions.list = (async () => [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }]) as never;
    const storageCap = mini.cap;
    mini.cap = (async (cap: string, op: string, arg: { action: string; input: Input }) => {
      if (cap === "storage.kv" && op === "compareExchange") return storageCap(cap, op, arg);
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
      return { actions: [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }] };
    }) as never;
    mini.invoke = invoke as never;
    const second = { ...snapshot, path: "src/b.ts", beforeContent: "b before", afterContent: "b after" };
    await seed(c, chat({ checkpoints: [{ ...checkpoint, files: [snapshot, second] }] as never }), [editRun()]);
    await show(c);
    const row = need(root.querySelector<HTMLElement>(".ag-rewind-row"), "the rewind row");
    await click(byLabel("Undo this reply's changes to 2 files: Before the edit", row));
    await vi.waitFor(() => expect(row.textContent).toContain("Put back 1 of 2 files? 1 edited since is left alone."));
    expect(calls.some(([a]) => a === "editor.write.v1")).toBe(false);
    if (becomesEligible) current["src/b.ts"] = "b after";
    await click(btn("Yes, undo", row));
    // The receipt speaks once every file has been read and written, however long that takes.
    await vi.waitFor(() => expect(row.textContent).toContain("Put back 1 file. 1 changed since and was left alone."));
    const writes = calls.filter(([a]) => a === "editor.write.v1").map(([, input]) => input);
    expect(writes).toEqual([{ path: "src/a.ts", content: "before" }]);
    expect((await c.store.getConversation(need(c.state.conv, "the open chat").id))?.fileNotes).toEqual([expect.stringContaining("src/a.ts")]);
  });

  it("Inspector retries an unavailable saved net diff without reverting or hiding other confirmed changes", async () => {
    const { c, mini, data } = await setup();
    const before = "snap:r1:1:before", after = "snap:r1:1:after";
    data.set(before, "Old fixture wording");
    data.set(after, "New fixture wording");
    const a = { ...snapshot, contentRef: before, afterRef: after, beforeContent: undefined, afterContent: undefined };
    const b = { ...snapshot, path: "src/b.ts", beforeContent: "Buyer", afterContent: "Reader" };
    await seed(c, chat({ checkpoints: [{ ...checkpoint, files: [a, b] }] as never }), [editRun()]);
    const original = mini.kv.get.bind(mini.kv);
    let tries = 0, release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const storage = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (key === before && ++tries === 1) throw new Error("Fixture store unavailable");
      if (key === before) await held;
      return original(key);
    });
    const restore = vi.spyOn(c, "restoreCheckpointFiles");
    const invoke = vi.spyOn(mini, "invoke");
    const net = () => need(root.querySelector<HTMLElement>(".ag-inspector-body"), "Changes pane");
    try {
      c.toggleInspector(true, "files");
      await show(c);
      await vi.waitFor(() => expect(net().textContent).toContain("Incomplete: snapshots unavailable or too large."));
      expect(net().textContent).toContain("src/b.ts");
      const retry = need(btn("Retry saved snapshots", net()), "snapshot retry");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(tries).toBe(2));
      expect(net().textContent).toContain("src/b.ts");
      expect(net().textContent).toContain("Checking saved snapshots");
      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(net().textContent).not.toContain("Incomplete: snapshots unavailable or too large."));
      expect(net().textContent).toContain("src/a.ts");
      expect(net().textContent).toContain("src/b.ts");
      expect(btn("Retry saved snapshots", net())).toBeUndefined();
      await act(() => retry.click());
      expect(storage.mock.calls.filter(([key]) => key === before || key === after)).toEqual([[before, "test"], [after, "test"], [before, "test"], [after, "test"]]);
      expect(restore).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    } finally { release(); }
  });

  it("Inspector: a changed file can be reverted on its own, and project instruction files are listed", async () => {
    const { c, views } = await setup();
    await seed(c, chat({ checkpoints: [checkpoint] as never, projectContext: { files: [{ path: "AGENTS.md", bytes: 1234, loadedAt: Date.now() }], text: "Be brief." } }), [editRun()]);
    const seen = { path: "src/a.ts", action: "editor.write.v1", sha256: "reviewed-fixture-version" };
    const restore = vi.spyOn(c, "restoreCheckpointFiles").mockImplementation(async (id, opts) => (opts?.reviewed
      ? { restored: 1, errors: [] }
      : { checkpointId: id, plan: [], restored: 0, deleted: 0, skipped: 1, errors: [], conflicts: [{ path: "src/a.ts", action: "editor.write.v1", reason: "modified_since_run" }], reviewedFiles: [seen], steps: [] }));
    await show(c);
    await click(await headerAction("Details"));
    const pane = () => root.querySelector<HTMLElement>("aside.ag-inspector")!;
    const tab = (name: string) => [...pane().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === name)!;
    await click(tab("Changes"));
    expect(pane().querySelector(".ag-inspector-body .cap")!.textContent).toBe("This run's edits");
    await click(byLabel("Open src/a.ts in Editor", pane()));
    expect(views[views.length - 1]).toMatchObject({ app: "dev.mini.editor", params: { path: "src/a.ts", line: 10 } });
    await click(byLabel("Revert src/a.ts", pane()));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", { paths: ["src/a.ts"] });
    expect(pane().querySelector('.ag-change [role="alert"]')!.textContent).toContain("This file was changed later");
    await click(byLabel("Revert src/a.ts anyway", pane()));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", { paths: ["src/a.ts"], reviewed: [seen] });
    expect(pane().querySelector('.ag-change .ag-change-note')!.textContent).toBe("Reverted to how it was before the run.");

    await click(tab("Context"));
    const files = byLabel("Project instruction files", pane())!;
    expect(files.textContent).toContain("AGENTS.md");
    expect(files.textContent).toContain("1,234 bytes");
    await click(byLabel("Open AGENTS.md in Editor", files));
    expect(views[views.length - 1]).toMatchObject({ app: "dev.mini.editor", params: { path: "AGENTS.md" } });
  });

  it("Inspector: leaving a file conflict retires its old approval and the new approval sends once", async () => {
    const { c } = await setup();
    await seed(c, chat({ checkpoints: [checkpoint] as never }), [editRun()]);
    const seen = { path:"src/a.ts", action:"editor.write.v1", sha256:"reviewed-fixture-version" };
    const restore = vi.spyOn(c, "restoreCheckpointFiles").mockImplementation(async (id, opts) => opts?.reviewed
      ? { restored:1, errors:[] }
      : { checkpointId:id, plan:[], restored:0, deleted:0, skipped:1, errors:[], conflicts:[], reviewedFiles:[seen], steps:[] });
    await show(c);
    await click(await headerAction("Details"));
    const pane = () => need(root.querySelector<HTMLElement>("aside.ag-inspector"), "Inspector");
    const tab = (name: string) => need([...pane().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(t => t.textContent === name), name);
    await click(tab("Changes"));
    await click(byLabel("Revert src/a.ts", pane()));
    await settle();
    const stale = need(byLabel<HTMLButtonElement>("Revert src/a.ts anyway", pane()), "stale approval");
    await act(() => { tab("Run").click(); stale.click(); });
    expect(restore).toHaveBeenCalledExactlyOnceWith("cp_1", { paths:["src/a.ts"] });
    await click(tab("Changes"));
    await click(byLabel("Revert src/a.ts", pane()));
    await settle();
    const approve = need(byLabel<HTMLButtonElement>("Revert src/a.ts anyway", pane()), "new approval");
    await act(() => { approve.click(); approve.click(); });
    await settle();
    expect(restore.mock.calls.filter(([, opts]) => opts?.reviewed)).toEqual([
      ["cp_1", { paths:["src/a.ts"], reviewed:[seen] }],
    ]);
  });

  it("Inspector: an undo still writing holds back a file revert on another tab", async () => {
    const { c, mini } = await setup();
    const cap = mini.cap;
    mini.cap = (async (name: string, op: string, arg: unknown) => (name === "actions.invoke" && op === "list"
      ? { actions: [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }] }
      : (cap as (...a: unknown[]) => unknown)(name, op, arg))) as never;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    let now = checkpoint.files[0].afterContent;
    const writes: string[] = [];
    mini.invoke = (async (action: string, input: { content?: string }) => {
      if (action === "editor.read.v1") return { status: "ok", output: { content: now } };
      writes.push(input.content ?? "");
      await held;
      now = input.content ?? "";
      return { status: "ok", output: {} };
    }) as never;
    await seed(c, chat({ checkpoints: [checkpoint] as never }), [editRun()]);
    const first = c.restoreCheckpointFiles("cp_1");
    try {
      await vi.waitFor(() => expect(writes).toHaveLength(1));
      expect(await c.restoreCheckpointFiles("cp_1", { paths: ["src/a.ts"] })).toMatchObject({ restored: 0, errors: ["Wait for the last undo to finish first."] });
      expect(await c.redoCheckpointFiles("cp_1")).toMatchObject({ changed: [], errors: ["Wait for the last undo to finish first."] });
      expect(writes).toHaveLength(1);
    } finally { finish(); }
    expect(await first).toMatchObject({ restored: 1, errors: [] });
    // Then the next one goes ahead.
    expect((await c.redoCheckpointFiles("cp_1")).changed).toEqual(["src/a.ts"]);
  });

  it("Context says so when no project instructions are loaded", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    await act(() => { c.toggleInspector(true, "context"); });
    expect(root.querySelector("aside.ag-inspector")!.textContent).toContain("This chat has no project instructions.");
  });
});

describe("6 · Composer: unknown commands, the queue, and export", () => {
  it("says at once when a /word is no command, template or skill", async () => {
    expect(unknownSlash("/zzz")).toBe("zzz");
    expect(unknownSlash("/skill")).toBeUndefined();
    expect(unknownSlash("/comp")).toBeUndefined();
    expect(unknownSlash("/compact")).toBeUndefined();
    expect(unknownSlash("/etc/hosts")).toBeUndefined();
    expect(unknownSlash("/zzz do it")).toBeUndefined();
    expect(unknownSlash("hello")).toBeUndefined();
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-slash-unknown")).toBeNull();
    await type(input(), "/zzz");
    expect(root.querySelector(".ag-slash-unknown")!.textContent).toContain("There is no command, template or skill called /zzz.");
    expect(root.querySelector(".ag-slash-unknown")!.getAttribute("role")).toBe("status");
    await type(input(), "/comp");
    expect(root.querySelector(".ag-slash-unknown")).toBeNull();
  });

  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "x" }, runs: {}, slots: { limit: 2, running: 1, queued: 0 }, session: { running: true, queue: [{ id: "q1", text: "then tag them", how: "queue" }] }, ...o });
  const fake = () => ({ state: state(), set: vi.fn(), updateQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), interruptAndSend: vi.fn(), stop: vi.fn(), session: { resume: vi.fn() } });

  it("a queued message is edited in place, or sent now by interrupting the run", async () => {
    const c = fake();
    await act(() => render(<Queue c={c as never} s={state() as never} />, root));
    await click(byLabel("Edit queued message: then tag them", root));
    const box = byLabel<HTMLInputElement>("Edit queued message", root)!;
    expect(box.value).toBe("then tag them");
    await type(box, "then tag all of them");
    await act(async () => { root.querySelector("form.ag-queue-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(c.updateQueuedMessage).toHaveBeenCalledWith("q1", { text: "then tag all of them" });
    expect(byLabel("Edit queued message", root)).toBeNull();
    // Escape leaves the text as it was.
    await click(byLabel("Edit queued message: then tag them", root));
    await type(byLabel<HTMLInputElement>("Edit queued message", root)!, "something else");
    await key(byLabel("Edit queued message", root)!, "Escape");
    expect(byLabel("Edit queued message", root)).toBeNull();
    expect(c.updateQueuedMessage).toHaveBeenCalledTimes(1);
    await click(byLabel("Interrupt and send now: then tag them", root));
    expect(c.interruptAndSend).toHaveBeenCalledWith("q1");
  });

  const queueSubmit = (form: HTMLFormElement) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  async function queuedEditor() {
    const c = fake();
    await act(() => render(<Queue c={c as never} s={c.state as never} />, root));
    await click(byLabel("Edit queued message: then tag them", root));
    return { c, box: need(byLabel<HTMLInputElement>("Edit queued message", root), "queued editor input"), form: need(root.querySelector<HTMLFormElement>("form.ag-queue-edit"), "queued editor form") };
  }

  it("queued editor submits the newest finished text only once before repaint", async () => {
    const { c, box, form } = await queuedEditor();
    await act(() => {
      box.value = "then tag all of them";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      queueSubmit(form); queueSubmit(form);
    });
    expect(c.updateQueuedMessage.mock.calls).toEqual([["q1", { text: "then tag all of them" }]]);
    expect(root.querySelector(".ag-queue-edit")).toBeNull();
    expect(c.interruptAndSend).not.toHaveBeenCalled();
  });

  it("queued editor retires Cancel before a late submit can change the message", async () => {
    const { c, box, form } = await queuedEditor();
    await type(box, "this must stay cancelled");
    await act(() => { need(btn("Cancel", form), "cancel queued edit").click(); queueSubmit(form); });
    expect(c.updateQueuedMessage).not.toHaveBeenCalled();
    expect(root.querySelector(".ag-queue-edit")).toBeNull();
    await click(byLabel("Edit queued message: then tag them", root));
    const fresh = need(byLabel<HTMLInputElement>("Edit queued message", root), "fresh queued input");
    expect(fresh.value).toBe("then tag them");
    await type(fresh, "the deliberate replacement");
    await act(() => { queueSubmit(need(root.querySelector<HTMLFormElement>("form.ag-queue-edit"), "fresh queued form")); });
    expect(c.updateQueuedMessage.mock.calls).toEqual([["q1", { text: "the deliberate replacement" }]]);
  });

  it("queued editor leaves IME Escape and an unfinished word in the editor", async () => {
    const { c, box, form } = await queuedEditor();
    await act(() => { box.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await type(box, "候補");
    await key(box, "Escape", { isComposing: true });
    await act(() => { queueSubmit(form); });
    expect(root.querySelector(".ag-queue-edit")).toBe(form);
    expect(c.updateQueuedMessage).not.toHaveBeenCalled();
    await act(() => {
      box.value = "候補を確認";
      box.dispatchEvent(new CompositionEvent("compositionend", { data: box.value, bubbles: true }));
      box.dispatchEvent(new Event("input", { bubbles: true }));
      queueSubmit(form);
    });
    expect(c.updateQueuedMessage.mock.calls).toEqual([["q1", { text: "候補を確認" }]]);
  });

  it("queued editor remembers its unsaved text when its row is briefly not shown", async () => {
    const { c, box } = await queuedEditor();
    await type(box, "keep this unsaved update");
    const owning = c.state;
    c.state = state({ conv: { id: "other" }, session: { running: false, queue: [] } });
    await act(() => render(<Queue c={c as never} s={c.state as never} />, root));
    expect(root.querySelector(".ag-queue-edit")).toBeNull();
    c.state = owning;
    await act(() => render(<Queue c={c as never} s={c.state as never} />, root));
    expect(byLabel<HTMLInputElement>("Edit queued message", root)?.value).toBe("keep this unsaved update");
    expect(c.updateQueuedMessage).not.toHaveBeenCalled();
  });

  it("queued editor hands the changed words to the message box when the message leaves first", async () => {
    const { c, box } = await queuedEditor();
    await type(box, "then tag only the new ones");
    c.state = state({ session: { running: true, queue: [] } });
    await act(() => render(<Queue c={c as never} s={c.state as never} />, root));
    expect(c.set.mock.calls).toEqual([[{ prefill: { text: "then tag only the new ones", n: 1 }, info: expect.stringContaining("went out before your change") }]]);
    // One opened and left as it was says nothing.
    const again = await queuedEditor();
    again.c.state = state({ session: { running: true, queue: [] } });
    await act(() => render(<Queue c={again.c as never} s={again.c.state as never} />, root));
    expect(again.c.set).not.toHaveBeenCalled();
  });

  it("a bot's queue is shown but cannot be edited, re-routed, interrupted or removed", async () => {
    const c = fake();
    await act(() => render(<Queue c={c as never} s={state({ conv: { id: "x", bot: {} } }) as never} />, root));
    expect(root.querySelector(".ag-queue-chip .t")!.textContent).toBe("then tag them");
    expect(root.querySelectorAll(".ag-queue-chip button").length).toBe(0);
    const real = await setup();
    await seed(real.c, chat({ bot: {} as never }), [run("r1")]);
    real.c.interruptAndSend("q1");
    expect(real.c.state.error).toBe("Queued bot messages cannot be changed while they may be dispatched.");
  });

  it("exports a chat and a run as Markdown, with what each run did when asked", async () => {
    const r = editRun();
    const conv = chat();
    expect(chatMarkdown(conv, { r1: r })).toBe("# Notes\n\n## You\n\nTidy my notes\n\n## Agent\n\nEdited.\n");
    const full = chatMarkdown({ conv, runs: { r1: r } }, { steps: true });
    expect(full).toContain("- [x] Edit a.ts `editor.write`");
    expect(full).toContain("  - `src/a.ts` +1 −0");
    expect(full).toContain("Edited.");
    expect(chatMarkdown(undefined, {})).toBe("");
    const one = runMarkdown({ ...r, todo: [{ text: "Tag each one", status: "blocked", blockedReason: "Needs the tag list" }] });
    expect(one).toContain("# Tidy my notes");
    expect(one).toContain("- Status: done");
    expect(one).toContain("## Actions\n\n- [x] Edit a.ts");
    expect(one).toContain("- [ ] Tag each one (blocked: Needs the tag list)");
    expect(one).toContain("## Reply\n\nEdited.");
    expect(exportFileName("Tidy my notes!")).toBe("tidy-my-notes.md");
    expect(exportFileName("")).toBe("chat.md");
  });

  it("the palette and shortcuts reach export, the mode cycle and branch stepping", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    const k = (key: string) => shortcutFor({ key, metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false });
    expect([k("E"), k("Y"), k("["), k("}")]).toEqual(["export", "mode", "branch-prev", "branch-next"]);
    for (const keys of ["mod+shift+e", "mod+shift+y", "mod+shift+[", "mod+shift+]"]) expect(SHORTCUTS.some((x) => x.keys === keys)).toBe(true);
    const ids = paletteCommands(c, c.state).map((x) => x.id);
    expect(ids).toContain("chat.export.copy");
    expect(ids).toContain("chat.export.file");
    c.cycleInteractionMode();
    expect(c.state.interactionMode).toBe("plan");
    c.cycleInteractionMode();
    c.cycleInteractionMode();
    expect(c.state.interactionMode).toBe("act");
  });
});

it.each(["first", "next"] as const)("retries the %s page of Agent output without losing confirmed text", async failedPage => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "first page ".padEnd(20_000, "x") + "last page";
  let offline = failedPage === "first";
  const store = {
    async get<T>() { if (offline) throw new Error("fixture storage unavailable"); return output as T; },
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:step" title="Read fixture" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Read fixture");
  const visibleText = () => sheet()?.querySelector(".out-text")?.textContent;
  if (failedPage === "next") {
    await vi.waitFor(() => expect(visibleText()).toBe(output.slice(0, 20_000)));
    offline = true;
    const next = [...sheet()!.querySelectorAll("button")].find(b => b.textContent?.includes("Load more"))!;
    await click(next);
  }
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Could not read the output."));
  expect(sheet()?.textContent).not.toContain("This output is no longer kept.");
  if (failedPage === "next") expect(visibleText()).toBe(output.slice(0, 20_000));
  offline = false;
  await click([...sheet()!.querySelectorAll("button")].find(b => b.textContent?.includes("Retry output")));
  await vi.waitFor(() => expect(visibleText()).toBe(failedPage === "first" ? output.slice(0, 20_000) : output));
  expect(store.set).not.toHaveBeenCalled();
});

it.each(["first", "next"] as const)("makes saved-output search usable after a %s-page failure", async (failedPage) => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `${"x\n".repeat(10_000)}search target in the output\n${"z\n".repeat(10_000)}`;
  let failNext = failedPage === "first";
  const read = vi.fn(async () => {
    if (failNext) { failNext = false; throw new Error("Fixture page unavailable"); }
    return output;
  });
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:search-first-page" title="Search after page failure" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Search after page failure"));
  const input = () => must(byLabel<HTMLInputElement>("Search the full output", sheet()));
  const button = (text: string) => [...sheet().querySelectorAll("button")].find(el => el.textContent?.includes(text));
  if (failedPage === "next") {
    await vi.waitFor(() => expect(button("Load more")).toBeTruthy());
    failNext = true;
    await click(button("Load more"));
  }
  await vi.waitFor(() => expect(button("Retry output")).toBeTruthy());
  await type(input(), "search target");
  if (failedPage === "first") {
    // The store can answer a grep even while the first page is still missing.
    // Do not report matches while this view cannot display/open them.
    await vi.waitFor(() => expect(sheet().textContent).toContain("Search will start when the first page loads."), { timeout: 500 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(input().value).toBe("search target");
    expect(sheet().querySelector(".out-match")).toBeNull();
    await click(button("Retry output"));
  }
  await vi.waitFor(() => expect(sheet().querySelector(".out-match")?.textContent).toContain("search target in the output"));
  expect(sheet().textContent).not.toContain("Search will start when the first page loads.");
  await click(sheet().querySelector(".out-match"));
  await vi.waitFor(() => expect(sheet().querySelector(".out-focus")?.textContent).toBe("search target in the output"));
  expect(button("Retry output")).toBeUndefined();
  expect(button("Load more")).toBeDefined();
  expect(read).toHaveBeenCalledTimes(4);
  expect(store.set).not.toHaveBeenCalled();
});

it("shares one in-flight page read between Load more and a concurrent search jump", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `${"x\n".repeat(10_000)}needle\n`;
  let holdNextRead = false;
  let heldReads = 0;
  let releasePage!: () => void;
  const pageGate = new Promise<void>(resolve => { releasePage = resolve; });
  let reads = 0;
  const store = {
    async get<T>() {
      reads++;
      if (holdNextRead) {
        holdNextRead = false;
        heldReads++;
        await pageGate;
      }
      return output as T;
    },
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:step" title="Concurrent output" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Concurrent output");
  const visibleText = () => sheet()?.querySelector(".out-text")?.textContent;
  await vi.waitFor(() => expect(visibleText()).toBe(output.slice(0, 20_000)));

  holdNextRead = true;
  await click([...sheet()!.querySelectorAll("button")].find(b => b.textContent?.includes("Load more")));
  await vi.waitFor(() => expect(heldReads).toBe(1));

  await type(byLabel<HTMLInputElement>("Search the full output", sheet()!)!, "needle");
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("needle"));
  await click(sheet()?.querySelector(".out-match"));
  await settle(30);
  const readsWhilePageWasHeld = reads;
  releasePage();
  await vi.waitFor(() => expect(visibleText()).toBe(output));

  expect(readsWhilePageWasHeld).toBe(3); // first page, held next page, and search; jump shares the held read
  expect(sheet()?.querySelector(".out-count")?.textContent).toBe(`All ${output.length.toLocaleString("en-US")} chars`);
  expect(sheet()?.querySelector(".out-focus")?.textContent).toBe("needle");
  expect(store.set).not.toHaveBeenCalled();
});

it("distinguishes a failed output search from no matches and ignores an older query failure", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "needle in the old query\nnewer target result\n";
  let rejectOldQuery!: (error: Error) => void;
  const oldQueryRead = new Promise<never>((_, reject) => { rejectOldQuery = reject; });
  let reads = 0;
  const store = {
    async get<T>() {
      reads++;
      if (reads === 2) return oldQueryRead as T;
      if (reads === 4 || reads === 5) throw new Error("fixture storage unavailable");
      return output as T;
    },
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:search" title="Search output" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Search output");
  const search = () => byLabel<HTMLInputElement>("Search the full output", sheet() as ParentNode) as HTMLInputElement;
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-text")?.textContent).toBe(output));

  await type(search(), "needle");
  await vi.waitFor(() => expect(reads).toBe(2));
  await type(search(), "target");
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("target"));
  await act(async () => { rejectOldQuery(new Error("older query failed")); await Promise.resolve(); });
  await settle(20);
  expect(sheet()?.querySelector(".out-match")?.textContent).toContain("target");
  expect(sheet()?.querySelector('.mini-banner-text[aria-live="assertive"]')?.textContent).toBeUndefined();

  await type(search(), "missing");
  await vi.waitFor(() => expect(reads).toBe(4));
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Search failed. No results are available."));
  expect(sheet()?.querySelector('.mini-banner-text[aria-live="assertive"]')?.textContent).toContain("Search failed.");
  expect(sheet()?.textContent).not.toContain("No matches");

  await type(search(), "target");
  await vi.waitFor(() => expect(reads).toBe(5));
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Search failed. No results are available."));
  expect(sheet()?.querySelector(".out-match")).toBeNull();
});

it("shows retention rather than search failure when Agent output is gone", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const read = vi.fn().mockResolvedValueOnce("old held needle").mockResolvedValueOnce(undefined)
    .mockResolvedValue("new exact needle");
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  const show = (outputRef: string) => act(() => render(<OutputViewer store={store} outputRef={outputRef} title="Retention search" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Retention search"));
  const input = () => must(byLabel<HTMLInputElement>("Search the full output", sheet()));
  await show("out:fixture:expired");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe("old held needle"));
  await type(input(), "needle");
  await vi.waitFor(() => expect(input().disabled).toBe(true));
  expect(sheet().textContent).toContain("This output is no longer kept.");
  expect(sheet().textContent).not.toContain("Search failed");
  expect(sheet().querySelector(".out-match")).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);

  await show("out:fixture:current");
  await type(input(), "needle");
  await vi.waitFor(() => expect(sheet().querySelector(".out-match")?.textContent).toContain("new exact needle"));
  expect(read).toHaveBeenCalledTimes(4);
});

it("retries the same failed output search without retyping or running anything", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "first line\nneedle in the saved result";
  let reads = 0;
  const store = {
    async get<T>() {
      if (++reads === 2) throw new Error("fixture unavailable");
      return output as T;
    },
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:retry" title="Retry search" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Retry search");
  const search = () => byLabel<HTMLInputElement>("Search the full output", sheet() as ParentNode) as HTMLInputElement;
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-text")?.textContent).toBe(output));
  await type(search(), "needle");
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Search failed."));
  const retry = byLabel<HTMLButtonElement>("Retry search", sheet()!);
  expect(retry).toBeTruthy();
  await act(() => { retry!.focus(); retry!.click(); retry!.click(); });
  expect(document.activeElement).toBe(search());
  expect(search().value).toBe("needle");
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("needle in the saved result"));
  expect(reads).toBe(3);
  expect(store.set).not.toHaveBeenCalled();
});

it("keeps the latest search when an earlier output jump finishes late", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `new target\n${"x\n".repeat(10_000)}old target\n`;
  let hold = false;
  let held = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const store = {
    async get<T>() {
      if (hold) {
        hold = false;
        held = true;
        await gate;
      }
      return output as T;
    },
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:jump" title="Late jump" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Late jump");
  const input = () => byLabel<HTMLInputElement>("Search the full output", sheet()!)!;
  try {
    await vi.waitFor(() => expect(sheet()?.querySelector(".out-text")?.textContent).toBe(output.slice(0, 20_000)));
    await type(input(), "old target");
    await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("old target"));
    hold = true;
    await click(sheet()?.querySelector(".out-match"));
    await vi.waitFor(() => expect(held).toBe(true));
    await type(input(), "new target");
    await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("new target"));
    await act(async () => { release(); await gate; });
    await settle(50);
    expect(input().value).toBe("new target");
    expect(sheet()?.querySelector(".out-match")?.textContent).toContain("new target");
    expect(sheet()?.querySelector(".out-focus")).toBeNull();
    await click(sheet()?.querySelector(".out-match"));
    await vi.waitFor(() => expect(sheet()?.querySelector(".out-focus")?.textContent).toBe("new target"));
    expect(store.set).not.toHaveBeenCalled();
  } finally {
    release();
  }
});

it("does not start a retained Load more action after closing full output", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `${"first output ".padEnd(20_000, "a")}next page`;
  const read = vi.fn(async () => output);
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  const show = (outputRef: string) => act(() => render(<OutputViewer store={store} outputRef={outputRef} title="Manual output" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Manual output"));
  const more = () => must([...sheet().querySelectorAll("button")].find(b => b.textContent?.includes("Load more")));
  await show("out:fixture:closed");
  await vi.waitFor(() => expect(more()).toBeTruthy());
  const retained = more();
  await act(() => { must(btn("Close", sheet())).click(); retained.click(); });
  await settle(10);
  expect(read).toHaveBeenCalledTimes(1);

  await show("out:fixture:reopened");
  await vi.waitFor(() => expect(more()).toBeTruthy());
  await click(more());
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output));
  expect(read).toHaveBeenCalledTimes(3);
  expect(store.set).not.toHaveBeenCalled();
});

it("stops reading pages for a search jump when full output closes", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `${"x\n".repeat(10_000)}target on the next page\n`;
  let release!: (value: string) => void;
  const pending = new Promise<string>(resolve => { release = resolve; });
  const read = vi.fn(async (): Promise<string> => { throw new Error("unexpected extra read"); })
    .mockResolvedValueOnce(output).mockResolvedValueOnce(output).mockReturnValueOnce(pending);
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  const show = (ref: string) => act(() => render(<OutputViewer store={store} outputRef={ref} title="Pending jump" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Pending jump"), "the full output sheet");
  try {
    await show("out:fixture:old");
    await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output.slice(0, 20_000)));
    await type(must(byLabel<HTMLInputElement>("Search the full output", sheet()), "the output search field"), "target");
    await vi.waitFor(() => expect(sheet().querySelector(".out-match")?.textContent).toContain("target on the next page"));
    await click(sheet().querySelector(".out-match"));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    await click(btn("Close", sheet()));
    release(output);
    await settle(10);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sheet().querySelector(".out-focus")).toBeNull();

    read.mockResolvedValueOnce("new output");
    await show("out:fixture:new");
    await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe("new output"));
    expect(read).toHaveBeenCalledTimes(4);
  } finally { release(output); }
});

it("keeps the latest match selected when an older jump finishes late", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `target nearby\n${"x\n".repeat(10_000)}target far away\n`;
  let release!: (value: string) => void;
  const pending = new Promise<string>(resolve => { release = resolve; });
  const read = vi.fn(async () => output).mockResolvedValueOnce(output).mockResolvedValueOnce(output).mockReturnValueOnce(pending);
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:matches" title="Two matches" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Two matches"), "the full output sheet");
  const matches = () => [...sheet().querySelectorAll(".out-match")];
  const focus = () => sheet().querySelector(".out-focus")?.textContent;
  try {
    await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output.slice(0, 20_000)));
    await type(must(byLabel<HTMLInputElement>("Search the full output", sheet()), "the output search field"), "target");
    await vi.waitFor(() => expect(matches()).toHaveLength(2));
    await click(matches()[1]);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    await click(matches()[0]);
    await vi.waitFor(() => expect(focus()).toBe("target nearby"));
    release(output);
    await settle(10);
    expect(focus()).toBe("target nearby");
    expect(read).toHaveBeenCalledTimes(3);
  } finally { release(output); }
});

it("exposes each saved-output search result as a button inside the named list", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "unrelated\nready at the first stop\nspacer\nready at the second stop\n";
  const ref = "out:fixture:search-result-roles";
  const read = vi.fn(async (_key: string) => output);
  const store = { get: <T,>(key: string) => read(key) as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef={ref} title="Search result controls" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Search result controls"), "the full output sheet");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output));
  const search = must(byLabel<HTMLInputElement>("Search the full output", sheet()), "the output search field");
  await type(search, "ready");
  await vi.waitFor(() => expect(sheet().querySelectorAll(".out-match")).toHaveLength(2));
  const list = must(sheet().querySelector('[role="list"][aria-label="Lines matching ready"]'), "the named list of lines");
  const buttons = [...list.children].map(item => {
    expect(item.getAttribute("role")).toBe("listitem");
    const button = must(item.querySelector<HTMLButtonElement>("button.out-match"), "the result button");
    expect(button.hasAttribute("role")).toBe(false);
    return button;
  });
  expect(buttons.map(b => [b.title, b.querySelector(".t")?.textContent])).toEqual([
    ["Show line 2 in the output", "ready at the first stop"],
    ["Show line 4 in the output", "ready at the second stop"],
  ]);
  expect(buttons[0]?.getAttribute("aria-current")).toBe("true");
  await act(() => { search.focus(); search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const next = must(buttons[1], "the second result");
  expect(next.getAttribute("aria-current")).toBe("true");
  next.focus();
  await click(next);
  const visibleLine = must(sheet().querySelector(".out-focus"), "the selected saved line");
  expect(visibleLine.textContent).toBe("ready at the second stop");
  expect(document.activeElement).toBe(visibleLine);
  expect(read.mock.calls).toEqual([[ref], [ref]]);
  expect(store.set).not.toHaveBeenCalled();
});


it.each(["keep", "move"] as const)("keeps the intended DOM focus after an Agent output jump (%s)", async (focus) => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const line = "Reviewed line: the sample passed.";
  const output = `${"x\n".repeat(10_000)}${line}\n`;
  const ref = "out:fixture:focus-jump";
  let release!: (value: string) => void;
  const pending = new Promise<string>(resolve => { release = resolve; });
  const read = vi.fn(async (_key: string) => output).mockResolvedValueOnce(output).mockResolvedValueOnce(output).mockReturnValueOnce(pending);
  const store = { get: <T,>(key: string) => read(key) as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef={ref} title="Jump focus" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Jump focus"), "the output sheet");
  const search = () => must(byLabel<HTMLInputElement>("Search the full output", sheet()), "the output search field");
  try {
    await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output.slice(0, 20_000)));
    await type(search(), line);
    await vi.waitFor(() => expect(sheet().querySelector(".out-match")?.textContent).toContain(line));
    const result = must(sheet().querySelector<HTMLButtonElement>(".out-match"), "the output match");
    result.focus();
    await click(result);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    expect(document.activeElement).toBe(result);
    if (focus === "move") search().focus();

    await act(() => { release(output); });
    await vi.waitFor(() => expect(sheet().querySelector(".out-focus")?.textContent).toBe(line));
    expect(result.isConnected).toBe(false);
    const selected = must(sheet().querySelector<HTMLElement>(".out-focus"), "the highlighted line");
    if (focus === "keep") {
      expect(document.activeElement).toBe(selected);
      expect(selected.tabIndex).toBe(-1);
    } else {
      expect(document.activeElement).toBe(search());
    }
    expect(read.mock.calls).toEqual([[ref], [ref], [ref]]);
    expect(store.set).not.toHaveBeenCalled();
  } finally { release(output); }
});

it.each(["keep", "move"] as const)("keeps saved-output matches and offers an exact retry with focus %s", async (focus) => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = `${"x\n".repeat(10_000)}target on the next page\n`;
  let failNext = false;
  let nextRead: Promise<string> | undefined;
  let finish: (value: string) => void = () => {};
  const read = vi.fn(async () => {
    if (failNext) { failNext = false; throw new Error("fixture storage temporarily unavailable"); }
    return nextRead ?? output;
  });
  const store = {
    get: <T,>() => read() as Promise<T>,
    set: vi.fn(async () => {}),
  };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:retry-jump" title="Retry jump" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Retry jump");
  const input = () => byLabel<HTMLInputElement>("Search the full output", sheet()!)!;
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-text")?.textContent).toBe(output.slice(0, 20_000)));
  await type(input(), "target");
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-match")?.textContent).toContain("target on the next page"));
  failNext = true;
  await click(sheet()?.querySelector(".out-match"));
  await vi.waitFor(() => expect(sheet()?.textContent ?? "").toContain("Could not load line 10,001"));
  expect(input().value).toBe("target");
  expect(sheet()?.querySelector(".out-match")?.textContent).toContain("target on the next page");
  expect(sheet()?.querySelector(".out-focus")).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
  const retry = must(byLabel<HTMLButtonElement>("Retry jump to line 10,001", sheet()!), "the Retry jump button");
  retry.focus();
  failNext = true;
  await click(retry);
  await vi.waitFor(() => expect(retry.getAttribute("aria-busy")).not.toBe("true"));
  expect(byLabel("Retry jump to line 10,001", sheet()!)).toBe(retry);
  expect(document.activeElement).toBe(retry);
  expect(read).toHaveBeenCalledTimes(4);

  nextRead = new Promise(resolve => { finish = resolve; });
  try {
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(5));
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
    if (focus === "move") input().focus();
  } finally { await act(() => finish(output)); }
  await vi.waitFor(() => expect(sheet()?.querySelector(".out-focus")?.textContent).toBe("target on the next page"));
  expect(sheet()?.textContent).not.toContain("Could not load line 10,001");
  expect(document.activeElement).toBe(focus === "keep" ? sheet()?.querySelector(".out-focus") : input());
  expect(read).toHaveBeenCalledTimes(5);
  expect(store.set).not.toHaveBeenCalled();
});

it("cannot copy the old page after Agent discovers that its saved output is gone", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const fixture = `${"old first page ".padEnd(20_000, "a")}old tail`;
  const clipboard = vi.fn(async (_text: string) => {});
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  cleanups.push(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const read = vi.fn().mockResolvedValueOnce(fixture).mockResolvedValueOnce(undefined).mockResolvedValueOnce("new output");
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  const show = (outputRef: string) => act(() => render(<OutputViewer store={store} outputRef={outputRef} title="Pruned output" onClose={() => {}} />, root));
  const sheet = () => must(byLabel("Full output of Pruned output"));
  const copy = (label: string) => byLabel<HTMLButtonElement>(label, sheet());
  await show("out:fixture:pruned");
  await vi.waitFor(() => expect(copy("Copy what is loaded")?.disabled).toBe(false));
  const retained = must(copy("Copy what is loaded"));
  await click([...sheet().querySelectorAll("button")].find(b => b.textContent?.includes("Load more")));
  await vi.waitFor(() => expect(sheet().textContent).toContain("This output is no longer kept."));
  await click(retained);
  await settle(10);
  expect(clipboard).not.toHaveBeenCalled();
  expect(copy("Copy output")?.disabled).toBe(true);

  await show("out:fixture:kept");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe("new output"));
  await click(copy("Copy output"));
  expect(clipboard).toHaveBeenCalledExactlyOnceWith("new output");
});

it("never copies blank output while loading or unavailable and copies only the confirmed page", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const fixture = "confirmed first page ".padEnd(20_000, "a") + "not yet loaded";
  const clipboard = vi.fn(async (_text: string) => {});
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  cleanups.push(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  let refuseFirst!: (error: Error) => void;
  const first = new Promise<string>((_, reject) => { refuseFirst = reject; });
  const read = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(fixture);
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:copy" title="Copy output fixture" onClose={() => {}} />, root));
  const sheet = () => byLabel("Full output of Copy output fixture");
  const copy = (label: string) => byLabel<HTMLButtonElement>(label, sheet()!);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await click(copy("Copy output"));
  expect(clipboard).not.toHaveBeenCalled();
  expect(copy("Copy output")?.disabled).toBe(true);
  await act(() => { refuseFirst(new Error("fixture store paused")); });
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Could not read the output."));
  await click(copy("Copy output"));
  expect(clipboard).not.toHaveBeenCalled();
  await click([...sheet()!.querySelectorAll("button")].find(b => b.textContent?.includes("Retry output")));
  await vi.waitFor(() => expect(copy("Copy what is loaded")?.disabled).toBe(false));
  await click(copy("Copy what is loaded"));
  expect(clipboard).toHaveBeenCalledExactlyOnceWith(fixture.slice(0, 20_000));
  expect(copy("Copied")).toBeTruthy();
  expect(store.set).not.toHaveBeenCalled();
});

it("never mixes two Agent outputs when the selected step changes during a page read", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const oldText = `${"old output ".padEnd(20_000, "x")}old tail`;
  let late!: (value: string) => void;
  const pending = new Promise<string>(resolve => { late = resolve; });
  let readsOld = 0;
  const read = vi.fn((key: string) => key === "out:fixture:old" ? (++readsOld > 1 ? pending : Promise.resolve(oldText)) : Promise.resolve("new output"));
  const store = { get: <T,>(key: string) => read(key) as Promise<T>, set: vi.fn(async () => {}) };
  const show = (ref: string, title: string) => act(() => render(<OutputViewer store={store} outputRef={ref} title={title} onClose={() => {}} />, root));
  const visible = (title: string) => byLabel(`Full output of ${title}`)?.querySelector(".out-text")?.textContent;
  try {
    await show("out:fixture:old", "Old");
    await vi.waitFor(() => expect(visible("Old")).toBe(oldText.slice(0, 20_000)));
    await click([...(byLabel("Full output of Old")?.querySelectorAll("button") ?? [])].find(b => b.textContent?.includes("Load more")));
    await vi.waitFor(() => expect(readsOld).toBe(2));
    await show("out:fixture:new", "New");
    await vi.waitFor(() => expect(visible("New")).toBe("new output"));
    await act(() => { late(oldText); });
    expect(visible("New")).toBe("new output");
    expect(store.set).not.toHaveBeenCalled();
  } finally { late(oldText); }
});

it("counts each rapid Agent output match navigation and leaves composition keys alone", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const log = "match A\nmatch B\nmatch C\nmatch D";
  const store = { get: async <T,>() => log as T, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:keys" title="Match navigation" onClose={() => {}} />, root));
  const sheet = () => need(byLabel("Full output of Match navigation"), "the Match navigation sheet");
  const search = () => need(byLabel<HTMLInputElement>("Search the full output", sheet()), "the search field");
  const current = () => sheet()?.querySelector('.out-match[aria-current="true"] .t')?.textContent;
  const key = (init: KeyboardEventInit = {}) => search().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }));
  await type(search(), "match");
  await vi.waitFor(() => expect(current()).toBe("match A"));
  await act(() => { key({ isComposing: true }); key({ keyCode: 229 }); });
  expect(current()).toBe("match A");
  await act(() => {
    key();
    need(byLabel<HTMLButtonElement>("Next match", sheet()), "Next match").click();
    key();
  });
  expect(current()).toBe("match D");
  await act(() => { key({ shiftKey: true }); key({ shiftKey: true }); });
  expect(current()).toBe("match B");
  expect(store.set).not.toHaveBeenCalled();
});

it("searches saved Agent output only after text composition finishes", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "partial input fixture\nfinished search hit";
  const read = vi.fn();
  const store = { get: async <T,>() => { read(); return output as T; }, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:compose" title="Composing output search" onClose={() => {}} />, root));
  const sheet = () => need(byLabel("Full output of Composing output search"), "the output sheet");
  const search = () => need(byLabel<HTMLInputElement>("Search the full output", sheet()), "the search field");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output));
  await act(() => { search().dispatchEvent(new Event("compositionstart", { bubbles: true })); });
  await type(search(), "partial");
  await act(() => { search().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle(230);
  expect(read).toHaveBeenCalledTimes(1);
  expect(sheet().querySelector(".out-match")).toBeNull();

  await act(() => {
    search().value = "finished";
    search().dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await vi.waitFor(() => expect(sheet().querySelector(".out-match .t")?.textContent).toBe("finished search hit"));
  expect(read).toHaveBeenCalledTimes(2);
  expect(store.set).not.toHaveBeenCalled();
});

it.each(["σ", "ς"] as const)("matches and highlights each form of Greek sigma in Agent output for a literal %s search", async (sigma) => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const lines = ["İ uppercase ΑΣ [fixture]", "Mid-word Ασ [fixture]", "Final ας [fixture]", "An unrelated line ["];
  const output = lines.join("\n");
  const read = vi.fn(async () => output);
  const store = { get: <T,>() => read() as Promise<T>, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:sigma" title="Greek output" onClose={() => {}} />, root));
  const sheet = () => need(byLabel("Full output of Greek output"), "the output sheet");
  const search = () => need(byLabel<HTMLInputElement>("Search the full output", sheet()), "the search field");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output));

  await type(search(), `${sigma} [`);
  await vi.waitFor(() => expect(sheet().querySelector(".out-matches")).not.toBeNull());
  const hits = [...sheet().querySelectorAll(".out-match")];
  expect(hits.map(row => row.querySelector(".t")?.textContent)).toEqual(lines.slice(0, 3));
  expect(hits.map(row => row.querySelector("mark")?.textContent)).toEqual(["Σ [", "σ [", "ς ["]);
  await click(hits[0]);
  expect(sheet().querySelector(".out-focus")?.textContent).toBe(lines[0]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(store.set).not.toHaveBeenCalled();
});

it("ignores an old saved-output match after the search text changes before repaint", async () => {
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const output = "old target line\nnew target line";
  const store = { get: async <T,>() => output as T, set: vi.fn(async () => {}) };
  await act(() => render(<OutputViewer store={store} outputRef="out:fixture:stale-click" title="Current output search" onClose={() => {}} />, root));
  const sheet = () => need(byLabel("Full output of Current output search"), "the output sheet");
  const search = () => need(byLabel<HTMLInputElement>("Search the full output", sheet()), "the search field");
  await vi.waitFor(() => expect(sheet().querySelector(".out-text")?.textContent).toBe(output));
  await type(search(), "old target");
  await vi.waitFor(() => expect(sheet().querySelector(".out-match .t")?.textContent).toBe("old target line"));
  const old = need(sheet().querySelector<HTMLElement>(".out-match"), "old match");
  await act(() => {
    search().value = "new target";
    search().dispatchEvent(new Event("input", { bubbles: true }));
    old.click();
  });
  expect(search().value).toBe("new target");
  expect(sheet().querySelector(".out-focus")).toBeNull();
  await vi.waitFor(() => expect(sheet().querySelector(".out-match .t")?.textContent).toBe("new target line"));
  await act(() => { need(sheet().querySelector<HTMLElement>(".out-match"), "new match").click(); });
  expect(sheet().querySelector(".out-focus")?.textContent).toBe("new target line");
  expect(store.set).not.toHaveBeenCalled();
});

it("keeps the selected Agent comparison and says so when its fork disappears, until a remaining branch is chosen", async () => {
  const { BranchCompare } = await import("../src/ui/BranchCompare");
  const { c } = await setup();
  const conv = chat();
  const former = { key: "chat:former", label: "Former fork", detail: "Former detail" };
  const remaining = { key: "branch:remaining", label: "Remaining branch", detail: "A branch of this chat" };
  const response = (choice: typeof former, message: string) => {
    const right = [user(choice.key, message)];
    return { key: choice.key, left: { label: "Open chat", items: [] }, right: { label: choice.label, items: right }, split: { shared: 0, left: [], right }, runs: {} };
  };
  const initial = response(former, "Content from the former fork");
  let finish!: (value: typeof initial) => void;
  const held = new Promise<typeof initial>(resolve => { finish = resolve; });
  const compare = vi.spyOn(c, "loadBranchCompare").mockImplementation(name =>
    name === former.key ? held : Promise.resolve(response(remaining, "Content from the remaining branch")));
  const showChoices = (choices: (typeof former)[]) => act(() =>
    render(<BranchCompare c={c} conv={conv} choices={choices} initial={former.key} onBack={() => {}} />, root));
  await showChoices([former, remaining]);
  expect(compare).toHaveBeenCalledExactlyOnceWith(former.key);
  await showChoices([remaining]);
  // The exact selected key is kept: no silent fall back to the remaining branch.
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("The selected direction or fork is no longer available to compare.");
  await act(async () => { finish(initial); await held; });
  expect(root.textContent).not.toContain("Content from the former fork");
  expect(root.textContent).not.toContain("Content from the remaining branch");
  expect(compare.mock.calls).toEqual([[former.key]]);
  const select = root.querySelector<HTMLSelectElement>('select[aria-label="Compare with"]');
  if (!select) throw new Error("No way to choose the remaining branch");
  await act(() => { select.value = remaining.key; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(root.textContent).toContain("Content from the remaining branch"));
  expect(compare.mock.calls).toEqual([[former.key], [remaining.key]]);
});
