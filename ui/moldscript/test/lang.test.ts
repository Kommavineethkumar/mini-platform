import { describe, expect, it } from "vitest";
import { stdlib } from "../src/builtins";
import { Interpreter } from "../src/interp";

const make = (extra: Record<string, unknown> = {}, limits = {}) => new Interpreter({ ...stdlib(), ...extra }, limits);
async function val(src: string, extra: Record<string, unknown> = {}): Promise<unknown> {
  const r = await make(extra).run(src);
  if (!r.ok) throw new Error(`${r.error.name}: ${r.error.message}`);
  return r.value;
}
const err = async (src: string, extra: Record<string, unknown> = {}) => {
  const r = await make(extra).run(src);
  if (r.ok) throw new Error("expected an error");
  return r.error;
};

describe("expressions", () => {
  it("does arithmetic, strings and templates", async () => {
    expect(await val("1 + 2 * 3 ** 2")).toBe(19);
    expect(await val("`a${1 + 1}b${'c'}`")).toBe("a2bc");
    expect(await val("'x'.repeat(3) + [1,2].join('-')")).toBe("xxx1-2");
    expect(await val("typeof nope")).toBe("undefined");
  });
  it("ends at a return outside a function, with its value", async () => {
    expect(await val("const a = 2; if (a > 1) return a * 2; throw new Error('not reached');")).toBe(4);
    expect(await val("for (const x of [1, 2, 3]) if (x === 2) return x; 9")).toBe(2);
  });
  it("handles objects, arrays, spread, destructuring and optional chaining", async () => {
    expect(await val("const {a, b: {c = 5} = {}, ...r} = {a: 1, d: 2, e: 3}; [a, c, r]")).toEqual([1, 5, { d: 2, e: 3 }]);
    expect(await val("const [x, , y = 9, ...z] = [1, 2, undefined, 4, 5]; [x, y, z]")).toEqual([1, 9, [4, 5]]);
    expect(await val("const o = {a: {b: null}}; [o?.a?.b?.c, o.x?.y.z, o.a.b ?? 'dflt']")).toEqual([undefined, undefined, "dflt"]);
    expect(await val("const k = 'z'; ({...{a: 1}, [k]: 2, f() { return 3; }}).f()")).toBe(3);
    expect(await val("[...'ab', ...[1, 2]]")).toEqual(["a", "b", 1, 2]);
  });
  it("supports assignment operators and update expressions", async () => {
    expect(await val("let n = 1; n += 4; n *= 2; n++; ++n; n")).toBe(12);
    expect(await val("let a = null; a ??= 5; a ||= 7; a &&= a + 1; a")).toBe(6);
    expect(await val("const o = {n: 1}; o.n++; o['n'] += 10; o.n")).toBe(12);
    expect(await val("let a, b; [a, b] = [1, 2]; [b, a] = [a, b]; [a, b]")).toEqual([2, 1]);
  });
  it("evaluates regular expressions", async () => {
    expect(await val("'a1b22'.replace(/\\d+/g, '#')")).toBe("a#b#");
    expect(await val("10 / 2 / 5")).toBe(1);
  });
});

