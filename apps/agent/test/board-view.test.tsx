// @vitest-environment happy-dom
// Labs: Live board (labsLiveBoard), the Agent's view of it: the strip's words and controls (ui/boardModel.ts), then the
// strip and the controller against a faked Canvas (the two `canvas.liveboard.*` actions answered by the test).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APPLY_ACTION, READ_ACTION, boardInboxKey } from "../src/core/liveboard";
import type { LiveBoardState } from "../src/core/liveboard/types";
import type { Run } from "../src/core/types";
import { BoardStrip, stripRun } from "../src/ui/BoardStrip";
import { CONTINUE_TEXT, BOARD_NOTE, boardControls, boardLabOn, boardLine, boardMode, boardName, boardNotes, boardPane, boardPhase, boardPicks, boardWhy, hasChoice, pickKey } from "../src/ui/boardModel";
import { Controller } from "../src/ui/controller";

const LINK = "mini://open?app=dev.mini.canvas&view=main&go=f1&ws=test";
const board = (o: Partial<LiveBoardState> = {}): LiveBoardState => ({ on: true, mode: "auto", startedBy: "plan", edits: [], resolves: [], held: [], ...o } as unknown as LiveBoardState);
const run = (liveBoard?: LiveBoardState, o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "Ship it", prompt: "p", status: "running", startedAt: 1, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: {}, ...(liveBoard ? { liveBoard } : {}), ...o } as Run);
const edit = (id: string, state: string) => ({ edit: { id, by: { id: "u", name: "Asha" }, at: 1, kind: "change" }, state });
const contexts = [{ workspace: "w1", workspaceName: "Design", projects: [{ id: "p1", name: "Atlas" }] }];

describe("Live board: the switch and the setting", () => {
  it("is off unless the Labs setting is exactly true, and reads the mode", () => {
    expect(boardLabOn(undefined)).toBe(false);
    expect(boardLabOn({ labsLiveBoard: "true" })).toBe(false);
    expect(boardLabOn({ labsLiveBoard: true })).toBe(true);
    expect(boardMode({})).toBe("ask");
    expect(boardMode({ liveBoard: "auto" })).toBe("auto");
    expect(boardMode({ liveBoard: "ask" })).toBe("ask");
  });
});

