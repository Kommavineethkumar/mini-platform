// An Undo that puts values back is a change like any other, made later. If the person changed the same thing in between, it would
// write over what they wrote. So the undo also says what the change left (`expected`), and an action that is given it changes nothing
// when that is not so any more.
//
//   async "shelf.update.v1"(input, ctx) {
//     const { id, expected, ...fields } = input;
//     const { before, after } = await change(ctx, id, (b) => {
//       if (!isStill(expected, only(b, fields))) throw problem(`${b.name} was changed again since, so it was left as it is.`, "conflict");
//       return { ...b, ...fields };
//     });
//     return { book: after, undo: { action: "shelf.update.v1", input: { id, ...only(before, fields), expected: leftAs(only(after, fields)) }, title: "Change it back" } };
//   }

const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === "object"
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)])) : v ?? null);

const asJson = (v: unknown): string => JSON.stringify(plain(v));
const MARK = "~", LONG = 100;
/** A short mark of a long value: 53 bits, enough to tell a text from the same text changed since. */
function markOf(json: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < json.length; i++) { const c = json.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${MARK}${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** What a change left, for `expected`, with a short mark in place of a long text or a list. Mini offers no undo whose input is over
 *  8 KB or deeper than five levels, and the values from before are in it already. */
export const leftAs = (now: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(now).map(([k, v]) => { const json = asJson(v); return [k, json.length > LONG || (v && typeof v === "object") ? markOf(json) : v]; }));

/** Whether the fields that a change left hold what it left in them. Other fields may have changed. Without `left` there is nothing to ask. */
export function isStill(left: unknown, now: object): boolean {
  if (left === undefined || left === null) return true;
  if (typeof left !== "object" || Array.isArray(left)) return false;
  return Object.entries(left).every(([k, v]) => {
    const json = asJson((now as Record<string, unknown>)[k]);
    return asJson(v) === json || (typeof v === "string" && v.startsWith(MARK) && v === markOf(json));
  });
}
