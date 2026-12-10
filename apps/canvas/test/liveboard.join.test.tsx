// @vitest-environment happy-dom
// The live board, both sides joined: the Agent's real worker (its run loop, board, inbox and Canvas writer) and the real
// Canvas app (App.tsx with its live board engine and rooms). Neither is faked. Only the platform's action invoke is stood
// in for, by a bridge that checks every payload against the receiving app's manifest schema before passing it on, the way
// the host does, so a call one side would send and the other's manifest would refuse fails the test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  handlers: new Map<string, (input: unknown) => unknown>(),
  call: undefined as unknown as (action: string, input: unknown) => Promise<unknown>,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (action: string, fn: (input: unknown) => unknown) => {
    mocks.handlers.set(action, fn);
    return () => { if (mocks.handlers.get(action) === fn) mocks.handlers.delete(action); };
  };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import agentManifest from "../../agent/manifest.json";
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { ON, call, fakeCtx, runIn, say, type CapArgs } from "../../agent/test/liveboardHost";
import canvasManifest from "../manifest.json";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, READ_ACTION, taskKey,
  type BoardEdit, type LiveEntry, type TaskEntry,
} from "../src/liveboard";
import type { BoxShape, ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

// ---------------------------------------------------------------- the manifests' schemas

interface Schema {
  type?: string; enum?: unknown[]; items?: Schema; required?: string[]; properties?: Record<string, Schema>;
  minLength?: number; maxLength?: number; maxItems?: number; pattern?: string;
}
const KNOWN = new Set(["type", "enum", "items", "required", "properties", "minLength", "maxLength", "maxItems", "pattern", "description"]);

/** Where `value` breaks `schema`, for the keywords the three live board actions use (an unknown keyword is itself a break). */
function violations(schema: Schema, value: unknown, at = "$"): string[] {
  const out = Object.keys(schema).filter((k) => !KNOWN.has(k)).map((k) => `${at}: this check does not know the keyword ${k}`);
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && kind !== schema.type) return [...out, `${at}: is ${kind}, not ${schema.type}`];
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(`${at}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${at}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${at}: more than ${schema.maxItems} items`);
    if (schema.items) for (const [i, v] of value.entries()) out.push(...violations(schema.items, v, `${at}[${i}]`));
  }
  if (kind === "object") {
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (obj[k] === undefined) out.push(`${at}.${k}: is required`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (obj[k] !== undefined) out.push(...violations(s, obj[k], `${at}.${k}`));
  }
  return out;
}

type Declared = { id: string; input?: unknown; output?: unknown };
const declared = (manifest: { actions: Declared[] }, id: string) => {
  const found = manifest.actions.find((a) => a.id === id);
  if (!found) throw new Error(`${id} is not in the manifest`);
  return found as { input: Schema; output: Schema };
};
const SCHEMAS: Record<string, { input: Schema; output: Schema }> = {
  [APPLY_ACTION]: declared(canvasManifest, APPLY_ACTION),
  [READ_ACTION]: declared(canvasManifest, READ_ACTION),
  [EDITS_ACTION]: declared(agentManifest, EDITS_ACTION),
};

// ---------------------------------------------------------------- the bridge

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !ok();) {
    if (Date.now() > end) throw new Error(`timed out waiting until ${what}`);
    await tick(50);
  }
};

const ASHA = { id: "usr_asha", name: "Asha" };
let net: ReturnType<typeof relay>;
let el: HTMLElement;
let kv: Map<string, unknown>;
/** Every call that crossed between the apps, as it went over the wire. */
let crossed: { action: string; input: unknown; output?: unknown }[];
/** Every payload a manifest refused. The Agent's writer swallows a refused call, so the test reads these itself. */
let refused: string[];

/** What the host does with a call's payload: serialise it, and refuse it whole if the manifest does not allow it. */
function wire(action: string, side: "input" | "output", value: unknown): unknown {
  const sent = value === undefined ? undefined : JSON.parse(JSON.stringify(value)) as unknown;
  const bad = violations(SCHEMAS[action][side], sent);
  if (!bad.length) return sent;
  refused.push(...bad.map((b) => `${action} ${side} ${b}`));
  throw Object.assign(new Error(`${action}: ${side} does not match the manifest: ${bad.join("; ")}`), { code: "invalid_input" });
}

