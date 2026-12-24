// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the files inside the look at a set-aside branch. Round sixty-eight laid a branch
// a rewind set aside out by turn and step and named the files each step changed; See its files now reads, on a press and
// from the kept copies only, each file as it was right after that step, against how the branch went on to leave it and
// against the thread on screen (how its runs left the file, else how it was where the branches split). Nothing is
// written, switched or invoked.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_BRANCH_ID, branchFromItem } from "../src/core/branch";
import { PEEK_FILE_WORDS, PEEK_FILES_SHOWN, peekStepFiles } from "../src/core/replay-peek-files";
import type { Conversation, ConvItem, FileSnapshot, ModelMessage, Run, RunCheckpoint, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const invoked: string[] = [];
  const invoke = async (action: string) => { invoked.push(action); return { status: "ok", output: {} }; };
  const mini = {
    context: { workspace: "test" }, settings,
    on() { return () => undefined; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; action: string }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, invoked };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const write = (id: string, path: string, title: string) => tool(id, "editor.write.v1", { title, risk: "write_local", input: { path } });
const runs = (): Run[] => [
  run("r1", [tool("rd0", "editor.read.v1", { title: "Read the brief", risk: "read" })]),
  run("r2", [tool("m0", "model.x", { kind: "model", title: "Thinking" }), write("w1", "src/a.ts", "Edit a.ts")]),
  run("r3", [write("w2", "src/a.ts", "Edit a.ts again"), tool("s1", "mail.send.v1", { title: "Send the summary", risk: "send_publish" })]),
  run("r5", [write("w5", "src/a.ts", "Start a.ts over")]),
];
const snap = (path: string, before: string, after: string, at: number): FileSnapshot =>
  ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: before, afterContent: after, at });
