// @vitest-environment happy-dom
// Labs: Live board, switch OFF. Nothing about the Agent changes: the model is given the same prompt and tools as before the
// feature, no board action is called, nothing about a board is saved, and the view shows none of the board's controls.
// Proved twice over: with the switch off on its own, and with it off while the `liveBoard` setting says "always" (the switch
// must win). Real worker and loop (headless run) and the real Controller with the strip mounted (view); only the host and
// Canvas are scripted.
//
// Reference for "unchanged": the repo's own builders and golden lists, not a snapshot of today's output. The tool list is the
// one tool-names.test.ts and virtual-names.ts define (the todo / ask_user / delegate / task_* / agent_* virtual tools plus
// the host's actions); the system prompt is what `systemPrompt` (prompts.test.ts) builds, which has no board paragraph
// (`boardPrompt` is only reached through `LiveBoard.promptLine`, and a run builds a LiveBoard only for `opts.liveBoard`).
// origin/main could not be run for a direct comparison: it needs `@mini/genui`, which this worktree's dependencies lack.
// Against origin/main the `Run` type has no `liveBoard` and no board tools; this file asserts both are absent here too.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveBoardOptions } from "../src/core/liveboard";
import { readInbox, requestBoard } from "../src/core/liveboard/inbox";
import { readSettings } from "../src/core/settings";
import type { Run } from "../src/core/types";
import { BOARD_DRAW_TOOL, BOARD_RESPOND_TOOL, BOARD_TOOLS } from "../src/core/virtual-names";
import { BoardStrip, stripRun } from "../src/ui/BoardStrip";
import { boardControls, boardLabOn, boardPhase } from "../src/ui/boardModel";
import { Controller } from "../src/ui/controller";
import worker from "../src/worker";
import { action } from "./fake";
import { call, fakeCtx, runIn, say } from "./liveboardHost";

/** The switch is off; the setting says what it likes. The first is the default install, the others the switch against the setting. */
const OFF: [string, Record<string, unknown>][] = [
  ["switch off (default)", {}],
  ["switch off, liveBoard always", { labsLiveBoard: false, liveBoard: "always" }],
  ["switch not set, liveBoard always", { liveBoard: "always" }],
  ["switch off, liveBoard auto", { labsLiveBoard: false, liveBoard: "auto" }],
  ["switch off, liveBoard ask", { labsLiveBoard: false, liveBoard: "ask" }],
];
const ALWAYS_OFF = OFF[1][1];

/** The tools a model is given on this host (todo, ask_user, delegate, the task and agent tools, and the host's actions): no board tool. */
const EXPECTED_TOOLS = ["agent_cancel", "agent_send", "agent_status", "agent_wait", "ask_user", "bash_background", "delegate", "notes__create__v1", "notes__list__v1", "task_kill", "task_output", "task_wait", "todo"];
const BOARD_WORDS = /board_draw|board_respond|live board|liveboard|canvas|changed the board|on a board/i;
const TODO = { items: [{ text: "Read the notes", status: "in_progress" }, { text: "Add milk", status: "pending" }, { text: "Wrap up", status: "pending" }] };
const edit = { id: "e1", by: { id: "u_2", name: "Ravi" }, at: 5, kind: "change", after: "Buy oat milk instead" };
const names = (tools: unknown) => (tools as { name: string }[]).map((t) => t.name).sort();

describe("Live board with the Labs switch off: the setting cannot turn it on", () => {
  it("is off in every reading of the switch, whatever the person chose in the composer", () => {
    for (const [, s] of OFF) {
      const cfg = readSettings(s);
      expect(cfg.labsLiveBoard).toBe(false);
      expect(boardLabOn(s)).toBe(false);
      expect(liveBoardOptions(cfg)).toBeUndefined();
      expect(liveBoardOptions(cfg, { draw: true, board: { ws: "w" }, continueFrom: "run_1", owner: "u_1" })).toBeUndefined();
    }
    // the switch's own words (manifest and Labs page): default false, and the setting does not carry it
    expect(readSettings({}).labsLiveBoard).toBe(false);
    expect(liveBoardOptions(readSettings({ labsLiveBoard: true, liveBoard: "always" }))).toMatchObject({ mode: "always" });
  });

  it("the board tools are not in the tool names a model can be given", () => {
    expect([BOARD_DRAW_TOOL, BOARD_RESPOND_TOOL].sort()).toEqual(["board_draw", "board_respond"]);
    expect(EXPECTED_TOOLS.some((t) => BOARD_TOOLS.has(t))).toBe(false);
  });
});