describe("statements and functions", () => {
  it("lets a function written as a value call itself by its name, which nothing outside sees", async () => {
    expect(await val("const f = function g(n) { return n < 2 ? 1 : n * g(n - 1); }; f(5)")).toBe(120);
    expect((await err("const f = function g() { return 1; }; f(); g()")).message).toBe("g is not defined");
    // A method is no such function: its name is only a property.
    expect(await val("const total = () => 3; const o = { total() { return total() * 2; } }; o.total()")).toBe(6);
  });

  it("comes to the value of a try, not to what its finally tidies up", async () => {
    expect(await val("let open = true; try { 7 } finally { open = false; }")).toBe(7);
  });

  it("runs loops, break/continue, switch and try/catch/finally", async () => {
    expect(await val("let s = 0; for (let i = 0; i < 10; i++) { if (i % 2) continue; if (i > 6) break; s += i; } s")).toBe(12);
    expect(await val("let s = ''; for (const c of 'abc') s += c.toUpperCase(); for (const k in {x: 1, y: 2}) s += k; s")).toBe("ABCxy");
    expect(await val("function f(x) { switch (x) { case 1: return 'one'; case 2: case 3: return 'few'; default: return 'many'; } } [f(1), f(3), f(9)]")).toEqual(["one", "few", "many"]);
    expect(await val("let log = []; try { throw new Error('boom'); } catch (e) { log.push(e.message); } finally { log.push('done'); } log")).toEqual(["boom", "done"]);
    expect(await val("let i = 0; do { i++; } while (i < 3); let w = 0; while (w < 5) w++; [i, w]")).toEqual([3, 5]);
  });
  it("creates closures that capture per-iteration variables", async () => {
    expect(await val("const fs = []; for (let i = 0; i < 3; i++) fs.push(() => i); fs.map((f) => f())")).toEqual([0, 1, 2]);
    expect(await val("const counter = () => { let n = 0; return () => ++n; }; const c = counter(); c(); c(); c()")).toBe(3);
  });
  it("supports recursion, hoisting, defaults, rest and this", async () => {
    expect(await val("fib(10); function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }")).toBe(55);
    expect(await val("const f = (a, b = a * 2, ...r) => [a, b, r]; f(1)")).toEqual([1, 2, []]);
    expect(await val("const o = {n: 4, get() { return this.n; }}; o.get()")).toBe(4);
    expect(await val("function P(x) { this.x = x; } new P(3).x")).toBe(3);
  });
  it("lets native array methods call script functions", async () => {
    expect(await val("[3, 1, 2].sort((a, b) => a - b).map((x) => x * 2).filter((x) => x > 2).reduce((a, b) => a + b, 0)")).toBe(10);
  });
  it("keeps variables between runs, like a prompt", async () => {
    const i = make();
    await i.run("const x = 40; var y = 1; z = 5;");
    const r = await i.run("x + y + z");
    expect(r.ok && r.value).toBe(46);
    expect(Object.keys(i.bindings())).toEqual(["x", "y", "z"]);
  });
});

describe("await", () => {
  it("awaits host promises at the top level and in async functions", async () => {
    const host = { later: (v: number) => new Promise((r) => setTimeout(() => r(v), 1)) };
    expect(await val("await later(2) + 1", host)).toBe(3);
    expect(await val("const f = async (n) => (await later(n)) * 2; (await Promise.all([f(1), f(2)]))", host)).toEqual([2, 4]);
    expect(await val("async function g() { throw new Error('x'); } try { await g(); } catch (e) { e.message }")).toBe("x");
  });
  it("refuses await inside callbacks run by built-ins, with a useful message", async () => {
    const e = await err("[1].map(async (x) => x)\n[1, 2].forEach((x) => { await later(x); })", { later: async () => 1 }).catch((x) => x);
    expect(String(e.message ?? e)).toMatch(/Unexpected|await/);
  });
});

