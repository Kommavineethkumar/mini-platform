// Helpers that work at the same time in one place (docs/design/agent-helpers.md). A helper starts as soon as there is room,
// whatever it may do; what keeps two of them apart is decided here, at the call that would clash:
//   - a file or note one of them changed is not replaced by another that has not read it since,
//   - one command at a time, and one helper at a time in the Browser,
//   - an outside agent (Codex, Claude Code) edits files without telling Mini, so it changes things alone.
// One of these exists per run a person started. It wraps that run's platform once and tells the helpers apart by the run
// id every call carries, so the loop needs no code of its own for it. With no helper started it does nothing.
import { fileTextOf } from "./snapshots";
import type { AgentPlatform, InvokeResponse } from "./types";

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const FILES = /^(editor|files)\./;
const COMMAND = /^(terminal\.(run|task\.run|input)|platform\.command\.)/;
const BROWSER = /^browser\./;
/** Adds to what is there, or makes something new: nothing of anybody's is replaced. */
const ADDS = /\.(append|add|create|import|start|draw)\./;

/** A path as one key, however it was written: "./src//A.ts" and "src/a.ts" are one file on most people's computers. */
export function fileKey(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `file:${path.startsWith("/") ? "/" : ""}${parts.join("/").toLowerCase()}`;
}

/** What a call reads or changes, as keys: files by path, things in an app by id. Empty when the call names neither. */
export function touched(action: string, input: unknown): string[] {
  if (!isRecord(input)) return [];
  if (FILES.test(action)) {
    const folder = str(input.folder), many = Array.isArray(input.files) ? input.files : [];
    const named = many.flatMap((f) => (isRecord(f) ? [str(f.path) || str(f.name)] : [])).filter(Boolean).map((f) => (folder ? `${folder}/${f}` : f));
    return [...new Set([str(input.path), str(input.to), ...named].filter(Boolean).map(fileKey))];
  }
  const id = str(input.id);
  return id ? [`${action.split(".")[0]}:${id}`] : [];
}

/** Whether two keys are one thing. A full path and one from the workspace folder are, when one ends in the other. */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a.startsWith("file:") || !b.startsWith("file:")) return false;
  const [x, y] = [a.slice(5), b.slice(5)];
  return x.startsWith("/") !== y.startsWith("/") && (x.startsWith("/") ? x.endsWith(`/${y}`) : y.endsWith(`/${x}`));
}
const inside = (key: string, folder: string) => key.startsWith("file:") && folder.startsWith("file:") && key.startsWith(`${folder}/`);

/** Whether the call puts whole new text in place of what is there. */
function replaces(action: string, input: unknown): boolean {
  if (!isRecord(input) || ADDS.test(action)) return false;
  return typeof input.content === "string" || typeof input.text === "string" || Array.isArray(input.files);
}

interface Change { key: string; by: string; at: number; open: boolean }
interface Look { key: string; at: number; text?: string }
interface Worker { name: string; /** The helper at the top of its line: what it starts in turn shares its places. */ line: string }

/** A place only one line of helpers is in at a time, first come first served. */
class Place {
  private holder = "";
  private queue: { line: string; go: () => void }[] = [];
  enter(line: string, signal?: AbortSignal): Promise<void> {
    if (!this.holder || this.holder === line) { this.holder = line; return Promise.resolve(); }
    return new Promise((resolve, reject) => {
      const waiting = { line, go: () => { signal?.removeEventListener("abort", stop); resolve(); } };
      const stop = () => { this.queue = this.queue.filter((w) => w !== waiting); reject(new Error("Stopped while waiting for another helper.")); };
      if (signal?.aborted) return stop();
      signal?.addEventListener("abort", stop, { once: true });
      this.queue.push(waiting);
    });
  }
  leave(line: string): void {
    if (this.holder !== line) return;
    const next = this.queue.shift();
    this.holder = next?.line ?? "";
    next?.go();
  }
}

