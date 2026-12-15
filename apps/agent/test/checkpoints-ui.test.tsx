// @vitest-environment happy-dom
// AGT-22 Checkpoint and rewind, in the Agent (ui/Checkpoints.tsx): the picker lists the chat's turns with the files each
// changed; "Rewind to here" on a turn marks the later ones "Later" and shows what goes back before anything changes;
// confirming sets the later turns aside and puts back only the files their runs wrote (a file changed since is left
// alone), and "Undo rewind" writes them again. "Add a checkpoint" names the point the chat is at, and the picker lists
// it. All of it is on with the Replay lab off, and it never invokes anything but the files' own read and write.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, FileSnapshot, ModelMessage, RewindConflict, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { CheckpointPicker } from "../src/ui/Checkpoints";
import { Rewind } from "../src/ui/RunReceipt";
import { ReplayPanel } from "../src/ui/Replay";
import type { ReplayPreview } from "../src/ui/replayModel";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller, type RestoreFilesResult } from "../src/ui/controller";

it("does not undo receipt files after Keep changes, and confirms a fresh review only once", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => {
    if (opts?.dryRun) return { restored: 0, errors: [], steps: [{ op: "restore", path: "fixture.txt", action: "editor.write.v1" }] };
    await held;
    return { restored: 1, errors: [] };
  });
  const controller = { restoreCheckpointFiles: restore } as unknown as Controller;
  const checkpoint = { id: "receipt-a", runId: "fixture", label: "One fixture", itemCount: 0, historyLength: 0, createdAt: 0,
    files: [{ action: "editor.write.v1", app: "editor", path: "fixture.txt", existed: true, beforeContent: "", afterContent: "changed", at: 1 }] };
  const button = (name: string) => {
    const found = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
  };
  const writes = () => restore.mock.calls.filter(([, opts]) => !opts?.dryRun);
  try {
    await act(() => render(<Rewind c={controller} cp={checkpoint} locked={false} />, el));
    await act(() => button("Undo").click());
    const undo = button("Yes, undo");
    await vi.waitFor(() => expect(undo.disabled).toBe(false));
    await act(() => { button("Keep changes").click(); undo.click(); });
    expect(writes()).toEqual([]);
    await act(() => button("Undo").click());
    const fresh = button("Yes, undo");
    await vi.waitFor(() => expect(fresh.disabled).toBe(false));
    await act(() => { fresh.click(); fresh.click(); });
    expect(writes()).toEqual([["receipt-a", { targets: [{ path: "fixture.txt", action: "editor.write.v1" }] }]]);
    await act(async () => { finish(); await held; });
    expect(el.textContent).toContain("Put back 1 file");
  } finally {
    finish();
    await act(() => render(null, el));
    el.remove();
  }
});

const receiptAction = "editor.write.v1";
const modifiedReceiptFile: RewindConflict = { path: "edited.md", action: receiptAction, reason: "modified_since_run" };
const unsafeReceiptFile: RewindConflict = { path: "legacy.md", action: receiptAction, reason: "truncated_legacy" };
const receiptWarning = "Mini could not confirm that this chat was updated.";
const refusedReceipt = "approval.md: Restore was refused.";

it.each([
  { label: "failure alongside distinct skipped items", reviewed: [modifiedReceiptFile, unsafeReceiptFile],
    conflicts: [], errors: [refusedReceipt], recordWarning: receiptWarning,
    expected: `Put back 1 file. 1 changed since and was left alone. 1 file could not be restored and was left alone. ${refusedReceipt} ${receiptWarning}` },
  { label: "unavailable snapshot without an edit", reviewed: [unsafeReceiptFile],
    conflicts: [], errors: [], recordWarning: undefined,
    expected: "Put back 1 file. 1 file could not be restored and was left alone." },
  { label: "the same skipped item in both recorded sources", reviewed: [modifiedReceiptFile],
    conflicts: [modifiedReceiptFile], errors: [], recordWarning: undefined,
    expected: "Put back 1 file. 1 changed since and was left alone." },
])("reports exact receipt outcomes for $label", async ({ reviewed, conflicts, errors, recordWarning, expected }) => {
  const el = document.createElement("div");
  document.body.append(el);
  const targets = (errors.length ? ["draft.md", "approval.md"] : ["draft.md"]).map((path) => ({ path, action: receiptAction }));
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }): Promise<RestoreFilesResult> => opts?.dryRun
    ? { restored: 0, errors: [], conflicts: reviewed, steps: [
      ...targets.map((t) => ({ ...t, op: "restore" as const })),
      ...reviewed.map(({ path, action }) => ({ path, action, op: "skip" as const })),
    ] }
    : { restored: 1, errors, conflicts, recordWarning });
  const c = { restoreCheckpointFiles: restore } as unknown as Controller;
  const files = [...new Set([...targets.map((t) => t.path), ...reviewed.map((t) => t.path)])].map((path) => ({
    path, action: receiptAction, app: "editor", existed: true, beforeContent: "", afterContent: "changed", at: 1,
  }));
  const cp = { id: "receipt-mixed", runId: "fixture", label: "Before the copy edits", itemCount: 0, historyLength: 0, createdAt: 0, files };
  const button = (name: string) => must([...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === name), name);
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, el));
    await act(() => button("Undo").click());
    await vi.waitFor(() => expect(button("Yes, undo").disabled).toBe(false));
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }]]);
    await act(async () => { button("Yes, undo").click(); });
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { targets }]]);
    expect(el.querySelector('[role="status"]')?.textContent).toBe(expected);
  } finally {
    await act(() => render(null, el));
    el.remove();
  }
});

it("names a run's notes as notes in the receipt, its Undo question and its labels, set as the run footer is", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => opts?.dryRun
    ? { restored: 0, errors: [], steps: [{ path: "n1", op: "restore" }] }
    : { restored: 1, errors: [] });
  const controller = { restoreCheckpointFiles: restore } as unknown as Controller;
  const note = (id: string): FileSnapshot => ({ action: "notes.create.v1", app: "notes", id, existed: false, at: 1 });
  const mount = async (files: FileSnapshot[]) => {
    const checkpoint = { id: `receipt-${files.length}`, runId: "fixture", label: "Notes fixture", itemCount: 0, historyLength: 0, createdAt: 0, files };
    await act(() => render(<Rewind c={controller} cp={checkpoint} locked={false} />, el));
  };
  const button = (name: string) => [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await mount([note("n1")]);
    const row = el.querySelector(".ag-rewind-row");
    // "1 note · Undo · Review": the dots are drawn, not read; Undo and Review are the footer's quiet links.
    expect(row?.textContent).toBe("1 note·Undo·Review");
    expect([...(row?.querySelectorAll('[aria-hidden="true"]') ?? [])].map(d => d.textContent)).toEqual(["·", "·"]);
    for (const name of ["Undo", "Review"]) expect(button(name)?.className).toMatch(/mini-linkbtn-muted/);
    expect(button("Undo")?.getAttribute("aria-label")).toBe("Undo this turn's changes to 1 note: Notes fixture");
    await act(() => button("Undo")?.click());
    await vi.waitFor(() => expect(el.textContent).toContain("Put this note back to before this turn?"));
    expect(el.textContent).not.toMatch(/file/);
    await act(() => button("Yes, undo")?.click());
    await vi.waitFor(() => expect(el.textContent).toContain("Put back 1 note."));
    // Two notes, then a file and a note: the same words as the receipt.
    await act(() => render(null, el));
    await mount([note("n1"), note("n2")]);
    expect(button("Undo")?.getAttribute("aria-label")).toBe("Undo this turn's changes to 2 notes: Notes fixture");
    await act(() => button("Undo")?.click());
    await vi.waitFor(() => expect(el.textContent).toContain("Put these 2 notes back to before this turn?"));
    await act(() => render(null, el));
    await mount([note("n1"), { action: "editor.write.v1", app: "editor", path: "a.txt", existed: true, beforeContent: "", afterContent: "x", at: 2 }]);
    expect(button("Undo")?.getAttribute("aria-label")).toBe("Undo this turn's changes to 1 file and 1 note: Notes fixture");
    await act(() => button("Undo")?.click());
    await vi.waitFor(() => expect(el.textContent).toContain("Put the 1 file and 1 note back to before this turn?"));
  } finally {
    await act(() => render(null, el));
    el.remove();
  }
});

