// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): ghost a rewind onto the real app in a split. In the world view a workspace file
// offers "Show beside in the Editor": one fresh read of the file (reads only), then the Editor is asked to show, read only
// in a pane beside the chat, what a rewind to that point would do to the file as it is now. Nothing is written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canGhost, ghostRewind, ghostShownText } from "../src/core/replay-ghost";
import { worldAt } from "../src/core/replay-world";
import type { Conversation, ConvItem, FileSnapshot, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string, before: string | undefined, after: string | undefined, at: number, o: Partial<FileSnapshot> = {}): FileSnapshot => ({
  action: "editor.write.v1", app: "dev.mini.editor", path, existed: before !== undefined,
  ...(before !== undefined ? { beforeContent: before } : {}), ...(after !== undefined ? { afterContent: after } : {}), at, ...o,
});
const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });

// Turn 1 changes nothing; turn 2 rewrites src/a.ts ("v1" → "v2"), makes src/new.ts and changes a note kept by id.
const runs = (): Run[] => [
  run("r1"),
  run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts"), tool("n1", "notes.update.v1", { title: "Edit the plan", risk: "write_local", input: { id: "n1" } })]),
];
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [
    snap("src/a.ts", "v1\n", "v2\n", 10),
    snap("src/new.ts", undefined, "made\n", 11),
    { action: "notes.update.v1", app: "dev.mini.notes", id: "n1", existed: true, beforeContent: "plan 1", afterContent: "plan 2", at: 12 },
  ] }],
  ...o,
});
const runMap = () => Object.fromEntries(runs().map((r) => [r.id, r]));
const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the ghost wrote to the store"); } });