describe("Live board: what the strip says", () => {
  it("has nothing to say about a run without a board", () => {
    expect(boardPhase(run())).toBe("none");
    expect(boardLine(run())).toBe("");
  });

  it("names the board and why it started", () => {
    const r = run(board({ frame: "f1", link: LINK, board: { ws: "w1", prj: "p1" } }));
    expect(boardPhase(r)).toBe("drawing");
    expect(boardLine(r, contexts)).toBe("Drawing this task on the Atlas project's board.");
    expect(boardWhy(r)).toBe("Started because the plan has several steps. It is this task's project board.");
    expect(boardName({ ws: "w1" }, contexts)).toBe("the Design workspace's board");
    expect(boardName(undefined, contexts)).toBe("this workspace's board");
    expect(boardWhy(run(board({ startedBy: "person", frame: "f1" })))).toMatch(/^Started because you asked for it\. It is the board of the workspace/);
  });

  it("says paused when a step is held on an edit", () => {
    const r = run(board({ frame: "f1", held: ["s2"] }));
    expect(boardPhase(r)).toBe("paused");
    expect(boardLine(r)).toMatch(/^Paused on the board: a step is held/);
    expect(boardLine(run(board({ frame: "f1", held: ["s2", "s3"] })))).toMatch(/2 steps are held/);
  });

  it("says which edits are waiting for the owner and which the Agent is still considering", () => {
    const r = run(board({ frame: "f1", edits: [edit("e1", "owner"), edit("e2", "new"), edit("e3", "shown"), edit("e4", "follow")] as never }));
    expect(boardNotes(r)).toEqual(["An edit on the board is waiting for your answer.", "The Agent is considering 2 edits made on the board."]);
    expect(boardNotes(run(board({ closed: true, on: false })))).toEqual([]);
  });

  it("uses historical rather than active wording for unanswered board edits after the run ends", () => {
    const b = board({ frame: "f1", edits: [edit("e1", "owner"), edit("e2", "new"), edit("e3", "shown"), edit("e4", "follow")] as never });
    for (const status of ["done", "error", "stopped", "interrupted"] as const) {
      expect(boardNotes(run(b, { status }))).toEqual(["3 board edits were left unanswered when the task ended."]);
    }
    expect(boardNotes(run(board({ frame: "f1", edits: [edit("e1", "owner")] as never }), { status: "done" }))).toEqual(["One board edit was left unanswered when the task ended."]);
    expect(boardNotes(run(board({ frame: "f1" }), { status: "done" }))).toEqual([]);
    expect(boardNotes(run(b, { status: "waiting" }))).toEqual(["An edit on the board is waiting for your answer.", "The Agent is considering 2 edits made on the board."]);
  });

  it("says refused, missing, failed and closed", () => {
    const at = (reason: string, error?: string) => run(board({ lastApply: { at: 1, applied: false, reason, ...(error ? { error } : {}) } as never }));
    expect(boardPhase(at("denied"))).toBe("refused");
    expect(boardLine(at("denied"))).toMatch(/did not allow/);
    expect(boardPhase(at("unavailable"))).toBe("missing");
    expect(boardLine(at("unavailable"))).toMatch(/Canvas pane is closed, or Canvas is not installed/);
    expect(boardLine(at("unavailable", "Still waiting for permission to draw on the board."))).toMatch(/waits for your yes/);
    expect(boardLine(at("error", "boom"))).toMatch(/did not reach the board: boom/);
    const closed = run(board({ on: false, closed: true, frame: "f1" }));
    expect(boardPhase(closed)).toBe("closed");
    expect(boardLine(closed)).toMatch(/^Board closed/);
    expect(boardPhase(run(board({ frame: "f1" }), { status: "done" }))).toBe("done");
  });

  it("offers each control only when it can act", () => {
    expect(boardControls(run())).toEqual({ open: false, continueFrom: false });
    expect(boardControls(run(board({ frame: "f1", link: LINK })))).toEqual({ open: true, continueFrom: false });
    expect(boardControls(run(board({ on: false, closed: true, frame: "f1", link: LINK })))).toEqual({ open: true, continueFrom: false });
    expect(boardControls(run(board({ frame: "f1", link: LINK }), { status: "done" }))).toEqual({ open: true, continueFrom: true });
    expect(boardControls(run(undefined, { status: "done" })).continueFrom).toBe(false);
    const unavailable = board({ lastApply: { at: 1, applied: false, reason: "unavailable" } });
    const ended = run(unavailable, { status: "done" });
    expect(boardControls(ended).open).toBe(false);
    expect(boardLine(ended)).toContain("The task ended before its last drawing was confirmed.");
    expect(boardControls(run({ ...unavailable, closed: true })).open).toBe(false);
    expect(boardControls(run(board({ lastApply: { at: 1, applied: false, reason: "denied" } }))).open).toBe(false);
  });
});

