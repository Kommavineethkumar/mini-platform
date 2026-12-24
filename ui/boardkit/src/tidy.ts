// Small slips that can mean only one thing are put right here, so an agent is not sent back for them. What was put right is said.
import { amount } from "./amounts";
import { CATALOG, isObject } from "./catalog";
import { isObj } from "./check";
import { nameOf, tidyMades } from "./made";
import { CHECK_WORDS, STEP_WORDS } from "./words";

type Obj = Record<string, unknown>;
const SAME: Readonly<Record<string, string>> = {
  name: "title", label: "title", heading: "title", description: "note", detail: "note", details: "note", text: "note", body: "note", status: "state", type: "kind",
  due: "when", date: "when", deadline: "when", reason: "why", icon: "object", from: "by", section: "group", area: "group", cluster: "group", holds: "blocks", gates: "blocks",
};
const STEP_SAME: Readonly<Record<string, string>> = {
  not_started: "todo", pending: "todo", planned: "todo", open: "todo", in_progress: "doing", active: "doing", working: "doing", completed: "done", complete: "done", finished: "done",
  waiting: "wait", needs_approval: "wait", blocked: "hold", paused: "hold",
};
const CHECK_SAME: Readonly<Record<string, string>> = {
  not_started: "todo", pending: "todo", planned: "todo", open: "todo", in_progress: "run", active: "run", running: "run", doing: "run", passed: "pass", done: "pass", completed: "pass",
  ok: "pass", failed: "fail", blocked: "hold", paused: "hold",
};
const TEXTS = ["title", "note", "value", "why", "when", "source", "answer", "by", "tag", "group", "blocks"];
const slug = (v: string): string => v.trim().toLowerCase().replace(/[\s-]+/g, "_");
const copy = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