it("names notes as notes in the Review panel's partial restore, as the receipt does", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => opts?.dryRun
    ? { restored: 0, errors: [], steps: [{ path: "n1", op: "restore", action: "notes.create.v1" }], conflicts: [{ path: "n2", reason: "modified_since_run" }] }
    : { restored: 1, errors: [] });
  const controller = { restoreCheckpointFiles: restore } as unknown as Controller;
  const note = (id: string): FileSnapshot => ({ action: "notes.create.v1", app: "notes", id, existed: false, at: 1 });
  const checkpoint = { id: "receipt-notes-review", runId: "fixture", label: "Notes review", itemCount: 0, historyLength: 0, createdAt: 0, files: [note("n1"), note("n2")] };
  try {
    await act(() => render(<Rewind c={controller} cp={checkpoint} locked={false} />, el));
    await act(() => must(el.querySelector<HTMLButtonElement>('button[aria-label^="Review what undoing"]'), "review").click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("1 note was changed after this run and is left alone"));
    const restoreButton = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === "Restore files");
    await act(() => restoreButton?.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Put back 1 note."));
    expect(document.body.textContent).not.toContain("Put back 1 file");
  } finally {
    await act(() => render(null, el));
    el.remove();
  }
});

it("does not restore files from a dismissed Agent receipt review", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => opts?.dryRun ?
    { restored: 0, errors: [], steps: [{ op: "restore", path: "fixture.txt", action: "editor.write.v1" }] } : { restored: 1, errors: [] });
  const controller = { restoreCheckpointFiles: restore } as unknown as Controller;
  const checkpoint = { id: "receipt-review", runId: "fixture", label: "Fixture review", itemCount: 0, historyLength: 0, createdAt: 0,
    files: [{ action: "editor.write.v1", app: "editor", path: "fixture.txt", existed: true, beforeContent: "", afterContent: "changed", at: 1 }] };
  const review = () => must(el.querySelector<HTMLButtonElement>('button[aria-label^="Review what undoing"]'), "review undo");
  const button = () => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === "Restore files");
  const writes = () => restore.mock.calls.filter(([, opts]) => !opts?.dryRun);
  try {
    await act(() => render(<Rewind c={controller} cp={checkpoint} locked={false} />, el));
    await act(async () => { review().click(); });
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    const old = must(button(), "old restore button");
    await act(() => { review().click(); old.click(); });
    expect(writes()).toEqual([]);
    await act(async () => { review().click(); });
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    const fresh = must(button(), "fresh restore button");
    await act(async () => { fresh.click(); fresh.click(); });
    expect(writes()).toEqual([["receipt-review", { targets: [{ path: "fixture.txt", action: "editor.write.v1" }] }]]);
  } finally {
    await act(() => render(null, el));
    el.remove();
  }
});

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

function stub(settings: Record<string, unknown>, beforeWrite?: () => Promise<void>) {
  const files = new Map<string, string>();
  const data = new Map<string, unknown>();
  const invoked: string[] = [];
  const toasts: string[] = [];
  const invoke = async (action: string, input: { path: string; content?: string }) => {
    invoked.push(action);
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { await beforeWrite?.(); files.set(input.path, input.content ?? ""); return { status: "ok", output: {} }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; action: string; input: { path: string } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke,
  };
  return { mini, files, invoked, toasts };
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
  { role: "user", content: "Check the invoices" }, { role: "assistant", content: [{ type: "text", text: "Checked." }] },
  { role: "user", content: "Fix q3.csv" }, { role: "assistant", content: [{ type: "text", text: "Fixed." }] },
  { role: "user", content: "Update the budgets" }, { role: "assistant", content: [{ type: "text", text: "Updated." }] },
];
const snap = (path: string, before: string, after: string, at: number): FileSnapshot => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: before, afterContent: after, at });
// Turn 1 asked; turn 2 edited q3.csv and sent a mail; turn 3 edited budgets.md.
const runs = () => [
  run("r1"),
  run("r2", [tool("w", "editor.write.v1", { risk: "write_local", input: { path: "q3.csv" } }), tool("s", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
  run("r3", [tool("w", "editor.write.v1", { risk: "write_local", input: { path: "budgets.md" } })]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Q3", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Check the invoices"), runItem("i1", "r1"), user("m2", "Fix q3.csv"), runItem("i2", "r2"), user("m3", "Update the budgets"), runItem("i3", "r3")],
  history, lastRunId: "r3", lastStatus: "done",
  checkpoints: [
    { id: "cp_2", runId: "r2", label: "Before “Fix q3.csv”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snap("q3.csv", "q1", "q2", 10)] },
    { id: "cp_3", runId: "r3", label: "Before “Update the budgets”", itemCount: 5, historyLength: 4, createdAt: 3, files: [snap("budgets.md", "b1", "b2", 20)] },
  ],
  ...o,
});

async function setup(opts: { settings?: Record<string, unknown>; conv?: Conversation; beforeWrite?: () => Promise<void> } = {}) {
  const s = stub(opts.settings ?? {}, opts.beforeWrite);
  s.files.set("q3.csv", "q2");
  s.files.set("budgets.md", "b2");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<Chat c={c} />, root));
  return { c, ...s };
}

