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

const MAX_DEPTH = 6, MAX_NEST = 500, MAX_PARTS = 250_000, MAX_VALUE = 512;
const UNKNOWN = "What a change gives back is known only once it has been made, after the script. Hand one field of it on whole to a later change, like { to: folder.path }; it can't be read, joined to a text or compared";

export const useLabel = (u: Pick<Use, "from" | "path">) => `{{${[u.from, ...u.path].join(".")}}}`;
/** A field, for people and models to read. Two fields can read the same ("a.b"), so a value is never looked up by it. */
export const pathName = (path: readonly string[]) => path.join(".");
/** A field, to look its value up by. */
export const pathKey = (path: readonly string[]) => JSON.stringify(path);

const isPlainObject = (v: object) => { const p: unknown = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

export class Later {
  private readonly made = new WeakMap<object, { from: number; path: string[] }>();
  /** There is a stand-in somewhere: until then nothing has to be looked through. */
  private any = false;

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
      set: no, has: no, ownKeys: no, deleteProperty: no, defineProperty: no, getOwnPropertyDescriptor: no, setPrototypeOf: no,
    });
    this.any = true;
    this.made.set(stand, { from, path });
    return stand;
  }

  /** `v` with a label in the place of each stand-in, and what stood where. Anything else is left as it is. */
  takeOut(v: unknown): { value: unknown; uses: Use[] } {
    const uses: Use[] = [];
    if (!this.any) return { value: v, uses };
    const at: (string | number)[] = [];
    let parts = 0;
    const inside = (key: string | number, y: unknown): unknown => { at.push(key); const out = walk(y); at.pop(); return out; };
    const walk = (x: unknown): unknown => {
      // The same object many times over counts each time: written out, it is that long.
      if (++parts > MAX_PARTS) throw new RangeError("That is too long");
      if (typeof x !== "object" || x === null) return x;
      const here = this.made.get(x);
      if (here) { uses.push({ at: [...at], ...here }); return useLabel(here); }
      if (at.length > MAX_NEST) throw new RangeError("That is nested too deep");
      // By hand and not with `map`, which is the script's to replace on a list of its own.
      if (Array.isArray(x)) { const out: unknown[] = []; for (let i = 0; i < x.length; i++) out.push(inside(i, x[i])); return out; }
      return isPlainObject(x) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, inside(k, y)])) : x;
    };
    return { value: walk(v), uses };
  }

  /** `v`, when no stand-in is in it (`alone`: when it is not one itself). */
  none<T>(v: T, alone = false): T {
    if (alone ? typeof v === "object" && v !== null && this.made.has(v) : this.takeOut(v).uses.length) throw new TypeError(UNKNOWN);
    return v;
  }
}

const get = (v: unknown, path: readonly (string | number)[]): unknown => path.reduce<unknown>((x, p) => (typeof x === "object" && x !== null && Object.hasOwn(x, p) ? (x as Record<string, unknown>)[p] : undefined), v);
/** The single values at `paths` of an answer: short ones only, as an id, a path or a name is. */
export function pick(answer: unknown, paths: readonly string[][]): Record<string, Scalar> {
  return Object.fromEntries(paths.flatMap((p): [string, Scalar][] => {
    const v = get(answer, p);
    return typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_VALUE) ? [[pathKey(p), v]] : [];
  }));
}

/** What is known of field `path`: only what was really there, and never what every object has (`valueOf`). */
export const known = (gave: Readonly<Record<string, Scalar>> | undefined, path: readonly string[]): Scalar | undefined => {
  const key = pathKey(path);
  return gave && Object.hasOwn(gave, key) ? gave[key] : undefined;
};
/** Whether each label is still where it was written: an input that was put right may have been given another shape. */
export const inPlace = (input: unknown, uses: readonly Use[]): boolean => uses.every((u) => get(input, u.at) === useLabel(u));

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
