/**
 * Mini as one person has it for a whole day: the apps' own workers (tasks/whole.ts) under the Agent's own view controller, so a
 * chat, its undo, its rules, its memory and a restart are the ones a person gets by pressing. The model is the scripted player.
 */
import { forgetTroubles } from "../../../src/core/backup-model";
import type { ActionInfo, CompleteRequest, Conversation, InvokeExtra, InvokeResponse, Mode, ModelChunk, Run, RunContext, Step } from "../../../src/core/types";
import { Controller } from "../../../src/ui/controller";
import { Player, type Moves, type Turn } from "../tasks/player";
import { refuse } from "../tasks/refuse";
import { WholeMini, type Left } from "../tasks/whole";

type Obj = Record<string, unknown>;
type Asked = { request: string; action?: string; question?: string; input?: Obj };
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
/** One value may hold this much (crates/mini-caps/src/kv.rs). */
const MAX_VALUE = 1024 * 1024;

export const MODELS = [
  { id: "claude-sonnet", name: "Claude Sonnet", provider: "anthropic", kind: "anthropic", contextWindow: 200_000, default: true },
  { id: "claude-haiku", name: "Claude Haiku", provider: "anthropic", kind: "anthropic", contextWindow: 200_000 },
  { id: "gpt-6", name: "GPT-6", provider: "openai", kind: "openai", contextWindow: 200_000 },
];

/** The workspace is one the person shares with a team, so a board or a comment there is read by others. */
const TEAM = { workspace: "home", org: "org_1" };

export class Day extends WholeMini {
  readonly player = new Player();
  /** The requests the model got, with the model each went to. */
  readonly sent: CompleteRequest[] = [];
  /** What Mini wrote to its log. */
  readonly log: string[] = [];
  /** What the person was asked, in order, in this message. */
  asks: Asked[] = [];
  settings: Obj = {};
  /** Refuses a model call: what the host says of a service that is down. */
  down: ((req: CompleteRequest) => Error | undefined) | undefined;
  /** Called with every model call before it is answered: to close Mini in the middle of one. */
  onCall: ((n: number) => Promise<void> | void) | undefined;
  readonly mine = new Map<string, unknown>();
  models = MODELS;
  c!: Controller;
  private views = 0;
  private closeWorld: (() => void) | undefined;
  private listeners = new Map<string, Set<(v: unknown) => void>>();

  constructor(left: Left = {}) {
    super({ mode: "ask", ...left });
    // The clock of the day goes on by itself, as real waits do, and jumps when the story says so.
    let at = this.clock, since = performance.now();
    Object.defineProperty(this, "clock", { get: () => Math.round(at + performance.now() - since), set: (v: number) => { at = v; since = performance.now(); }, configurable: true });
  }

  async start(): Promise<void> {
    forgetTroubles();
    this.closeWorld = await this.open();
    await this.openView();
  }
  stop(): void { this.stopView(); this.closeWorld?.(); }
  stopView(): void { void this.c?.dispose(); }

  /** The person's clock moves on to an hour of a day. */
  goTo(at: string): void { this.clock = Date.parse(`${at}:00Z`); }