const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const must = <T,>(x: T | null | undefined, what: string): T => { if (x == null) throw new Error(`missing: ${what}`); return x; };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const picker = () => root.querySelector<HTMLElement>('[aria-label="Checkpoints and rewind"]');
const turns = () => [...(picker()?.querySelectorAll<HTMLElement>(".ag-cp-turn") ?? [])];
const within = (el: Element | null | undefined, text: string) => [...(el?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
const ids = (c: Controller) => (c.state.conv?.items ?? []).map((i) => i.id);
const openPicker = async () => {
  await click(root.querySelector('button[aria-label="Checkpoints: rewind to a turn, or add a checkpoint"]'));
  expect(picker()).toBeTruthy();
};

it("records a completed file restore in its original Agent chat after switching threads", async () => {
  let writing = false;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const { c, files } = await setup({ beforeWrite: async () => { writing = true; await hold; } });
  const other = chat({ id: "conv_other", title: "Unrelated fixture", items: [], checkpoints: [], history: [] });
  await c.store.saveConversation(other, { raw: true });
  const pending = c.restoreCheckpointFiles("cp_2");
  try {
    await vi.waitFor(() => expect(writing).toBe(true));
    await act(async () => { await c.open(other.id); });
    await act(async () => { release(); expect(await pending).toMatchObject({ restored: 1, errors: [] }); });
    expect(files.get("q3.csv")).toBe("q1");
    expect(c.state.conv?.id).toBe(other.id);
    expect((await c.store.getConversation(other.id))?.fileNotes).toBeUndefined();
    expect((await c.store.getConversation("conv_1"))?.fileNotes).toEqual([expect.stringContaining("q3.csv")]);
  } finally { release(); await pending; }
});

it.each(["changed", "unreadable"] as const)("does not call a blocked restore unnecessary when the reviewed file becomes %s", async outcome => {
  const { c, mini, files, invoked } = await setup();
  const cp = must(c.state.conv?.checkpoints?.find(x => x.id === "cp_2"), "checkpoint");
  const cap = mini.cap.bind(mini);
  let cannotRead = false;
  const read = vi.spyOn(mini, "cap").mockImplementation(async (name, op, arg) => {
    if (cannotRead && name === "actions.invoke" && op === "invoke" && arg.action === "editor.read.v1" && arg.input.path === "q3.csv") {
      throw new Error("Fixture file reader unavailable");
    }
    return cap(name, op, arg);
  });
  const detailed = outcome === "unreadable";
  const panel = () => (detailed ? document.querySelector<HTMLElement>(".ag-rewind") : root);
  const status = () => panel()?.querySelector(detailed ? "[role=status]" : ".ag-rewind-row > [role=status]")?.textContent;
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, root));
    await click(within(root, detailed ? "Review" : "Undo"));
    const label = detailed ? "Restore files" : "Yes, undo";
    await vi.waitFor(() => expect(within(panel(), label)?.disabled).toBe(false));
    expect(invoked.filter(a => a === "editor.write.v1")).toEqual([]);
    if (detailed) cannotRead = true;
    else files.set("q3.csv", "newer teammate wording");
    await click(within(panel(), label));
    await vi.waitFor(() => expect(status()).toBeTruthy());
    expect(invoked.filter(a => a === "editor.write.v1")).toEqual([]);
    expect(files.get("q3.csv")).toBe(detailed ? "q2" : "newer teammate wording");
    expect(status()).toContain(detailed ? "No restores were confirmed." : "No files were put back.");
    expect(status()).toContain(detailed ? "q3.csv: Cannot verify whether the file changed" : "1 changed since and was left alone.");
    expect(status()).not.toContain("Nothing needed putting back.");
  } finally { read.mockRestore(); }
});

it.each(["did not save", "saved but lost the reply"] as const)("reports a completed restore even when the chat note %s", async outcome => {
  const { c, files, invoked } = await setup();
  const cp = must(c.state.conv?.checkpoints?.find(x => x.id === "cp_2"), "checkpoint");
  const writeNote = c.store.modifyConversation.bind(c.store);
  const record = vi.spyOn(c.store, "modifyConversation").mockImplementationOnce(async (id, update) => {
    expect(id).toBe("conv_1");
    expect(files.get("q3.csv")).toBe("q1");
    if (outcome === "saved but lost the reply") await writeNote(id, update);
    throw new Error("Test chat storage reply unavailable");
  });
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, root));
    await click(within(root, "Undo"));
    const undo = must(within(root, "Yes, undo"), "confirm Undo");
    await vi.waitFor(() => expect(undo.disabled).toBe(false));
    expect(record).not.toHaveBeenCalled();
    expect(files.get("q3.csv")).toBe("q2");
    await click(undo);
    const status = () => root.querySelector(".ag-rewind-row > [role=status]")?.textContent;
    await vi.waitFor(() => expect(status()).toBeTruthy());
    expect(files.get("q3.csv")).toBe("q1");
    expect(invoked.filter(a => a === "editor.write.v1")).toEqual(["editor.write.v1"]);
    expect(record).toHaveBeenCalledTimes(1);
    const saved = await c.store.getConversation("conv_1");
    expect(saved?.fileNotes).toEqual(outcome === "saved but lost the reply" ? [expect.stringContaining("q3.csv")] : undefined);
    expect(status()).toContain("Put back 1 file.");
    expect(status()).toContain("Mini could not confirm that this chat was updated.");
    expect(within(root, "Undo")).toBeUndefined();
  } finally { record.mockRestore(); }
});

it.each(["unreadable", "changed"] as const)("Agent receipt restores only reviewed files when a skipped %s file becomes eligible", async skip => {
  const cp = { id: "two-file-review", runId: "r2", label: "Two file review", itemCount: 3, historyLength: 2, createdAt: 2,
    files: [snap("q3.csv", "q1", "q2", 10), snap("budgets.md", "b1", "b2", 20)] };
  const { c, mini, files, invoked } = await setup({ conv: chat({ checkpoints: [cp] }) });
  const cap = mini.cap.bind(mini);
  let cannotRead = skip === "unreadable";
  if (skip === "changed") files.set("budgets.md", "teammate edits");
  const read = vi.spyOn(mini, "cap").mockImplementation(async (name, op, arg) => {
    if (cannotRead && name === "actions.invoke" && op === "invoke" && arg.action === "editor.read.v1" && arg.input.path === "budgets.md") {
      throw new Error("Fixture file reader unavailable");
    }
    return cap(name, op, arg);
  });
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, root));
    await click(root.querySelector('button[aria-label="Review what undoing would do: Two file review"]'));
    const review = () => document.querySelector<HTMLElement>(".ag-rewind");
    await vi.waitFor(() => expect(review()?.textContent).toContain(skip === "unreadable"
      ? "Cannot verify whether the file changed" : "It was changed after the run."));
    expect(invoked.filter(action => action === "editor.write.v1")).toEqual([]);
    cannotRead = false;
    files.set("budgets.md", "b2"); // It now passes a fresh comparison, but was not included in what the person reviewed.
    await click(within(review(), "Restore files"));
    await vi.waitFor(() => expect(review()?.textContent).toContain("Put back"));
    expect(files.get("q3.csv")).toBe("q1");
    expect(files.get("budgets.md")).toBe("b2");
    expect(invoked.filter(action => action === "editor.write.v1")).toEqual(["editor.write.v1"]);
  } finally { read.mockRestore(); }
});

it("rechecks a partial detailed Agent restore without writing from the older review", async () => {
  const cp = { id: "retry-file-review", runId: "r2", label: "Retry two files", itemCount: 3, historyLength: 2, createdAt: 2,
    files: [snap("q3.csv", "q1", "q2", 10), snap("budgets.md", "b1", "b2", 20)] };
  const { c, mini, files, invoked } = await setup({ conv: chat({ checkpoints: [cp] }) });
  const cap = mini.cap.bind(mini);
  let reads = 0, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const read = vi.spyOn(mini, "cap").mockImplementation(async (name, op, arg) => {
    if (name === "actions.invoke" && op === "invoke" && arg.action === "editor.read.v1" && arg.input.path === "budgets.md") {
      if (++reads === 1) throw Error("Fixture reader temporarily unavailable");
      await held;
    }
    return cap(name, op, arg);
  });
  const restore = vi.spyOn(c, "restoreCheckpointFiles");
  const writes = () => invoked.filter(action => action === "editor.write.v1");
  const review = () => document.querySelector<HTMLElement>(".ag-rewind");
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, root));
    await click(root.querySelector('button[aria-label="Review what undoing would do: Retry two files"]'));
    await vi.waitFor(() => expect(review()?.textContent).toContain("Cannot verify whether the file changed"));
    const retry = must(within(review(), "Retry file check"), "read-only retry in the incomplete detailed review");
    const stale = must(within(review(), "Restore files"), "older restore button");
    expect(stale.disabled).toBe(false); // The first Check did verify one file.
    expect(review()?.querySelector('[role="alert"]')?.textContent).toContain("Some files could not be checked");
    await act(() => { retry.click(); retry.click(); stale.click(); });
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }]]);
    expect(writes()).toEqual([]);
    expect(within(review(), "Restore files")?.disabled).toBe(true);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(review()?.querySelectorAll('[aria-label="What rewinding would do"] li').length).toBe(2));
    expect(review()?.textContent).not.toContain("Cannot verify whether the file changed");
    expect(within(review(), "Retry file check")).toBeUndefined();
    expect(files.get("q3.csv")).toBe("q2");
    expect(files.get("budgets.md")).toBe("b2");
    await click(within(review(), "Restore files"));
    await vi.waitFor(() => expect(review()?.textContent).toContain("Put back 2 files."));
    expect(restore.mock.calls.at(-1)).toEqual([cp.id, { targets: [
      { path: "budgets.md", action: "editor.write.v1" }, { path: "q3.csv", action: "editor.write.v1" },
    ] }]);
    expect(writes()).toHaveLength(2);
    expect(files.get("q3.csv")).toBe("q1");
    expect(files.get("budgets.md")).toBe("b1");
  } finally { release(); read.mockRestore(); }
});

