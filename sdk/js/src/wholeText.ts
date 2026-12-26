// Text cut to a length can end in half of an emoji (`slice` counts UTF-16 units, and an emoji is two). The host refuses JSON with
// half a character in it, and refuses all of it: one note with an emoji where its preview ends and the whole list of notes would
// not load, or a finished run could not be kept. A worker made with `withWholeText` drops such halves from everything it answers
// and everything it hands to the host. Text that is whole is handed on as it is, the same object.
import type { WorkerCtx } from "./worker";

const ANY = /[\ud800-\udfff]/;
const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** Deeper than this is left to the host, which refuses it. */
const DEEPEST = 100;

const text = (s: string): string => (ANY.test(s) ? s.replace(HALF, "") : s);

/** `v` without halves of characters, in its texts and its fields' names. The same value when there are none. */
export function wholeText<T>(v: T, depth = 0): T {
  if (typeof v === "string") return text(v) as T;
  if (typeof v !== "object" || v === null || depth > DEEPEST) return v;
  if (Array.isArray(v)) {
    let out: unknown[] | undefined;
    for (let i = 0; i < v.length; i++) {
      const x = wholeText(v[i], depth + 1);
      if (x !== v[i] && !out) out = v.slice();
      if (out) out[i] = x;
    }
    return (out ?? v) as T;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v; // a date, bytes: not made of fields
  const from = v as Record<string, unknown>;
  let changed = false;
  const fields = Object.keys(from).map((k): [string, unknown] => {
    const key = text(k), x = wholeText(from[k], depth + 1);
    if (key !== k || x !== from[k]) changed = true;
    return [key, x];
  });
  return (changed ? Object.fromEntries(fields) : v) as T;
}

type Handler = (input: never, ctx: WorkerCtx) => unknown;

/** The same worker, whose answers, capability calls and calls of other actions hold no halves of characters. */
export function withWholeText<M extends object>(actions: M): M {
  const out: Record<string, unknown> = {};
  for (const [id, run] of Object.entries(actions)) {
    if (typeof run !== "function") { out[id] = run; continue; }
    out[id] = async (input: never, ctx: WorkerCtx) => {
      const whole = Object.create(ctx, {
        cap: { value: (capability: string, op: string, args?: unknown) => ctx.cap(capability, op, wholeText(args)), enumerable: true },
        invoke: { value: (action: string, given?: unknown) => ctx.invoke(action, wholeText(given)), enumerable: true },
      }) as WorkerCtx;
      return wholeText(await (run as Handler).call(actions, input, whole));
    };
  }
  return out as M;
}