describe("errors and the debugger", () => {
  it("reports syntax errors with a position", async () => {
    const e = await err("let a = 1;\nlet = = 2");
    expect(e.name).toBe("SyntaxError");
    expect(e.line).toBe(2);
  });
  it("captures frames and locals at the throw site", async () => {
    const e = await err("function inner(n) { const secret = n * 2; throw new Error('bad ' + secret); }\nfunction outer(k) { const tag = 'T' + k; inner(k + 1); }\nouter(4);");
    expect(e.message).toBe("bad 10");
    expect(e.frames.map((f) => f.name)).toEqual(["inner", "outer", "(top level)"]);
    expect(e.frames[0].locals).toMatchObject({ n: 5, secret: 10 });
    expect(e.frames[1].locals).toMatchObject({ k: 4, tag: "T4" });
    expect(e.frames[0].line).toBe(1);
    expect(e.frames[1].line).toBe(2);
  });
  it("reports uncaught non-errors and reference errors", async () => {
    expect((await err("throw 'plain'")).message).toBe("plain");
    expect((await err("missing + 1")).name).toBe("ReferenceError");
    expect((await err("const c = 1; c = 2")).message).toMatch(/constant/);
  });
  it("lets script errors pass through built-ins and be caught", async () => {
    expect(await val("try { [1].map((x) => { throw new Error('inner'); }); } catch (e) { e.message }")).toBe("inner");
    expect((await err("[1].forEach(() => { throw new RangeError('deep'); })")).name).toBe("RangeError");
  });
  it("catches native errors in script", async () => {
    expect(await val("try { null.x } catch (e) { e.name }")).toBe("TypeError");
  });
});

describe("tasks", () => {
  it("keeps an async function left running from changing a later run", async () => {
    const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const i = make({ later });
    await i.run("async function bg() { await later(15); const x = 'from-bg'; x; } bg(); 'first'");
    const second = await i.run("'mine'");
    expect(second.ok && second.value).toBe("mine");
    await later(40);
    const third = await i.run("'third'");
    expect(third.ok && third.value).toBe("third");
  });
});

describe("limits", () => {
  it("stops endless loops and cannot be caught by the script", async () => {
    const r = await make({}, { maxSteps: 20_000 }).run("try { while (true) {} } catch (e) { 'caught' }");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/Stopped after 20,000 steps/);
  });
  it("can be cancelled", async () => {
    const signal = { aborted: false };
    setTimeout(() => { signal.aborted = true; }, 5);
    const r = await make().run("while (true) {}", signal);
    expect(r.ok).toBe(false);
  });
  it("limits recursion depth with a catchable RangeError", async () => {
    expect(await val("function f() { return f(); } try { f(); } catch (e) { e.name }")).toBe("RangeError");
  });
  it("gives callbacks used after a run a fresh budget", async () => {
    const i = make({}, { maxSteps: 3000 });
    const r = await i.run("const f = (n) => { let s = 0; for (let k = 0; k < n; k++) s += k; return s; }; f");
    if (!r.ok) throw new Error("run failed");
    const f = r.value as (n: number) => number;
    for (let n = 0; n < 5; n++) expect(i.within(3000, 1000, () => f(200))).toBe(19900);
  });
  it("gives what promises call again and again one budget for each turn, so the window has its own", async () => {
    // Each of these went on for ever, and no timer ever ran again.
    for (const loop of ["const spin = () => { calls++; const p = Promise.resolve(); return p.then.call(p, spin).catch(String); }; spin()",
      "const spin = async () => { calls++; await 1; spin(); spin(); }; spin()"]) {
      const i = make({}, { maxSteps: 20_000 }), r = await i.run(`let calls = 0; ${loop}`);
      expect(r.ok).toBe(true);
      await new Promise((done) => setTimeout(done, 50));
      const { calls } = i.bindings();
      expect(calls).toBeGreaterThan(50);
      expect(calls).toBeLessThan(20_000);
    }
  });
  it("stays stopped, also where something of the app's caught the stop", async () => {
    const r = await make({ quiet: (f: () => void) => { try { f(); } catch { /* as a preview does */ } } }, { maxSteps: 20_000 }).run("quiet(() => { while (true) {} }); 'through'");
    expect(r.ok).toBe(false);
  });
  it("stops while it waits for a promise that never answers, and goes no further when it does answer", async () => {
    let answer = (_: unknown): void => {};
    const signal = { aborted: false }, i = make({ slow: () => new Promise((res) => { answer = res; }) });
    const run = i.run("let n = 0; try { n = await slow(); } catch { n = 2; } n = 3;", signal);
    setTimeout(() => { signal.aborted = true; }, 5);
    const r = await run;
    expect(r.ok ? "" : r.error.message).toBe("Stopped");
    answer(1);
    await new Promise((done) => setTimeout(done, 5));
    expect(i.bindings().n).toBe(0);
    expect((await i.run("n + 1")).ok).toBe(true);
  });
  it("runs nothing more once it is ended, nor what still waits", async () => {
    const i = make(), r = await i.run("let n = 0; const f = () => ++n; (async () => { for (let k = 0; k < 50; k++) { await 1; n++; } })(); f");
    if (!r.ok) throw new Error("run failed");
    i.end();
    const { n } = i.bindings();
    expect(r.value as () => number).toThrow("Stopped");
    await new Promise((done) => setTimeout(done, 5));
    expect(i.bindings().n).toBe(n);
  });
});

