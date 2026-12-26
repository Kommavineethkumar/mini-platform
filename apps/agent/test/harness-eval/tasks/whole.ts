/**
 * A Mini made of the real apps, for jobs that go across several of them. Where `World` plays a few actions by hand, here the
 * apps' own workers (`apps/<app>/src/worker.ts`) answer, on storage, files and a clock in memory, so an action that an app
 * gains or changes is in the score at once and a rule of its own (one name that fits two people, a date it cannot read) holds.
 *
 * Still played by hand, as in `World`: the Browser and the Agent's own actions. Board runs as it does in a workspace of one's own,
 * where its tasks are kept on the computer; a team's board lives on a server.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Actor } from "@mini/types";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Mode } from "../../../src/core/types";
import { MemoryDisk } from "./disk";
import { passOn, refuse } from "./refuse";
import { VIEWS } from "./views";
import { APPS, installedActions, World, type Home, type Person } from "./world";

type Obj = Record<string, unknown>;
type Worker = Record<string, (input: unknown, ctx: WorkerCtx) => unknown>;
interface Manifest { id: string; name: string; capabilities?: { id: string; actions?: string[] }[]; actions?: { id: string }[]; settings?: { key: string; default?: unknown }[] }
/** Settings the person changed, by app folder. */
export type Settings = Record<string, Obj>;
export interface Left { home?: Home; did?: Did[]; settings?: Settings; person?: Person; mode?: Mode }
/** Something the person did before the job starts, through the app's own action. */
export type Did = [action: string, input?: Obj];

const BY_HAND = /^(browser|agent)\./;
const WORKSPACE = "home";
const AGENT = "dev.mini.agent";

const loaded = new Map<string, Promise<{ manifest: Manifest; worker: Worker }>>();
/** One app of this repository: its manifest and its worker, loaded the first time a job needs it. */
function load(dir: string) {
  let app = loaded.get(dir);
  if (!app) {
    const manifest = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")) as Manifest;
    app = import(/* @vite-ignore */ join(APPS, dir, "src/worker.ts")).then((m: { default: Worker }) => ({ manifest, worker: m.default }));
    loaded.set(dir, app);
  }
  return app;
}

export class WholeMini extends World {
  readonly disk: MemoryDisk;
  /** What apps asked the host to run later, by app and id. */
  readonly timers = new Map<string, Obj>();
  /** What apps showed the person: toasts, notices and the island. */
  readonly shown: { app: string; op: string; args: unknown }[] = [];
  /** Takes the answer of a call that did run: throw to lose it, as when an app is too slow to say so. */
  after: ((action: string, input: Obj, n: number) => void) | undefined;
  /** The ways back that apps gave with their answers. `used`: that change was taken back by a call that names no way back itself. */
  readonly undos: { of: string; action: string; input: Obj; used?: true }[] = [];
  private hosts = new Map<string, TestHost>();
  private answered = new Map<string, number>();

  /** Mini as the person left it. */
  constructor(private left: Left = {}) {
    super(left.home, left.person, left.mode);
    this.disk = new MemoryDisk(this.files, this.folders, () => this.clock);
  }

