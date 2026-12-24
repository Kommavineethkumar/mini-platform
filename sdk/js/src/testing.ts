// `@mini/sdk/testing`: a stand-in for the host, for an app's own tests. It gives a worker the `ctx` the host would, backed by
// an in-memory `storage.kv`, and records what the worker asked for. It checks capabilities the way the host does
// (crates/mini-host/src/dispatch.rs `grant_constraints`), so a call the manifest does not declare, or one the person has not
// allowed, fails in a test with the code and the words it fails with in Mini.
//
// For tests only. Nothing in the SDK's runtime entries imports this file, so it never reaches an app's `worker.js` or view.
import { notAllowedText, type Actor, type Context } from "@mini/types";
import { MiniApiError } from "./errors";
import type { WorkerCtx } from "./worker";

/** One `ctx.cap` call as the test host saw it, refused or not. `at` is the test clock's time. */
export interface TestCapCall { capability: string; op: string; args: any; at: number }
/** One `ctx.invoke` call. */
export interface TestInvokeCall { action: string; input: any; at: number }
/** Answers one capability's operations. Throw to refuse; what you return is what `ctx.cap` resolves to. */
export type TestCapHandler = (op: string, args: any, ctx: WorkerCtx) => unknown | Promise<unknown>;
/** Answers one action another app would provide. */
export type TestActionHandler = (input: any, ctx: WorkerCtx) => unknown | Promise<unknown>;
/** Who is calling and from where; anything left out is the test host's default. */
export interface TestCaller { actor?: Actor; context?: Context; settings?: Record<string, unknown>; task?: string }

export interface TestHostOptions extends TestCaller {
  /**
   * The app's `manifest.json`. Its `capabilities` become what the app declares, so a test fails when the worker uses one the
   * manifest leaves out. Without it the app is "Test app" and declares `storage.kv` and whatever `caps` answers.
   */
  manifest?: { id?: string; name?: string; capabilities?: readonly { id: string; actions?: readonly string[] }[]; actions?: readonly { id: string }[] };
  /** Capability ids the app declares, in place of the manifest's list. */
  capabilities?: readonly string[];
  /** Capability ids the person has allowed. Default: every declared one. Change later with `grant` and `revoke`. */
  grants?: readonly string[];
  /** What `storage.kv` holds at the start, in the default workspace. */
  kv?: Record<string, unknown>;
  /** `storage.kv` operations this host does not have, as an older Mini would not: they fail like any unknown operation. */
  kvWithout?: readonly string[];
  /** Where the test clock starts (milliseconds or a Date). Default: 2026-01-01T00:00:00Z. */
  now?: number | Date;
  /** Answers for capabilities other than `storage.kv`, by capability id. */
  caps?: Record<string, TestCapHandler>;
  /** Answers for `ctx.invoke`, by action id. */
  actions?: Record<string, TestActionHandler>;
}

/** A clock the test moves by hand. It only changes `Date` after `install()`. */
export interface TestClock {
  now(): number;
  set(to: number | Date): void;
  advance(ms: number): void;
  /** Make `Date.now()` and `new Date()` read this clock. Returns a function that puts the real `Date` back. */
  install(): () => void;
}

export interface TestHost {
  /** The `ctx` to hand to a worker action. */
  ctx: WorkerCtx;
  /** A second caller on the same host and storage: another actor, workspace, settings or task. */
  ctxFor(caller: TestCaller): WorkerCtx;
  /** Call one action of a worker the way the host does: input copied as JSON, the caller's `ctx`. */
  run<T = unknown>(worker: object, action: string, input?: unknown, caller?: TestCaller): Promise<T>;
  /** `storage.kv` of the default workspace. Read it to assert; write it to set a scene. */
  kv: Map<string, unknown>;
  /** `storage.kv` of another workspace. */
  kvFor(workspace: string): Map<string, unknown>;
  /** Every `ctx.cap` call so far, oldest first. */
  calls: TestCapCall[];
  /** Every `ctx.invoke` call so far, oldest first. */
  invoked: TestInvokeCall[];
  /** Every `ctx.log` call so far. */
  logs: unknown[][];
  /** Allow a capability, as a person does in the install review or the app's page. */
  grant(capability: string): void;
  /** Take a capability away, as a person does in the app's page. */
  revoke(capability: string): void;
  /** Whether a call to this capability would pass the host's check now. */
  allows(capability: string): boolean;
  clock: TestClock;
}

/** Capabilities the host allows as soon as they are declared (mini-contract `AUTO_GRANTED`). */
export const AUTO_GRANTED: readonly string[] = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];

