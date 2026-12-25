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
//     return { book: after, undo: { action: "shelf.update.v1", input: { id, ...only(before, fields), expected: only(after, fields) }, title: "Change it back" } };
//   }

const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === "object"
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)])) : v ?? null);

/** Whether the fields that a change left hold what it left in them. Other fields may have changed. Without `left` there is nothing to ask. */
export function isStill(left: unknown, now: object): boolean {
  if (left === undefined || left === null) return true;
  if (typeof left !== "object" || Array.isArray(left)) return false;
  return Object.entries(left).every(([k, v]) => JSON.stringify(plain(v)) === JSON.stringify(plain((now as Record<string, unknown>)[k])));
}