describe("Live board: the picker and the pane", () => {
  it("offers the Agent's pick, then each workspace's and project's board, and says a new board is not possible", () => {
    expect(boardPicks(null).map((p) => p.key)).toEqual(["auto"]);
    const picks = boardPicks(contexts);
    expect(picks.map((p) => [p.key, p.board])).toEqual([["auto", undefined], ["ws:w1", { ws: "w1" }], ["prj:w1:p1", { ws: "w1", prj: "p1" }]]);
    expect(picks[2]?.label).toBe("Design › Atlas: shared board");
    expect(pickKey(undefined)).toBe("auto");
    expect(pickKey({ ws: "w1", prj: "p1" })).toBe("prj:w1:p1");
    expect(BOARD_NOTE).toMatch(/only on this device/);
    expect(hasChoice({})).toBe(false);
    expect(hasChoice({ board: { ws: "w1" } })).toBe(true);
  });

  it("opens Canvas's own link as a pane, and nothing else from a link", () => {
    expect(boardPane(LINK)).toEqual({ app: "dev.mini.canvas", view: "main", slot: "pane", params: { go: "f1", ws: "test" } });
    expect(boardPane("mini://open?app=dev.mini.other&view=main&go=f1", { ws: "w1" })).toEqual({ app: "dev.mini.canvas", view: "main", slot: "pane", params: { ws: "w1" } });
    expect(boardPane("https://example.com/?go=f1").params).toEqual({});
    expect(boardPane("mini://open?app=dev.mini.canvas&go=a%20b<script>&prj=p1").params).toEqual({ prj: "p1" });
    expect(boardPane(undefined, { ws: "w1", prj: "p1" }).params).toEqual({ ws: "w1", prj: "p1" });
  });
});

// ---- The strip and the controller, with Canvas faked ----

type Slot = { present: boolean; value?: unknown };
/** What the fake's capabilities are called with: a compare-and-exchange on the store, or an action invoke. */
type CapArg = { key: string; expected: Slot; replacement: Slot; action: string; input: unknown };

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const views: unknown[] = [];
  const calls: { action: string; input: unknown }[] = [];
  const notes: string[] = [];
  let gate: Promise<void> | undefined;
  /** What the model does, turn by turn; when it is used up, it says "On it." */
  const script: unknown[][] = [];
  const canvas = { answer: (action: string, _input: unknown): unknown => (action === APPLY_ACTION ? { applied: true, frame: "f1", link: LINK } : { frames: [] }), status: "ok" };
  // The run reaches Canvas through whichever route the platform picks (the SDK's invoke, the capability when the run
  // carries a mode, or the host's HTTP route when the chat is scoped): all three end in this one fake.
  const act = (action: string, input: unknown) => {
    calls.push({ action, input });
    if (!action.startsWith("canvas.liveboard.")) return { status: "ok", output: {} };
    return canvas.status === "ok" ? { status: "ok", output: canvas.answer(action, input) } : { status: canvas.status, error: { code: canvas.status === "denied" ? "forbidden" : "not_found" } };
  };
  vi.stubGlobal("fetch", async (url: string, o?: { body?: string }) => {
    if (!String(url).endsWith("/api/v1/actions/invoke")) return { ok: false, status: 404, json: async () => ({ error: { code: "not_found" } }) };
    const body = JSON.parse(o?.body ?? "{}");
    return { ok: true, status: 200, json: async () => act(body.action, body.input) };
  });
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      const set = listeners.get(ev) ?? new Set<(v: unknown) => void>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: CapArg) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return act(arg.action, arg.input);
      return { actions: [] };
    },
    capStream: async function* () { if (gate) await gate; const turn = script.shift(); if (turn) { yield* turn; return; } yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { notes.push(t); }, toastError(t: string) { notes.push(t); }, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: unknown) => act(action, input),
  };
  /** Hold the model's reply, so the run stays going until `release()`. */
  const hold = () => { let release!: () => void; gate = new Promise<void>((r) => { release = r; }); return () => { gate = undefined; release(); }; };
  return { mini, data, views, calls, canvas, hold, notes, script };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await tick(10);
  if (!ok()) throw new Error("timed out waiting");
}

let host: HTMLElement | undefined;
let live: Controller | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  if (host) { render(null, host); host.remove(); host = undefined; }
  if (live) { await live.session.idle().catch(() => undefined); live = undefined; }
});

async function boot(settings: Record<string, unknown>) {
  const st = stub(settings);
  const c = new Controller(st.mini as never, init);
  live = c;
  await c.load();
  return { ...st, c };
}