// The limits and words of crates/mini-caps/src/kv.rs.
const MAX_VALUE_BYTES = 1024 * 1024;
const MAX_KEY_BYTES = 512;
const MAX_BATCH = 500;
/** The most one conditional batch may weigh, as the host counts it (`MAX_BATCH_BYTES` in kv.rs). */
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const KV_OPS = ["get", "set", "delete", "list", "getMany", "getPrefix", "setMany", "deleteMany", "getGuarded", "setGuarded", "deleteGuarded", "listGuarded", "compareExchange", "compareExchangeMany"];

const invalid = (message: string, detail?: unknown) => new MiniApiError("invalid_input", message, 400, detail);
const bytes = (s: string) => new TextEncoder().encode(s).byteLength;
/** A value as the host keeps it: JSON, with `undefined` stored as null. */
const asJson = (v: unknown): string => JSON.stringify(v === undefined ? null : v) ?? "null";
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
/** Equality as the host has it: parsed JSON, where the order of an object's keys says nothing. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function keyOf(k: unknown): string {
  if (typeof k !== "string") throw invalid("`key` must be a string");
  if (k.length === 0 || bytes(k) > MAX_KEY_BYTES) throw invalid(`\`key\` must be 1–${MAX_KEY_BYTES} bytes`);
  return k;
}
function stored(value: unknown): unknown {
  const raw = asJson(value);
  const size = bytes(raw);
  if (size > MAX_VALUE_BYTES) throw invalid("value is larger than 1 MB", { size });
  return JSON.parse(raw);
}
type Wrapped = { present: boolean; value?: unknown };
function wrapped(w: unknown, name: string): Wrapped {
  if (!isRecord(w)) throw invalid(`${name} must be an object`);
  const o = w;
  if (o.present === false && !("value" in o)) return { present: false };
  if (o.present === true && "value" in o) return { present: true, value: o.value };
  throw invalid(`invalid ${name} wrapper`);
}
const matches = (store: Map<string, unknown>, key: string, check: Wrapped) =>
  check.present ? store.has(key) && canon(store.get(key)) === canon(check.value) : !store.has(key);
const sortedKeys = (store: Map<string, unknown>, prefix: unknown) => {
  const p = typeof prefix === "string" ? prefix : "";
  return [...store.keys()].filter((k) => k.startsWith(p)).sort();
};
function keyList(v: unknown): string[] {
  if (!Array.isArray(v)) throw invalid("`keys` must be an array");
  if (v.length > MAX_BATCH) throw invalid("`keys` may contain at most 500 items");
  return v.map((k) => { if (typeof k !== "string") throw invalid("each key must be a string"); return keyOf(k); });
}

type KvArgs = Partial<Record<"key" | "value" | "prefix" | "limit" | "keys" | "entries" | "expected" | "replacement" | "checks" | "deleteKeys" | "expectedWorkspace", unknown>>;

function kvCall(store: Map<string, unknown>, workspace: string, op: string, a: unknown, without: readonly string[]): unknown {
  const args: KvArgs = isRecord(a) ? a : {};
  if (!KV_OPS.includes(op) || without.includes(op)) throw invalid(`storage.kv has no operation \`${op}\``);
  if (op.endsWith("Guarded") && args.expectedWorkspace === undefined) throw invalid("storage.kv requires expectedWorkspace");
  if (args.expectedWorkspace !== undefined && args.expectedWorkspace !== workspace) throw invalid("storage.kv workspace changed; retry in the original workspace");
  switch (op.replace(/Guarded$/, "")) {
    case "get": { const key = keyOf(args.key); return { value: store.has(key) ? copy(store.get(key)) : null }; }
    case "set": { const key = keyOf(args.key); store.set(key, stored(args.value)); return { ok: true }; }
    case "delete": store.delete(keyOf(args.key)); return { ok: true };
    case "list": return { keys: sortedKeys(store, args.prefix) };
    case "getMany": {
      const values: Record<string, unknown> = {};
      for (const key of keyList(args.keys)) if (store.has(key)) values[key] = copy(store.get(key));
      return { values };
    }
    case "getPrefix": {
      const limit = Math.min(2000, Math.max(1, typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit >= 0 ? args.limit : 500));
      return { entries: sortedKeys(store, args.prefix).slice(0, limit).map((key) => ({ key, value: copy(store.get(key)) })) };
    }
    case "setMany": {
      if (!isRecord(args.entries)) throw invalid("`entries` must be an object");
      const pairs = Object.entries(args.entries);
      if (pairs.length > MAX_BATCH) throw invalid("`entries` may contain at most 500 items");
      const ready = pairs.map(([k, v]) => [keyOf(k), stored(v)] as const);
      for (const [k, v] of ready) store.set(k, v);
      return { ok: true, count: ready.length };
    }
    case "deleteMany": {
      let deleted = 0;
      for (const key of keyList(args.keys)) if (store.delete(key)) deleted++;
      return { ok: true, deleted };
    }
    case "compareExchange": {
      const expected = wrapped(args.expected, "expected");
      const replacement = wrapped(args.replacement, "replacement");
      const next = replacement.present ? stored(replacement.value) : undefined;
      const key = keyOf(args.key);
      if (!matches(store, key, expected)) return { swapped: false };
      if (replacement.present) store.set(key, next);
      else store.delete(key);
      return { swapped: true };
    }
    case "compareExchangeMany": {
      if (!isRecord(args.checks)) throw invalid("`checks` must be an object");
      if (args.entries !== undefined && !isRecord(args.entries)) throw invalid("`entries` must be an object");
      if (args.deleteKeys !== undefined && !Array.isArray(args.deleteKeys)) throw invalid("`deleteKeys` must be an array");
      const checks = Object.entries(args.checks).map(([k, c]) => [keyOf(k), wrapped(c, "check")] as const);
      const entries = Object.entries(isRecord(args.entries) ? args.entries : {});
      const deletes: unknown[] = Array.isArray(args.deleteKeys) ? args.deleteKeys : [];
      if (checks.length + entries.length + deletes.length > MAX_BATCH) throw invalid("a conditional batch may name at most 500 keys");
      // The host's own count (`conditional_batch` in kv.rs): a base of 64, then each key with its value and a little per row.
      let approxBytes = 64;
      for (const [k, c] of checks) {
        const size = c.present ? bytes(asJson(c.value)) : 4;
        if (size > MAX_VALUE_BYTES) throw invalid("value is larger than 1 MB");
        approxBytes += bytes(k) + size + 32;
      }
      const writes = entries.map(([k, v]) => {
        const key = keyOf(k);
        approxBytes += bytes(key) + bytes(asJson(v)) + 8;
        return [key, stored(v)] as const;
      });
      const gone = deletes.map((k) => {
        if (typeof k !== "string") throw invalid("each delete key must be a string");
        approxBytes += bytes(k) + 4;
        return keyOf(k);
      });
      if (approxBytes > MAX_BATCH_BYTES) throw invalid("a conditional batch may be at most 4 MiB");
      if (!checks.every(([k, c]) => matches(store, k, c))) return { swapped: false };
      for (const [k, v] of writes) store.set(k, v);
      for (const k of gone) store.delete(k);
      return { swapped: true };
    }
  }
  throw invalid(`storage.kv has no operation \`${op}\``);
}

/**
 * A host for tests. Hand `host.ctx` to a worker action, then assert on what it returned, on `host.kv`, and on `host.calls`.
 *
 * ```ts
 * const host = createTestHost({ manifest });
 * expect(await worker["water.log.v1"]({ ml: 250 }, host.ctx)).toEqual({ todayMl: 250, goalMl: 2000 });
 * ```
 */