  /** Puts Mini as the person left it, and makes `Date`, ids and time zone the same on every computer. Returns what puts them back. */
  async open(): Promise<() => void> {
    const real = { Date: globalThis.Date, random: Math.random, uuid: globalThis.crypto.randomUUID, tz: process.env.TZ };
    const now = () => this.clock;
    class PretendDate extends real.Date {
      constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(now()); }
      static override now() { return now(); }
    }
    let seed = 7;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const restore = () => {
      globalThis.Date = real.Date;
      Math.random = real.random;
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: real.uuid, configurable: true, writable: true });
      if (real.tz === undefined) delete process.env.TZ; else process.env.TZ = real.tz;
    };
    process.env.TZ = "UTC";
    globalThis.Date = PretendDate as DateConstructor;
    Math.random = random;
    const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join("");
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`, configurable: true, writable: true });
    try {
      // A board with tasks of the person's own no longer has the three that a new one starts with.
      if (this.left.home?.board) for (const { id } of (await this.see("teamboard.tasks.list.v1")).tasks) await this.see("teamboard.task.delete.v1", { id });
      for (const { title, column, due } of this.left.home?.board ?? []) await this.see("teamboard.task.create.v1", { title, column, ...(due ? { due } : {}) });
      for (const [action, input] of this.left.did ?? []) await this.see(action, input);
    } catch (e) { restore(); throw e; }
    this.shown.length = 0;
    return restore;
  }

  /** An action as the person: to set a scene, or to look at what is in an app after the run. */
  // biome-ignore lint/suspicious/noExplicitAny: a check reads what it needs of an answer, whose shape is in the app's manifest
  async see<T = any>(action: string, input: Obj = {}): Promise<T> {
    return (await this.run({ kind: "user" }, action, input)) as T;
  }

  /** An action as the agent, outside a run and a minute later than the last. */
  asAgent(action: string, input: Obj = {}): Promise<unknown> { this.clock += 60_000; return this.app(action, input); }
  /** An action as the person, a minute later than the last. */
  asPerson(action: string, input: Obj = {}): Promise<unknown> { this.clock += 60_000; return this.see(action, input); }

  /** The apps, besides the Agent, that the run called. */
  get apps(): string[] {
    return [...new Set(this.invocations.map((r) => this.actions.find((a) => a.id === r.action)?.appName ?? "").filter((name) => name && name !== "Agent"))];
  }

  protected override async app(action: string, input: Obj): Promise<unknown> {
    const out = await this.run({ kind: "agent", appId: AGENT, runId: "run" }, action, input);
    const n = (this.answered.get(action) ?? 0) + 1;
    this.answered.set(action, n);
    const undo = (out as { undo?: { action?: unknown; input?: unknown } } | null)?.undo;
    if (typeof undo?.action === "string") this.undos.push({ of: action, action: undo.action, input: (undo.input ?? {}) as Obj });
    else for (const u of this.undos) if (u.action === action && JSON.stringify(u.input) === JSON.stringify(input)) u.used = true;
    try { this.after?.(action, input, n); } catch (e) { this.ran.push({ action, input }); throw e; }
    return out;
  }

  protected async run(actor: Actor, action: string, input: Obj): Promise<unknown> {
    if (BY_HAND.test(action)) return super.app(action, input);
    const def = installedActions().find((a) => a.id === action) ?? refuse("not_found", `No installed app provides ${action} here.`);
    const { manifest, worker } = await load(def.dir);
    if (def.handler === "ui") {
      const view = VIEWS[action] ?? refuse("timeout", `${def.appName} did not answer within 30 s. Is its view open?`);
      return copy(await view(this.hostOf(manifest).kvFor(WORKSPACE), copy(input), actor, this.disk));
    }
    const task = actor.kind === "agent" ? "run" : undefined;
    const settings = { ...Object.fromEntries((manifest.settings ?? []).filter((x) => x.default !== undefined).map((x) => [x.key, x.default])), ...this.left.settings?.[def.dir] };
    const ctx = this.hostOf(manifest).ctxFor({ actor, context: { workspace: WORKSPACE }, settings, ...(task ? { task } : {}) });
    const fn = worker[action] ?? refuse("not_found", `worker does not export action ${action}`);
    // As the worker runtime has it (crates/mini-runtime, `Bridge::invoke`): a call that an agent started stays the agent's, so its
    // mode still holds in the next app; anyone else's becomes the app's own, which is not asked.
    const invoke = async (next: string, args?: unknown) => {
      if (actor.kind !== "agent") return this.run({ kind: "app", appId: manifest.id }, next, (args ?? {}) as Obj);
      return this.nested(next, (args ?? {}) as Obj);
    };
    try {
      return copy(await fn.call(worker, copy(input), { ...ctx, invoke: invoke as WorkerCtx["invoke"] }));
    } catch (e) { return passOn(e); }
  }

  private hostOf(manifest: Manifest): TestHost {
    let host = this.hosts.get(manifest.id);
    if (host) return host;
    const show = (op: string, args: unknown) => { this.shown.push({ app: manifest.id, op, args }); return { ok: true, id: `shown_${this.shown.length}` }; };
    // `storage.person` is a store of its own, with fewer operations than `storage.kv`: a second host holds it.
    const own = createTestHost({ kvWithout: ["getPrefix", "setMany", "deleteMany", "compareExchange", "compareExchangeMany"] });
    host = createTestHost({
      manifest,
      caps: {
        "host.fs": (op, args) => this.disk.call(op, args as Obj),
        "host.git": () => refuse("not_found", "This folder is not in a git repository."),
        "actions.invoke": (op) => (op === "list" ? { actions: this.actions } : refuse("invalid_input", `actions.invoke has no operation ${op}`)),
        "storage.docs": () => refuse("not_found", "Unknown capability storage.docs."),
        "storage.person": (op, args, ctx) => (op === "contexts" ? { active: { kind: "local", workspace: WORKSPACE }, workspaces: [] } : own.ctxFor({ context: { workspace: "person" }, actor: ctx.actor }).cap("storage.kv", op, args)),
        schedule: (op, args) => this.timer(manifest.id, op, args as Obj),
        notify: show,
        "shell.sidebar": (op) => (op === "list" ? { items: [] } : { ok: true }),
        "activity.read": () => ({ events: [] }),
        "portal.api": () => refuse("unavailable", "You are not signed in to a team."),
      },
    });
    this.hosts.set(manifest.id, host);
    return host;
  }

  private timer(app: string, op: string, args: Obj): unknown {
    const at = `${app} ${String(args.id)}`;
    if (op === "list") return { schedules: [...this.timers].filter(([k]) => k.startsWith(`${app} `)).map(([, v]) => copy(v)) };
    if (op === "remove") return { removed: this.timers.delete(at) };
    if (op !== "set") return refuse("invalid_input", `schedule has no operation ${op}`);
    const schedule = { enabled: true, ...args };
    this.timers.set(at, schedule);
    return { schedule: copy(schedule) };
  }
}

const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