const cp = (runId: string, files: FileSnapshot[]): RunCheckpoint => ({ id: `cp_${runId}`, runId, label: runId, itemCount: 0, historyLength: 0, createdAt: 1, files });
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  { role: "user", content: "Mail it" }, { role: "assistant", content: [{ type: "text", text: "Sent." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Mail it"), runItem("i3", "r3")],
  history: [...history], lastRunId: "r3", lastStatus: "done",
  checkpoints: [cp("r2", [snap("src/a.ts", "a\n", "b\n", 1200)]), cp("r3", [snap("src/a.ts", "b\n", "c\n", 1300)])], ...o,
});
/** After Rewind to here on "Rewrite it": the thread on screen keeps turn 1, "Main" keeps all three. */
const rewound = (o: Partial<Conversation> = {}): Conversation => {
  const c = chat(o);
  expect(branchFromItem(c, "m2", { label: "Rewound" }).ok).toBe(true);
  return c;
};
/** The same, and then a new turn on the thread on screen that changed a.ts its own way. */
const rewoundThenEdited = (): Conversation => {
  const c = rewound();
  c.items.push(user("m4", "Start it over"), runItem("i4", "r5"));
  c.checkpoints = [...(c.checkpoints ?? []), cp("r5", [snap("src/a.ts", "a\n", "z\n", 1500)])];
  return c;
};
const rewoundThenUnreadable = (): Conversation => {
  const c = rewoundThenEdited();
  c.checkpoints = c.checkpoints?.map((record) => record.runId === "r5" ? {
    ...record, files: record.files.map((file) => ({ ...file, afterContent: undefined, afterRef: "snap:screen-copy" })),
  } : record);
  return c;
};
const byId = (): Record<string, Run> => Object.fromEntries(runs().map((r) => [r.id, r]));
/** A store that can only be read: every write would throw. */
const readOnlyStore = (data: Record<string, unknown> = {}) => ({ get: async <T,>(k: string) => data[k] as T | undefined });

describe("Replay's look: a set-aside step's files, the pure half", () => {
  it("reads the file as it was right after the step, against the branch's end and the split", async () => {
    const conv = rewound();
    const r = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()), "files");
    expect([r.title, r.turn, r.hidden]).toEqual(["Edit a.ts", 2, 0]);
    expect(r.files).toHaveLength(1);
    const f = must(r.files[0], "a.ts");
    expect(f.label).toBe("src/a.ts");
    expect(f.after).toBe("b\n");
    // Turn 3 of the set-aside branch changed it again.
    expect(f.laterInBranch).toBe(1);
    expect(f.branchSummary).toBe("Changed again later in this branch: 1 line added, 1 line removed");
    expect(must(f.branchDiff, "branch diff").unified).toContain("+c");
    // The thread on screen never changed it after the split: compared with how it was there.
    expect(f.against).toBe("split");
    expect(f.screenSummary).toBe("Differs from the thread on screen: 1 line added, 1 line removed");
    const d = must(f.screenDiff, "screen diff");
    expect(d.unified).toContain("-a");
    expect(d.unified).toContain("+b");
    // Looking changed nothing about the chat.
    expect(conv.items.map((i) => i.id)).toEqual(["m1", "i1"]);
  });

  it("compares with how the thread on screen's own runs left the file when they changed it after the split", async () => {
    const conv = rewoundThenEdited();
    const last = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r3:w2", byId(), byId()), "files");
    const f = must(last.files[0], "a.ts");
    expect(f.after).toBe("c\n");
    expect(f.laterInBranch).toBe(0);
    expect(f.branchSummary).toBe("Not changed again in this branch");
    expect(f.branchDiff).toBeUndefined();
    expect(f.against).toBe("thread");
    expect(must(f.screenDiff, "screen diff").unified).toContain("-z");
    expect(f.screenSummary).toBe("Differs from the thread on screen: 1 line added, 1 line removed");
  });

  it.each(["missing", "refused"])("does not substitute the split for a %s on-screen copy", async (outcome) => {
    const conv = rewoundThenUnreadable();
    conv.checkpoints = conv.checkpoints?.map((record) => record.runId === "r2" ? {
      ...record, files: record.files.map((file) => ({ ...file, beforeContent: undefined, contentRef: "snap:split-copy" })),
    } : record);
    const read = vi.fn(async (ref: string) => {
      // The old split text happens to match the set-aside step. It says nothing about the on-screen branch.
      if (ref === "snap:split-copy") return "b\n";
      if (outcome === "refused") throw new Error("Could not read the fixture's saved copy");
      return undefined;
    });
    const store = { get: async <T,>(ref: string) => (await read(ref)) as T | undefined };
    const result = must(await peekStepFiles(store, conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId(), { cache: new Map() }));
    const file = must(result.files[0]);
    expect(file).toMatchObject({
      against: "thread", onScreenExists: true, after: "b\n",
      screenSummary: "The saved text from the thread on screen is unavailable.",
    });
    expect(file.screenDiff).toBeUndefined();
    expect(must(file.branchDiff).unified).toContain("+c");
    expect(read.mock.calls).toEqual([["snap:screen-copy"]]);
  });

  it("says the same when nothing differs, and reads full copies out of the store", async () => {
    // Turn 1 of the thread on screen kept a copy of a.ts that matches what the set-aside step left.
    const conv = rewound({ checkpoints: [cp("r1", [{ ...snap("src/a.ts", "", "", 1100), afterRef: "snap:full", afterContent: undefined }]), cp("r2", [snap("src/a.ts", "a\n", "b\n", 1200)])] });
    const r = must(await peekStepFiles(readOnlyStore({ "snap:full": "b\n" }), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()), "files");
    const f = must(r.files[0], "a.ts");
    expect(f.against).toBe("thread");
    expect(f.screenSummary).toBe("The same as on the thread on screen");
    expect(f.screenDiff).toBeUndefined();
  });

  it("names a missing copy, and gives nothing for a step with no files, the branch on screen or a step it does not hold", async () => {
    const conv = rewound({ checkpoints: [{ ...cp("r2", [{ ...snap("src/a.ts", "a\n", "b\n", 1200), beforeContent: undefined, contentRef: "snap:gone" }]) }] });
    const f = must((await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()))?.files[0], "a.ts");
    expect(f.against).toBe("none");
    expect(f.screenSummary).toBe("No copy on the thread on screen was kept to compare with");
    expect(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r3:s1", byId(), byId())).toBeUndefined();
    expect(await peekStepFiles(readOnlyStore(), conv, must(conv.activeBranchId, "active"), "r2:w1", byId(), byId())).toBeUndefined();
    expect(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r9:x", byId(), byId())).toBeUndefined();
  });

  it(`reads at most ${PEEK_FILES_SHOWN} files of a step and counts the rest, and never writes an em dash`, async () => {
    const many = Array.from({ length: PEEK_FILES_SHOWN + 2 }, (_, i) => snap(`src/f${i}.ts`, "x\n", `y${i}\n`, 1200 + i));
    // One step that wrote every file: its snapshots all fall to it, the one write with no path.
    const one = run("r2", [tool("all", "editor.write.v1", { title: "Edit many", risk: "write_local" })]);
    const conv = rewound({ checkpoints: [cp("r2", many)] });
    const r = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:all", { ...byId(), r2: one }, byId()), "files");
    expect(r.files).toHaveLength(PEEK_FILES_SHOWN);
    expect(r.hidden).toBe(2);
    for (const w of [...Object.values(PEEK_FILE_WORDS), ...r.files.flatMap((f) => [f.branchSummary, f.screenSummary])]) expect(w).not.toMatch(/[—–]/);
  });
});

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = rewound()) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<Chat c={c} />, root));
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const peekEl = () => root.querySelector(".ag-replay-peek");
const button = (label: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
const press = async (el: Element | undefined | null) => { await act(async () => { must(el as HTMLElement | null, "button").click(); }); await settle(); };

describe("Replay's look: a set-aside step's files, in the Agent", () => {
  it("See its files reads on the press, shows the file and both comparisons, and changes nothing", async () => {
    const { c, invoked } = await setup();
    const active = c.state.conv?.activeBranchId;
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    await settle();
    tall.mockRestore();
    const look = must(peekEl(), "look");
    // Longer than its box, the list of turns takes the keyboard so that it can be scrolled.
    expect(look.querySelector<HTMLElement>('[aria-label="Turns set aside"]')?.tabIndex).toBe(0);
    // Only steps that changed kept files offer it: two edits, not the send.
    expect([...look.querySelectorAll("button")].filter((b) => b.textContent === "See its files")).toHaveLength(2);
    expect(look.querySelector(".ag-replay-peek-filebox")).toBeNull();
    const step = must([...look.querySelectorAll("li.ag-replay-peek-step")].find((li) => (li.textContent ?? "").startsWith("Edit a.ts") && !(li.textContent ?? "").includes("again")), "step");
    await press(button("See its files", step));
    await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
    const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
    expect(must(button("Hide its files", step), "toggle").getAttribute("aria-expanded")).toBe("true");
    expect(box.textContent).toContain(PEEK_FILE_WORDS.readOnly);
    expect(box.textContent).toContain("src/a.ts");
    expect(box.textContent).toContain("Differs from the thread on screen: 1 line added, 1 line removed");
    expect(box.textContent).toContain("Changed again later in this branch");
    expect(box.textContent).toContain(PEEK_FILE_WORDS.split);
    await press(button("Show the file as it was", box));
    const text = must(box.querySelector<HTMLTextAreaElement>("textarea.ag-replay-peek-filetext"), "text");
    expect([text.value, text.readOnly]).toEqual(["b\n", true]);
    await press(button("Show the difference from the thread on screen", box));
    expect(box.querySelector(".ag-replay-peek-filetext")).toBeNull();
    expect(must(box.querySelector('fieldset[aria-label^="src/a.ts: from the thread on screen"]'), "diff").textContent).toContain("b");
    await press(button("Show what this branch changed later", box));
    expect(box.querySelector('[aria-label^="src/a.ts: from right after this step"]')).not.toBeNull();
    await press(button("Hide its files", step));
    expect(look.querySelector(".ag-replay-peek-filebox")).toBeNull();
    // Nothing was written, switched or run.
    expect(invoked).toEqual([]);
    expect(c.state.conv?.activeBranchId).toBe(active);
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1"]);
    expect(c.state.conv?.checkpoints?.map((x) => x.id)).toEqual(["cp_r2", "cp_r3"]);
  });

  it("distinguishes an unconfirmed step from a confirmed empty saved file list", async () => {
    const { c, mini, invoked } = await setup();
    const original = JSON.stringify(c.state.conv);
    const write = vi.spyOn(mini.kv, "set");
    const load = c.replayPeekFiles.bind(c);
    let finish!: () => void;
    const read = vi.spyOn(c, "replayPeekFiles")
      .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(undefined); }))
      .mockImplementationOnce(async (...args) => ({ ...must(await load(...args)), files: [], hidden: 0 }));
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    const look = must(peekEl(), "look");
    const step = must([...look.querySelectorAll("li.ag-replay-peek-step")].find(row => row.textContent?.startsWith("Edit a.ts")), "step");
    const box = () => must(step.querySelector(".ag-replay-peek-filebox"), "files");
    await press(button("See its files", step));
    expect(box().textContent).toContain("Reading the kept copies");
    await act(async () => { finish(); });
    expect(box().textContent).toContain("Mini could not confirm saved files for this step.");
    expect(box().textContent).not.toContain(PEEK_FILE_WORDS.none);
    expect(box().querySelector(".ag-replay-peek-filelist")).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);

    await press(button("Hide its files", step));
    await press(button("See its files", step));
    await settleUntil(() => box().textContent?.includes(PEEK_FILE_WORDS.none) ?? false);
    expect(box().textContent).toContain(PEEK_FILE_WORDS.none);
    expect(box().textContent).not.toContain("Mini could not confirm");
    await press(button("Hide its files", step));
    await press(button("See its files", step));
    await settleUntil(() => !!box().querySelector(".ag-replay-peek-filelist"));
    expect(box().textContent).toContain("src/a.ts");
    expect(read.mock.calls.map(([id]) => id)).toEqual(Array(3).fill(read.mock.calls[0]?.[0]));
    expect(write).not.toHaveBeenCalled();
    expect(invoked).toEqual([]);
    expect(JSON.stringify(c.state.conv)).toBe(original);
  });

  it("shows unavailable on-screen text without substituting a split diff in See its files", async () => {
    const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    const look = must(peekEl(), "look");
    const original = JSON.stringify(c.state.conv);
    const read = vi.spyOn(mini.kv, "get");
    const write = vi.spyOn(mini.kv, "set");
    const cap = vi.spyOn(mini, "cap");

    await press(button("See its files", look));
    await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
    const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
    expect(box.textContent).toContain("The saved text from the thread on screen is unavailable.");
    expect(box.textContent).not.toContain(PEEK_FILE_WORDS.split);
    expect(button("Show the difference from the thread on screen", box)).toBeUndefined();
    expect(button("Retry kept copies", box)).toBeUndefined();
    await press(button("Show the file as it was", box));
    const text = must(box.querySelector<HTMLTextAreaElement>("textarea"));
    expect([text.value, text.readOnly]).toEqual(["b\n", true]);
    await press(button("Show what this branch changed later", box));
    expect(box.querySelector('[aria-label^="src/a.ts: from right after this step"]')?.textContent).toContain("c");

    expect(read.mock.calls.filter(([key]) => key === "snap:screen-copy")).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    expect(cap.mock.calls.filter(([namespace, op]) => namespace === "actions.invoke" || op === "compareExchange")).toEqual([]);
    expect(invoked).toEqual([]);
    expect(JSON.stringify(c.state.conv)).toBe(original);
  });

  it("retries an unavailable kept file without closing the selected Replay step", async () => {
    const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    const look = must(peekEl(), "look");
    const original = JSON.stringify(c.state.conv);
    const get = mini.kv.get.bind(mini.kv);
    let finish!: (text: string) => void;
    const held = new Promise<string>(resolve => { finish = resolve; });
    let attempts = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      if (key !== "snap:screen-copy") return get(key);
      if (++attempts === 1) throw new Error("first exact copy read unavailable");
      return held;
    });
    const write = vi.spyOn(mini.kv, "set");
    const reads = () => read.mock.calls.filter(([key]) => key === "snap:screen-copy");
    try {
      await press(button("See its files", look));
      await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
      expect(look.textContent).toContain("The saved text from the thread on screen is unavailable.");
      const box = must(look.querySelector<HTMLElement>(".ag-replay-peek-filebox"), "files");
      const retry = button("Retry kept copies", box);
      expect(retry).toBeDefined();
      await act(() => { retry?.focus(); retry?.click(); retry?.click(); });
      expect(box.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(box);
      await settleUntil(() => reads().length === 2);
      expect(reads()).toHaveLength(2);
      await act(async () => { finish("recovered on-screen text\n"); await held; });
      await settleUntil(() => !!button("Show the difference from the thread on screen", look));
      expect(box.getAttribute("aria-busy")).toBe("false");
      expect(look.querySelector(".ag-replay-peek-filebox")).toBe(box);
      expect(button("Retry kept copies", box)).toBeUndefined();
      expect(reads()).toHaveLength(2);
      expect(c.state.replayPeek).toBeDefined();
      expect(JSON.stringify(c.state.conv)).toBe(original);
      expect(write).not.toHaveBeenCalled();
      expect(invoked).toEqual([]);
    } finally { finish("fixture finished"); }
  });

  it("rereads only a failed saved copy when the same step is reopened", async () => {
    const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    const look = must(peekEl(), "look");
    const original = JSON.stringify(c.state.conv);
    const get = mini.kv.get.bind(mini.kv);
    let failed = false;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      if (key !== "snap:screen-copy") return get(key);
      if (!failed) { failed = true; throw new Error("temporary fixture read failure"); }
      return "recovered on-screen text\n";
    });
    const write = vi.spyOn(mini.kv, "set");
    const targetReads = () => read.mock.calls.filter(([key]) => key === "snap:screen-copy");
    await press(button("See its files", look));
    await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
    expect(look.textContent).toContain("The saved text from the thread on screen is unavailable.");
    expect(targetReads()).toHaveLength(1);

    await press(button("Hide its files", look));
    await press(button("See its files", look));
    await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
    expect(targetReads()).toHaveLength(2);
    expect(look.textContent).not.toContain("The saved text from the thread on screen is unavailable.");
    const diff = must(button("Show the difference from the thread on screen", look), "recovered diff");
    await press(diff);
    expect(look.querySelector('[aria-label^="src/a.ts: from the thread on screen"]')?.textContent).toContain("recovered on-screen text");

    await press(button("Hide its files", look));
    await press(button("See its files", look));
    expect(targetReads()).toHaveLength(2);
    expect(write).not.toHaveBeenCalled();
    expect(invoked).toEqual([]);
    expect(JSON.stringify(c.state.conv)).toBe(original);
  });

  it("clears an old kept-copy error when refreshed checkpoints load successfully", async () => {
    const { c } = await setup();
    const read = vi.spyOn(c, "replayPeekFiles").mockRejectedValueOnce(new Error("old read failed"));
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
    await settleUntil(() => !!peekEl());
    const look = must(peekEl(), "look");
    await press(button("See its files", look));
    const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("old read failed");
    const conv = must(c.state.conv, "chat");
    await act(() => c.set({ conv: { ...conv, checkpoints: [...(conv.checkpoints ?? [])] } }));
    await settleUntil(() => read.mock.calls.length >= 2 && !!box.querySelector(".ag-replay-peek-file"));
    expect(box.textContent).toContain("src/a.ts");
    expect(box.querySelector('[role="alert"]')).toBeNull();
  });

  it("reads nothing with the lab off or no look open", async () => {
    const settings: Record<string, unknown> = { labsReplay: true };
    const { c } = await setup(settings);
    expect(await c.replayPeekFiles("r2:w1")).toBeUndefined();
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID); });
    expect((await c.replayPeekFiles("r2:w1"))?.files.map((f) => f.label)).toEqual(["src/a.ts"]);
    settings.labsReplay = false;
    expect(await c.replayPeekFiles("r2:w1")).toBeUndefined();
  });
});