/** Those who may work beside each other, or one alone. Whoever asks first goes first, so one that needs to be alone gets its turn. */
class Door {
  private inside = 0;
  private alone = false;
  private queue: { alone: boolean; go: () => void }[] = [];
  private get open() { return !this.alone && !this.queue.length; }
  async enter(alone: boolean, signal?: AbortSignal): Promise<() => void> {
    if (this.open && (!alone || !this.inside)) this.take(alone);
    else await new Promise<void>((resolve, reject) => {
      const waiting = { alone, go: () => { signal?.removeEventListener("abort", stop); resolve(); } };
      const stop = () => { this.queue = this.queue.filter((w) => w !== waiting); this.pump(); reject(new Error("Stopped while waiting for another helper.")); };
      if (signal?.aborted) return reject(new Error("Stopped while waiting for another helper."));
      signal?.addEventListener("abort", stop, { once: true });
      this.queue.push(waiting);
    });
    let left = false;
    return () => { if (!left) { left = true; this.inside--; this.alone = false; this.pump(); } };
  }
  private take(alone: boolean) { this.inside++; this.alone = alone; }
  private pump() {
    for (let next = this.queue[0]; next && !this.alone && (!next.alone || !this.inside); next = this.queue[0]) {
      this.queue.shift();
      this.take(next.alone);
      next.go();
    }
  }
}

/** The error a call gets that would have written over another helper's work. */
const clash = (message: string) => Object.assign(new Error(message), { code: "changed_meanwhile" });

export class SharedWork {
  private clock = 0;
  private changes: Change[] = [];
  private looks = new Map<string, Look[]>();
  private workers = new Map<string, Worker>();
  private browser = new Place();
  private commands = new Place();
  private door = new Door();
  /** The last command of each run: it may have changed any file. */
  private ran = new Map<string, number>();
  /** Calls that wait for the person's yes, by request: what they are about to change stays theirs meanwhile. */
  private asked = new Map<string, { by: string; changes: Change[]; command: boolean }>();
  /** What each action does to things, from the tool lists this run and its helpers were given. */
  private effects = new Map<string, string>();
  private busy = false;

  /** A helper is about to start. `alone`: it may change things without Mini seeing it. Resolves when it may; call the result when it ended. */
  async start(o: { changes: boolean; alone: boolean; nested: boolean }, signal?: AbortSignal): Promise<() => void> {
    this.busy = true;
    // What a helper starts in turn is inside with it; asking again would wait for itself.
    return o.changes && !o.nested ? this.door.enter(o.alone, signal) : () => {};
  }

  /** The helper's run exists: `name` is what others are told about it. */
  join(runId: string, name: string, parentRunId: string): void {
    this.workers.set(runId, { name, line: this.workers.get(parentRunId)?.line ?? runId });
  }

  /** The helper ended: what it changed stays known, its places are free. */
  leave(runId: string): void {
    const worker = this.workers.get(runId);
    if (!worker) return;
    for (const c of this.changes) if (c.by === runId) c.open = false;
    this.looks.delete(runId);
    if (worker.line === runId) this.browser.leave(runId);
    this.workers.delete(runId);
    this.names.set(runId, worker.name);
  }
  private names = new Map<string, string>();
  private nameOf(runId: string): string {
    const name = this.workers.get(runId)?.name ?? this.names.get(runId);
    return name ? `The helper "${name}"` : "The agent that started you";
  }

  private look(by: string, key: string, at: number, text?: string): void {
    const list = (this.looks.get(by) ?? []).filter((l) => l.key !== key);
    list.push({ key, at, ...(text === undefined ? {} : { text }) });
    this.looks.set(by, list.slice(-400));
  }

  /** The call may go on: what it will change is now its own. Throws when it would undo what another did. */
  private claim(by: string, action: string, input: unknown): Change[] {
    const keys = touched(action, input), whole = replaces(action, input);
    for (const key of keys) {
      const others = this.changes.filter((c) => c.by !== by && (same(c.key, key) || inside(c.key, key)));
      const now = others.find((c) => c.open);
      if (now) throw clash(`${this.nameOf(now.by)} is changing this right now, so nothing was done. Go on with something else, then read it again before you change it.`);
      if (!whole) {
        const working = others.find((c) => this.workers.has(c.by));
        if (working && FILES.test(action)) throw clash(`${this.nameOf(working.by)} has changed this and is still working, so nothing was done. Leave it, and say in your report what you wanted to do with it.`);
        continue;
      }
      const seen = [...(this.looks.get(by) ?? [])].reverse().find((l) => same(l.key, key));
      const last = others.filter((c) => same(c.key, key)).at(-1);
      if (last && last.at > (seen?.at ?? 0)) throw clash(`${this.nameOf(last.by)} has changed this since you last read it, so nothing was done. Read it again, then make your change in what it says now.`);
    }
    const mine = keys.map((key): Change => ({ key, by, at: ++this.clock, open: true }));
    this.changes = [...this.changes, ...mine].slice(-1000);
    return mine;
  }

