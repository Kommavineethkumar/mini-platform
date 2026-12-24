// A small Mini for the labs' tests: Focus's real worker over an in-memory `storage.kv` per workspace, other apps' actions as
// each test sets them, and events the test sends. It counts every call, so a test can say that nothing was asked.
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

type Args = Record<string, unknown>;
type Handler = (input: Args) => unknown;
export interface Context { workspace: string; account?: string; org?: string; project?: string }

export function createLabHost() {
  const stores = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const state = {
    context: { workspace: "local:one" } as Context,
    settings: {} as Record<string, unknown>,
    /** Other apps' actions, by id. An action without a handler is not installed. */
    actions: new Map<string, Handler>(),
    listing: undefined as undefined | (() => unknown),
    /** Refuse storage calls on keys that match. */
    failKeys: undefined as RegExp | undefined,
    calls: [] as { name: string; input: Args }[],
    invokes: [] as Args[],
    opened: [] as unknown[],
    /** What the view was opened with (`init.view.params`). */
    params: undefined as Args | undefined,
    /** Asked before another app's action runs: true lets it run, an error refuses it. */
    rule: undefined as undefined | ((name: string, waiting: () => void) => Promise<true | { code: string; message: string }>),
    /** The pane the view is in, the apps the host lists, what was handed to other apps, and who asks for an action. */
    instance: "pane-1",
    apps: [] as unknown[],
    sent: [] as unknown[],
    /** Steps told to a recipe being recorded. */
    did: [] as { name: string; input: Args }[],
    actor: { kind: "user" } as { kind: string; appId?: string },
  };
  type Handed = (params: Args, handoff: { initial: boolean; resume: boolean }) => unknown;
  const paramsFns = new Set<Handed>();
  const ticks = new Set<() => void>();
  const store = (ws = state.context.workspace) => {
    const s = stores.get(ws) ?? new Map<string, unknown>();
    stores.set(ws, s);
    return s;
  };
  const emit = (name: string, event?: unknown) => { for (const fn of [...(listeners.get(name) ?? [])]) fn(event); };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const kv = (op: string, args: Args): unknown => {
    const ws = state.context.workspace, s = store(ws), key = String(args.key);
    if (args.expectedWorkspace !== undefined && args.expectedWorkspace !== ws) throw new Error("storage.kv workspace changed; retry in the original workspace");
    if (state.failKeys?.test(key)) throw new Error("Storage is not available.");
    const wrote = () => queueMicrotask(() => emit("storage.changed", { appId: "dev.mini.focus", workspace: ws, key }));
    if (op === "get" || op === "getGuarded") return { value: s.get(key) ?? null };
    if (op === "set" || op === "setGuarded") { s.set(key, structuredClone(args.value)); wrote(); return { ok: true }; }
    if (op === "compareExchange") {
      const expected = args.expected as { present: boolean; value?: unknown }, next = args.replacement as { present: boolean; value?: unknown };
      if (expected.present !== s.has(key) || (expected.present && !same(s.get(key), expected.value))) return { swapped: false };
      if (next.present) s.set(key, structuredClone(next.value)); else s.delete(key);
      wrote();
      return { swapped: true };
    }
    throw new Error(`Unknown capability op storage.kv/${op}`);
  };
  /** Another app's action through `actions.invoke/invoke`, as a test sets it. */
  let invoke: (args: Args) => unknown = () => ({ status: "ok", output: {} });
  const cap = async (id: string, op: string, args: Args = {}): Promise<unknown> => {
    if (id === "storage.kv") return kv(op, args);
    if (id === "actions.invoke" && op === "list") {
      state.calls.push({ name: "actions.list", input: args });
      return state.listing ? state.listing() : { actions: [...state.actions.keys()].map((a) => ({ id: a })) };
    }
    if (id === "actions.invoke") { state.invokes.push({ op, ...args }); return op === "invoke" || op === "wait" ? invoke({ op, ...args }) : undefined; }
    return {};
  };
  const mini = {
    get context() { return state.context; },
    get settings() { return state.settings; },
    visible: true,
    activeInterval: (fn: () => void) => { ticks.add(fn); return () => { ticks.delete(fn); }; },
    on: (name: string, fn: (event: unknown) => void) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set.add(fn));
      return () => { set.delete(fn); };
    },
    ui: { setTitle: () => {}, openView: (o: unknown) => { state.opened.push(o); } },
    actions: { did: (name: string, input: Args) => { state.did.push({ name, input }); return true; } },
    get view() { return { instance: state.instance }; },
    request: async () => state.apps,
    intents: { send: async (req: unknown) => { state.sent.push(req); return { ok: true, handler: null }; } },
    cap,
    call: async (name: string, input: Args = {}): Promise<unknown> => {
      state.calls.push({ name, input });
      const own = (worker as unknown as Record<string, (i: Args, c: WorkerCtx) => Promise<unknown>>)[name];
      if (own) return structuredClone(await own(input, { actor: state.actor, context: { ...state.context }, settings: { ...state.settings }, log: () => {}, invoke: async () => ({}), cap } as unknown as WorkerCtx));
      const other = state.actions.get(name);
      if (!other) throw new Error(`No app provides ${name}.`);
      return other(input);
    },
    invokeOrWait: async (name: string, input: Args = {}, opts: { onPending?: (request: string) => void } = {}): Promise<unknown> => {
      const may = state.rule ? await state.rule(name, () => opts.onPending?.("req_1")) : true;
      return may === true ? { status: "ok", output: await mini.call(name, input), invocation: "inv_1" } : { status: "denied", error: may, invocation: "inv_1" };
    },
    onViewParams: (fn: Handed) => {
      paramsFns.add(fn);
      const first = state.params;
      if (first) queueMicrotask(() => { if (paramsFns.has(fn)) fn(first, { initial: true, resume: false }); });
      return () => { paramsFns.delete(fn); };
    },
  };
  return {
    mini, state, store, emit,
    /** A block was finished before today: Focus is not new to this person. */
    finishedBefore: () => { store().set("focus.digests", [{ id: "d0", title: "Earlier", completedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), focusedMin: 25, summary: "25 min on Earlier" }]); },
    /** Hand the open view new params, as `openView` from another app does. */
    hand: async (params: Args, handoff = { initial: false, resume: false }): Promise<void> => { await Promise.all([...paramsFns].map((fn) => fn(params, handoff))); },
    onInvoke: (fn: (args: Args) => unknown) => { invoke = fn; },
    callsTo: (name: string) => state.calls.filter((c) => c.name === name),
    /** Run what `activeInterval` holds once, as if each one's time had come. */
    tick: () => { for (const fn of [...ticks]) fn(); },
    ticking: () => ticks.size,
    listening: (name: string) => listeners.get(name)?.size ?? 0,
    setLab: (key: string, on: boolean) => { state.settings = { ...state.settings, [key]: on }; emit("settings", state.settings); },
    setContext: (context: Context) => { state.context = context; emit("context", context); },
    reset: () => {
      stores.clear(); listeners.clear(); ticks.clear(); invoke = () => ({ status: "ok", output: {} });
      Object.assign(state, { context: { workspace: "local:one" }, settings: {}, actions: new Map(), listing: undefined, failKeys: undefined, calls: [], invokes: [], opened: [], params: undefined, rule: undefined, instance: "pane-1", apps: [], sent: [], did: [], actor: { kind: "user" } }); paramsFns.clear();
    },
  };
}

/** What a lab asked of Mini, without what Focus always reads: which apps are here (for Schedule), and the current block's task. */
export const beyondFocus = (calls: readonly (readonly unknown[])[]) =>
  calls.filter(([cap, op, args]) => !(cap === "actions.invoke" && op === "list") && !(cap === "storage.kv" && (args as Args | undefined)?.key === "focus.taskLink"));

/** The one the test's `vi.mock("@mini/sdk")` hands to the app. */
export const host = createLabHost();