describe.each(OFF)("headless run, %s", (_name, settings) => {
  it("gives the model the same system prompt and the same tools at every step, none about a board", async () => {
    const run = async (extra: Record<string, unknown>) => {
      const { ctx, models } = fakeCtx((_a, n) => {
        if (n === 0) return call("t1", "todo", TODO);
        if (n === 1) return call("t2", "notes__create__v1", { text: "milk" });
        if (n === 2) return call("t3", "notes__list__v1", {});
        return say("Added milk.");
      }, extra);
      const out = await worker["agent.ask.v1"]({ prompt: "add milk to my notes" }, ctx as never);
      return { out, ms: models() };
    };
    const { out, ms } = await run(settings);
    expect(out).toMatchObject({ status: "done" });
    expect(out.text).toContain("Added milk.");
    expect(ms.length).toBeGreaterThanOrEqual(4); // the three scripted steps, then the finishing step(s)
    // the first step is the golden list; `todo_update` joins it once the model has made a checklist (as before the feature)
    expect(names(ms[0].tools)).toEqual(EXPECTED_TOOLS);
    for (const m of ms) {
      expect(names(m.tools)).toEqual([...EXPECTED_TOOLS, ...(names(m.tools).includes("todo_update") ? ["todo_update"] : [])].sort());
      expect(String(m.system)).not.toMatch(BOARD_WORDS);
      expect(String(m.system)).not.toMatch(/board/i);
      expect(JSON.stringify(m.tools)).not.toMatch(/board_|canvas/i);
      expect(JSON.stringify(m.messages)).not.toMatch(BOARD_WORDS);
    }
    // the prompt does not move between steps, and equals the one a host with no live board setting at all gives
    expect(new Set(ms.map((m) => m.system)).size).toBe(1);
    const plain = await run({});
    expect(ms[0].system).toBe(plain.ms[0].system);
    expect(JSON.stringify(ms[0].tools)).toBe(JSON.stringify(plain.ms[0].tools));
    expect(ms.map((m) => JSON.stringify(m.messages).length)).toEqual(plain.ms.map((m) => JSON.stringify(m.messages).length));
  });

  it("makes no board call, saves no board state, and runs the same steps", async () => {
    const { ctx, kv, calls, invoked } = fakeCtx((_a, n) => {
      if (n === 0) return call("t1", "todo", TODO);
      if (n === 1) return call("t2", "notes__create__v1", { text: "milk" });
      return say("Added milk.");
    }, settings);
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(out).toMatchObject({ status: "done" });
    // not one action call to Canvas, only the model's own tool
    expect(invoked().map((a) => a.action)).toEqual(["notes.create.v1"]);
    expect(calls.some((c) => JSON.stringify(c.args).includes("canvas"))).toBe(false);
    // nothing saved about a board: no board key, no board on the run
    expect([...kv.keys()].filter((k) => /board/i.test(k))).toEqual([]);
    const run = kv.get(`run:${out.runId}`) as Run;
    expect(run.status).toBe("done");
    expect("liveBoard" in run).toBe(false);
    expect(JSON.stringify(run)).not.toMatch(/liveBoard|board_|canvas/i);
    expect(run.steps.length).toBeGreaterThan(0);
  });

  it("ignores what a board could have sent it: edits from Canvas, a request to draw, and a model that calls a board tool anyway", async () => {
    const seen: unknown[] = [];
    const { ctx, kv, models, invoked } = fakeCtx(async (_a, n) => {
      if (n === 0) {
        // Canvas (a second host context over the same storage) delivers an edit and the view asks for a board
        const other = fakeCtx(() => [], settings, kv).ctx as never;
        seen.push(await worker["agent.run.board.v1"]({ task: runIn(kv), link: "mini://canvas/frame_1", edits: [edit] }, other));
        await requestBoard({ get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v) } as never, runIn(kv), { cmd: "draw", at: 1 }).catch(() => undefined);
        return call("t1", "notes__create__v1", { text: "milk" });
      }
      if (n === 1) return [
        { type: "tool_use", id: "t2", name: "board_draw", input: { steps: [{ id: "a", title: "Read" }] } },
        { type: "tool_use", id: "t3", name: "board_respond", input: { edit: "e1", verdict: "follow" } },
        { type: "done", stopReason: "tool_use" },
      ];
      return say("Done.");
    }, settings);
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(out).toMatchObject({ status: "done" });
    expect(out.text).toContain("Done.");
    expect(seen).toEqual([{ seen: ["e1"] }]);
    // the model is never shown the edit, and the unknown tools it called are refused as tools that do not exist
    for (const m of models()) expect(JSON.stringify(m.messages)).not.toContain("Buy oat milk instead");
    expect(JSON.stringify(models()[2].messages)).toMatch(/board_draw/);
    expect(JSON.stringify(models()[2].messages)).not.toMatch(/Applied|drawn|canvas/i);
    expect(invoked().map((a) => a.action)).toEqual(["notes.create.v1"]);
    const run = kv.get(`run:${out.runId}`) as Run;
    expect("liveBoard" in run).toBe(false);
    expect(await readInbox({ get: async (k: string) => kv.get(k) } as never, out.runId).then((b) => b.edits.length)).toBe(1);
  });

  it("a failed run and a model that never uses a tool leave no board behind either", async () => {
    const { ctx, kv, invoked } = fakeCtx(() => say("Hello."), settings);
    const out = await worker["agent.ask.v1"]({ prompt: "hi" }, ctx as never);
    expect(out).toMatchObject({ status: "done" });
    expect(invoked()).toEqual([]);
    expect([...kv.keys()].filter((k) => /board/i.test(k))).toEqual([]);
  });
});