/** The Agent calling an action: Canvas's two go to the real Canvas, anything else is some other app's and just succeeds. */
async function toCanvas(action: string, input: unknown): Promise<unknown> {
  if (!(action in SCHEMAS)) return { status: "ok", output: { id: "n_1" }, invocation: "i" };
  const sent = wire(action, "input", input);
  const fn = mocks.handlers.get(action);
  if (!fn) throw Object.assign(new Error(`no app handles ${action}`), { code: "not_found" });
  let out: unknown;
  await act(async () => { out = await fn(sent); });
  const output = wire(action, "output", out);
  crossed.push({ action, input: sent, output });
  return { status: "ok", output, invocation: `i${crossed.length}` };
}

/** Canvas calling the Agent's action: the real worker handler, on the same storage as the run. */
async function toAgent(action: string, input: unknown): Promise<unknown> {
  if (action !== EDITS_ACTION) return {};
  const sent = wire(action, "input", input);
  const output = wire(action, "output", await worker["agent.run.board.v1"](sent as never, fakeCtx(() => [], ON, kv, toCanvas).ctx as never));
  crossed.push({ action, input: sent, output });
  return output;
}

const applies = () => crossed.filter((c) => c.action === APPLY_ACTION);
const deliveries = () => crossed.filter((c) => c.action === EDITS_ACTION).map((c) => ({ input: c.input as { task: string; link?: string; edits: BoardEdit[] }, output: c.output as { seen: string[] } }));

beforeEach(async () => {
  net = relay();
  kv = new Map();
  crossed = [];
  refused = [];
  mocks.handlers.clear();
  mocks.call = toAgent;
  mocks.collab = fakeCollab(teamScope("member"), net).collab;
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<App />, el); });
  // The board's room opens first, and the live board's books beside it once the board is in.
  await tick(60);
  await tick(60);
  await tick(60);
});
afterEach(() => { render(null, el); el.remove(); });

/** Asha's own rooms on the same board: the board itself, and the live board's books. */
const hers = async () => {
  const collab = fakeCollab(teamScope("member", ASHA), net).collab as MiniCollab;
  const board = await collab.room("canvas") as unknown as CanvasRoom;
  const books = await collab.room<LiveEntry, never>(LIVEBOARD_ROOM);
  const entry = () => books.get(taskKey(runIn(kv)))?.value as TaskEntry | undefined;
  const text = (id: ShapeId) => (board.get(id)?.value as BoxShape | undefined)?.text ?? "";
  return { board, entry, text, texts: () => board.entries().map((e) => (e.value as Partial<BoxShape>).text ?? "") };
};

const STEPS = [
  { id: "a", text: "Gather the numbers", status: "done" },
  { id: "b", text: "Draft", status: "doing" },
  { id: "c", text: "Send", status: "todo" },
];
const NOTE = "Charts would double the run time.";