export function createTestHost(options: TestHostOptions = {}): TestHost {
  const appName = options.manifest?.name ?? "Test app";
  const handlers = options.caps ?? {};
  const declared = new Set<string>(options.capabilities ?? options.manifest?.capabilities?.map((c) => c.id) ?? ["storage.kv", ...(options.actions ? ["actions.invoke"] : []), ...Object.keys(handlers)]);
  const own = new Set(options.manifest?.actions?.map((a) => a.id));
  const reach = options.capabilities ? undefined : options.manifest?.capabilities?.find((c) => c.id === "actions.invoke")?.actions;
  const granted = new Set<string>(options.grants ?? declared);
  const without = options.kvWithout ?? [];
  const defaults = {
    actor: options.actor ?? ({ kind: "user" } as Actor),
    context: options.context ?? ({ workspace: "local:ws_1" } as Context),
    settings: options.settings ?? {},
    task: options.task,
  };

  const stores = new Map<string, Map<string, unknown>>();
  const kvFor = (workspace: string) => {
    const had = stores.get(workspace);
    if (had) return had;
    const fresh = new Map<string, unknown>();
    stores.set(workspace, fresh);
    return fresh;
  };
  const kv = kvFor(defaults.context.workspace);
  for (const [k, v] of Object.entries(options.kv ?? {})) kv.set(k, stored(v));

  let time = options.now === undefined ? Date.UTC(2026, 0, 1) : +options.now;
  const clock: TestClock = {
    now: () => time,
    set: (to) => { time = +to; },
    advance: (ms) => { time += ms; },
    install() {
      const Real = globalThis.Date;
      class TestDate extends Real {
        constructor(...a: unknown[]) {
          if (a.length === 0) super(time);
          else super(...(a as [number]));
        }
        static override now() { return time; }
      }
      globalThis.Date = TestDate as DateConstructor;
      return () => { if (globalThis.Date === TestDate) globalThis.Date = Real; };
    },
  };

  const calls: TestCapCall[] = [];
  const invoked: TestInvokeCall[] = [];
  const logs: unknown[][] = [];

  // The same two refusals, in the same order and words, as the host's live grant check.
  const check = (capability: string) => {
    if (!declared.has(capability)) return new MiniApiError("capability_not_declared", `${appName} did not declare ${capability} in its manifest.`, 403);
    if (AUTO_GRANTED.includes(capability) || granted.has(capability)) return null;
    return new MiniApiError("capability_not_granted", notAllowedText(appName, capability), 403, { capability });
  };

  /** Another app's action needs `actions.invoke`, and one it lists when it lists `actions` (dispatch.rs `check_invoke_scope`). */
  const checkInvoke = (action: string) => {
    if (own.has(action)) return null;
    const refused = check("actions.invoke");
    if (refused || !reach || reach.some((p) => (p.startsWith("*.") ? action.endsWith(p.slice(1)) : p === action))) return refused;
    return new MiniApiError("forbidden", `${appName} may only use some actions of other apps, and ${action} is not one of them.`, 403, { reason: "action_not_declared", action });
  };

  const ctxFor = (caller: TestCaller = {}): WorkerCtx => {
    const context = caller.context ?? defaults.context;
    const task = caller.task ?? defaults.task;
    const ctx: WorkerCtx = {
      actor: caller.actor ?? defaults.actor,
      context,
      settings: Object.freeze({ ...(caller.settings ?? defaults.settings) }),
      ...(task === undefined ? {} : { task }),
      log: (...a) => { logs.push(a); },
      async cap<T>(capability: string, op: string, args?: unknown): Promise<T> {
        calls.push({ capability, op, args, at: time });
        const refused = check(capability);
        if (refused) throw refused;
        const handler = handlers[capability];
        if (handler) return (await handler(op, args, ctx)) as T;
        if (capability === "storage.kv") return kvCall(kvFor(ctx.context.workspace), ctx.context.workspace, op, args, without) as T;
        throw new Error(`The test host has no answer for ${capability}. Pass one: createTestHost({ caps: { "${capability}": (op, args) => ... } }).`);
      },
      async invoke<T>(action: string, input?: unknown): Promise<T> {
        invoked.push({ action, input, at: time });
        const handler = options.actions?.[action];
        if (!handler) throw new MiniApiError("not_found", `No installed app provides ${action} here.`, 404);
        const refused = checkInvoke(action);
        if (refused) throw refused;
        return (await handler(input, ctx)) as T;
      },
    };
    return ctx;
  };

  return {
    ctx: ctxFor(),
    ctxFor,
    async run<T>(worker: object, action: string, input?: unknown, caller?: TestCaller): Promise<T> {
      const fn = (worker as Record<string, unknown>)[action];
      if (typeof fn !== "function") throw new MiniApiError("not_found", `worker does not export action ${action}`, 404);
      return (await fn.call(worker, copy(input ?? {}), ctxFor(caller))) as T;
    },
    kv,
    kvFor,
    calls,
    invoked,
    logs,
    grant: (capability) => { granted.add(capability); },
    revoke: (capability) => { granted.delete(capability); },
    allows: (capability) => check(capability) === null,
    clock,
  };
}