/** A disk reader whose Editor holds `files`: only reads get through; anything else fails the test. */
function disk(files: Record<string, string>, opts: { unreadable?: boolean } = {}) {
  const calls: string[] = [];
  return {
    calls,
    store: store(),
    listTools: async () => [{ id: "editor.read.v1" }, { id: "notes.get.v1" }] as never,
    invoke: async (action: string, input: { path?: string }, _task: string, mode?: string) => {
      calls.push(`${action}:${mode}`);
      if (!/\.(read|get)\.v1$/.test(action)) throw new Error(`wrote with ${action}`);
      if (opts.unreadable) return { status: "denied", error: { code: "forbidden", message: "no" } } as never;
      return input.path && input.path in files ? { status: "ok", output: { content: files[input.path] } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
    },
  };
}

describe("Replay: what a rewind would do, as a review for the Editor", () => {
  it("diffs the file on disk now against the file as it was then, reading only", async () => {
    const c = chat();
    const at = await worldAt(store(), c, runMap(), { turn: 1 });
    const a = must(at.files.find((f) => f.label === "src/a.ts"));
    expect(a.path).toBe("src/a.ts");
    expect(canGhost(a)).toBe(true);
    const d = disk({ "src/a.ts": "v2\nedited by hand\n" });
    const g = await ghostRewind(d, c, at, a, { context: { workspace: "ws" } });
    if (!g.ok) throw new Error(g.reason);
    expect(g.base).toBe("disk");
    expect(g.review).toMatchObject({ kind: "rewind", where: "after turn 1", path: "src/a.ts", runId: "r1", workspace: "ws" });
    expect(g.review.id).toMatch(/^rewind:conv_1:[0-9a-f]{16}$/);
    expect(g.review.diff).toContain("-edited by hand");
    expect(g.review.diff).toContain("-v2");
    expect(g.review.diff).toContain("+v1");
    expect(d.calls).toEqual(["editor.read.v1:read"]);
    expect(ghostShownText(g, false)).toBe("Shown beside in the Editor: back to how it was after turn 1, 1 line added, 2 lines removed, from the file on disk now. Nothing was changed.");
    // Another disk gives another id, so the Editor never refuses it as a different review under the same id.
    const g2 = await ghostRewind(disk({ "src/a.ts": "v2\n" }), c, at, a);
    expect(g2.ok && g2.review.id).not.toBe(g.review.id);
  });

  it("shows a file made later as removed, and one gone from disk as made again", async () => {
    const c = chat();
    const at = await worldAt(store(), c, runMap(), { turn: 1 });
    const made = must(at.files.find((f) => f.label === "src/new.ts"));
    const g = await ghostRewind(disk({ "src/new.ts": "made\n" }), c, at, made);
    expect(g.ok && g.review.diff).toContain("-made");
    const a = must(at.files.find((f) => f.label === "src/a.ts"));
    const gone = await ghostRewind(disk({}), c, at, a);
    if (!gone.ok) throw new Error(gone.reason);
    expect(gone.base).toBe("missing");
    expect(gone.review.diff).toContain("+v1");
    expect(ghostShownText(gone, true)).toContain("Already shown beside in the Editor");
    expect(ghostShownText(gone, true)).toContain("from nothing on disk now");
  });

  it("falls back to how the chat left it when the disk can't be read, and says so", async () => {
    const c = chat();
    const at = await worldAt(store(), c, runMap(), { turn: 1 });
    const a = must(at.files.find((f) => f.label === "src/a.ts"));
    const g = await ghostRewind(disk({}, { unreadable: true }), c, at, a);
    if (!g.ok) throw new Error(g.reason);
    expect(g.base).toBe("left");
    expect(g.review.diff).toContain("-v2");
    expect(ghostShownText(g, false)).toContain("from how the chat left it, because Mini could not read it now");
  });

  it("shows nothing when a rewind would change nothing, and offers nothing for a note kept by id", async () => {
    const c = chat();
    const end = await worldAt(store(), c, runMap(), { turn: 2 });
    const a = must(end.files.find((f) => f.label === "src/a.ts"));
    const same = await ghostRewind(disk({ "src/a.ts": "v2\n" }), c, end, a);
    expect(same).toEqual({ ok: false, same: true, reason: "On disk it is already as it was then, so a rewind changes nothing here." });
    const note = must(end.files.find((f) => f.app.endsWith("notes")));
    expect(note.path).toBeUndefined();
    expect(canGhost(note)).toBe(false);
    expect((await ghostRewind(disk({}), c, end, note)).ok).toBe(false);
  });
});

// ---------------------------------------------------------------- end to end, through the controller and the Chat

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }, { id: "editor.open.v1", appId: "dev.mini.editor" }];
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const calls: [string, Record<string, unknown>][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string, input: Record<string, unknown>) => {
    calls.push([action, input]);
    const path = input.path as string;
    if (action === "editor.read.v1") return files.has(path) ? { status: "ok", output: { content: files.get(path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.open.v1") return { status: "ok", output: { opened: true, path, review: "shown" } };
    if (action === "editor.write.v1") { files.set(path, input.content as string); return { status: "ok", output: {} }; }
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
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as { action: string; input: Record<string, unknown> }; return invoke(arg.action, arg.input); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, files, calls };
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

async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2\n");
  s.files.set("src/new.ts", "made\n");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const key = async (el: Element | null | undefined, k: string) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
const fileRow = (label: string) => [...(world()?.querySelectorAll<HTMLElement>(".ag-replay-world-file") ?? [])].find((li) => li.querySelector(".p")?.textContent === label);
const ghostIn = (label: string) => fileRow(label)?.querySelector<HTMLElement>(".ag-replay-world-ghost");
const ghostButton = (label: string) => [...(ghostIn(label)?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("Show beside in the Editor"));

describe("Replay: Show beside in the Editor", () => {
  it("asks the Editor to show, read only, what rewinding to the point would do, and writes nothing", async () => {
    const { c, files, calls } = await setup();
    files.set("src/a.ts", "v2\nedited by hand\n");
    await act(() => render(<Chat c={c} />, root));
    await click(btn("Replay"));
    await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file"));
    await key(slider(), "Home");
    await settleUntil(() => heading().includes("after turn 1"));
    // A note kept by id has no Editor to show it in.
    expect(fileRow("notes/n1")).toBeTruthy();
    expect(ghostIn("notes/n1")).toBeFalsy();
    const press = ghostButton("src/a.ts");
    expect(press?.getAttribute("aria-describedby")).toBeTruthy();
    await click(press);
    await settleUntil(() => !!ghostIn("src/a.ts")?.textContent?.includes("Shown beside"));
    const open = calls.filter(([a]) => a === "editor.open.v1");
    expect(open).toHaveLength(1);
    const review = must(open[0])[1].review as Record<string, unknown>;
    expect(review).toMatchObject({ kind: "rewind", where: "after turn 1", path: "src/a.ts", workspace: "test" });
    expect(review.diff).toContain("-edited by hand");
    expect(review.diff).toContain("+v1");
    expect(ghostIn("src/a.ts")?.textContent).toContain("Shown beside in the Editor: back to how it was after turn 1");
    // Only reads and the Editor's read-only open: no write anywhere, and the files are as they were.
    expect(calls.map(([a]) => a).filter((a) => a !== "editor.read.v1" && a !== "editor.open.v1")).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2\nedited by hand\n");
    expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("says a rewind would change nothing at the end of the chat, and sends nothing", async () => {
    const { c, calls } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await click(btn("Replay"));
    await settleUntil(() => !!slider() && !!ghostButton("src/a.ts"));
    expect(heading()).toContain("after turn 2");
    await click(ghostButton("src/a.ts"));
    await settleUntil(() => !!ghostIn("src/a.ts")?.textContent?.includes("changes nothing"));
    expect(ghostIn("src/a.ts")?.textContent).toContain("On disk it is already as it was then, so a rewind changes nothing here.");
    expect(calls.some(([a]) => a === "editor.open.v1")).toBe(false);
  });

  it("refuses with the lab off and sends nothing", async () => {
    const { c, calls } = await setup({ labsReplay: false });
    const r = await c.replayGhost(must(c.state.conv, "conv"), "src/a.ts", { turn: 1 });
    expect(r).toEqual({ ok: false, error: "Replay is off." });
    expect(calls.some(([a]) => a === "editor.open.v1")).toBe(false);
  });

  it("says why when the Editor is not there", async () => {
    const { c, mini } = await setup();
    const base = mini.invoke;
    mini.invoke = async (action: string, input: Record<string, unknown>) => (action === "editor.open.v1" ? { status: "denied", error: { code: "not_found", message: "no app" } } : base(action, input));
    const r = await c.replayGhost(must(c.state.conv, "conv"), "src/a.ts", { turn: 1 });
    expect(r).toEqual({ ok: false, error: "The Editor isn't installed, so the change can't be reviewed there." });
  });
});
