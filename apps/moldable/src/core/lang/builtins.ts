// The globals every script sees. Scripts run in the host's own JS realm, so each one is a frozen copy: the real `Array`, `JSON`,
// `Error` ... are shared with the app, and a script that could assign `JSON.stringify = ...` would see everything the host
// serialises. `Object` is a smaller facade still (the real one reaches prototypes and descriptors, a way to `Function`).
// There is no `globalThis`, `Reflect`, `Proxy`, `Symbol`, `Function`, `eval`, timers or I/O.

/** A frozen namespace holding only `names` (Math, JSON). */
const namespace = <T extends object>(source: T, names: string[]): Readonly<Record<string, unknown>> =>
  Object.freeze(Object.fromEntries(names.map((n) => [n, (source as Record<string, unknown>)[n]])));

/** A frozen callable and constructible stand-in for a built-in, with only the named statics. `instanceof` still works. */
function constructor<C extends Function>(real: C, statics: string[] = []): C {
  const stand = function (this: unknown, ...args: unknown[]) { return new.target ? Reflect.construct(real, args) : real(...args); };
  for (const n of statics) Object.defineProperty(stand, n, { value: (real as unknown as Record<string, unknown>)[n] });
  Object.defineProperty(stand, "name", { value: real.name });
  stand.prototype = real.prototype;
  return Object.freeze(stand) as unknown as C;
}

const ObjectFacade = Object.freeze({
  ...namespace(Object, ["keys", "values", "entries", "fromEntries", "freeze", "isFrozen", "is", "hasOwn"]),
  // A function is not a target: most that a script can name are shared with the app (interp.ts `notOwn`).
  assign(target: object, ...from: unknown[]) { if (typeof target === "function") throw new TypeError("Object.assign cannot change a function"); return Object.assign(target, ...from); },
});

const P = globalThis.Promise;
const PromiseFacade = Object.freeze(Object.assign(function Promise(executor: (res: (v: unknown) => void, rej: (e: unknown) => void) => void) {
  return new P(executor);
}, { all: P.all.bind(P), allSettled: P.allSettled.bind(P), race: P.race.bind(P), resolve: P.resolve.bind(P), reject: P.reject.bind(P) }));

const NUMBER_STATICS = ["isInteger", "isFinite", "isNaN", "isSafeInteger", "parseFloat", "parseInt", "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "EPSILON", "MAX_VALUE", "MIN_VALUE", "POSITIVE_INFINITY", "NEGATIVE_INFINITY", "NaN"];

export function stdlib(): Record<string, unknown> {
  return {
    undefined, NaN, Infinity, Object: ObjectFacade, Promise: PromiseFacade,
    Math: namespace(Math, Object.getOwnPropertyNames(Math)), JSON: namespace(JSON, ["parse", "stringify"]),
    Number: constructor(Number, NUMBER_STATICS), String: constructor(String, ["fromCharCode", "fromCodePoint", "raw"]), Boolean: constructor(Boolean),
    Array: constructor(Array, ["isArray", "from", "of"]), Date: constructor(Date, ["now", "parse", "UTC"]),
    Map: constructor(Map), Set: constructor(Set), RegExp: constructor(RegExp),
    Error: constructor(Error), TypeError: constructor(TypeError), RangeError: constructor(RangeError),
    ReferenceError: constructor(ReferenceError), SyntaxError: constructor(SyntaxError),
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  };
}
