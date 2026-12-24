// What a change of a script will give back, before it has been made (core/script.ts). In the script it is a stand-in: any field of it
// can be named (`folder.path`) and handed on whole to a later change. It can't be read, joined to a text, compared or decided on,
// since nobody knows it yet: that says so, in place of a list that rests on a guess.
//
// Where a stand-in stood is kept beside the input, as a place and a source, and never as a mark in the text. So a note that holds the
// words "{{1.id}}" is only a note. No loop, no DOM: this also runs in the script's own thread.

/** One place in an input that takes a value from an earlier change. */
export interface Use {
  /** Where in the input, key by key. */
  at: (string | number)[];
  /** The change it comes from, by its number on the list. */
  from: number;
  /** The field of that change's answer. */
  path: string[];
}
export type Scalar = string | number | boolean;

const MAX_DEPTH = 6, MAX_NEST = 60, MAX_VALUE = 512;
const UNKNOWN = "What a change gives back is known only once it has been made, after the script. Hand one field of it on whole to a later change, like { to: folder.path }; it can't be read, joined to a text or compared";

export const useLabel = (u: Pick<Use, "from" | "path">) => `{{${[u.from, ...u.path].join(".")}}}`;

const isPlainObject = (v: object) => { const p: unknown = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

export class Later {
  private readonly made = new WeakMap<object, { from: number; path: string[] }>();

  /** The stand-in for what change `from` gives back. */
  of(from: number, path: string[] = []): object {
    const no = (): never => { throw new TypeError(UNKNOWN); };
    const fields = new Map<string, object>();
    const stand: object = new Proxy(Object.freeze(Object.create(null) as object), {
      get: (_t, key) => {
        if (key === Symbol.toPrimitive) return no;
        // A promise looks for `then`, and JSON for `toJSON`: it has neither.
        if (typeof key === "symbol" || key === "then" || key === "toJSON") return undefined;
        if (path.length >= MAX_DEPTH || key.length > 64) return no();
        let field = fields.get(key);
        if (!field) fields.set(key, field = this.of(from, [...path, key]));
        return field;
      },
      set: no, has: no, ownKeys: no, deleteProperty: no, defineProperty: no, setPrototypeOf: no,
    });
    this.made.set(stand, { from, path });
    return stand;
  }

  /** `v` with a label in the place of each stand-in, and what stood where. Anything else is left as it is. */
  takeOut(v: unknown): { value: unknown; uses: Use[] } {
    const uses: Use[] = [];
    const walk = (x: unknown, at: (string | number)[]): unknown => {
      if (typeof x !== "object" || x === null) return x;
      const here = this.made.get(x);
      if (here) { uses.push({ at, ...here }); return useLabel(here); }
      if (at.length > MAX_NEST) throw new RangeError("That is nested too deep");
      if (Array.isArray(x)) return x.map((y, i) => walk(y, [...at, i]));
      return isPlainObject(x) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y, [...at, k])])) : x;
    };
    return { value: walk(v, []), uses };
  }

  /** `v`, when no stand-in is in it (`alone`: when it is not one itself). */
  none<T>(v: T, alone = false): T {
    if (alone ? typeof v === "object" && v !== null && this.made.has(v) : this.takeOut(v).uses.length) throw new TypeError(UNKNOWN);
    return v;
  }
}

const get = (v: unknown, path: readonly string[]): unknown => path.reduce<unknown>((x, p) => (typeof x === "object" && x !== null && Object.hasOwn(x, p) ? (x as Record<string, unknown>)[p] : undefined), v);
export const pathKey = (path: readonly string[]) => path.join(".");

/** The single values at `paths` of an answer: short ones only, as an id, a path or a name is. */
export function pick(answer: unknown, paths: readonly string[][]): Record<string, Scalar> {
  return Object.fromEntries(paths.flatMap((p): [string, Scalar][] => {
    const v = get(answer, p);
    return typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_VALUE) ? [[pathKey(p), v]] : [];
  }));
}

/** `input` with `value` put in each place that waits for one. */
export function fill(input: unknown, uses: readonly Use[], value: (u: Use) => unknown): unknown {
  const put = (x: unknown, at: readonly (string | number)[], v: unknown): unknown => {
    const [key, ...rest] = at;
    if (key === undefined) return v;
    if (Array.isArray(x)) return x.map((y: unknown, i) => (i === key ? put(y, rest, v) : y));
    const o = x as Record<string, unknown>;
    return Object.fromEntries(Object.entries(o).map(([k, y]) => [k, k === String(key) ? put(y, rest, v) : y]));
  };
  return uses.reduce((x, u) => put(x, u.at, value(u)), input);
}
