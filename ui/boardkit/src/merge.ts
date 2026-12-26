// A change has the board's own shape and holds only what changed. Cards merge by id, facts by name, links by their two ends.
import { isObj } from "./check";
import { shown } from "./made";
import type { BoardDoc, Link } from "./types";

type Obj = Record<string, unknown>;
const isCard = (v: unknown): v is Obj & { id: string } => isObj(v) && typeof v.id === "string" && v.id !== "";
const ends = (l: unknown[]): string => JSON.stringify([l[0], l[1]]);

function links(have: unknown, sent: unknown[]): unknown[] {
  const out: unknown[][] = Array.isArray(have) ? have.filter(Array.isArray) : [];
  for (const l of sent) {
    if (!Array.isArray(l)) continue;
    const i = out.findIndex((x) => ends(x) === ends(l));
    if (l[2] === "remove") { if (i >= 0) out.splice(i, 1); continue; }
    // Words that were not sent again stay. Sent empty they go, and the empty text says that they did.
    const words = l.length > 3 ? l[3] : i >= 0 ? out[i][3] : undefined, had = i >= 0 && typeof out[i][3] === "string";
    const next = words == null || (words === "" && !had) ? l.slice(0, 3) : [l[0], l[1], l[2] ?? "flow", words];
    if (i >= 0) out[i] = next; else out.push(next);
  }
  return out;
}
function cards(have: unknown, sent: unknown[]): unknown[] {
  const out: unknown[] = Array.isArray(have) ? [...have] : [];
  for (const x of sent) {
    if (!isCard(x)) { if (x != null) out.push(x); continue; }
    const i = out.findIndex((y) => isCard(y) && y.id === x.id), { remove, ...rest } = x;
    if (remove === true) { if (i >= 0) out.splice(i, 1); } else if (i >= 0) out[i] = fields(out[i], rest); else out.push(fields({}, rest));
  }
  return out;
}
/** `sent` laid over `have`, field by field. Null clears a field. An object with another "is" replaces the whole object. */
function fields(have: unknown, sent: Obj): Obj {
  const was = isObj(have) ? have : {};
  if (typeof sent.is === "string" && typeof was.is === "string" && sent.is !== was.is) return { ...sent };
  const out: Obj = { ...was };
  for (const k of Object.keys(sent)) {
    if (k === "__proto__") continue;
    const v = sent[k];
    if (v === null) delete out[k]; else if (v !== undefined) out[k] = isObj(v) ? fields(out[k], v) : v;
  }
  return out;
}

/** Made objects by name: one sent again takes the place of the old one, whole. */
function objects(have: unknown, sent: unknown): unknown[] {
  const out: unknown[] = Array.isArray(have) ? [...have] : [];
  for (const o of Array.isArray(sent) ? sent : []) {
    const i = isObj(o) ? out.findIndex((x) => isObj(x) && x.name === o.name) : -1;
    if (i >= 0) out[i] = o; else out.push(o);
  }
  return out;
}

/** The ids named in `order` change places among themselves; every other card stays where it is. */
function reorder(list: unknown, order: readonly unknown[]): unknown {
  if (!Array.isArray(list)) return list;
  const rank = (x: unknown): number => (isCard(x) ? order.indexOf(x.id) : -1), named = list.filter((x) => rank(x) >= 0).sort((a, b) => rank(a) - rank(b));
  let next = 0;
  return list.map((x) => (rank(x) >= 0 ? named[next++] : x));
}

export function merge(board: BoardDoc, change: unknown): BoardDoc {
  const out = JSON.parse(JSON.stringify(board)) as Obj & { picture: Obj }, sent = isObj(change) ? change : {}, order: unknown[] = [];
  const orderOf = (v: unknown): void => { if (isObj(v) && Array.isArray(v.order)) order.push(...v.order); };
  /** A list, or `{ items, order }`, which some agents send for steps because checks look like that. */
  const items = (v: unknown): unknown[] => { orderOf(v); const l = isObj(v) ? v.items : v; return Array.isArray(l) ? l : []; };
  orderOf(sent);

  // "Why" and new links mark the latest change only.
  const picture = isObj(out.picture) ? out.picture : {}, checks = isObj(out.checks) ? out.checks : undefined;
  for (const l of [picture.parts, checks?.items, out.steps, out.thinking, [out.decision]]) if (Array.isArray(l)) for (const x of l) if (isObj(x)) delete x.why;
  if (Array.isArray(picture.links)) picture.links = (picture.links as Link[]).map((l) => (l[2] !== "new" ? l : l[3] === undefined ? [l[0], l[1]] : [l[0], l[1], "flow", l[3]]));

  for (const k of ["title", "goal"] as const) if (typeof sent[k] === "string") out[k] = sent[k];
  if (sent.decision === null) delete out.decision; else if (isObj(sent.decision)) out.decision = fields(out.decision, sent.decision);
  if (isObj(sent.picture)) {
    orderOf(sent.picture);
    if (typeof sent.picture.title === "string") picture.title = sent.picture.title;
    if (Array.isArray(sent.picture.parts)) picture.parts = cards(picture.parts, sent.picture.parts);
    if (Array.isArray(sent.picture.links)) picture.links = links(picture.links, sent.picture.links);
    const here = new Set((Array.isArray(picture.parts) ? picture.parts : []).map((p: unknown) => (isObj(p) ? p.id : undefined))), taken = Array.isArray(sent.picture.parts) && sent.picture.parts.some((p) => isObj(p) && p.remove === true);
    if (taken && Array.isArray(picture.links)) picture.links = (picture.links as Link[]).filter((l) => here.has(l[0]) && here.has(l[1]));
  }
  out.picture = picture;
  if (sent.checks != null) {
    const c = checks ?? {}, l = items(sent.checks);
    if (isObj(sent.checks) && typeof sent.checks.title === "string") c.title = sent.checks.title;
    c.items = cards(c.items, l); out.checks = c;
  }
  for (const k of ["steps", "thinking"] as const) if (sent[k] != null) out[k] = cards(out[k], items(sent[k]));
  const gone = new Set(items(sent.steps).flatMap((s) => (isCard(s) && s.remove === true ? [s.id] : [])));
  if (gone.size && isObj(out.checks) && Array.isArray(out.checks.items)) for (const c of out.checks.items) if (isObj(c) && gone.has(c.blocks as string)) delete c.blocks;
  if (order.length) {
    picture.parts = reorder(picture.parts, order);
    if (isObj(out.checks)) out.checks.items = reorder(out.checks.items, order);
    for (const k of ["steps", "thinking"] as const) out[k] = reorder(out[k], order) as unknown[];
    for (const k of ["steps", "thinking"] as const) if (out[k] === undefined) delete out[k];
  }
  if (sent.objects != null || out.objects !== undefined) {
    const names = shown(out), left = objects(out.objects, sent.objects).filter((o) => !isObj(o) || typeof o.name !== "string" || names.has(o.name));
    if (left.length) out.objects = left; else delete out.objects;
  }
  return out as unknown as BoardDoc;
}