  /** The file as it is now, read just before the write: a command another helper ran may have changed it unseen. */
  private compare(by: string, action: string, input: unknown, output: unknown): void {
    const text = fileTextOf(output), key = touched(action, input)[0];
    if (text === undefined || !key) return;
    const seen = this.looks.get(by)?.find((l) => same(l.key, key));
    if (seen?.text === undefined || seen.text === text) return;
    const other = [...this.ran].find(([who, at]) => who !== by && at > seen.at);
    if (other) this.changes.push({ key, by: other[0], at: other[1], open: false });
  }

  private settle(mine: Change[], changed: boolean): void {
    if (!changed) { this.changes = this.changes.filter((c) => !mine.includes(c)); return; }
    for (const c of mine) {
      c.open = false;
      c.at = ++this.clock;
      this.look(c.by, c.key, c.at);
    }
  }

  /** The platform of the run the person started, for it and every helper under it. */
  wrap(p: AgentPlatform): AgentPlatform {
    const own: Pick<AgentPlatform, "listTools" | "invoke" | "waitRequest"> = { listTools: async () => {
      const tools = await p.listTools();
      for (const t of tools) this.effects.set(t.id, t.sideEffect);
      return tools;
    }, invoke: async (action, input, task, mode, context, extra, signal) => {
      const { beforeWrite, ...rest } = extra ?? {};
      const send = () => p.invoke(action, input, task, mode, context, Object.keys(rest).length ? rest : undefined, signal);
      if (!this.busy || !task) return send();
      if (beforeWrite) {
        const res = await send();
        if (res.status === "ok") this.compare(task, action, input, res.output);
        return res;
      }
      const line = this.workers.get(task)?.line;
      if (line && BROWSER.test(action)) await this.browser.enter(line, signal);
      if (this.effects.get(action) === "none") {
        const at = ++this.clock;
        const res = await send();
        if (res.status === "ok") {
          const keys = touched(action, input);
          // Only a read of the whole text can be compared later; one with a range or a limit cannot.
          const whole = keys.length === 1 && isRecord(input) && Object.keys(input).length === 1;
          for (const key of keys) this.look(task, key, at, whole ? fileTextOf(res.output) : undefined);
        }
        return res;
      }
      return this.change(task, line, action, input, send, signal);
    }, waitRequest: async (id, signal) => {
      const res = await p.waitRequest(id, signal);
      const held = this.asked.get(id);
      if (held && res.status !== "pending") {
        this.asked.delete(id);
        // Allowed and not run yet: the call comes once more, and what it changes stays its own until then.
        const again = res.status === "allowed" && !res.result && res.execution === "not_run";
        this.settle(held.changes, res.status === "allowed" && !again && res.result?.status !== "denied");
        if (held.command) this.ran.set(held.by, ++this.clock);
      }
      return res;
    } };
    // Everything else is the platform's own, with its own `this`: one that keeps something on itself goes on doing so.
    return new Proxy(p, { get: (target, key) => {
      if (Object.hasOwn(own, key)) return Reflect.get(own, key);
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  }

  private async change(task: string, line: string | undefined, action: string, input: unknown, send: () => Promise<InvokeResponse>, signal?: AbortSignal): Promise<InvokeResponse> {
    const command = COMMAND.test(action);
    // The run the person started does not queue behind its helpers: it may be waiting for them.
    const turn = `${task}:${++this.clock}`;
    if (command && line) await this.commands.enter(turn, signal);
    try {
      const mine = this.claim(task, action, input);
      let res: InvokeResponse;
      try {
        res = await send();
      } catch (e) {
        // It may have run before it failed, so the others read again rather than trust what they have.
        this.settle(mine, true);
        throw e;
      }
      if (res.status === "pending") this.asked.set(res.request, { by: task, changes: mine, command });
      else this.settle(mine, res.status === "ok");
      return res;
    } finally {
      if (command) this.ran.set(task, ++this.clock);
      if (command && line) this.commands.leave(turn);
    }
  }
}