export function tidy(raw: unknown): { board: unknown; fixed: string[] } {
  if (!isObj(raw)) return { board: raw, fixed: [] };
  const board = copy(raw) as Obj, fixed = new Set<string>();
  const rename = (o: Obj, was: string, now: string): void => {
    if (!Object.hasOwn(o, was) || Object.hasOwn(o, now)) return;
    o[now] = o[was]; delete o[was]; fixed.add(`"${was}" was read as "${now}"`);
  };
  const state = (x: Obj, words: Readonly<Record<string, string>>, same: Readonly<Record<string, string>>): void => {
    if (typeof x.state !== "string" || Object.hasOwn(words, x.state)) return;
    const s = slug(x.state), now = Object.hasOwn(words, s) ? s : Object.hasOwn(same, s) ? same[s] : undefined;
    if (now) { fixed.add(`the state "${x.state}" was read as "${now}"`); x.state = now; }
  };
  const object = (x: Obj): void => {
    if (typeof x.object === "string") x.object = { is: x.object };
    const o = x.object;
    if (!isObj(o)) return;
    for (const was of ["type", "kind", "name"]) rename(o, was, "is");
    if (typeof o.is === "string" && !isObject(o.is) && isObject(slug(o.is))) o.is = slug(o.is);
    if (!isObject(o.is)) { // perhaps one that was made for this board
      if (typeof o.is === "string") o.is = nameOf(o.is);
      if (typeof o.value === "string" && /^\d+(\.\d+)?\s*%?$/.test(o.value)) { fixed.add(`"${o.value}" was read as a number`); o.value = amount(o.value); }
      return;
    }
    for (const [name, spec] of Object.entries(CATALOG[o.is].values)) {
      const v = o[name];
      if (spec.type === "text" && typeof v === "number") o[name] = String(v);
      else if ((spec.type === "number" || /^\d+-\d+$/.test(spec.type)) && typeof v === "string" && /^[^\d-]{0,2}-?\d[\d,.]*\s*%?$/.test(v)) { o[name] = amount(v); fixed.add(`"${v}" was read as a number`); }
    }
  };
  const facts = (x: Obj): void => {
    if (Array.isArray(x.facts)) {
      const pairs = x.facts.map((f): [unknown, unknown] => (Array.isArray(f) ? [f[0], f[1]] : isObj(f) ? [f.name ?? f.label ?? f.title, f.value] : [undefined, undefined]));
      if (pairs.every(([k, v]) => typeof k === "string" && v != null)) { x.facts = Object.fromEntries(pairs as [string, unknown][]); fixed.add("a list of facts was read as names and values"); }
    }
    if (isObj(x.facts)) for (const [k, v] of Object.entries(x.facts)) if (typeof v === "number") x.facts[k] = String(v);
  };
  const cards = (v: unknown, fields: readonly string[], words?: Readonly<Record<string, string>>, same?: Readonly<Record<string, string>>): void => {
    for (const x of Array.isArray(v) ? v : isObj(v) && Array.isArray(v.items) ? v.items : [v]) {
      if (!isObj(x)) continue;
      for (const [was, now] of Object.entries(SAME)) if (fields.includes(now) && !fields.includes(was)) rename(x, was, now);
      if (typeof x.id === "number") x.id = String(x.id);
      for (const k of TEXTS) if (typeof x[k] === "number") { x[k] = String(x[k]); fixed.add(`the number in "${k}" was read as text`); }
      if (typeof x.kind === "string" && slug(x.kind) !== x.kind) { x.kind = slug(x.kind); fixed.add("a kind was put in lower case"); }
      if (words && same) state(x, words, same);
      facts(x);
      object(x);
    }
  };

  rename(board, "diagram", "picture");
  if (board.objects != null) board.objects = tidyMades(board.objects, (s) => { fixed.add(s); });
  if (Array.isArray(board.checks)) { board.checks = { items: board.checks }; fixed.add('the checks were put in "items"'); }
  const base = ["title", "note", "when", "why"], picture = board.picture;
  if (isObj(picture)) {
    rename(picture, "nodes", "parts"); rename(picture, "edges", "links"); rename(picture, "connections", "links");
    cards(picture.parts, [...base, "state", "kind", "object", "by", "group"], STEP_WORDS, STEP_SAME);
    if (Array.isArray(picture.links)) picture.links = picture.links.map((l: unknown) => {
      if (Array.isArray(l)) {
        const [from, to, kind, words] = l.map((end) => (typeof end === "number" ? String(end) : end));
        if (words == null && typeof kind === "string" && /\s/.test(kind.trim())) { fixed.add("the words on a link were put in the fourth place"); return [from, to, "flow", kind]; }
        return words == null ? l.map((end) => (typeof end === "number" ? String(end) : end)) : [from, to, kind || "flow", words];
      }
      if (!isObj(l)) return l;
      const from = l.from ?? l.source, to = l.to ?? l.target, kind = l.kind ?? l.type, words = l.label ?? l.words ?? l.text;
      if (from == null || to == null) return l;
      fixed.add("links were read as lists");
      if (words != null) return [String(from), String(to), kind ?? "flow", typeof words === "number" ? String(words) : words];
      return kind == null ? [String(from), String(to)] : [String(from), String(to), kind];
    });
  }
  if (board.checks != null) cards(isObj(board.checks) ? board.checks.items : board.checks, [...base, "state", "object", "blocks"], CHECK_WORDS, CHECK_SAME);
  cards(board.steps, [...base, "state"], STEP_WORDS, STEP_SAME);
  cards(board.thinking, [...base, "kind"]);
  cards(board.decision, [...base, "object"]);
  return { board, fixed: [...fixed] };
}

/** The board in what an agent wrote, even inside a code block or with a comma too many. Throws when there is no whole JSON object in it. */
export function read(sent: string): { board: unknown; fixed: string[] } {
  const from = sent.indexOf("{"), to = sent.lastIndexOf("}");
  const body = from >= 0 && to > from ? sent.slice(from, to + 1) : sent;
  try { return tidy(JSON.parse(body)); } catch (e) {
    try { return tidy(JSON.parse(body.replace(/,(\s*[}\]])/g, "$1"))); } catch { throw e; }
  }
}