// ---------------------------------------------------------------- the Agent's view, a real Controller on a stub host

const LINK = "mini://open?app=dev.mini.canvas&view=main&go=f1&ws=test";
// What the host offers: the user's tools only. (Canvas is not offered, so a board tool or action in the model's list could only come from the feature.)
const ACTIONS = [action("notes.create.v1", "local"), action("notes.list.v1", "none")];
type Slot = { present: boolean; value?: unknown };
type CapArg = { key: string; expected: Slot; replacement: Slot; action: string; input: unknown; tools?: unknown; system?: unknown };

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const calls: { action: string; input: unknown }[] = [];
  const requests: CapArg[] = [];
  const act1 = (name: string, input: unknown) => {
    calls.push({ action: name, input });
    return name.startsWith("canvas.liveboard.") ? { status: "ok", output: { applied: true, frame: "f1", link: LINK } } : { status: "ok", output: { ok: true } };
  };
  vi.stubGlobal("fetch", async (url: string, o?: { body?: string }) => {
    if (!String(url).endsWith("/api/v1/actions/invoke")) return { ok: false, status: 404, json: async () => ({ error: { code: "not_found" } }) };
    const body = JSON.parse(o?.body ?? "{}");
    return { ok: true, status: 200, json: async () => act1(body.action, body.input) };
  });
  let n = 0;
  const script = (i: number): unknown[] => (i === 0 ? call("t1", "todo", TODO) : i === 1 ? call("t2", "notes__create__v1", { text: "milk" }) : say("Added milk."));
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
    capStream: async function* (_cap: string, _op: string, arg: CapArg) { requests.push(arg); yield* script(n++) as never[]; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, toastError() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (name: string, input: unknown) => act1(name, input),
  };
  return { mini, data, views, calls, requests };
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