describe("checkpoints: the turn picker", () => {
  it("is on with the Replay lab off: the header opens it, listing each turn with the files it changed", async () => {
    const { c } = await setup();
    expect(c.replayEnabled()).toBe(false);
    // Replay's own per-message button stays a lab thing.
    expect([...root.querySelectorAll("button")].some((b) => b.getAttribute("aria-label")?.startsWith("Rewind to here"))).toBe(false);
    await openPicker();
    expect(turns().map((t) => [must(t.querySelector(".ag-cp-n"), "n").textContent, must(t.querySelector(".ag-cp-files"), "files").textContent])).toEqual([
      ["Turn 1", "No file changes kept"],
      ["Turn 2", "Changed q3.csv"],
      ["Turn 3", "Changed budgets.md"],
    ]);
    expect(within(turns()[0], "Rewind to here")).toBeTruthy();
    expect(within(turns()[1], "Rewind to here")).toBeTruthy();
    // The newest turn is where the chat is: nothing to rewind there.
    expect(within(turns()[2], "Rewind to here")).toBeUndefined();
    expect(turns()[2]?.textContent).toContain("Now");
    // Escape closes it without changing anything.
    await act(async () => { must(picker(), "picker").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(picker()).toBeNull();
  });

  it("Rewind to here shows the later turns as Later and what goes back; confirming restores the files and sets the turns aside; Undo rewind puts both back", async () => {
    const { c, files, invoked } = await setup();
    await openPicker();
    await click(within(turns()[0], "Rewind to here"));
    expect(turns().map((t) => t.hasAttribute("data-later"))).toEqual([false, true, true]);
    expect(within(turns()[1], "Rewind to here")).toBeUndefined();
    expect(turns()[1]?.textContent).toContain("Later");
    await settleUntil(() => !!picker()?.querySelector('[aria-label="Files this takes back"] li'));
    const panel = must(picker()?.querySelector<HTMLElement>(".ag-replay"), "preview");
    expect(panel.getAttribute("aria-label")).toBe("Rewind to turn 1");
    expect([...panel.querySelectorAll('[aria-label="Files this takes back"] li')].map((li) => li.textContent)).toEqual(["Restorebudgets.md", "Restoreq3.csv"]);
    expect(panel.textContent).toContain("2 later turns are set aside");
    expect(must(panel.querySelector('[role="note"]'), "outside").textContent).toBe("Can't be taken back: Send mail to Dana.");
    // Looking changed nothing, and only read the files.
    expect(files.get("q3.csv")).toBe("q2");
    expect(files.get("budgets.md")).toBe("b2");
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    expect(new Set(invoked)).toEqual(new Set(["editor.read.v1"]));

    await click(within(panel, "Rewind and restore 2 files"));
    await settleUntil(() => files.get("q3.csv") === "q1" && !!picker()?.querySelector(".ag-cp-undo"));
    expect(files.get("q3.csv")).toBe("q1");
    expect(files.get("budgets.md")).toBe("b1");
    expect(ids(c)).toEqual(["m1", "i1"]);
    expect(c.state.conv?.replayUndo).toMatchObject({ itemId: "m2", via: "picker", changed: ["budgets.md", "q3.csv"] });
    const stored = must(await c.store.getConversation("conv_1"), "stored");
    expect(stored.branches?.find((b) => b.id !== stored.activeBranchId)?.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    expect(must(picker()?.querySelector(".ag-cp-note"), "note").textContent).toBe("Rewound; put back 2 files.");
    expect(picker()?.querySelector(".ag-replay")).toBeNull();
    expect(turns()).toHaveLength(1);
    // Undo is offered in the picker and in the toast, with the lab off.
    expect(document.querySelector(".mini-toasts")?.textContent).toContain("Undo rewind");
    expect(new Set(invoked)).toEqual(new Set(["editor.read.v1", "editor.write.v1"]));

    await click(within(picker(), "Undo rewind"));
    await settleUntil(() => files.get("q3.csv") === "q2" && files.get("budgets.md") === "b2");
    expect(files.get("q3.csv")).toBe("q2");
    expect(files.get("budgets.md")).toBe("b2");
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    expect(c.state.conv?.replayUndo).toBeUndefined();
    await settleUntil(() => picker()?.querySelector(".ag-cp-note")?.textContent === "Rewind undone; 2 files written again.");
    expect(must(picker()?.querySelector(".ag-cp-note"), "note").textContent).toBe("Rewind undone; 2 files written again.");
    expect(picker()?.querySelector(".ag-cp-undo")).toBeNull();
  });

  it("leaves a file changed since alone, says so, and Undo does not write it", async () => {
    const { c, files } = await setup();
    files.set("q3.csv", "my own edit");
    await openPicker();
    await click(within(turns()[0], "Rewind to here"));
    await settleUntil(() => !!picker()?.querySelector('[aria-label="Files this takes back"] li'));
    const panel = must(picker()?.querySelector<HTMLElement>(".ag-replay"), "preview");
    expect(must([...panel.querySelectorAll("li")].find((li) => li.textContent?.includes("q3.csv")), "q3 row").textContent).toContain("It was changed after the run.");
    expect(panel.textContent).toContain("1 file is left as it is, so no later work is lost.");
    await click(within(panel, "Rewind and restore 1 file"));
    await settleUntil(() => files.get("budgets.md") === "b1" && !!picker()?.querySelector(".ag-cp-note"));
    expect(files.get("q3.csv")).toBe("my own edit");
    expect(files.get("budgets.md")).toBe("b1");
    expect(must(picker()?.querySelector(".ag-cp-note"), "note").textContent).toBe("Rewound; put back 1 file. q3.csv was changed since and left as it is.");
    expect(await c.undoRewind()).toMatchObject({ ok: true, files: { changed: ["budgets.md"] } });
    expect(files.get("q3.csv")).toBe("my own edit");
    expect(files.get("budgets.md")).toBe("b2");
  });

  it("is locked while a run goes: nothing can be rewound or added", async () => {
    await setup({ conv: chat({ lastStatus: "running" }) });
    await openPicker();
    const rewinds = turns().map((t) => within(t, "Rewind to here")).filter((b): b is HTMLButtonElement => !!b);
    expect(rewinds).toHaveLength(2);
    expect(rewinds.every((b) => b.disabled)).toBe(true);
    expect(must(within(picker(), "Add a checkpoint"), "add").hasAttribute("disabled")).toBe(true);
    expect(picker()?.textContent).toContain("Wait for the run to finish first.");
  });

  it("acts only on files: the controller's rewind ignores steps an app could take back, and works with the lab off", async () => {
    const { c, files, invoked } = await setup();
    expect(await c.rewindToMessage("m2")).toEqual({ ok: false, error: "Replay is off." });
    const r = await c.rewindToTurn("m3", { keep: [], ...({ apps: ["r3:w"] } as object) });
    expect(r).toMatchObject({ ok: true, files: { changed: ["budgets.md"] } });
    expect(r.ok && r.apps).toBeFalsy();
    expect(files.get("budgets.md")).toBe("b1");
    expect(c.state.conv?.replayUndo?.apps).toBeUndefined();
    expect(new Set(invoked)).toEqual(new Set(["editor.read.v1", "editor.write.v1"]));
  });
});

describe("checkpoints: Undo rewind after a reload", () => {
  it("keeps the picker's rewind with the chat, so Undo is still offered with the lab off after the Agent reopens", async () => {
    const first = await setup();
    expect((await first.c.rewindToTurn("m2")).ok).toBe(true);
    expect(first.files.get("q3.csv")).toBe("q1");
    await act(() => render(null, root));
    const c = new Controller(first.mini as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.open("conv_1"); });
    await act(() => render(<Chat c={c} />, root));
    await settleUntil(() => !!document.querySelector(".mini-toasts .mini-toast"));
    expect(document.querySelector(".mini-toasts")?.textContent).toContain("Rewound to before “Fix q3.csv”");
    await openPicker();
    await click(within(picker(), "Undo rewind"));
    // Undo writes the files oldest change first: wait for the last one.
    await settleUntil(() => first.files.get("q3.csv") === "q2" && first.files.get("budgets.md") === "b2");
    expect(first.files.get("q3.csv")).toBe("q2");
    expect(first.files.get("budgets.md")).toBe("b2");
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
  });
});

describe("checkpoint naming keyboard focus", () => {
  it.each(["Escape", "Cancel", "outside focus"] as const)("keeps focus in the correct place after %s dismisses the form", async (method) => {
    const { c } = await setup();
    const save = vi.spyOn(c, "addCheckpoint");
    await openPicker();
    const add = () => must(within(picker(), "Add a checkpoint"), "Add a checkpoint button") as HTMLButtonElement;
    add().focus();
    await click(add());
    const input = must(picker()?.querySelector<HTMLInputElement>('input[aria-label="Checkpoint name"]'), "checkpoint name");
    expect(document.activeElement).toBe(input);
    const outside = must(within(picker(), "Close"), "Close picker") as HTMLButtonElement;
    await act(() => {
      if (method === "Cancel") {
        const cancel = must(within(picker(), "Cancel"), "Cancel naming") as HTMLButtonElement;
        cancel.focus();
        cancel.click();
      } else {
        const target = method === "outside focus" ? outside : input;
        target.focus();
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      }
    });
    expect(picker()?.querySelector('input[aria-label="Checkpoint name"]')).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(document.activeElement === (method === "outside focus" ? outside : add())).toBe(true);
  });
});

it("keeps a pending Agent checkpoint submission visible if Escape is pressed", async () => {
  const el = document.body.appendChild(document.createElement("div"));
  const conv = chat();
  const state = { conv, runs: {} } as unknown as Controller["state"];
  type AddResult = Awaited<ReturnType<Controller["addCheckpoint"]>>;
  let finish!: (result: AddResult) => void;
  const held = new Promise<AddResult>(resolve => { finish = resolve; });
  const save = vi.fn<Controller["addCheckpoint"]>(() => held);
  const c = { state, addCheckpoint: save } as unknown as Controller;
  const close = vi.fn();
  const button = (text: string) => must(within(el, text), text) as HTMLButtonElement;
  const editor = () => el.querySelector<HTMLInputElement>('[aria-label="Checkpoint name"]');
  try {
    await act(() => render(<CheckpointPicker c={c} s={state} conv={conv} locked={false} onClose={close} />, el));
    await act(() => button("Add a checkpoint").click());
    await act(() => {
      const input = must(editor(), "checkpoint editor");
      input.value = "Before the release";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button("Add").click();
    });
    expect(save).toHaveBeenCalledExactlyOnceWith("Before the release");
    const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { button("Close").focus(); button("Close").dispatchEvent(escapeKey); });
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(editor()?.value).toBe("Before the release");
    expect(button("Adding…").disabled || button("Adding…").getAttribute("aria-busy") === "true").toBe(true);
    await act(() => button("Adding…").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true, mark: { id: "fixture", label: "Before the release", afterItemId: "i3", at: 4 }, renamed: false }));
    await vi.waitFor(() => expect(el.querySelector('[role="status"]')?.textContent).toContain("Checkpoint “Before the release” added."));
    expect(editor()).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  } finally {
    finish?.({ ok: false, error: "Fixture ended" });
    await act(() => render(null, el));
    el.remove();
  }
});

