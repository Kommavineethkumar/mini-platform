// @vitest-environment happy-dom
// Going back in a chat, through the apps too. A step of the messages that leave with no kept copy whose app named its own
// way back (here a note Notes made) is listed in the Go back window with a ticked box, not under "This can't be undone";
// nothing runs until the press, which takes the messages out, puts the files back and moves the note to Trash through
// Notes. Undo brings the note back through Notes, also after a reload. On whatever the Replay lab says.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replayScope } from "../src/core/replay";
import { checkTurnApps, turnInverseIds } from "../src/core/replay-turn-apps";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { rewoundAppsLine } from "../src/ui/Replay";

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
  const toasts: string[] = [];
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
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke,
  };
  return { mini, files, writes, notes, pending, toasts };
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


const panel = () => document.querySelector<HTMLElement>(".ag-back");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
const toastText = () => document.querySelector(".mini-toasts")?.textContent ?? "";
const rows = () => [...(panel()?.querySelectorAll<HTMLElement>('[aria-label="What changes"] > li') ?? [])];
const box = (row: string) => must(rows().find((li) => li.textContent?.includes(row))?.querySelector<HTMLInputElement>('input[type="checkbox"]'), `${row}'s box`);
const ids = (c: Controller) => must(c.state.conv, "conv").items.map((i) => i.id);
/** Open the Go back window for the message "Rewrite it" and wait for its check. */
const openPanel = async (c: Controller) => {
  await show(c);
  await act(() => c.askGoBack("m2"));
  await settleUntil(() => rows().length > 0);
};
const undoButton = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-toasts button")].find((b) => b.textContent?.trim() === "Undo");

describe("Going back through the apps: the check", () => {
  it("names the steps of the set-aside turns whose app named a way back, and reads only", async () => {
    const conv = chat();
    const byId = Object.fromEntries(runs().map((r) => [r.id, r]));
    expect(turnInverseIds(conv, byId, "m2")).toEqual(["r2:n1"]);
    expect(turnInverseIds(conv, byId, "m1")).toEqual(["r2:n1"]);
    expect(turnInverseIds(conv, byId, "nope")).toEqual([]);
    const reads: string[] = [];
    const p = { store: { get: async () => undefined } as never, listTools: async () => { reads.push("list"); return ACTIONS as never; } };
    const r = await checkTurnApps(p, conv, byId, "m2");
    expect(r.ready.map((a) => [a.id, a.turn, a.scope.actionTitle])).toEqual([["r2:n1", 2, "Move a note to Trash"]]);
    expect(r.refused).toEqual([]);
    // Left out of what can't be taken back when its app is checked for it.
    expect(replayScope(conv, "m2", byId).ok && replayScope(conv, "m2", byId)).toMatchObject({ scope: { outside: ["Make “Plan”"] } });
    expect(replayScope(conv, "m2", byId, { except: new Set(["r2:n1"]) })).toMatchObject({ scope: { outside: [] } });
  });

  it("words what the apps did", () => {
    expect(rewoundAppsLine(undefined, undefined)).toBe("");
    expect(rewoundAppsLine(undefined, { id: "x", title: "Make “Plan”", turn: 2, why: "pending", reason: "" }))
      .toBe("“Make “Plan”” stays: it waits for your OK in Requests. ");
    expect(rewoundAppsLine(undefined, undefined, [{ id: "x", title: "Make “Plan”", turn: 2, why: "refused", reason: "That note changed since." }]))
      .toBe("“Make “Plan”” stays: That note changed since. ");
  });
});

