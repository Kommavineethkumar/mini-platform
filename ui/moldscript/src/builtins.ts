// The globals every script sees. Scripts run in the host's own JS realm, so each one is a frozen copy: the real `Array`, `JSON`,
// `Error` ... are shared with the app, and a script that could assign `JSON.stringify = ...` would see everything the host
// serialises. `Object` is a smaller facade still (the real one reaches prototypes and descriptors, a way to `Function`).
// There is no `globalThis`, `Reflect`, `Proxy`, `Symbol`, `Function`, `eval`, timers or I/O.

/** A frozen namespace holding only `names` (Math, JSON). */
const namespace = <T extends object>(source: T, names: string[]): Readonly<Record<string, unknown>> =>
  Object.freeze(Object.fromEntries(names.map((n) => [n, (source as Record<string, unknown>)[n]])));

/** A frozen callable and constructible stand-in for a built-in, with only the named statics. `instanceof` still works. */
function exposed<C extends Function>(real: C, statics: string[] = []): C {
  const stand = function (this: unknown, ...args: unknown[]) { return new.target ? Reflect.construct(real, args) : real(...args); };
  for (const n of statics) Object.defineProperty(stand, n, { value: (real as unknown as Record<string, unknown>)[n] });
  Object.defineProperty(stand, "name", { value: real.name });
  stand.prototype = real.prototype;
  return Object.freeze(stand) as unknown as C;
}

const ObjectFacade = Object.freeze({
  ...namespace(Object, ["keys", "values", "entries", "fromEntries", "freeze", "isFrozen", "is", "hasOwn"]),
  /** The items of a list under the word each one is given: the first step of most sums over a table. */
  groupBy(items: Iterable<unknown>, key: (item: unknown, i: number) => unknown) {
    const groups = new Map<string, unknown[]>();
    let i = 0;
    for (const item of items) { const k = String(key(item, i++)), had = groups.get(k); if (had) had.push(item); else groups.set(k, [item]); }
    return Object.fromEntries(groups);
  },
  // A function is not a target: most that a script can name are shared with the app (interp.ts `notOwn`).
  assign(target: object, ...from: unknown[]) { if (typeof target === "function") throw new TypeError("Object.assign cannot change a function"); return Object.assign(target, ...from); },
});

const P = globalThis.Promise;
const PromiseFacade = Object.freeze(Object.assign(function Promise(executor: (res: (v: unknown) => void, rej: (e: unknown) => void) => void) {
  return new P(executor);
}, { all: P.all.bind(P), allSettled: P.allSettled.bind(P), race: P.race.bind(P), resolve: P.resolve.bind(P), reject: P.reject.bind(P) }));

const NUMBER_STATICS = ["isInteger", "isFinite", "isNaN", "isSafeInteger", "parseFloat", "parseInt", "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "EPSILON", "MAX_VALUE", "MIN_VALUE", "POSITIVE_INFINITY", "NEGATIVE_INFINITY", "NaN"];

/**
 * Every built-in function a script can come by takes no property any more: they are one and the same for every script, and an
 * assignment (interp.ts `notOwn`) is not the only way to put one there. The functions only: the prototypes stay as they are, so what
 * the app or a library adds to them later still can be.
 */
function settle(v: unknown): void {
  if ((typeof v !== "function" && typeof v !== "object") || v === null) return;
  for (const key of Reflect.ownKeys(v)) {
    if (key === "constructor" || key === "prototype") continue;
    const d = Reflect.getOwnPropertyDescriptor(v, key);
    for (const f of [d?.value, d?.get, d?.set]) if (typeof f === "function") Object.freeze(f);
  }
}
const iterators = [[].values(), new Map().entries(), new Set().values(), ""[Symbol.iterator](), "".matchAll(/x/g), (function* () {})()];
for (const c of [Object, Function, Array, String, Number, Boolean, Date, RegExp, Map, Set, P, Error, Symbol, BigInt]) settle(c.prototype);
for (const i of iterators) for (let o = Object.getPrototypeOf(i); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) settle(o);

function globals(): Record<string, unknown> {
  return {
    undefined, NaN, Infinity, Object: ObjectFacade, Promise: PromiseFacade,
    Math: namespace(Math, Object.getOwnPropertyNames(Math)), JSON: namespace(JSON, ["parse", "stringify"]),
    Number: exposed(Number, NUMBER_STATICS), String: exposed(String, ["fromCharCode", "fromCodePoint", "raw"]), Boolean: exposed(Boolean),
    Array: exposed(Array, ["isArray", "from", "of"]), Date: exposed(Date, ["now", "parse", "UTC"]),
    Map: exposed(Map), Set: exposed(Set), RegExp: exposed(RegExp),
    Error: exposed(Error), TypeError: exposed(TypeError), RangeError: exposed(RangeError),
    ReferenceError: exposed(ReferenceError), SyntaxError: exposed(SyntaxError),
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  };
}

export function stdlib(): Record<string, unknown> {
  const all = globals();
  for (const v of Object.values(all)) { settle(v); if (typeof v === "function") Object.freeze(v); }
  return all;
}