it.each(["success", "failure"] as const)("does not hide a pending named checkpoint before its %s", async outcome => {
  const el = document.body.appendChild(document.createElement("div"));
  const conv = chat();
  const state = { conv, runs: {} } as unknown as Controller["state"];
  type AddResult = Awaited<ReturnType<Controller["addCheckpoint"]>>;
  let finish!: (result: AddResult) => void;
  const save = vi.fn<Controller["addCheckpoint"]>(() => new Promise(resolve => { finish = resolve; }));
  const c = { state, addCheckpoint: save } as unknown as Controller;
  const close = vi.fn();
  const button = (text: string) => must(within(el, text), text) as HTMLButtonElement;
  const editor = () => el.querySelector<HTMLInputElement>('[aria-label="Checkpoint name"]');
  const paint = () => render(<CheckpointPicker c={c} s={state} conv={conv} locked={false} onClose={close} />, el);
  try {
    await act(() => paint());
    await act(() => button("Close").click());
    expect(close).toHaveBeenCalledTimes(1);
    await act(() => { render(null, el); });
    await act(() => paint());
    await act(() => button("Add a checkpoint").click());
    const headerClose = button("Close");
    await act(() => {
      const field = must(editor(), "checkpoint editor");
      field.value = "Release point";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      button("Add").click();
      headerClose.click();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(headerClose.getAttribute("aria-disabled")).toBe("true");
    await act(() => headerClose.click());
    expect(close).toHaveBeenCalledTimes(1);
    expect(editor()?.value).toBe("Release point");
    expect(save).toHaveBeenCalledExactlyOnceWith("Release point");
    await act(async () => finish(outcome === "success"
      ? { ok: true, mark: { id: "fixture", label: "Release point", afterItemId: "i3", at: 4 }, renamed: false }
      : { ok: false, error: "Checkpoint could not be saved" }));
    await vi.waitFor(() => expect(el.querySelector('[role="status"]')?.textContent).toContain(outcome === "success"
      ? "Checkpoint “Release point” added." : "Checkpoint could not be saved"));
    if (outcome === "failure") expect(editor()?.value).toBe("Release point");
    else expect(editor()).toBeNull();
    expect(headerClose.getAttribute("aria-disabled")).not.toBe("true");
    await act(() => headerClose.click());
    expect(close).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    finish?.({ ok: false, error: "Fixture ended" });
    await act(() => render(null, el));
    el.remove();
  }
});

it.each(["submit", "input", "outside"] as const)(
  "keeps %s focus after saving an exact named checkpoint",
  async startingFocus => {
    const el = document.body.appendChild(document.createElement("div"));
    const conv = chat();
    const state = { conv, runs: {} } as unknown as Controller["state"];
    type AddResult = Awaited<ReturnType<Controller["addCheckpoint"]>>;
    let finish!: (record: AddResult) => void;
    const save = vi.fn<Controller["addCheckpoint"]>(() => new Promise(resolve => { finish = resolve; }));
    const c = { state, addCheckpoint: save } as unknown as Controller;
    const close = vi.fn();
    const button = (name: string) => must(within(el, name), name) as HTMLButtonElement;
    const input = () => el.querySelector<HTMLInputElement>('input[aria-label="Checkpoint name"]');
    try {
      await act(() => render(<CheckpointPicker c={c} s={state} conv={conv} locked={false} onClose={close} />, el));
      await act(() => button("Add a checkpoint").click());
      const field = must(input(), "checkpoint text");
      const submit = button("Add");
      const outside = button("Close");
      const starting = startingFocus === "input" ? field : submit;
      await act(() => {
        field.value = "Saved point";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        starting.focus();
        field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      const heldFocus = document.activeElement;
      if (startingFocus === "outside") outside.focus();
      await act(async () => finish({ ok: true, mark: { id: "fixture", label: "Saved point", afterItemId: "i3", at: 4 }, renamed: false }));
      await vi.waitFor(() => expect(input()).toBeNull());
      expect(document.activeElement).toBe(startingFocus === "outside" ? outside : button("Add a checkpoint"));
      expect(heldFocus).toBe(starting);
      expect(input()).toBeNull();
      expect(el.querySelector('[role="status"]')?.textContent).toContain("Checkpoint “Saved point” added.");
      expect(save).toHaveBeenCalledExactlyOnceWith("Saved point");
      expect(close).not.toHaveBeenCalled();
    } finally {
      finish?.({ ok: false, error: "Fixture ended" });
      await act(() => render(null, el));
      el.remove();
    }
  },
);

describe("checkpoints: Add a checkpoint", () => {
  it("names the point the chat is at now; the picker lists it; adding again there renames it; Forget drops only it", async () => {
    const { c, files } = await setup();
    await openPicker();
    await click(within(picker(), "Add a checkpoint"));
    const input = must(picker()?.querySelector<HTMLInputElement>('input[aria-label="Checkpoint name"]'), "name box");
    expect(input.placeholder).toBe("After turn 3");
    await act(async () => { input.value = "Before cleanup"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(within(picker(), "Add"));
    await settleUntil(() => !!picker()?.querySelector(".ag-cp-mark"));
    expect(c.state.conv?.marks).toMatchObject([{ label: "Before cleanup", afterItemId: "i3" }]);
    expect(must(await c.store.getConversation("conv_1"), "stored").marks).toMatchObject([{ label: "Before cleanup", afterItemId: "i3" }]);
    const row = must(turns()[2]?.querySelector(".ag-cp-mark"), "mark row");
    expect(row.textContent).toContain("Checkpoint: Before cleanup");
    expect(row.textContent).toContain("You're here");
    expect(must(picker()?.querySelector(".ag-cp-note"), "note").textContent).toBe("Checkpoint “Before cleanup” added. It shows in the list below.");

    expect(await c.addCheckpoint("Tidy point")).toMatchObject({ ok: true, renamed: true, mark: { label: "Tidy point" } });
    expect(c.state.conv?.marks).toHaveLength(1);
    await settle();
    await click(must(picker()?.querySelector('button[aria-label="Forget the checkpoint “Tidy point”"]'), "forget"));
    await settleUntil(() => !c.state.conv?.marks);
    expect(c.state.conv?.marks).toBeUndefined();
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    expect(files.get("q3.csv")).toBe("q2");
  });

  it("rewinds to a named checkpoint: it keeps its turn and sets the later ones aside", async () => {
    const { c, files } = await setup({ conv: chat({ marks: [{ id: "k1", label: "q3 fixed", afterItemId: "i2", at: 4 }] }) });
    await openPicker();
    const row = must(turns()[1]?.querySelector(".ag-cp-mark"), "mark row");
    await click(within(row, "Rewind to here"));
    expect(turns().map((t) => t.hasAttribute("data-later"))).toEqual([false, false, true]);
    await settleUntil(() => !!picker()?.querySelector('[aria-label="Files this takes back"] li'));
    const panel = must(picker()?.querySelector<HTMLElement>(".ag-replay"), "preview");
    expect(panel.getAttribute("aria-label")).toBe("Rewind to q3 fixed");
    expect(panel.textContent).toContain("Rewind to “q3 fixed”");
    expect(panel.textContent).toContain("1 later turn is set aside");
    await click(within(panel, "Rewind and restore 1 file"));
    await settleUntil(() => files.get("budgets.md") === "b1");
    expect(files.get("q3.csv")).toBe("q2");
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2"]);
    // The checkpoint is still listed at its point, which is now where the chat is.
    await settleUntil(() => turns().length === 2);
    expect(must(turns()[1]?.querySelector(".ag-cp-mark"), "mark").textContent).toContain("You're here");
  });

  it("is in the palette with Rewind to a turn…, and not while a run goes", async () => {
    const { c, toasts } = await setup();
    const cmds = paletteCommands(c, c.state);
    const open = must(cmds.find((x) => x.id === "chat.checkpoints"), "open command");
    expect(open.label).toBe("Rewind to a turn…");
    await act(async () => { await open.run(); });
    expect(picker()).toBeTruthy();
    await act(async () => { await must(cmds.find((x) => x.id === "chat.checkpoint.add"), "add command").run(); });
    // The palette runs a command without waiting for it.
    await settleUntil(() => !!c.state.conv?.marks && toasts.length > 0);
    expect(c.state.conv?.marks).toMatchObject([{ label: "After turn 3", afterItemId: "i3" }]);
    expect(toasts).toContain("Checkpoint “After turn 3” added");
    const busy = paletteCommands(c, { ...c.state, session: { ...c.state.session, running: true } });
    expect(busy.some((x) => x.id === "chat.checkpoint.add")).toBe(false);
  });
});

it.each(["edited since", "already removed"] as const)("does not offer a Quick Undo write when its only file was %s", async (reason) => {
  const file = snap("q3.csv", "q1", "q2", 10);
  const cp = { id: "empty-undo", runId: "r2", label: "No eligible changes", itemCount: 3, historyLength: 2, createdAt: 2,
    files: [reason === "edited since" ? file : { ...file, existed: false }] };
  const { c, mini, files, invoked } = await setup({ conv: chat({ checkpoints: [cp] }) });
  if (reason === "edited since") files.set("q3.csv", "teammate edit");
  else {
    files.delete("q3.csv");
    mini.actions.list = async () => [...ACTIONS, { id: "editor.delete.v1", appId: "dev.mini.editor" }];
  }
  const restore = vi.spyOn(c, "restoreCheckpointFiles");
  const row = () => root.querySelector(".ag-rewind-row");
  const confirmation = () => within(row(), "Yes, undo");
  await click(within(row(), "Undo"));
  await vi.waitFor(() => expect(restore).toHaveBeenCalledExactlyOnceWith(cp.id, { dryRun: true }));
  await act(async () => {
    expect(await restore.mock.results[0]?.value).toMatchObject({ steps: [{ op: "skip", path: "q3.csv" }], errors: [] });
  });
  expect(confirmation()?.disabled).toBe(true);
  expect(row()?.textContent).toContain("Nothing can be put back.");
  if (reason === "edited since") expect(row()?.textContent).toContain("1 edited since is left alone.");
  await act(() => confirmation()?.click());
  expect(restore).toHaveBeenCalledTimes(1);
  expect(invoked.filter(action => action !== "editor.read.v1")).toEqual([]);
  expect(files.get("q3.csv")).toBe(reason === "edited since" ? "teammate edit" : undefined);

  if (reason === "edited since") {
    // A later file state does not make the blocked confirmation current. Reopen for a fresh check.
    files.set("q3.csv", "q2");
    await act(() => confirmation()?.click());
    expect(restore).toHaveBeenCalledTimes(1);
    await click(within(row(), "Keep changes"));
    await click(within(row(), "Undo"));
    await vi.waitFor(() => expect(confirmation()?.disabled).toBe(false));
    await click(confirmation());
    await vi.waitFor(() => expect(row()?.textContent).toContain("Put back 1 file."));
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }],
      [cp.id, { targets: [{ path: "q3.csv", action: "editor.write.v1" }] }]]);
    expect(files.get("q3.csv")).toBe("q1");
    expect(invoked.filter(action => action === "editor.write.v1")).toHaveLength(1);
  }
});

it("retries an unavailable Agent file undo preview without restoring anything", async () => {
  const el = document.body.appendChild(document.createElement("div"));
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => opts?.dryRun
    ? { restored: 0, errors: [] as string[], steps: [{ op: "restore", path: "fixture.txt", action: "editor.write.v1" }] }
    : { restored: 1, errors: [] });
  restore.mockResolvedValueOnce({ restored: 0, errors: ["Synthetic file check unavailable"], steps: [] });
  const c = { restoreCheckpointFiles: restore } as unknown as Controller;
  const cp = { id: "receipt-retry", runId: "fixture", label: "One fixture", itemCount: 0, historyLength: 0, createdAt: 0,
    files: [{ action: "editor.write.v1", app: "editor", path: "fixture.txt", existed: true, beforeContent: "", afterContent: "changed", at: 1 }] };
  const button = (name: string) => must([...el.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, el));
    await act(() => button("Undo").click());
    await vi.waitFor(() => expect(restore).toHaveBeenCalledWith(cp.id, { dryRun: true }));
    expect(button("Yes, undo").disabled).toBe(true);
    expect(el.textContent).toContain("Synthetic file check unavailable");
    await act(() => button("Yes, undo").click());
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }]]);
    await act(() => { const retry = button("Retry file check"); retry.click(); retry.click(); });
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }]]);
    await vi.waitFor(() => expect(button("Yes, undo").disabled).toBe(false));
    await act(() => { const undo = button("Yes, undo"); undo.click(); undo.click(); });
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }],
      [cp.id, { targets: [{ path: "fixture.txt", action: "editor.write.v1" }] }]]);
  } finally {
    await act(() => render(null, el));
    el.remove();
  }
});

