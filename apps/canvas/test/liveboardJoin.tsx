// The harness the joined live board tests share (liveboard.join*.test.tsx): the Agent's real worker and the real Canvas
// app, with only the platform's action invoke stood in for by a bridge that checks every payload against the receiving
// app's manifest schema, the way the host does. Each test file keeps its own `vi.mock("@mini/sdk")` block (a mock is
// hoisted only in the file that declares it) and hands the hoisted `mocks` object to `joinHarness`.
import { afterEach, beforeEach } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import agentManifest from "../../agent/manifest.json";
import worker from "../../agent/src/worker";
import { ON, fakeCtx, type Invoke } from "../../agent/test/liveboardHost";
import canvasManifest from "../manifest.json";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, READ_ACTION, taskKey,
  type BoardEdit, type LiveEntry, type TaskEntry,
} from "../src/liveboard";
import type { BoxShape, ShapeId } from "../src/model";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

/** What each test file's `vi.hoisted` block holds, and its `@mini/sdk` mock reads. */
export interface JoinMocks {
  collab: unknown;
  handlers: Map<string, (input: unknown) => unknown>;
  call: (action: string, input: unknown) => Promise<unknown>;
}

// ---------------------------------------------------------------- the manifests' schemas

export interface Schema {
  type?: string; enum?: unknown[]; items?: Schema; required?: string[]; properties?: Record<string, Schema>;
  minLength?: number; maxLength?: number; maxItems?: number; pattern?: string;
}
const KNOWN = new Set(["type", "enum", "items", "required", "properties", "minLength", "maxLength", "maxItems", "pattern", "description"]);

/** Where `value` breaks `schema`, for the keywords the three live board actions use (an unknown keyword is itself a break). */
export function violations(schema: Schema, value: unknown, at = "$"): string[] {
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
export const SCHEMAS: Record<string, { input: Schema; output: Schema }> = {
  [APPLY_ACTION]: declared(canvasManifest, APPLY_ACTION),
  [READ_ACTION]: declared(canvasManifest, READ_ACTION),
  [EDITS_ACTION]: declared(agentManifest, EDITS_ACTION),
};

// ---------------------------------------------------------------- waiting

export const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
export const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !ok();) {
    if (Date.now() > end) throw new Error(`timed out waiting until ${what}`);
    await tick(50);
  }
};

/** A chat whose id Canvas keeps no board for: its tasks are drawn on the team's shared board, as every task was before D82 changed. */
export const SHARED = "chat on the shared board";

export interface Person { id: string; name: string }
export const ASHA: Person = { id: "usr_asha", name: "Asha" };
export const BEN: Person = { id: "usr_ben", name: "Ben" };

/** One call that crossed between the apps, as it went over the wire. */
export interface Crossed { action: string; input: unknown; output?: unknown }
export interface Delivery { input: { task: string; link?: string; edits: BoardEdit[] }; output: { seen: string[] } }
export interface ApplyInput {
  doc: { task: string; title: string; status: string; focus?: string; steps: { id: string; text: string; status: string; adopt?: string; changed?: string }[]; notes?: { id: string; on: string; text: string; kind: string }[]; links?: { from: string; toTask: string; toStep?: string; label?: string }[] };
  resolve?: { edit: string; verdict: string; note?: string }[];
}
export interface ApplyOutput { applied: boolean; frame?: string; link?: string }

/**
 * Sets the joined world up before each test and takes it down after: one relay (the team's network), the Agent's storage,
 * and the real Canvas app mounted as the pane on the device where the task runs. Call once, at the top of a test file.
 */
