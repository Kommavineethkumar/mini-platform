// @vitest-environment happy-dom
// Labs: Live board, the Agent's view against a REAL run. board-view.test.tsx builds run state by hand; here the state the
// strip renders is produced by the real core (the real Controller driving the real loop with a scripted model, edits
// delivered through the real `agent.run.board.v1` handler into the real inbox, the real persisted `Run` in the kv). Only
// Canvas is a fake: it answers the two `canvas.liveboard.*` actions.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boardStatus } from "../src/core/liveboard/view";
import type { Run } from "../src/core/types";
import worker from "../src/worker";
import { BoardStrip, stripRun } from "../src/ui/BoardStrip";
import { boardLine, boardNotes } from "../src/ui/boardModel";
import { Controller } from "../src/ui/controller";
import { action } from "./fake";
import { call, fakeCtx, ON, say } from "./liveboardHost";

const LINK = "mini://open?app=dev.mini.canvas&view=main&go=f1&ws=test";
// What the host offers: the user's tools, and Canvas (whose app id is how the view knows the board can be opened).
const ACTIONS = [action("notes.create.v1", "local"), action("mail.send.v1", "external"), action("canvas.liveboard.apply.v1", "local")];
const TODO = { items: [{ text: "Read the notes", status: "in_progress" }, { text: "Send it", status: "pending" }, { text: "Wrap up", status: "pending" }] };
const edit = (id: string) => ({ id, by: { id: "u_2", name: "Ravi" }, at: 5, kind: "change", after: "Skip the draft, send the short version" });

type Slot = { present: boolean; value?: unknown };
type CapArg = { key: string; expected: Slot; replacement: Slot; action: string; input: unknown };
type Chunks = unknown[];
type Step = (n: number) => Chunks | Promise<Chunks>;

/** A gate the test holds closed: a scripted reply that awaits `wait` stops the run at that moment. */
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((r) => { open = r; });
  return { wait, open };
}

function stub(settings: Record<string, unknown>, script: Step[]) {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const calls: { action: string; input: unknown }[] = [];
  const canvas = { answer: (_action: string): unknown => ({ applied: true, frame: "f1", link: LINK }) };
  const act1 = (name: string, input: unknown) => {
    calls.push({ action: name, input });
    if (!name.startsWith("canvas.liveboard.")) return { status: "ok", output: { ok: true } };
    return { status: "ok", output: canvas.answer(name) };
  };
  vi.stubGlobal("fetch", async (url: string, o?: { body?: string }) => {
    if (!String(url).endsWith("/api/v1/actions/invoke")) return { ok: false, status: 404, json: async () => ({ error: { code: "not_found" } }) };
    const body = JSON.parse(o?.body ?? "{}");
    return { ok: true, status: 200, json: async () => act1(body.action, body.input) };
  });
  let n = 0;
  const mini = {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: CapArg) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return act1(arg.action, arg.input);
      if (cap === "actions.invoke" && op === "list") return { actions: ACTIONS };
      return { actions: [] };
    },
    capStream: async function* () { const step = script[n]; const chunks = step ? await step(n) : say("Done."); n++; yield* chunks as never[]; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, toastError() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (name: string, input: unknown) => act1(name, input),
  };
  return { mini, data, views, calls, canvas };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 15000) {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await tick(10);
  if (!ok()) throw new Error("timed out waiting");
}

let host: HTMLElement | undefined;
let live: Controller | undefined;
let off: (() => void) | undefined;
afterEach(async () => {
  off?.(); off = undefined;
  vi.unstubAllGlobals();
  if (host) { render(null, host); host.remove(); host = undefined; }
  if (live) { await live.session.idle().catch(() => undefined); live = undefined; }
}, 30000);

/** A real Controller on the stub, with the strip mounted the way the app mounts it: redrawn on every controller update. */
async function boot(script: Step[], settings: Record<string, unknown> = { labsLiveBoard: true, liveBoard: "always" }) {
  const st = stub(settings, script);
  const c = new Controller(st.mini as never, init);
  live = c;
  await c.load();
  host = document.createElement("div");
  document.body.appendChild(host);
  const el = host;
  const renders = { count: 0 };
  const paint = () => { renders.count++; void act(async () => { render(h(BoardStrip, { c, s: c.state }), el); }); };
  off = c.subscribe(paint);
  await act(async () => { render(h(BoardStrip, { c, s: c.state }), el); });
  return { ...st, c, el, renders };
}

const runKey = (data: Map<string, unknown>) => [...data.keys()].find((k) => k.startsWith("run:"));
const runIdOf = (data: Map<string, unknown>) => (runKey(data) ?? "").slice(4);
const persisted = (data: Map<string, unknown>): Run => {
  const k = runKey(data);
  const r = k ? (data.get(k) as Run | undefined) : undefined;
  if (!r) throw new Error("No run was saved.");
  return r;
};
/** People's edits, through the real handler and the real inbox (a second host context over the same storage). */
const deliver = (data: Map<string, unknown>, ...ids: string[]) => worker["agent.run.board.v1"]({ task: runIdOf(data), edits: ids.map(edit) }, fakeCtx(() => [], ON, data).ctx as never);
const shownText = (el: HTMLElement) => el.textContent ?? "";
const bd = (c: Controller) => boardStatus(stripRun(c.state));