describe("sandbox", () => {
  const blocked = [
    "[].constructor", "({}).__proto__", "(() => 1).constructor('return 1')", "'x'.constructor.constructor", "Object.getPrototypeOf",
    "const k = 'const' + 'ructor'; [][k]", "const {constructor: C} = []; C", "[].map.constructor", "({}).prototype",
  ];
  for (const src of blocked) {
    it(`cannot reach Function via ${src}`, async () => {
      const r = await make().run(src);
      const failed = !r.ok || r.value === undefined;
      expect(failed).toBe(true);
    });
  }
  it("has no eval, Function, globalThis, Reflect or Symbol", async () => {
    for (const name of ["eval", "Function", "globalThis", "window", "Reflect", "Proxy", "Symbol", "require", "fetch", "setTimeout"]) {
      expect((await err(name)).name).toBe("ReferenceError");
    }
  });
  it("cannot change the host's built-ins, and the stand-ins still behave", async () => {
    for (const src of ["Array.isArray = () => false", "JSON.stringify = () => 'x'", "Math.floor = 1", "Error.prepareStackTrace = () => 1", "Object.keys = 1", "Number.parseFloat = 1"]) {
      expect((await err(src)).name, src).toBe("TypeError");
    }
    expect(JSON.stringify({ a: 1 })).toBe('{"a":1}');
    expect(Array.isArray([])).toBe(true);
    expect(await val("[new Map([[1, 2]]) instanceof Map, new Date(0) instanceof Date, Array.from('ab'), Array.isArray([]), Number.isInteger(2), new TypeError('t') instanceof Error, String(5), Math.max(1, 3)]"))
      .toEqual([true, true, ["a", "b"], true, true, true, "5", 3]);
    expect(await val("try { null.x } catch (e) { e instanceof TypeError }")).toBe(true);
  });
  // The host's own code calls these on its live objects (`slice.call(node)`), so a changed one would be handed them.
  it("cannot change a function it did not make, however it asks", async () => {
    for (const src of [
      "[].slice.call = () => 1", "({}).toString.call = () => 1", "Math.max.apply = () => 1", "[].map.name2 = 1", "''.trim['call'] = 1", "print.x = 1",
      "Object.assign([].slice, { call: () => 1 })", "delete [].slice.length", "const o = { f: [].slice }; o.f.call = 1", "([].slice).call += 1",
    ]) expect((await err(src)).message, src).toMatch(/cannot (be changed|change a function)|is not defined/);
    expect(Object.hasOwn(Array.prototype.slice, "call") || Object.hasOwn(Object.prototype.toString, "call") || Object.hasOwn(Math.max, "apply")).toBe(false);
    expect(await val("const f = (n) => { f.seen = (f.seen ?? 0) + n; return f.seen; }; f(1); f(2); delete f.seen; f(5)")).toBe(5);
  });
  it("blocks writing special keys", async () => {
    expect((await err("const o = {}; o['__proto__'] = {x: 1}")).message).toMatch(/not available/);
    expect((await err("({['__proto__']: 1})")).message).toMatch(/not available/);
  });
});