describe("Going back through the apps", () => {
  it.each([true, false])("lists the note with a ticked box, takes it back with the files on the press, and Undo after a reload puts both back (Replay lab %s)", async (labsReplay) => {
    const s = await setup({ labsReplay });
    await openPanel(s.c);
    expect(rows().map((li) => li.textContent)).toEqual(["src/a.tsGoes back to how it was", "Move “Plan” to TrashIn Notes, undoing “Make “Plan””"]);
    // Listed once: not also as something that can't be undone.
    expect(panel()?.textContent).not.toContain("This can't be undone");
    expect(box("Plan").checked).toBe(true);
    // The check only read.
    expect(s.writes).toEqual([]);

    await click(inPanel("Go back"));
    await settleUntil(() => s.notes.get("n_plan") === "trash" && toastText().includes("Undid 1 change"));
    expect(s.files.get("src/a.ts")).toBe("v1");
    expect(ids(s.c)).toEqual(["m1", "i1"]);
    // Files first, then the note through Notes.
    expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1"]);
    expect(toastText()).toContain("Put back 1 file. Undid 1 change in Notes.");
    const stored = must(await s.c.store.getConversation("conv_1"), "stored");
    expect(stored.replayUndo?.apps?.map((d) => [d.id, d.again?.action])).toEqual([["r2:n1", "notes.restore.v1"]]);

    // A new view over the same storage: Undo comes from the record kept with the chat.
    s.c.dispose();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.open("conv_1"); });
    await show(c);
    await settleUntil(() => !!undoButton());
    expect(toastText()).toContain("Undid 1 change in Notes.");
    s.writes.length = 0;
    await click(undoButton());
    await settleUntil(() => toastText().includes("The chat is back"));
    expect(s.notes.get("n_plan")).toBe("live");
    expect(s.files.get("src/a.ts")).toBe("v3");
    expect(ids(c)).toEqual(["m1", "i1", "m2", "i2"]);
    // Notes first, then the file: the reverse of going back.
    expect(s.writes.map(([a]) => a)).toEqual(["notes.restore.v1", "editor.write.v1"]);
    expect(toastText()).toContain("The chat is back, with 1 file and 1 change as before.");
    expect(must(await c.store.getConversation("conv_1"), "stored").replayUndo).toBeUndefined();
  });

  it("unticked, the note stays and only the files go back, with nothing to put back through Notes", async () => {
    const s = await setup();
    await openPanel(s.c);
    await act(async () => { box("Plan").click(); await Promise.resolve(); });
    expect(rows()[1]?.textContent).toContain("Stays as it is now");
    await click(inPanel("Go back"));
    await settleUntil(() => !!undoButton());
    expect(s.notes.get("n_plan")).toBe("live");
    expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    expect(must(s.c.state.conv, "conv").replayUndo?.apps).toBeUndefined();
    expect(toastText()).not.toContain("Undid");
  });

  it("runs nothing through the apps that it was not told to", async () => {
    const s = await setup();
    expect((await s.c.rewindToMessage("m2")).ok).toBe(true);
    expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
  });

  it.each(["allowed", "denied"] as const)("where one of the person's rules asks first, it waits for the answer and goes by it: %s", async (status) => {
    const s = await setup();
    s.pending.add("notes.delete.v1");
    const waits: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      waits.push(url);
      s.pending.clear();
      return { ok: true, status: 200, json: async () => ({ request: { status, decidedBy: "user" } }) };
    });
    try {
      const r = await s.c.rewindToMessage("m2", { apps: ["r2:n1"] });
      expect(waits).toHaveLength(1);
      expect(s.toasts).toEqual(["One of your rules asks first. Answer in Requests and this goes on."]);
      expect(s.files.get("src/a.ts")).toBe("v1");
      if (status === "allowed") {
        expect(r.ok && r.apps?.done.map((d) => d.id)).toEqual(["r2:n1"]);
        expect(s.notes.get("n_plan")).toBe("trash");
      } else {
        expect(r.ok && r.apps?.refused).toMatchObject([{ id: "r2:n1", why: "refused" }]);
        expect(s.notes.get("n_plan")).toBe("live");
        await show(s.c);
        await settleUntil(() => !!undoButton());
        expect(toastText()).toContain("“Make “Plan”” stays: Denied in Requests.");
      }
    } finally { vi.unstubAllGlobals(); }
  });
});

it("honors the latest boxes and goes back once on a rapid confirm", async () => {
  const s = await setup();
  await openPanel(s.c);
  const go = vi.spyOn(s.c, "goBack");
  const confirm = must(inPanel("Go back"), "confirm");
  const files = box("src/a.ts"), note = box("Plan");
  await act(() => { files.click(); note.click(); confirm.click(); confirm.click(); });
  await settleUntil(() => !!undoButton());
  expect(go).toHaveBeenCalledExactlyOnceWith("m2", { keep: ["src/a.ts"], apps: [] });
  expect(s.files.get("src/a.ts")).toBe("v3");
  expect(s.notes.get("n_plan")).toBe("live");
  expect(s.writes).toEqual([]);
  expect(ids(s.c)).toEqual(["m1", "i1"]);
});

it("closing the Go back window retires its button, and asking again starts afresh", async () => {
  const s = await setup();
  await openPanel(s.c);
  const go = vi.spyOn(s.c, "goBack");
  const old = must(inPanel("Go back"), "confirm");
  await click(inPanel("Cancel"));
  await act(() => { old.click(); });
  expect(go).not.toHaveBeenCalled();
  expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
  expect(s.writes).toEqual([]);

  await act(() => s.c.askGoBack("m2"));
  await settleUntil(() => rows().length > 0);
  await click(inPanel("Go back"));
  await settleUntil(() => !!undoButton());
  expect(go).toHaveBeenCalledTimes(1);
  expect(ids(s.c)).toEqual(["m1", "i1"]);
});