async function show(c: Controller): Promise<HTMLElement> {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); }
  const el = host;
  await act(async () => { render(h(BoardStrip, { c, s: c.state }), el); });
  return el;
}
const findButton = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const button = (el: HTMLElement, text: string): HTMLButtonElement => {
  const b = findButton(el, text);
  if (!b) throw new Error(`No "${text}" button in: ${el.textContent}`);
  return b;
};
const pick = (el: HTMLElement, name: "Chat" | "Canvas") => button(el, name);
/** Which side the Chat | Canvas switch is on. */
const side = (el: HTMLElement) => ["Chat", "Canvas"].find((n) => { const b = findButton(el, n); return (b?.getAttribute("aria-pressed") ?? b?.getAttribute("aria-checked") ?? b?.getAttribute("aria-selected")) === "true"; });
const lastRun = (c: Controller): Run => {
  const r = stripRun(c.state);
  if (!r) throw new Error("The strip has no run to show.");
  return r;
};

describe("Live board: the Agent's view", () => {
  it("shows nothing and adds nothing to a run while the Labs switch is off", async () => {
    const { c, calls } = await boot({});
    expect((await show(c)).innerHTML).toBe("");
    await c.send("Do the thing");
    await c.session.idle();
    expect(stripRun(c.state)?.liveBoard).toBeUndefined();
    expect(calls.filter((x) => x.action.startsWith("canvas."))).toEqual([]);
    expect((await show(c)).innerHTML).toBe("");
  });

  it("a chat stays a chat until the person switches it to Canvas, and then stays on Canvas", async () => {
    const { c, calls, data, views, hold } = await boot({ labsLiveBoard: true });
    expect(side(await show(c))).toBe("Chat");
    await c.send("What is the capital of Peru?");
    await c.session.idle();
    expect(calls.filter((x) => x.action.startsWith("canvas."))).toEqual([]);
    expect(views).toEqual([]);

    await act(async () => { pick(await show(c), "Canvas").click(); });
    expect(side(await show(c))).toBe("Canvas");
    const release = hold();
    await c.send("Plan the launch");
    await until(() => !!stripRun(c.state)?.liveBoard?.frame);
    expect(c.state.boardChoice).toBeUndefined();
    expect(stripRun(c.state)?.liveBoard).toMatchObject({ on: true, startedBy: "person", frame: "f1", link: LINK });
    expect(side(await show(c))).toBe("Canvas");
    expect(data.get(`liveboard:has:${lastRun(c).conversationId}`)).toBe(1); // so that deleting the chat deletes its board
    release();
    await c.session.idle();

    // A short follow-up stays on Canvas without a new, empty drawing of its own.
    const drawn = calls.filter((x) => x.action === APPLY_ACTION).length;
    await c.send("Thanks");
    await c.session.idle();
    expect(calls.filter((x) => x.action === APPLY_ACTION)).toHaveLength(drawn);
    expect(side(await show(c))).toBe("Canvas");
    expect(c.state.conv?.canvas).toBe(true);

    await act(async () => { pick(await show(c), "Chat").click(); });
    await c.send("And the weather there?");
    await c.session.idle();
    expect(c.state.conv?.canvas).toBe(false);
    expect(side(await show(c))).toBe("Chat");
  });

  it("asking for a drawing in words does what the switch does, and the board opens by itself", async () => {
    const { c, views, script } = await boot({ labsLiveBoard: true });
    await act(async () => { pick(await show(c), "Canvas").click(); });
    await c.send("Hello");
    await c.session.idle();
    await act(async () => { pick(await show(c), "Chat").click(); });
    await until(() => c.state.conv?.canvas === false);

    script.push([{ type: "tool_use", id: "t1", name: "board_open", input: {} }, { type: "done", stopReason: "tool_use" }]);
    script.push([{ type: "tool_use", id: "t2", name: "board_draw", input: { board: { title: "An index", goal: "Learn how an index finds a row", picture: { title: "One query", parts: [{ id: "q", kind: "part", title: "A query" }], links: [] } } } }, { type: "done", stopReason: "tool_use" }]);
    await c.send("Draw how a database index works, I want to learn it");
    await until(() => !!stripRun(c.state)?.liveBoard?.frame);
    await c.session.idle();
    expect(stripRun(c.state)?.liveBoard).toMatchObject({ on: true, startedBy: "person" });
    expect(c.state.conv?.canvas).toBe(true);
    expect(side(await show(c))).toBe("Canvas");
    expect(c.openBoard(lastRun(c).id, true) || views.length > 0).toBe(true);
  });

  it("Chat keeps a task off the board even when the setting draws every task", async () => {
    const { c, calls } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    expect(side(await show(c))).toBe("Canvas");
    await act(async () => { pick(await show(c), "Chat").click(); });
    await c.send("Plan the launch");
    await c.session.idle();
    expect(calls.filter((x) => x.action.startsWith("canvas."))).toEqual([]);
  });

  it("keeps the side with its chat: another chat and a queued message do not change it", async () => {
    const { c, calls } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    const drawn = () => calls.filter((x) => x.action === APPLY_ACTION).length;
    await act(async () => { pick(await show(c), "Chat").click(); });
    await c.send("one");
    await c.send("two");
    await c.session.idle();
    expect(drawn()).toBe(0);
    const plain = c.state.conv?.id as string;
    c.newChat();
    expect(side(await show(c))).toBe("Canvas");
    await c.open(plain);
    expect(side(await show(c))).toBe("Chat");
    await act(async () => { pick(await show(c), "Canvas").click(); });
    await until(() => c.state.conv?.canvas === true);
    expect(c.state.boardChoice).toEqual({ draw: true, chat: plain });
    c.newChat();
    await act(async () => { pick(await show(c), "Chat").click(); });
    await c.send("three");
    await c.session.idle();
    expect(drawn()).toBe(0);
  });

  it("a message to a running task still steers it in a chat that was switched, and an old checklist draws nothing", async () => {
    const { c, calls, hold } = await boot({ labsLiveBoard: true });
    await act(async () => { pick(await show(c), "Canvas").click(); });
    await c.send("Plan the launch");
    await c.session.idle();
    const id = c.state.conv?.id as string, drawn = calls.filter((x) => x.action === APPLY_ACTION).length;
    await c.store.modifyConversation(id, (x) => { x.todo = ["a", "b", "c"].map((t) => ({ id: t, text: t, status: "done" })) as never; });
    const release = hold(), send = vi.spyOn(c.session, "send");
    await c.send("Thanks");
    await until(() => c.state.session.running);
    await c.send("In blue, please", { how: "steer" });
    expect(send.mock.calls.map((x) => (x[3] as { liveBoard?: unknown } | undefined)?.liveBoard)).toEqual([undefined, undefined]);
    release();
    await c.session.idle();
    expect(calls.filter((x) => x.action === APPLY_ACTION)).toHaveLength(drawn);
  });

  it("offers Canvas once a task has several steps, and only says so", async () => {
    const { c, views } = await boot({ labsLiveBoard: true });
    const r = run(undefined, { conversationId: "x", todo: ["a", "b", "c"].map((id) => ({ id, text: id, status: "pending" })) as never });
    c.state.runs[r.id] = r;
    (c.state as { session: unknown }).session = { ...c.state.session, running: true, runId: r.id };
    expect((await show(c)).textContent).toContain("This task has 3 steps. Canvas can show them.");
    expect(views).toEqual([]);
  });

  it("says when a board comes, once Canvas is picked with no task going", async () => {
    const { c } = await boot({ labsLiveBoard: true });
    expect((await show(c)).textContent).not.toContain("The next task");
    c.setBoardChoice({ draw: true });
    expect((await show(c)).textContent).toContain("The next task in this chat is drawn on a board, which opens beside it.");
  });

  it("without the toggle, an Only-when-I-ask run draws nothing", async () => {
    const { c, calls } = await boot({ labsLiveBoard: true, liveBoard: "ask" });
    await c.send("Plan the launch");
    await c.session.idle();
    expect(calls.filter((x) => x.action === APPLY_ACTION)).toEqual([]);
    expect(stripRun(c.state)?.liveBoard?.on ?? false).toBe(false);
  });

  it("opens the board's pane once when a board starts, and not again after it is closed", async () => {
    const { c, views, hold } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    const release = hold();
    await c.send("Plan the launch");
    await until(() => !!stripRun(c.state)?.liveBoard?.frame);
    const el = await show(c);
    expect(el.textContent).toContain("Drawing this task on");
    expect(el.textContent).toContain("Started because your setting draws every task.");
    expect(views).toEqual([{ app: "dev.mini.canvas", view: "main", slot: "pane", params: { go: "f1", ws: "test", board: expect.stringMatching(/^canvas\.session\.[a-z0-9-]+$/) }, arrive: "glow" }]);
    // The person closes the pane; the strip renders again as the run moves on and does not bring it back.
    render(null, el);
    await show(c);
    expect(c.openBoard(lastRun(c).id, true)).toBe(false);
    expect(views).toHaveLength(1);
    // "Open board" is the person's own way back.
    await act(async () => { button(el, "Open board").click(); });
    expect(views).toHaveLength(2);
    // Only the pane that opened by itself asks for the light; one the person pressed for opens as any other.
    expect(views[1]).not.toHaveProperty("arrive");
    release();
    await c.session.idle();
  });

  it("lets a running task open its intended board when no frame link has arrived", async () => {
    const { c, views, canvas, hold } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    const answer = canvas.answer;
    canvas.answer = (action, input) => action === APPLY_ACTION ? { applied: false } : answer(action, input);
    c.setBoardChoice({ board: { ws: "test", prj: "launch" } });
    const release = hold();
    try {
      await c.send("Plan the launch");
      await until(() => boardPhase(stripRun(c.state)) === "missing");
      expect(lastRun(c).liveBoard?.link).toBeUndefined();
      const el = await show(c);
      expect(el.textContent).toContain("Canvas pane is closed");
      expect(views).toEqual([]); // A missing frame does not open anything by itself.
      await act(async () => { button(el, "Open board").click(); });
      expect(views).toEqual([{ app: "dev.mini.canvas", view: "main", slot: "pane", params: { ws: "test", prj: "launch" } }]);
    } finally {
      release();
      await c.session.idle();
    }
  });

  it("the switch asks the running task to stop drawing or to draw, at its next step", async () => {
    const { c, data, hold } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    const release = hold();
    await c.send("Plan the launch");
    await until(() => !!stripRun(c.state)?.liveBoard?.frame);
    const id = lastRun(c).id;
    const el = await show(c);
    expect(side(el)).toBe("Canvas");
    await act(async () => { pick(el, "Chat").click(); });
    await until(() => !!(data.get(boardInboxKey(id)) as { request?: unknown } | undefined)?.request);
    expect((data.get(boardInboxKey(id)) as { request: { cmd: string } }).request).toMatchObject({ cmd: "close" });
    expect(await c.askBoard(id, "draw")).toBe(true);
    expect((data.get(boardInboxKey(id)) as { request: { cmd: string } }).request).toMatchObject({ cmd: "draw" });
    release();
    await c.session.idle();
    // Once the task has ended there is nothing to ask.
    expect(await c.askBoard(id, "close")).toBe(false);
  });

  it("a running task without a board can be switched to Canvas", async () => {
    const { c, data, hold } = await boot({ labsLiveBoard: true, liveBoard: "ask" });
    const release = hold();
    await c.send("Plan the launch");
    await until(() => !!stripRun(c.state) && c.state.session.running);
    const id = lastRun(c).id;
    const el = await show(c);
    expect(side(el)).toBe("Chat");
    await act(async () => { pick(el, "Canvas").click(); });
    await until(() => !!(data.get(boardInboxKey(id)) as { request?: unknown } | undefined)?.request);
    expect((data.get(boardInboxKey(id)) as { request: { cmd: string } }).request).toMatchObject({ cmd: "draw" });
    release();
    await c.session.idle();
  });

  it("Continue from this board starts a follow-up that reads the earlier task's frame", async () => {
    const { c, calls } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    await c.send("Plan the launch");
    await c.session.idle();
    const first = lastRun(c);
    expect(first.liveBoard?.frame).toBe("f1");
    const el = await show(c);
    expect(el.textContent).toContain("Edits there no longer steer it.");
    const follow = vi.spyOn(c, "continueFromBoard");
    await act(async () => {
      const proceed = button(el, "Continue from this board");
      proceed.click();
      proceed.click();
    });
    expect(follow).toHaveBeenCalledExactlyOnceWith(first.id);
    await until(() => calls.some((x) => x.action === READ_ACTION));
    await c.session.idle();
    expect(calls.find((x) => x.action === READ_ACTION)?.input).toMatchObject({ task: first.id });
    const next = lastRun(c);
    expect(next.id).not.toBe(first.id);
    expect(next.prompt).toContain(CONTINUE_TEXT);
    expect(next.liveBoard).toMatchObject({ on: true, startedBy: "person" });
  });

  it.each(["unavailable", "error", "denied"] as const)("keeps a finished board with an unconfirmed last update closed until explicitly opened (%s)", async reason => {
    const { c, views, calls } = await boot({ labsLiveBoard: true, liveBoard: "always" });
    await c.send("Plan the launch");
    await c.session.idle();
    const saved = lastRun(c);
    expect(saved.status).toBe("done");
    expect(saved.liveBoard?.link).toBe(LINK);
    c.state.runs[saved.id] = { ...saved, liveBoard: board({ frame: "f1", link: LINK, lastApply: { at: 2, reason, applied: false } }) };
    const before = calls.length;
    const el = await show(c);
    expect(views).toEqual([]);
    expect(el.textContent).toContain("The board may be out of date.");
    expect(el.textContent).not.toMatch(/tries again|carries on|pane is closed|not installed/);
    await act(async () => { button(el, "Open board").click(); });
    expect(views).toEqual([{ app: "dev.mini.canvas", view: "main", slot: "pane", params: { go: "f1", ws: "test" } }]);
    expect(calls).toHaveLength(before);
  });

  it("says so when Canvas refuses, and when it is not there", async () => {
    const a = await boot({ labsLiveBoard: true, liveBoard: "always" });
    a.canvas.status = "denied";
    await a.c.send("Plan the launch");
    await a.c.session.idle();
    expect(boardPhase(lastRun(a.c))).toBe("refused");
    expect((await show(a.c)).textContent).toContain("Canvas did not allow the Agent to draw on the board.");
    expect(a.views).toEqual([]);
    if (host) render(null, host);
    await a.c.session.idle();

    const b = await boot({ labsLiveBoard: true, liveBoard: "always" });
    b.canvas.status = "error";
    await b.c.send("Plan the launch");
    await b.c.session.idle();
    expect(["missing", "failed"]).toContain(boardPhase(lastRun(b.c)));
    expect(b.views).toEqual([]);
  });

  it("renders paused, and edits waiting for the owner", async () => {
    const { c } = await boot({ labsLiveBoard: true });
    const r = run(board({ frame: "f1", link: LINK, held: ["s2"], edits: [edit("e1", "owner")] as never }), { conversationId: "x" });
    c.state.runs[r.id] = r;
    (c.state as { session: unknown }).session = { ...c.state.session, running: true, runId: r.id };
    const el = await show(c);
    expect(el.querySelector(".bd-strip")?.className).toContain("paused");
    expect(el.textContent).toContain("Paused on the board: a step is held until an edit made there is answered.");
    expect(el.textContent).toContain("An edit on the board is waiting for your answer.");
    expect(side(el)).toBe("Canvas");
  });
});