  /** Opens the Agent, as after a start of Mini: a new view on what is stored. */
  async openView(): Promise<Controller> {
    this.views++;
    this.listeners = new Map();
    this.c = new Controller(this.mini(this.views) as never, { settings: this.settings, token: "t", hostUrl: "http://host", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: `v${this.views}`, slot: "pane" }, context: TEAM, theme: "light" } as never);
    await this.c.load({ openLast: true });
    return this.c;
  }

  change(settings: Obj): void { this.settings = { ...this.settings, ...settings }; for (const f of this.listeners.get("settings") ?? []) f(this.settings); }

  /** The person types a message; `play` is what the model does with it. Ends when the reply is there. */
  async says(text: string, play: (m: Moves) => Turn): Promise<{ run: Run; answer: string; asks: Asked[]; requests: CompleteRequest[] }> {
    this.asks = [];
    this.player.stuck = undefined;
    this.player.start(play);
    const before = this.sent.length;
    const ok = await this.c.send(text, { typed: true, asked: true } as never);
    if (ok === false) throw new Error(`Not sent: ${this.c.state.error ?? this.c.state.info}`);
    await this.c.session.idle();
    return this.last(before);
  }
  async last(before = 0) {
    const id = this.c.state.conv?.lastRunId ?? refuse("not_found", `no run: ${this.c.state.error}`);
    const run = (await this.c.store.getRun(id))!;
    if (this.player.stuck) throw new Error(`The request did not show what the job needed: ${this.player.stuck}`);
    return { run, answer: run.segments.flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n"), asks: this.asks, requests: this.sent.slice(before) };
  }
  get conv(): Conversation { return this.c.state.conv!; }

  // ---------------------------------------------------------------- what the view asks of its host

  private pending = new Map<string, Asked>();

  private async asAgent(args: Obj): Promise<InvokeResponse> {
    const extra = Object.fromEntries(["idempotencyKey", "mustAsk", "private", "attended"].flatMap((k) => (args[k] === undefined ? [] : [[k, args[k]]]))) as InvokeExtra;
    const r = await this.invoke(args.action as string, args.input ?? {}, args.task as string, args.mode as Mode, args.context as RunContext, extra);
    return r as InvokeResponse;
  }

  private kv(op: string, a: Obj): unknown {
    const data = this.store.data, key = a.key as string;
    const has = (x: { present?: boolean; value?: unknown }, k: string) => (x.present ? data.has(k) && sorted(data.get(k)) === sorted(x.value) : !data.has(k));
    const put = (k: string, v: unknown) => { const text = JSON.stringify(v === undefined ? null : v); if (Buffer.byteLength(text) > MAX_VALUE) refuse("invalid_input", "value is larger than 1 MB"); data.set(k, JSON.parse(text)); };
    switch (op.replace(/Guarded$/, "")) {
      case "get": return { value: copy(data.get(key)) ?? null };
      case "set": put(key, a.value); return { ok: true };
      case "delete": data.delete(key); return { ok: true };
      case "list": return { keys: [...data.keys()].filter((k) => k.startsWith((a.prefix as string) ?? "")).sort() };
      case "getMany": return { values: Object.fromEntries((a.keys as string[]).filter((k) => data.has(k)).map((k) => [k, copy(data.get(k))])) };
      case "getPrefix": return { entries: [...data.keys()].filter((k) => k.startsWith((a.prefix as string) ?? "")).sort().slice(0, (a.limit as number) ?? 500).map((k) => ({ key: k, value: copy(data.get(k)) })) };
      case "setMany": for (const [k, v] of Object.entries(a.entries as Obj)) put(k, v); return { ok: true };
      case "deleteMany": for (const k of a.keys as string[]) data.delete(k); return { ok: true };
      case "compareExchange": {
        if (!has(a.expected as Obj, key)) return { swapped: false };
        const next = a.replacement as { present: boolean; value?: unknown };
        if (next.present) put(key, next.value); else data.delete(key);
        return { swapped: true };
      }
      case "compareExchangeMany": {
        if (!Object.entries(a.checks as Obj).every(([k, x]) => has(x as Obj, k))) return { swapped: false };
        for (const [k, v] of Object.entries((a.entries as Obj) ?? {})) put(k, v);
        for (const k of (a.deleteKeys as string[]) ?? []) data.delete(k);
        return { swapped: true };
      }
      default: return refuse("invalid_input", `storage.kv has no operation \`${op}\``);
    }
  }

  private async cap(capability: string, op: string, a: Obj = {}): Promise<unknown> {
    switch (capability) {
      case "storage.kv": return this.kv(op, a);
      case "storage.person": {
        if (op === "get") return { value: copy(this.mine.get(a.key as string)) ?? null };
        if (op === "set") { this.mine.set(a.key as string, copy(a.value)); return { ok: true }; }
        if (op === "delete") { this.mine.delete(a.key as string); return { ok: true }; }
        return refuse("invalid_input", `storage.person has no operation ${op}`);
      }
      case "actions.invoke":
        switch (op) {
          case "list": return { actions: this.actions };
          case "invoke": return this.asAgent(a);
          case "together": return this.changeTogether!(a.task as string, a as never, a.context as RunContext);
          case "ask": { const request = `ask_${++this.made}`; this.pending.set(request, { request, question: a.prompt as string }); this.questionsOf.set(request, a); return { request }; }
          default: return {};
        }
      case "host.fs": return this.disk.call(op, a);
      case "model": return { models: this.models };
      default: return refuse("capability_not_granted", `${capability} is not there`);
    }
  }
  private questionsOf = new Map<string, Obj>();

  /** `GET /requests/<id>/wait`: the person answers what the card asks. */
  private async wait(id: string): Promise<unknown> {
    const q = this.questionsOf.get(id);
    if (q) {
      const said = this.answer({ question: q.prompt as string });
      this.asks.push({ request: id, question: q.prompt as string });
      const choice = (q.choices as { id: string; label: string }[] | undefined)?.find((c) => c.label === said || c.id === said);
      return { id, status: said === "deny" ? "denied" : "allowed", answer: choice ? { choiceId: choice.id } : { text: said } };
    }
    const n = this.questions.length;
    const r = await this.waitRequest(id);
    this.asks.push({ request: id, action: this.questions[n] });
    return { id, status: r.status, ...(r.status === "denied" ? { decidedBy: "user" } : {}) };
  }
  /** What the person says to a question. Set per message. */
  answer: (about: { question: string }) => string = () => "allow";

  private mini(view: number) {
    const on = (ev: string, f: (v: unknown) => void) => { const set = this.listeners.get(ev) ?? new Set(); this.listeners.set(ev, set.add(f)); return () => set.delete(f); };
    const live = () => view === this.views;
    const day = this;
    return {
      context: { ...TEAM, account: "local", timeZone: "UTC" },
      get settings() { return day.settings; },
      on,
      kv: { get: async (k: string) => copy(this.store.data.get(k)), set: async (k: string, v: unknown) => { if (live()) this.kv("set", { key: k, value: v }); }, delete: async (k: string) => { if (live()) this.store.data.delete(k); } },
      model: { models: async () => ({ models: this.models }) },
      // A view of a Mini that was closed is gone: nothing it still does reaches the host.
      cap: (capability: string, op: string, a?: Obj) => (live() ? this.cap(capability, op, a) : new Promise(() => {})),
      capStream: (_c: string, _op: string, req: CompleteRequest) => (live() ? this.reply(req) : never()),
      actions: { list: async () => this.actions },
      ui: new Proxy({}, { get: () => () => undefined }),
      invoke: (action: string, input: unknown, o?: Obj) => (live() ? this.asAgent({ action, input, ...o }) : new Promise(() => {})),
      hostFetch: async (path: string, init: RequestInit = {}) => {
        if (!live()) return new Promise(() => {});
        const id = /\/requests\/([^/]+)\/wait/.exec(path)?.[1];
        const body = id ? await this.wait(decodeURIComponent(id)) : path.endsWith("/actions/invoke") ? await this.asAgent(JSON.parse(String(init.body)) as Obj).catch((e: Error & { code?: string }) => ({ error: { code: e.code, message: e.message } })) : refuse("not_found", path);
        return new Response(JSON.stringify(body));
      },
    };
  }

  private async *reply(req: CompleteRequest): AsyncGenerator<ModelChunk> {
    await this.onCall?.(this.sent.length);
    const bad = this.down?.(req);
    if (bad) throw bad;
    this.sent.push(structuredClone(req));
    yield* this.player.chunks(req);
  }
}

// biome-ignore lint/correctness/useYield: it never answers
async function* never(): AsyncGenerator<ModelChunk> { await new Promise(() => {}); }
const sorted = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Obj).sort(([p], [q]) => (p < q ? -1 : 1))) : x));

export const steps = (run: Run): Step[] => run.steps.filter((s) => s.kind === "tool");
export type { ActionInfo, Asked };
