// MoldScript interpreter. Generator-based so that one evaluator serves three needs without eval: `await` (a pause carrying a
// promise), a step budget with cancellation (a pause every 1024 steps) and a debugger (frames with locals at the throw site).
//
// Sandbox rules, enforced in `member()`: no `constructor`, `__proto__` or `prototype` access, so no script can reach `Function`.
// Scripts only see what `globals` hands them (see builtins.ts for the standard set).
import { lineCol, type Expr, type FnNode, type Pattern, type Stmt } from "./ast";
import { Halt, safeString, Thrown, type Frame, type RunResult, type ScriptError } from "./errors";
import { SyntaxErr } from "./lex";
import { parse } from "./parse";
import { Scope } from "./scope";

type Pause = null | { await: unknown };
type Gen<T> = Generator<Pause, T, unknown>;
type Kind = "var" | "let" | "const" | "assign";

interface Limits {
  maxSteps: number; maxDepth: number; yieldMs: number;
  /** Looks at each value a script lets decide something (`if`, `&&`, `!`, `===`), and throws for one that is not known yet. */
  decides?: (v: unknown) => void;
}

/** What starting an async function counts for. */
const TASK_STEPS = 100;
/** How often a run that waits for something looks whether it was stopped. */
const STOP_LOOK_MS = 100;
/** How long a call from outside a run may take. */
const CALL_MS = 5000;
/** Names no script may read or set on anything. */
export const BLOCKED: ReadonlySet<string> = new Set(["constructor", "__proto__", "prototype", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);
const SHORT = Symbol("optional-chain-short-circuit");
const BREAK = Symbol("break");
const CONTINUE = Symbol("continue");
class Return { constructor(readonly value: unknown) {} }
type Completion = typeof BREAK | typeof CONTINUE | Return | undefined;

interface Closure { node: FnNode; scope: Scope }
interface CallFrame { name: string; src: string; p: number; scope: Scope; base: Scope | null }
/** State of one run, shared by every task (async function) the run starts. */
interface RunState {
  max: number; budget: number; signal: { aborted: boolean }; lastValue: unknown; lastYield: number;
  /** Why it was stopped. From there every step of it stops again, whatever caught the first stop. */
  over: string;
  /** How long it may keep the window waiting, and until when: a few steps can ask a great deal of a built-in. */
  ms: number; until: number;
}
/** What a running task needs: its run and its own call stack. An async function resumed after an `await` gets its own. */
interface Ctx { run: RunState; stack: CallFrame[] }

/**
 * What no script may hold, however it came by it: the way to `Function`, and the prototypes the app's own objects share. `member()`
 * refuses the names; this refuses the things, for when a function of the app's reads a name for a script.
 */
// Mini's own worker runtime has no `eval` at all, and a set does not take what is not there.
const HELD: WeakSet<object> = new WeakSet([
  globalThis, Object, Reflect, Proxy, Function, Reflect.get(globalThis, "eval"), ...[async () => {}, function* () {}, async function* () {}].map((f) => Object.getPrototypeOf(f).constructor),
  ...[Object, Function, Array, Map, Set, Promise, RegExp, Date, String, Number, Boolean, Symbol, Error, TypeError, RangeError, ReferenceError, SyntaxError].map((c) => c.prototype),
].filter((v): v is object => v !== undefined));
function allowed<T>(v: T): T {
  if (((typeof v === "object" && v !== null) || typeof v === "function") && HELD.has(v)) throw new TypeError("That is not available in scripts");
  return v;
}

const memberKey = (k: unknown): string | number => (typeof k === "number" ? k : String(k));

/** Property read with the sandbox rules applied. */
function member(obj: unknown, k: unknown): unknown {
  const key = memberKey(k);
  if (obj === null || obj === undefined) throw new TypeError(`Cannot read properties of ${obj} (reading '${String(key)}')`);
  if (typeof key === "string" && BLOCKED.has(key)) throw new TypeError(`"${key}" is not available in scripts`);
  return allowed((obj as Record<string | number, unknown>)[key]);
}

/**
 * Functions that scripts made, which they may put properties on. Any other function is the app's or a built-in, shared with everything
 * that runs here: a `call` of the script's own on `[].slice` would be handed what the app's own code passes to it.
 */
const own = new WeakSet<object>();
const notOwn = (obj: unknown): void => { if (typeof obj === "function" && !own.has(obj)) throw new TypeError("A built-in function cannot be changed"); };

function setMember(obj: unknown, k: unknown, v: unknown): void {
  const key = memberKey(k);
  notOwn(obj);
  if (obj === null || obj === undefined) throw new TypeError(`Cannot set properties of ${obj} (setting '${String(key)}')`);
  if (typeof key === "string" && BLOCKED.has(key)) throw new TypeError(`"${key}" is not available in scripts`);
  (obj as Record<string | number, unknown>)[key] = v;
}

function binop(op: string, a: any, b: any): unknown {
  switch (op) {
    case "+": return a + b; case "-": return a - b; case "*": return a * b; case "/": return a / b; case "%": return a % b; case "**": return a ** b;
    case "==": return a == b; case "!=": return a != b; case "===": return a === b; case "!==": return a !== b;
    case "<": return a < b; case ">": return a > b; case "<=": return a <= b; case ">=": return a >= b;
    case "&": return a & b; case "|": return a | b; case "^": return a ^ b; case "<<": return a << b; case ">>": return a >> b; case ">>>": return a >>> b;
    case "in": if (b === null || typeof b !== "object") throw new TypeError("Cannot use 'in' on a non-object"); return a in b;
    case "instanceof": if (typeof b !== "function") throw new TypeError("Right side of instanceof is not a function"); return a instanceof b;
  }
  throw new SyntaxError(`Unknown operator ${op}`);
}

const describe = (e: Expr): string =>
  e.type === "Id" ? e.name : e.type === "Member" ? `${describe(e.obj)}${e.computed ? "[…]" : "." + e.prop}` : e.type === "This" ? "this" : "expression";

export class Interpreter {
  steps = 0;
  private readonly builtins = new Scope(null, true);
  /** Values from outside that a script may read and not set (`give`). */
  private readonly given = new Scope(this.builtins, true);
  private readonly top = new Scope(this.given, true);
  private readonly closures = new WeakMap<object, Closure>();
  private readonly errorFrames = new WeakMap<object, Frame[]>();
  /** Set around every step of a task (see `drive`), so evaluation code reads the context of the task it is running. */
  private ctx: Ctx | null = null;
  /** What calls from outside a run may take until the event loop comes round again. */
  private turn: RunState | null = null;
  private ended = false;
  private alone = false;
  /** The step at which the limits are looked at next. */
  private look = 1024;
  readonly limits: Limits;

  constructor(globals: Record<string, unknown>, limits: Partial<Limits> = {}) {
    this.limits = { maxSteps: 5_000_000, maxDepth: 150, yieldMs: 12, ...limits };
    for (const [k, v] of Object.entries(globals)) this.builtins.declare(k, v);
  }

  /** Gives scripts a variable from outside; one of that name is replaced. */
  define(name: string, v: unknown): void { this.top.declare(name, v); }
  /** The values scripts find by these names from now on, in the place of those given before and of a variable a script left there. */
  give(values: ReadonlyMap<string, unknown>): void {
    this.given.vars.clear();
    for (const [name, v] of values) { this.top.vars.delete(name); this.given.declare(name, v, true); }
  }
  isBuiltin(name: string): boolean { return this.builtins.vars.has(name); }

  /** Source text of a script function (how tools are saved), or undefined for built-in functions. */
  sourceOf(fn: unknown): string | undefined {
    const n = typeof fn === "function" ? this.closures.get(fn)?.node : undefined;
    return n && n.src.slice(n.p, n.end);
  }

  /** The persistent top-level bindings (what the playground shows as variables). */
  bindings(): Record<string, unknown> {
    return Object.fromEntries([...this.top.vars].map(([k, b]) => [k, b.v]));
  }

  private newRun(signal: { aborted: boolean }, budget = this.limits.maxSteps, ms = Number.POSITIVE_INFINITY): RunState {
    return { max: this.steps + budget, budget, over: "", ms, until: Date.now() + ms, signal, lastValue: undefined, lastYield: Date.now() };
  }

  /** Runs source in the persistent top-level scope. Never throws: failures come back as `ok: false`. */
  async run(src: string, signal: { aborted: boolean } = { aborted: false }): Promise<RunResult> {
    const run = this.newRun(signal);
    const ctx: Ctx = { run, stack: [{ name: "(top level)", src, p: 0, scope: this.top, base: this.builtins }] };
    try {
      const end = await this.orStopped(run, this.drive(this.block(parse(src), this.top), ctx));
      // A `return` at the top ends the script with its value; without one it is the last expression's.
      return { ok: true, value: end instanceof Return ? end.value : run.lastValue, steps: this.steps };
    } catch (e) {
      return { ok: false, error: this.toScriptError(e, src, ctx), steps: this.steps };
    }
  }

  /** Runs a script that waits for nothing, at once. Throws what stops it. */
  runNow(src: string): void {
    try { this.enter(() => this.runSync(this.block(parse(src), this.top))); } catch (e) { throw this.unwrap(e); }
  }

  /**
   * Gives everything of this script's that `fn` calls one budget of steps and time together. Throws when that ran out, also when
   * something on the way (a preview, a promise) kept the stop to itself.
   */
  within<T>(budget: number, ms: number, fn: () => T): T {
    if (this.ended) throw new Halt("Stopped");
    const run = this.newRun({ aborted: false }, budget, ms), out = this.withCtx({ run, stack: [] }, fn);
    if (run.over) throw new Halt(run.over);
    if (this.alone) run.over = "Stopped";
    return out;
  }

  /** From here the script runs only `within`: nothing it leaves waiting goes on, and no promise calls it. */
  onlyWithin(): void { this.alone = true; }

  /** Nothing of this script runs again, nor goes on where it waits. */
  end(): void { this.ended = true; }

  // --- driving ------------------------------------------------------------------------------------------------------
  private get cur(): Ctx {
    if (!this.ctx) throw new Error("MoldScript evaluated outside a task");
    return this.ctx;
  }

  /** Counts a step: true when it is time to look at the limits. */
  private tick(): boolean {
    const { run } = this.cur;
    if (++this.steps < this.look && !this.ended && !run.over && !((this.steps & 3) === 0 && run.ms !== Number.POSITIVE_INFINITY && Date.now() > run.until)) return false;
    this.look = this.steps + 1024;
    return true;
  }

  /** `held`: the window waits meanwhile. */
  private checkLimits(held: boolean): void {
    const { run } = this.cur;
    if (this.ended || run.signal.aborted) run.over = "Stopped";
    else if (this.steps > run.max) run.over ||= `Stopped after ${run.budget.toLocaleString("en-US")} steps (possible endless loop)`;
    else if (held && Date.now() > run.until) run.over ||= `Stopped after ${run.ms} ms`;
    if (run.over) throw new Halt(run.over);
  }

  /** Runs a task to completion, pausing for `await`s and yielding to the event loop now and then. Each step runs with the task's own ctx. */
  private async drive<T>(gen: Gen<T>, ctx: Ctx): Promise<T> {
    const resume = (f: () => IteratorResult<Pause, T>): IteratorResult<Pause, T> => {
      // Back from a wait, the window had its turn.
      if (!this.ctx) ctx.run.until = Date.now() + ctx.run.ms;
      return this.withCtx(ctx, f);
    };
    let step = (): IteratorResult<Pause, T> => gen.next();
    for (;;) {
      const r = resume(step);
      if (r.done) return r.value;
      if (r.value === null) {
        resume(() => { this.checkLimits(false); return r; });
        if (Date.now() - ctx.run.lastYield > this.limits.yieldMs) { await new Promise((res) => setTimeout(res)); ctx.run.lastYield = Date.now(); }
        step = () => gen.next();
      } else {
        try { const v = await r.value.await; step = () => gen.next(v); } catch (e) { step = () => gen.throw(e); }
        // Stopped while it waited: what it waited for is set nowhere any more.
        const { over } = ctx.run;
        if (over) step = () => gen.throw(new Halt(over));
      }
    }
  }

  /** What a run comes to. A Stop ends it also while it waits: a promise may never answer, or only after minutes. */
  private async orStopped<T>(run: RunState, work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = new Promise<never>((_, stop) => {
      const look = () => {
        if (!run.signal.aborted) timer = setTimeout(look, STOP_LOOK_MS);
        else { run.over ||= "Stopped"; stop(new Halt(run.over)); }
      };
      timer = setTimeout(look, STOP_LOOK_MS);
    });
    try { return await Promise.race([work, stopped]); } finally { clearTimeout(timer); }
  }

  /**
   * Script functions are also called from outside a run: by a promise, or by a drawing that is opened later. Each such call is a task of
   * its own, but those of one turn of the event loop share a budget: a script that has promises call it again and again would get a new
   * one each time, and nothing else in the window would ever have its turn.
   */
  private enter<T>(fn: () => T): T {
    if (this.ctx) return fn();
    if (this.alone) throw new Halt("Stopped");
    if (!this.turn) { this.turn = this.newRun({ aborted: false }, undefined, CALL_MS); setTimeout(() => { this.turn = null; }); }
    return this.withCtx({ run: this.turn, stack: [] }, fn);
  }

  private runSync<T>(gen: Gen<T>): T {
    for (;;) {
      const r = gen.next();
      if (r.done) return r.value;
      if (r.value === null) this.checkLimits(true);
      else throw new Error("`await` does not work inside a function called by map, forEach, sort and similar. Use a for loop.");
    }
  }

  // --- functions ----------------------------------------------------------------------------------------------------
  private makeFunction(node: FnNode, scope: Scope): Function {
    const self = this;
    const c: Closure = { node, scope };
    // Host code (examples, array methods, view builders) must see the thrown value itself, not our `Thrown` wrapper.
    const f = function (this: unknown, ...args: unknown[]) {
      try { return self.enter(() => self.runSync(self.callClosure(c, this, args))); } catch (e) { throw self.unwrap(e); }
    };
    this.closures.set(f, c);
    own.add(f);
    return f;
  }

  private unwrap(e: unknown): unknown {
    if (!(e instanceof Thrown)) return e;
    const frames = this.errorFrames.get(e);
    if (frames && e.value !== null && typeof e.value === "object") this.errorFrames.set(e.value, frames);
    return e.value;
  }

  private *callValue(fn: unknown, thisV: unknown, args: unknown[], what: string): Gen<unknown> {
    if (typeof fn !== "function") throw new TypeError(`${what} is not a function`);
    const c = this.closures.get(fn);
    return c ? yield* this.callClosure(c, thisV, args) : allowed(Reflect.apply(fn, thisV, args));
  }

  private *callClosure(c: Closure, thisV: unknown, args: unknown[]): Gen<unknown> {
    const n = c.node;
    const ctx = this.cur;
    if (ctx.stack.length > this.limits.maxDepth) throw new RangeError("Maximum call stack size exceeded");
    const s = new Scope(c.scope, true);
    if (!n.arrow) s.declare("this", thisV);
    const frame: CallFrame = { name: n.name || "(anonymous)", src: n.src, p: n.p, scope: s, base: c.scope };
    if (n.async) {
      // An async body is its own task: it keeps its own stack (a copy of ours plus its frame) across `await`s.
      // It is held in memory while it waits, so starting one takes from the budget as well.
      this.steps += TASK_STEPS;
      const task: Ctx = { run: ctx.run, stack: [...ctx.stack, frame] };
      const done = this.drive(this.functionBody(n, s, args), task).catch((e) => { throw e instanceof Thrown ? e.value : e; });
      // One that nobody waits for fails without a word: thousands stopped at once are no fault of the app's to report.
      done.catch(() => {});
      return done;
    }
    const depth = ctx.stack.push(frame) - 1;
    try { return yield* this.functionBody(n, s, args); } finally { ctx.stack.length = depth; }
  }

  private *functionBody(n: FnNode, s: Scope, args: unknown[]): Gen<unknown> {
    try {
      for (let i = 0; i < n.params.length; i++) yield* this.bind(n.params[i], args[i], s, "let");
      if (n.rest) yield* this.bind(n.rest, args.slice(n.params.length), s, "let");
      if (n.exprBody) return yield* this.ev(n.body as Expr, s);
      const done = yield* this.block(n.body as Stmt[], s);
      return done instanceof Return ? done.value : undefined;
    } catch (e) {
      this.captureFrames(e);
      throw e;
    }
  }

  // --- errors and frames --------------------------------------------------------------------------------------------
  private at(p: number, s: Scope): void {
    const stack = this.cur.stack;
    const f = stack[stack.length - 1];
    if (f) { f.p = p; f.scope = s; }
  }

  private captureFrames(e: unknown): void {
    const key = e instanceof Thrown ? e : e instanceof Error && !(e instanceof Halt) ? e : null;
    if (!key || this.errorFrames.has(key)) return;
    this.errorFrames.set(key, this.cur.stack.slice().reverse().map((f) => {
      const { line, col } = lineCol(f.src, f.p);
      const locals: Record<string, unknown> = {};
      for (let sc: Scope | null = f.scope; sc && sc !== f.base; sc = sc.parent) for (const [k, b] of sc.vars) if (k !== "this" && !(k in locals)) locals[k] = b.v;
      return { name: f.name, line, col, locals };
    }));
  }

  private withCtx<T>(ctx: Ctx, fn: () => T): T {
    const prev = this.ctx;
    this.ctx = ctx;
    try { return fn(); } finally { this.ctx = prev; }
  }

  private toScriptError(e: unknown, src: string, ctx: Ctx): ScriptError {
    if (e instanceof SyntaxErr) {
      const { line, col } = lineCol(src, e.p);
      return { name: "SyntaxError", message: e.message, line, col, frames: [], value: e };
    }
    this.withCtx(ctx, () => this.captureFrames(e));
    const frames = this.errorFrames.get(e as object) ?? [];
    const value = e instanceof Thrown ? e.value : e;
    const isErr = value instanceof Error;
    const top = frames[0];
    return {
      name: isErr ? safeString(value.name) : "Uncaught", message: isErr ? safeString(value.message) : safeString(value),
      line: top?.line ?? 1, col: top?.col ?? 1, frames, value,
    };
  }

  // --- statements ---------------------------------------------------------------------------------------------------
  private *block(stmts: Stmt[], s: Scope): Gen<Completion> {
    for (const st of stmts) if (st.type === "FnDecl") s.declare(st.fn.name, this.makeFunction(st.fn, s));
    for (const st of stmts) {
      const c = yield* this.exec(st, s);
      if (c !== undefined) return c;
    }
    return undefined;
  }

  private *exec(st: Stmt, s: Scope): Gen<Completion> {
    if (this.tick()) yield null;
    switch (st.type) {
      case "Expr": {
        const v = yield* this.ev(st.expr, s);
        if (this.cur.stack.length === 1) this.cur.run.lastValue = v;
        return undefined;
      }
      case "Var":
        for (const d of st.decls) {
          const v = d.init ? yield* this.ev(d.init, s) : undefined;
          if (d.init && d.target.type === "Id" && typeof v === "function" && !this.closures.get(v)?.node.name) this.nameClosure(v, d.target.name);
          yield* this.bind(d.target, v, s, st.kind);
        }
        return undefined;
      case "FnDecl": case "Empty": return undefined;
      case "Return": return new Return(st.arg ? yield* this.ev(st.arg, s) : undefined);
      case "Break": return BREAK;
      case "Continue": return CONTINUE;
      case "Block": return yield* this.block(st.body, new Scope(s));
      case "If":
        if (this.known(yield* this.ev(st.test, s))) return yield* this.exec(st.yes, s);
        return st.no ? yield* this.exec(st.no, s) : undefined;
      case "While": case "DoWhile": {
        let first = st.type === "DoWhile";
        while (first || this.known(yield* this.ev(st.test, s))) {
          first = false;
          const c = yield* this.exec(st.body, s);
          if (c === BREAK) break;
          if (c instanceof Return) return c;
        }
        return undefined;
      }
      case "For": return yield* this.forLoop(st, s);
      case "ForOf": return yield* this.forOf(st, s);
      case "Throw": {
        const v = yield* this.ev(st.arg, s);
        this.at(st.p, s);
        throw new Thrown(v);
      }
      case "Try": return yield* this.tryStmt(st, s);
      case "Switch": {
        const d = this.known(yield* this.ev(st.disc, s));
        const inner = new Scope(s);
        let matched = -1;
        for (let i = 0; i < st.cases.length && matched < 0; i++) { const t = st.cases[i].test; if (t && this.known(yield* this.ev(t, inner)) === d) matched = i; }
        if (matched < 0) matched = st.cases.findIndex((c) => !c.test);
        for (let i = Math.max(matched, 0); matched >= 0 && i < st.cases.length; i++) {
          const c = yield* this.block(st.cases[i].body, inner);
          if (c === BREAK) break;
          if (c !== undefined) return c;
        }
        return undefined;
      }
    }
  }

  private nameClosure(f: Function, name: string): void {
    const c = this.closures.get(f);
    if (c) c.node = { ...c.node, name };
  }

  private *forLoop(st: Extract<Stmt, { type: "For" }>, s: Scope): Gen<Completion> {
    let cur = new Scope(s);
    if (st.init) yield* this.exec(st.init, cur);
    for (;;) {
      if (st.test && !this.known(yield* this.ev(st.test, cur))) return undefined;
      const c = yield* this.exec(st.body, cur);
      if (c === BREAK) return undefined;
      if (c instanceof Return) return c;
      // Each iteration gets its own copy of the loop variables, so closures made in the body keep their value.
      const next = new Scope(s);
      for (const [k, b] of cur.vars) next.vars.set(k, { ...b });
      cur = next;
      if (st.update) yield* this.ev(st.update, cur);
    }
  }

  private *forOf(st: Extract<Stmt, { type: "ForOf" }>, s: Scope): Gen<Completion> {
    const subject = yield* this.ev(st.iter, s);
    if (subject === null || subject === undefined) throw new TypeError(`${subject} is not iterable`);
    const items: Iterable<unknown> = st.of ? (subject as Iterable<unknown>) : Object.keys(subject as object);
    for (const item of items) {
      const inner = new Scope(s);
      yield* this.bind(st.target, item, inner, st.kind);
      const c = yield* this.exec(st.body, inner);
      if (c === BREAK) break;
      if (c instanceof Return) return c;
    }
    return undefined;
  }

  private *tryStmt(st: Extract<Stmt, { type: "Try" }>, s: Scope): Gen<Completion> {
    let result: Completion;
    try {
      result = yield* this.block(st.block, new Scope(s));
    } catch (e) {
      if (e instanceof Halt || !st.handler) throw e;
      this.captureFrames(e);
      const inner = new Scope(s);
      if (st.param) yield* this.bind(st.param, e instanceof Thrown ? e.value : e, inner, "let");
      result = yield* this.block(st.handler, inner);
    } finally {
      if (st.finalizer) {
        // What it tidies up is not what the script comes to.
        const kept = this.cur.run.lastValue, f = yield* this.block(st.finalizer, new Scope(s));
        if (f !== undefined) return f;
        if (this.cur.stack.length === 1) this.cur.run.lastValue = kept;
      }
    }
    return result;
  }

  // --- bindings -----------------------------------------------------------------------------------------------------
  private *bind(p: Pattern, v: unknown, s: Scope, kind: Kind): Gen<void> {
    switch (p.type) {
      case "Id":
        if (kind === "assign") this.setVar(p.name, v, s);
        else (kind === "var" ? s.fnScope() : s).declare(p.name, v, kind === "const");
        return;
      case "Default": return yield* this.bind(p.target, v === undefined ? yield* this.ev(p.value, s) : v, s, kind);
      case "ArrPat": {
        if (v === null || v === undefined) throw new TypeError(`${v} is not iterable`);
        const arr = Array.isArray(v) ? v : Array.from(v as Iterable<unknown>);
        for (let i = 0; i < p.elems.length; i++) { const e = p.elems[i]; if (e) yield* this.bind(e, arr[i], s, kind); }
        if (p.rest) yield* this.bind(p.rest, arr.slice(p.elems.length), s, kind);
        return;
      }
      case "ObjPat": {
        if (v === null || v === undefined) throw new TypeError(`Cannot destructure '${v}'`);
        const used: string[] = [];
        for (const prop of p.props) {
          const key = prop.computed ? memberKey(yield* this.ev(prop.key as Expr, s)) : (prop.key as string);
          used.push(String(key));
          yield* this.bind(prop.value, member(v, key), s, kind);
        }
        if (p.rest) yield* this.bind(p.rest, Object.fromEntries(Object.entries(v as object).filter(([k]) => !used.includes(k))), s, kind);
      }
    }
  }

  private setVar(name: string, v: unknown, s: Scope): void {
    const b = s.find(name);
    if (!b) { this.top.declare(name, v); return; } // `x = 1` at the prompt defines x, like a REPL
    if (b.isConst) throw new TypeError(`Assignment to constant variable "${name}"`);
    b.v = v;
  }

  // --- expressions --------------------------------------------------------------------------------------------------
  private *args(list: Expr[], s: Scope): Gen<unknown[]> {
    const out: unknown[] = [];
    for (const a of list) {
      if (a.type === "Spread") out.push(...((yield* this.ev(a.arg, s)) as Iterable<unknown>));
      else out.push(yield* this.ev(a, s));
    }
    return out;
  }

  private known<T>(v: T): T { this.limits.decides?.(v); return v; }

  private *ev(e: Expr, s: Scope): Gen<unknown> {
    if (this.tick()) yield null;
    switch (e.type) {
      case "Lit": return e.value;
      case "Id": {
        const b = s.find(e.name);
        if (b) return allowed(b.v);
        this.at(e.p, s);
        throw new ReferenceError(`${e.name} is not defined`);
      }
      case "This": return s.find("this")?.v;
      case "Tpl": {
        let out = e.quasis[0];
        for (let i = 0; i < e.exprs.length; i++) out += String(yield* this.ev(e.exprs[i], s)) + e.quasis[i + 1];
        return out;
      }
      case "Regex": return new RegExp(e.source, e.flags);
      case "Arr": {
        const out: unknown[] = [];
        for (const x of e.elems) {
          if (x === null) out.length++;
          else if (x.type === "Spread") out.push(...((yield* this.ev(x.arg, s)) as Iterable<unknown>));
          else out.push(yield* this.ev(x, s));
        }
        return out;
      }
      case "Obj": return yield* this.objectLiteral(e, s);
      case "Fn": {
        if (!e.own) return this.makeFunction(e, s);
        const inner = new Scope(s), f = this.makeFunction(e, inner);
        inner.declare(e.name, f, true);
        return f;
      }
      case "Unary": return yield* this.unary(e, s);
      case "Bin": return binop(e.op, this.known(yield* this.ev(e.l, s)), this.known(yield* this.ev(e.r, s)));
      case "Logic": {
        const l = this.known(yield* this.ev(e.l, s));
        if (e.op === "&&" ? !l : e.op === "||" ? l : l !== null && l !== undefined) return l;
        return yield* this.ev(e.r, s);
      }
      case "Cond": return this.known(yield* this.ev(e.test, s)) ? yield* this.ev(e.yes, s) : yield* this.ev(e.no, s);
      case "Seq": { let v: unknown; for (const x of e.exprs) v = yield* this.ev(x, s); return v; }
      case "Await": return yield { await: yield* this.ev(e.arg, s) };
      case "Spread": throw new SyntaxError("Unexpected spread");
      case "Chain": { const v = yield* this.ev(e.expr, s); return v === SHORT ? undefined : v; }
      case "Member": {
        const o = yield* this.ev(e.obj, s);
        if (o === SHORT || (e.optional && (o === null || o === undefined))) return SHORT;
        this.at(e.p, s);
        return member(o, e.computed ? yield* this.ev(e.prop as Expr, s) : e.prop);
      }
      case "Call": return yield* this.call(e, s);
      case "New": {
        const callee = yield* this.ev(e.callee, s);
        const args = yield* this.args(e.args, s);
        this.at(e.p, s);
        if (typeof callee !== "function") throw new TypeError(`${describe(e.callee)} is not a constructor`);
        if (!this.closures.has(callee)) return Reflect.construct(callee, args);
        const obj = {};
        const r = yield* this.callValue(callee, obj, args, describe(e.callee));
        return r !== null && typeof r === "object" ? r : obj;
      }
      case "Assign": return yield* this.assign(e, s);
      case "Update": {
        const ref = yield* this.ref(e.arg, s);
        const old = Number(ref.get());
        ref.set(e.op === "++" ? old + 1 : old - 1);
        return e.prefix ? ref.get() : old;
      }
    }
  }

  private *call(e: Extract<Expr, { type: "Call" }>, s: Scope): Gen<unknown> {
    let fn: unknown; let thisV: unknown;
    if (e.callee.type === "Member") {
      const m = e.callee;
      thisV = yield* this.ev(m.obj, s);
      if (thisV === SHORT || (m.optional && (thisV === null || thisV === undefined))) return SHORT;
      this.at(m.p, s);
      fn = member(thisV, m.computed ? yield* this.ev(m.prop as Expr, s) : m.prop);
    } else {
      fn = yield* this.ev(e.callee, s);
      if (fn === SHORT) return SHORT;
    }
    if (e.optional && (fn === null || fn === undefined)) return SHORT;
    const args = yield* this.args(e.args, s);
    this.at(e.p, s);
    return yield* this.callValue(fn, thisV, args, describe(e.callee));
  }

  private *objectLiteral(e: Extract<Expr, { type: "Obj" }>, s: Scope): Gen<unknown> {
    const o: Record<string, unknown> = {};
    for (const p of e.props) {
      if (p.kind === "spread") {
        const src = yield* this.ev(p.value, s);
        if (src !== null && src !== undefined) for (const [k, v] of Object.entries(src as object)) setMember(o, k, v);
        continue;
      }
      const key = p.computed ? memberKey(yield* this.ev(p.key as Expr, s)) : (p.key as string);
      setMember(o, key, yield* this.ev(p.value, s));
    }
    return o;
  }

  private *unary(e: Extract<Expr, { type: "Unary" }>, s: Scope): Gen<unknown> {
    if (e.op === "typeof" && e.arg.type === "Id" && !s.find(e.arg.name)) return "undefined";
    if (e.op === "delete") {
      if (e.arg.type !== "Member") return true;
      const k = memberKey(e.arg.computed ? yield* this.ev(e.arg.prop as Expr, s) : e.arg.prop);
      if (typeof k === "string" && BLOCKED.has(k)) throw new TypeError(`"${k}" is not available in scripts`);
      const from = yield* this.ev(e.arg.obj, s);
      notOwn(from);
      return Reflect.deleteProperty(from as object, k);
    }
    const v = yield* this.ev(e.arg, s);
    switch (e.op) {
      case "!": return !this.known(v); case "-": return -(v as number); case "+": return +(v as number); case "~": return ~(v as number);
      case "typeof": return typeof v; default: return undefined;
    }
  }

  private *ref(t: Expr | Pattern, s: Scope): Gen<{ get(): unknown; set(v: unknown): void }> {
    if (t.type === "Id") return { get: () => { const b = s.find(t.name); if (!b) throw new ReferenceError(`${t.name} is not defined`); return b.v; }, set: (v) => this.setVar(t.name, v, s) };
    if (t.type !== "Member") throw new SyntaxError("Invalid assignment target");
    const o = yield* this.ev(t.obj, s);
    const k = t.computed ? yield* this.ev(t.prop as Expr, s) : t.prop;
    return { get: () => member(o, k), set: (v) => setMember(o, k, v) };
  }

  private *assign(e: Extract<Expr, { type: "Assign" }>, s: Scope): Gen<unknown> {
    if (e.target.type === "ArrPat" || e.target.type === "ObjPat") {
      const v = yield* this.ev(e.value, s);
      yield* this.bind(e.target, v, s, "assign");
      return v;
    }
    const ref = yield* this.ref(e.target, s);
    if (e.op === "=") {
      const v = yield* this.ev(e.value, s);
      if (e.target.type === "Id" && typeof v === "function" && !this.closures.get(v)?.node.name) this.nameClosure(v, e.target.name);
      ref.set(v);
      return v;
    }
    const logic = e.op === "&&=" || e.op === "||=" || e.op === "??=";
    const cur = logic ? this.known(ref.get()) : ref.get();
    if (logic && (e.op === "&&=" ? !cur : e.op === "||=" ? cur : cur !== null && cur !== undefined)) return cur;
    const rhs = yield* this.ev(e.value, s);
    const v = logic ? rhs : binop(e.op.slice(0, -1), cur, rhs);
    ref.set(v);
    return v;
  }
}