describe("Live board: the Agent's view against a real run", () => {
  it("renders the holding text when an unanswered edit meets a call that cannot be undone, and opens the pane once", async () => {
    const release = gate();
    const reached = gate();
    const { c, el, data, views, renders, calls } = await boot([
      () => call("t1", "todo", TODO),
      async () => { await deliver(data, "e1"); return call("t2", "mail__send__v1", { text: "long" }); },
      async () => { reached.open(); await release.wait; return call("t3", "board_respond", { edit: "e1", verdict: "follow" }); },
      () => call("t4", "mail__send__v1", { text: "short" }),
    ]);
    await c.send("Reply to Ravi");
    await until(() => (bd(c)?.held.length ?? 0) > 0);
    await reached.wait;
    await until(() => shownText(el).includes("Paused on the board"));
    const real = persisted(data);
    expect(real.liveBoard?.held).toHaveLength(1);
    // the edit is still unanswered, and the persisted run says so
    expect(bd(c)?.open).toBe(1);
    expect(shownText(el)).toContain("Paused on the board: a step is held until an edit made there is answered.");
    expect(shownText(el)).toContain(boardLine(stripRun(c.state), c.state.contexts));
    // the hold stopped the send
    expect(calls.some((x) => x.action === "mail.send.v1")).toBe(false);
    // The pane opened when the frame arrived, once, across all those updates.
    await until(() => views.length > 0);
    expect(renders.count).toBeGreaterThan(3);
    expect(views).toEqual([{ app: "dev.mini.canvas", view: "main", slot: "pane", params: { go: "f1", ws: "test", board: expect.stringMatching(/^canvas\.session\./) }, arrive: "glow" }]);
    release.open();
    await c.session.idle();
    expect(views).toHaveLength(1);
    expect(persisted(data).liveBoard?.held).toEqual([]);
  }, 60000);

  it("renders the waiting-for-the-owner text when an edit is answered owner", async () => {
    const release = gate();
    const reached = gate();
    const { c, el, data } = await boot([
      () => call("t1", "todo", TODO),
      async () => { await deliver(data, "e1"); return call("t2", "notes__create__v1", { text: "a" }); },
      () => call("t3", "board_respond", { edit: "e1", verdict: "owner", reason: "This changes what was agreed." }),
      async () => { reached.open(); await release.wait; return say("Carrying on."); },
    ]);
    await c.send("Reply to Ravi");
    await reached.wait;
    await until(() => (bd(c)?.waitingOwner ?? 0) === 1);
    await until(() => shownText(el).includes("waiting for your answer"));
    expect(persisted(data).liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([["e1", "owner"]]);
    expect(boardNotes(stripRun(c.state))).toEqual(["An edit on the board is waiting for your answer."]);
    expect(shownText(el)).toContain("An edit on the board is waiting for your answer.");
    release.open();
    await c.session.idle();
  }, 60000);

  it("renders the paused text when Canvas does not apply the drawing (the board is not open)", async () => {
    const release = gate();
    const reached = gate();
    const { c, el, data, canvas, views } = await boot([
      () => call("t1", "todo", TODO),
      async () => { reached.open(); await release.wait; return say("Carrying on."); },
    ]);
    canvas.answer = () => ({ applied: false });
    try {
      c.setBoardChoice({ board: { ws: "test" } });
      await c.send("Plan the launch");
      await reached.wait;
      await until(() => bd(c)?.lastApply?.applied === false);
      await until(() => shownText(el).includes("The board is not being drawn"));
      expect(persisted(data).liveBoard?.lastApply).toMatchObject({ applied: false, reason: "unavailable" });
      expect(shownText(el)).toContain("Open the board to let the Agent draw when it next updates the plan.");
      expect(shownText(el)).toContain(boardLine(stripRun(c.state), c.state.contexts));
      expect(views).toEqual([]);
      const open = [...el.querySelectorAll("button")].find(button => button.textContent === "Open board");
      expect(open).toBeDefined();
      await act(async () => { open?.click(); });
      expect(views).toEqual([{ app: "dev.mini.canvas", view: "main", slot: "pane", params: { ws: "test" } }]);
    } finally {
      release.open();
      await c.session.idle();
    }
  }, 60000);

  it("does not open the pane again after Close board, however many updates follow", async () => {
    const release = gate();
    const reached = gate();
    const { c, el, data, views, renders } = await boot([
      () => call("t1", "todo", TODO),
      async () => { reached.open(); await release.wait; return call("t2", "notes__create__v1", { text: "a" }); },
      () => call("t3", "notes__create__v1", { text: "b" }),
      () => call("t4", "notes__create__v1", { text: "c" }),
    ]);
    await c.send("Plan the launch");
    await reached.wait;
    await until(() => !!bd(c)?.frame);
    await until(() => views.length > 0, 3000);
    expect(views).toHaveLength(1);
    const close = [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Close board");
    if (!close) throw new Error(`No Close board button in: ${shownText(el)}`);
    await act(async () => { close.click(); });
    release.open();
    await until(() => bd(c)?.closed === true);
    await c.session.idle();
    expect(persisted(data).liveBoard).toMatchObject({ closed: true });
    expect(shownText(el)).toContain("Board closed.");
    expect(renders.count).toBeGreaterThan(4);
    expect(views).toHaveLength(1);
    expect(c.openBoard(runIdOf(data), true)).toBe(false);
    expect(views).toHaveLength(1);
  }, 60000);
});