describe("the Agent's run and the Canvas board, joined", () => {
  it("the schema check refuses what a manifest refuses", () => {
    const edit = { id: "e 1", by: { id: "u", name: "U" }, at: 1, kind: "change" };
    expect(violations(SCHEMAS[EDITS_ACTION].input, { task: "run_1", edits: [edit] }).join()).toContain("does not match");
    expect(violations(SCHEMAS[EDITS_ACTION].input, { edits: [] }).join()).toContain("$.task: is required");
    expect(violations(SCHEMAS[APPLY_ACTION].input, { doc: "x" }).join()).toContain("$.doc: is string, not object");
  });

  it("a run draws its plan, a teammate's edit reaches the model once, a decline puts the step back, and the finished run stays quiet", { timeout: 60_000 }, async () => {
    const asha = await hers();
    const stepB = () => asha.entry()?.steps.b?.[0];
    const seenBy: { step?: ShapeId } = {};
    let shown = "";

    const respond = async (args: CapArgs, n: number) => {
      if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });
      if (n === 1) {
        // The run's drawing is on the team's board; Asha rewrites the step the Agent is on.
        await until("the plan is on Asha's board", () => { const s = stepB(); return !!s && asha.text(s).includes("Draft"); });
        const at = stepB();
        const was = at && asha.board.get(at);
        if (!at || !was) throw new Error("the step is not on the board");
        seenBy.step = at;
        await act(async () => { await asha.board.update(at, { ...was.value, text: "Draft it with charts" } as never); });
        await tick(QUIET_MS + 400);
        await until("Canvas has told the Agent", () => deliveries().length > 0);
        return call("t2", "notes__create__v1", { text: "numbers" });
      }
      if (n === 2) {
        shown = JSON.stringify(args.messages);
        return call("t3", "board_respond", { edit: deliveries()[0].input.edits[0].id, verdict: "decline", reason: NOTE });
      }
      if (n === 3) {
        await until("the step is put back", () => !!seenBy.step && !asha.text(seenBy.step).includes("with charts"));
        return say("Report sent.");
      }
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, kv, toCanvas);
    const out = await worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as { status: string; runId: string };
    await tick(200);
    expect(out.status).toBe("done");
    const step = seenBy.step;
    if (!step) throw new Error("the run never reached the step where Asha edits");
    expect(refused).toEqual([]);

    // Canvas told the Agent once, in the Agent's own terms, and the Agent took it.
    const [first] = deliveries();
    expect(first.input.task).toBe(out.runId);
    expect(first.input.edits).toHaveLength(1);
    expect(first.input.edits[0]).toMatchObject({ kind: "change", step: "b", shape: step, by: ASHA, after: "Draft it with charts" });
    expect(first.output.seen).toEqual([first.input.edits[0].id]);
    expect(deliveries().flatMap((d) => d.input.edits.map((e) => e.id))).toEqual([first.input.edits[0].id]);

    // The model saw the edit as Asha's, at the step after it arrived, and once.
    expect(shown).toContain("Draft it with charts");
    expect(shown).toContain("Asha");
    expect(JSON.stringify(host.models()[1].messages)).not.toContain("Draft it with charts");
    expect(JSON.stringify(host.models()[3].messages).split("Draft it with charts").length).toBe(shown.split("Draft it with charts").length);

    // The decline went back through Canvas: the step reads as the Agent wrote it, with the reason beside it.
    expect(applies().some((a) => ((a.input as { resolve?: { edit: string; verdict: string }[] }).resolve ?? []).some((r) => r.edit === first.input.edits[0].id && r.verdict === "decline"))).toBe(true);
    expect(asha.text(step)).toContain("Draft");
    expect(asha.text(step)).not.toContain("with charts");
    expect(asha.texts().some((t) => t.includes(NOTE))).toBe(true);

    // Every write was taken, and the last one closed the task on the board.
    expect(applies().length).toBeGreaterThan(1);
    expect(applies().every((a) => (a.output as { applied: boolean }).applied)).toBe(true);
    expect(applies().map((a) => (a.input as { doc: { task: string; status: string } }).doc).at(-1)).toMatchObject({ task: out.runId, status: "complete" });
    const run = kv.get(`run:${out.runId}`) as Run;
    expect(run.liveBoard?.lastApply).toMatchObject({ applied: true });
    expect(run.liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([[first.input.edits[0].id, "decline"]]);
    expect(run.liveBoard?.frame).toBe(asha.entry()?.frame[0]);

    // The same edit sent again after the run has ended is acknowledged, so Canvas stops sending it, and nothing is redrawn.
    const before = applies().length;
    expect(await toAgent(EDITS_ACTION, first.input)).toEqual({ seen: [first.input.edits[0].id] });
    await tick(QUIET_MS + 400);
    expect(applies()).toHaveLength(before);
    expect(deliveries().filter((d) => d.input.edits.some((e) => !d.output.seen.includes(e.id)))).toEqual([]);
    expect(refused).toEqual([]);
  });
});
