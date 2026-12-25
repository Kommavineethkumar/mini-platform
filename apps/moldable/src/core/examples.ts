// Examples: named functions that build an object and check something about it. They are tests and documentation at once, and
// an example can reuse what another returned (`example("total", fn, { after: ["cart"] })` receives the value of "cart").
import { now } from "./clock";
import { safeString } from "@mini/moldscript";

export type ExampleStatus = "idle" | "running" | "pass" | "fail";
interface ExampleState { status: ExampleStatus; ms?: number; error?: string; value?: unknown }
interface ExampleDef { name: string; fn: (...deps: unknown[]) => unknown; after: string[]; origin?: string }
export type ExampleRow = ExampleDef & ExampleState;

const DEFAULT: ExampleState = { status: "idle" };

export class AssertionError extends Error { constructor(message: string) { super(message); this.name = "AssertionError"; } }

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && deepEqual(v, b.get(k)));
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((v) => b.has(v));
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function assert(cond: unknown, message?: string): void {
  if (!cond) throw new AssertionError(message ?? "Assertion failed");
}

export function assertEq(actual: unknown, expected: unknown, message?: string): void {
  if (!deepEqual(actual, expected)) throw new AssertionError(message ?? `Expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
}

export class Examples {
  private defs = new Map<string, ExampleDef>();
  private states = new Map<string, ExampleState>();
  private listeners = new Set<() => void>();

  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const cb of this.listeners) cb(); }
  private set(name: string, s: ExampleState): void { this.states.set(name, s); this.emit(); }

  /** Defining an example again (same name) replaces it and resets its result. */
  register(def: ExampleDef): void { this.defs.set(def.name, def); this.states.delete(def.name); this.emit(); }
  removeWhere(origin: string): void {
    for (const d of [...this.defs.values()]) if (d.origin === origin) { this.defs.delete(d.name); this.states.delete(d.name); }
    this.emit();
  }

  list(): ExampleRow[] { return [...this.defs.values()].map((d) => ({ ...d, ...(this.states.get(d.name) ?? DEFAULT) })); }

  /** Runs one example after the ones it depends on. `values` memoises results within a "run all". */
  async run(name: string, values = new Map<string, unknown>(), path: string[] = []): Promise<ExampleState> {
    const def = this.defs.get(name);
    if (!def) return { status: "fail", error: `No example called "${name}"` };
    if (path.includes(name)) return { status: "fail", error: `"${name}" depends on itself (${[...path, name].join(" → ")})` };
    if (values.has(name)) return this.states.get(name)!;
    this.set(name, { status: "running" });
    const t0 = now();
    const deps: unknown[] = [];
    for (const d of def.after) {
      const r = await this.run(d, values, [...path, name]);
      if (r.status !== "pass") { const s: ExampleState = { status: "fail", error: `Needs "${d}", which ${r.status === "fail" ? "failed" : "did not run"}` }; this.set(name, s); return s; }
      deps.push(values.get(d));
    }
    let state: ExampleState;
    try {
      // Called on its own: `def.fn()` would hand the script this list's own entry as its `this`.
      const { fn } = def, value = await fn(...deps);
      values.set(name, value);
      state = { status: "pass", ms: now() - t0, value };
    } catch (e) {
      state = { status: "fail", ms: now() - t0, error: e instanceof Error ? `${safeString(e.name)}: ${safeString(e.message)}` : safeString(e) };
    }
    this.set(name, state);
    return state;
  }

  async runAll(): Promise<{ pass: number; fail: number }> {
    const values = new Map<string, unknown>();
    let pass = 0; let fail = 0;
    for (const name of [...this.defs.keys()]) (await this.run(name, values)).status === "pass" ? pass++ : fail++;
    return { pass, fail };
  }
}