export function joinHarness(mocks: JoinMocks) {
  let net: ReturnType<typeof relay>;
  let el: HTMLElement | undefined;
  let kv: Map<string, unknown>;
  let crossed: Crossed[];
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
  const toCanvas: Invoke = async (action, input) => {
    if (!(action in SCHEMAS)) return { status: "ok", output: { id: "n_1" }, invocation: "i" };
    const sent = wire(action, "input", input);
    const fn = mocks.handlers.get(action);
    // No Canvas view is open to take the call. The real host waits 30 s for a view and then fails with `timeout`
    // (crates/mini-host/src/dispatch.rs, Handler::Ui); it never answers `applied: false` itself. Not waited out here.
    if (!fn) throw Object.assign(new Error("Canvas did not answer within 30 s. Is its view open?"), { code: "timeout" });
    let out: unknown;
    await act(async () => { out = await fn(sent); });
    const output = wire(action, "output", out);
    crossed.push({ action, input: sent, output });
    return { status: "ok", output, invocation: `i${crossed.length}` };
  };

  /** How the Agent's side of a delivery reaches Canvas; a test that stands in front of Canvas (closed, refused) swaps it. */
  const route: { invoke: Invoke } = { invoke: toCanvas };

  /** Canvas calling the Agent's action: the real worker handler, on the same storage as the run. */
  async function toAgent(action: string, input: unknown): Promise<unknown> {
    if (action !== EDITS_ACTION) return {};
    const sent = wire(action, "input", input);
    const ctx = fakeCtx(() => [], ON, kv, (a, i) => route.invoke(a, i)).ctx;
    const output = wire(action, "output", await worker["agent.run.board.v1"](sent as never, ctx as never));
    crossed.push({ action, input: sent, output });
    return output;
  }

  /** Opens the Canvas pane (the real App) and waits for the board's room and the live board's books beside it. */
  async function openPane() {
    if (el) return;
    el = document.createElement("div");
    document.body.append(el);
    const at = el;
    await act(async () => { render(<App />, at); });
    await tick(60);
    await tick(60);
    await tick(60);
  }
  /** Closes the Canvas pane: its action handlers go with it, as when the person closes the board. */
  async function closePane() {
    if (!el) return;
    const at = el;
    el = undefined;
    await act(async () => { render(null, at); });
    at.remove();
    await tick(60);
  }

  beforeEach(async () => {
    net = relay();
    kv = new Map();
    crossed = [];
    refused = [];
    route.invoke = toCanvas;
    mocks.handlers.clear();
    mocks.call = toAgent;
    mocks.collab = fakeCollab(teamScope("member"), net).collab;
    await openPane();
  });
  afterEach(async () => { await closePane(); });

  /** A person's own rooms on the same board: the board itself, and the live board's books. `task` defaults to the first run. */
  const person = async (who: Person = ASHA) => {
    const collab = fakeCollab(teamScope("member", who), net).collab as MiniCollab;
    const board = await collab.room("canvas") as unknown as CanvasRoom;
    const books = await collab.room<LiveEntry, never>(LIVEBOARD_ROOM);
    const first = () => ([...kv.keys()].find((k) => k.startsWith("run:")) ?? "").slice(4);
    const entry = (task = first()) => books.get(taskKey(task))?.value as TaskEntry | undefined;
    const shape = (id: ShapeId) => board.get(id)?.value as BoxShape | undefined;
    const text = (id: ShapeId) => shape(id)?.text ?? "";
    return { who, board, books, entry, shape, text, texts: () => board.entries().map((e) => (e.value as Partial<BoxShape>).text ?? "") };
  };

  return {
    get kv() { return kv; },
    get net() { return net; },
    /** Every call that crossed between the apps, as it went over the wire. */
    get crossed() { return crossed; },
    /** Every payload a manifest refused. The Agent's writer swallows a refused call, so the tests read these themselves. */
    get refused() { return refused; },
    route, toCanvas, toAgent, openPane, closePane, person,
    paneOpen: () => !!el,
    pane: () => el,
    applies: () => crossed.filter((c) => c.action === APPLY_ACTION).map((c) => ({ input: c.input as ApplyInput, output: c.output as ApplyOutput })),
    reads: () => crossed.filter((c) => c.action === READ_ACTION),
    deliveries: () => crossed.filter((c) => c.action === EDITS_ACTION).map((c) => ({ input: c.input, output: c.output }) as Delivery),
    /** The run's record as the Agent stored it. */
    run: <T,>(id: string) => kv.get(`run:${id}`) as T,
  };
}
export type Join = ReturnType<typeof joinHarness>;
export type JoinPerson = Awaited<ReturnType<Join["person"]>>;