it.each(["success", "failure", "outside"] as const)("keeps a Quick Undo check retry off the write control (%s)", async outcome => {
  const el = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  let release = () => {};
  const firstFailure: RestoreFilesResult = { restored: 0, errors: ["Synthetic file check unavailable"], steps: [] };
  const next: RestoreFilesResult = outcome === "failure" ? firstFailure
    : { restored: 0, errors: [], steps: [{ op: "restore", path: "fixture.txt", action: "editor.write.v1" }] };
  const held = new Promise<typeof next>(resolve => { release = () => resolve(next); });
  const restore = vi.fn(async (_id: string, opts?: { dryRun?: boolean }) => {
    if (!opts?.dryRun) throw new Error("This fixture must not restore files.");
    return firstFailure;
  }).mockResolvedValueOnce(firstFailure).mockReturnValueOnce(held);
  const c = { restoreCheckpointFiles: restore } as unknown as Controller;
  const cp = { id: "quick-undo-focus", runId: "fixture", label: "One fixture", itemCount: 0, historyLength: 0, createdAt: 0,
    files: [{ action: "editor.write.v1", app: "editor", path: "fixture.txt", existed: true, beforeContent: "", afterContent: "changed", at: 1 }] };
  const button = (name: string) => must([...el.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  try {
    await act(() => render(<Rewind c={c} cp={cp} locked={false} />, el));
    await act(() => button("Undo").click());
    await vi.waitFor(() => expect(el.textContent).toContain("Synthetic file check unavailable"));
    const retry = button("Retry file check");
    const keep = button("Keep changes");
    try {
      await act(() => { retry.focus(); retry.click(); retry.click(); });
      expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }]]);
      expect(el.textContent).toContain("Checking the files");
      expect(button("Yes, undo").disabled).toBe(true);
      expect(document.activeElement).toBe(keep);
      if (outcome === "outside") outside.focus();
    } finally { await act(async () => { release(); await held; }); }
    expect(button("Yes, undo").disabled).toBe(outcome === "failure");
    expect(document.activeElement).toBe(outcome === "outside" ? outside : keep);
    expect(restore.mock.calls).toEqual([[cp.id, { dryRun: true }], [cp.id, { dryRun: true }]]);
  } finally { await act(() => render(null, el)); el.remove(); outside.remove(); }
});