/**
 * What an action answered against the `output` its manifest declares: a needed field that is missing, or a value of another
 * type. `[]` when it keeps its word. Mini does not check answers, but other apps, Mini's agent and Builder read the schema to
 * know what they will get, so a test should:
 *
 * ```ts
 * const def = manifest.actions.find((a) => a.id === "water.log.v1");
 * expect(answerProblems(def.output, await host.run(worker, "water.log.v1", { ml: 250 }))).toEqual([]);
 * ```
 */
export function answerProblems(schema: unknown, answer: unknown, at = "answer"): string[] {
  if (!isMap(schema)) return [];
  const value = answer === undefined ? undefined : copy(answer); // as it arrives: JSON, without what is undefined
  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((t): t is string => typeof t === "string");
  const is = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const fits = (t: string) => t === is || (t === "integer" && Number.isInteger(value)) || (t === "number" && is === "number");
  if (types.length && !types.some(fits)) return [`${at} is ${is}, not ${types.join(" or ")}`];
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return [`${at} is ${JSON.stringify(value)}, which the schema does not list`];
  if (Array.isArray(value)) return value.flatMap((v, i) => answerProblems(schema.items, v, `${at}[${i}]`));
  if (!isMap(value)) return [];
  const missing = (Array.isArray(schema.required) ? schema.required : []).filter((k) => !Object.hasOwn(value, String(k))).map((k) => `${at}.${String(k)} is missing`);
  const inside = Object.entries(isMap(schema.properties) ? schema.properties : {}).flatMap(([k, s]) => (Object.hasOwn(value, k) ? answerProblems(s, value[k], `${at}.${k}`) : []));
  return [...missing, ...inside];
}