async function boot(settings: Record<string, unknown>) {
  const st = stub(settings);
  const c = new Controller(st.mini as never, init);
  live = c;
  await c.load();
  host = document.createElement("div");
  document.body.appendChild(host);
  const el = host;
  const paint = () => void act(async () => { render(h(BoardStrip, { c, s: c.state }), el); });
  off = c.subscribe(paint);
  await act(async () => { render(h(BoardStrip, { c, s: c.state }), el); });
  return { ...st, c, el };
}
const runOf = (data: Map<string, unknown>): Run => {
  const k = [...data.keys()].find((x) => x.startsWith("run:"));
  return data.get(k ?? "") as Run;
};

describe.each(OFF)("the Agent's view, %s", (_name, settings) => {
  it("runs a real task with the same prompt and tools, no board request, no pane, and a strip that shows nothing", async () => {
    const { c, el, data, views, calls, requests } = await boot(settings);
    // the person asks for a board in the composer; with the switch off it is kept for nothing
    c.setBoardChoice({ draw: true, board: { ws: "w1" } });
    expect(await c.send("add milk")).toBe(true);
    await until(() => runOf(data)?.status === "done");
    await c.session.idle();
    await act(async () => { await tick(30); });

    const steps = requests.filter((r) => Array.isArray(r.tools) && r.tools.length > 0);
    expect(steps.length).toBeGreaterThanOrEqual(3);
    for (const r of requests) {
      expect(JSON.stringify(r.tools ?? [])).not.toMatch(/board_|canvas/i);
      expect(String(r.system)).not.toMatch(/board/i);
      expect(JSON.stringify(r)).not.toMatch(/board_draw|board_respond|live board/i);
    }
    expect(new Set(steps.map((r) => r.system)).size).toBe(1);
    for (const r of steps) expect(names(r.tools)).toEqual(expect.arrayContaining(["todo", "ask_user", "delegate"]));
    expect(calls.map((x) => x.action)).toEqual(["notes.create.v1"]);
    const run = runOf(data);
    expect("liveBoard" in run).toBe(false);
    expect([...data.keys()].filter((k) => /board/i.test(k) && !k.startsWith("run:"))).toEqual([]);
    // the view: no strip, no controls, no pane, no phase
    expect(el.textContent).toBe("");
    expect(el.innerHTML).toBe("");
    expect(views).toEqual([]);
    expect(boardPhase(stripRun(c.state))).toBe("none");
    expect(boardControls(run)).toMatchObject({ draw: false, close: false, continueFrom: false });
  });

  it("'Continue from this board' is refused and draws nothing, and the board's controls are not offered", async () => {
    const { c, el, data, views, calls } = await boot(settings);
    expect(await c.send("add milk")).toBe(true);
    await until(() => runOf(data)?.status === "done");
    await c.session.idle();
    const id = runOf(data).id;
    expect(await c.continueFromBoard(id)).toBe(false);
    await act(async () => { await tick(30); });
    expect(calls.some((x) => x.action.startsWith("canvas.liveboard."))).toBe(false);
    expect(el.textContent).toBe("");
    expect(views).toEqual([]);
    expect(runOf(data).status).toBe("done");
  });
});

describe("the same view and run with the switch ON, so the checks above are not satisfied by a dead harness", () => {
  it("offers board tools, prompts about the board, and draws", async () => {
    const { ctx, models, invoked } = fakeCtx((_a, n) => (n === 0 ? call("t1", "todo", TODO) : say("ok")), { labsLiveBoard: true, liveBoard: "always" });
    await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(JSON.stringify(models()[0].tools)).toMatch(/board_draw/);
    expect(String(models()[0].system)).toMatch(/board/i);
    expect(invoked().some((a) => String(a.action).startsWith("canvas.liveboard."))).toBe(true);
    expect(ALWAYS_OFF.labsLiveBoard).toBe(false);
  });
});