it.each(["cancel", "compose"] as const)("blocks old Agent checkpoint Add after %s", async stop => {
  const { c } = await setup();
  const addCheckpoint = vi.spyOn(c, "addCheckpoint");
  await openPicker();
  await click(within(picker(), "Add a checkpoint"));
  const field = () => must(picker()?.querySelector<HTMLInputElement>('input[aria-label="Checkpoint name"]'), "checkpoint name");
  const submit = () => must(picker()?.querySelector("form"), "checkpoint form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  const type = (value: string) => { const input = field(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
  if (stop === "cancel") {
    const cancel = must(within(picker(), "Cancel"), "cancel");
    await act(() => { cancel.click(); submit(); });
  } else {
    await act(() => {
      field().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("ka");
      submit();
    });
  }
  expect(addCheckpoint).not.toHaveBeenCalled();
  if (stop === "cancel") await click(within(picker(), "Add a checkpoint"));
  await act(() => {
    if (stop === "compose") {
      const input = field();
      input.value = "確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    } else type("確認");
    expect(addCheckpoint).not.toHaveBeenCalled();
    submit(); submit();
  });
  expect(addCheckpoint).toHaveBeenCalledExactlyOnceWith("確認");
  await settleUntil(() => c.state.conv?.marks?.[0]?.label === "確認");
  expect(c.state.conv?.marks).toMatchObject([{ label: "確認", afterItemId: "i3" }]);
});

it.each(["dismissed", "switched", "current"] as const)("forgets a named checkpoint only from its current picker: %s", async (scenario) => {
  const el = document.body.appendChild(document.createElement("div"));
  const mark = { id: "checkpoint", afterItemId: "i2", label: "Before review", at: 4 };
  const conv = chat({ marks: [mark] });
  const state = { conv, runs: {} } as unknown as Controller["state"];
  let finish!: (ok: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const forgetCheckpoint = vi.fn(() => held);
  const c = { state, forgetCheckpoint } as unknown as Controller;
  const close = vi.fn();
  try {
    await act(() => render(<CheckpointPicker c={c} s={state} conv={conv} locked={false} onClose={close} />, el));
    const forget = must(el.querySelector<HTMLButtonElement>('button[aria-label="Forget the checkpoint “Before review”"]'), "Forget checkpoint");
    const closeButton = must([...el.querySelectorAll("button")].find(b => b.textContent === "Close"), "Close picker");
    await act(() => {
      if (scenario === "dismissed") closeButton.click();
      if (scenario === "switched") state.conv = { ...conv, id: "next-chat" };
      forget.click();
      forget.click();
    });
    if (scenario === "current") {
      expect(forgetCheckpoint).toHaveBeenCalledExactlyOnceWith(mark.id);
      await act(async () => { finish(true); await held; });
      expect(el.textContent).toContain("forgotten. No file or turn changed.");
    } else {
      expect(forgetCheckpoint).not.toHaveBeenCalled();
      expect(el.textContent).not.toContain("forgotten");
    }
  } finally {
    finish(false);
    await act(() => render(null, el));
    el.remove();
  }
});

it.each(["turn", "message"] as const)("requires a successful check before rewinding a %s after an unreadable preview", async mode => {
  const mount = document.body.appendChild(document.createElement("div"));
  const itemId = "exact-fixture-item";
  const snapshot: FileSnapshot = { path: "fixture.txt", app: "editor", action: "editor.write.v1",
    existed: true, beforeContent: "original", afterContent: "revised", at: 1 };
  const scope = { itemId, hiddenItems: 2, laterMessages: 0, runIds: ["fixture-run"], files: [snapshot], untracked: 0, outside: [] };
  const checked: ReplayPreview = { scope, plan: { checkpointId: "fixture-check", restored: 0, deleted: 0, skipped: 0,
    plan: [{ path: "fixture.txt", action: snapshot.action, op: "restore" }], conflicts: [], errors: [], changed: [] } };
  const previewTurnRewind = vi.fn<Controller["previewTurnRewind"]>();
  const previewRewind = vi.fn<Controller["previewRewind"]>();
  const rewindToTurn = vi.fn<Controller["rewindToTurn"]>();
  const rewindToMessage = vi.fn<Controller["rewindToMessage"]>();
  const c = { previewTurnRewind, previewRewind, rewindToTurn, rewindToMessage } as unknown as Controller;
  const preview = mode === "turn" ? previewTurnRewind : previewRewind;
  let finish!: (value: ReplayPreview) => void;
  const held = new Promise<ReplayPreview>(resolve => { finish = resolve; });
  if (mode === "turn") preview.mockResolvedValueOnce({ scope, error: "Fixture file check unavailable" });
  else preview.mockRejectedValueOnce(new Error("Fixture file check unavailable"));
  preview.mockReturnValueOnce(held);
  const button = (label: string) => [...mount.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<ReplayPanel c={c} itemId={itemId} locked={false}
      current={() => true} onDone={() => {}} {...(mode === "turn" ? { turn: { kept: 1 } } : {})} />, mount));
    await vi.waitFor(() => expect(mount.textContent).toContain("Fixture file check unavailable"));
    expect(button("Rewind")?.disabled).toBe(true);
    expect(mount.textContent).not.toContain("No file changes to take back.");
    const retry = must(button("Retry rewind check"), "rewind retry button");
    expect(retry).toBeDefined();
    await act(() => { retry.click(); retry.click(); });
    expect(preview.mock.calls).toEqual([[itemId], [itemId]]);
    expect(button("Rewind")?.disabled).toBe(true);
    await act(async () => { finish(checked); await held; });
    await vi.waitFor(() => expect(button("Rewind and restore 1 file")?.disabled).toBe(false));
    expect(mount.textContent).toContain("fixture.txt");
    expect(mount.textContent).not.toContain("Fixture file check unavailable");
    expect(rewindToTurn).not.toHaveBeenCalled();
    expect(rewindToMessage).not.toHaveBeenCalled();
    expect(mode === "turn" ? previewRewind : previewTurnRewind).not.toHaveBeenCalled();
  } finally {
    finish(checked);
    await act(() => render(null, mount));
    mount.remove();
  }
});

it("P3826 closes a named rewind review when its checkpoint is forgotten", async () => {
  const { c, files, invoked } = await setup({ conv: chat({ marks: [{ id: "k1", label: "Before review", afterItemId: "i2", at: 4 }] }) });
  await openPicker();
  const row = must(turns()[1]?.querySelector(".ag-cp-mark"), "named checkpoint");
  await click(within(row, "Rewind to here"));
  const panel = () => picker()?.querySelector('[aria-label="Rewind to Before review"]') ?? null;
  await settleUntil(() => !!within(panel(), "Rewind and restore 1 file"));
  const old = must(within(panel(), "Rewind and restore 1 file"), "old named confirmation");
  const writes = () => invoked.filter(action => action === "editor.write.v1");

  await click(row.querySelector('button[aria-label="Forget the checkpoint “Before review”"]'));
  await settleUntil(() => !c.state.conv?.marks);
  expect(c.state.conv?.marks).toBeUndefined();
  await settle();
  expect(panel(), "a forgotten checkpoint must retire its named review").toBeNull();
  expect(picker()?.querySelector(".ag-cp-note")?.textContent).toContain("forgotten. No file or turn changed.");
  await act(() => old.click());
  expect(writes()).toEqual([]);
  expect(files.get("budgets.md")).toBe("b2");
  expect(ids(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);

  const turn = must(turns()[1]?.querySelector(".ag-cp-row"), "ordinary turn");
  await click(within(turn, "Rewind to here"));
  const fresh = () => picker()?.querySelector('[aria-label="Rewind to turn 2"]');
  await settleUntil(() => !!within(fresh(), "Rewind and restore 1 file"));
  expect(writes()).toEqual([]);
  await click(within(fresh(), "Rewind and restore 1 file"));
  await settleUntil(() => files.get("budgets.md") === "b1");
  expect(writes()).toEqual(["editor.write.v1"]);
  expect(ids(c)).toEqual(["m1", "i1", "m2", "i2"]);
});

it.each(["removed", "renamed"] as const)("P3826 ignores an old named confirmation before repaint when the checkpoint was %s", async outcome => {
  const mark = { id: "k1", label: "Before review", afterItemId: "i2", at: 4 };
  const conv = chat({ marks: [mark] });
  const state = { conv, runs: {} } as unknown as Controller["state"];
  const result: ReplayPreview = { scope: { itemId: "m3", hiddenItems: 2, laterMessages: 0, runIds: [], files: [], untracked: 0, outside: [] } };
  const previewTurnRewind = vi.fn<Controller["previewTurnRewind"]>().mockResolvedValue(result);
  const rewindToTurn = vi.fn<Controller["rewindToTurn"]>().mockResolvedValue({ ok: false, error: "Fixture records the call without making changes." });
  const c = { state, previewTurnRewind, rewindToTurn } as unknown as Controller;
  const draw = () => render(<CheckpointPicker c={c} s={state} conv={must(state.conv, "selected chat")} locked={false} onClose={() => {}} />, root);
  await act(draw);
  await click(within(picker()?.querySelector(".ag-cp-mark"), "Rewind to here"));
  const oldPanel = () => picker()?.querySelector('[aria-label="Rewind to Before review"]') ?? null;
  const old = must(within(oldPanel(), "Rewind"), "old named confirmation");
  const renamed = { ...mark, label: "Before final review" };
  await act(() => {
    state.conv = { ...conv, marks: outcome === "removed" ? [] : [renamed] };
    expect(old.isConnected).toBe(true);
    old.click();
  });
  expect(rewindToTurn, "a stale named confirmation must not start a rewind before repaint").not.toHaveBeenCalled();
  await act(draw);
  expect(oldPanel()).toBeNull();

  const next = outcome === "renamed" ? picker()?.querySelector(".ag-cp-mark") : turns()[1]?.querySelector(".ag-cp-row");
  await click(within(next, "Rewind to here"));
  const nextPanel = picker()?.querySelector(outcome === "renamed" ? '[aria-label="Rewind to Before final review"]' : '[aria-label="Rewind to turn 2"]');
  expect(previewTurnRewind.mock.calls).toEqual([["m3"], ["m3"]]);
  expect(rewindToTurn).not.toHaveBeenCalled();
  await click(within(nextPanel, "Rewind"));
  expect(rewindToTurn).toHaveBeenCalledExactlyOnceWith("m3", { keep: [] });
});
