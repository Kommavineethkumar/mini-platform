// Is this a board? The answer is plain sentences an agent can act on, each naming the place, and none when the board is right.
import { amount, day, dayLike } from "./amounts";
import { PICTURES } from "./art";
import { CATALOG, isObject, KINDS } from "./catalog";
import type { BoardKit } from "./kit";
import { adopt, checkMades, MADE, type MadeObject, madeValues, nameTaken } from "./made";
import { letters } from "./wrap";
import { CHECK_WORDS, LINK_WORDS, MAX, STEP_WORDS, THOUGHTS } from "./words";

type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** An id: up to 40 letters and digits of any script, with - _ or . inside. */
export const isId = (v: unknown): v is string => typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,39}$/u.test(v);

/** Words people use for an object that goes by another name here. */
const ALSO: Readonly<Record<string, string>> = {
  database: "store", db: "store", cache: "store", folder: "store", queue: "belt", pipeline: "belt", limit: "ports", gauge: "dial", progress: "dial", server: "screen",
  website: "screen", app: "phone", document: "page", user: "people", team: "people", agent: "robot", shop: "storefront", money: "coins", email: "letter", time: "clock",
  date: "calendar", error: "bug", tool: "wrench", list: "checklist", text: "sign", budget: "split",
};

/** How many letters differ between two words. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(above + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}
/** The word in `list` that was most likely meant, when it is at most two letters away. */
function near(word: unknown, list: readonly string[]): string | undefined {
  const w = String(word).slice(0, 40);
  let best: string | undefined, least = 3;
  for (const x of list) { const d = distance(w, x); if (d < least) { least = d; best = x; } }
  return best;
}
const meant = (word: unknown, list: readonly string[]): string => { const n = near(word, list); return n ? ` Did you mean "${n}"?` : ""; };

const CARD = ["title", "note", "why", "when", "source"];
const FIELDS = {
  board: ["title", "goal", "decision", "picture", "checks", "steps", "thinking", "objects"],
  decision: [...CARD, "id", "object", "tag", "facts"],
  part: [...CARD, "id", "kind", "tag", "value", "object", "by", "state", "facts", "group"],
  check: [...CARD, "id", "value", "state", "object", "facts", "blocks"],
  step: [...CARD, "id", "state", "asks"],
  thought: [...CARD, "id", "kind", "answer"],
} as const;

/** `kit`: its objects may be used by name, as an agent that was told of them does. `kept`: the objects that were on the board before this change; only a new one is asked whether its name is free. */
export function check(sent: unknown, kit?: Pick<BoardKit, "objects">, kept: readonly unknown[] = kit?.objects ?? []): string[] {
  if (!isObj(sent)) return ["The board must be one JSON object."];
  const board: Obj = adopt(sent, kit?.objects);
  const problems: string[] = [];
  const say = (s: string): void => { problems.push(s); };
  const text = (v: unknown, max: number, where: string): void => {
    if (v == null) return;
    if (typeof v !== "string") say(`${where} must be text.`);
    else if (v.length > max) say(`${where} is ${v.length} characters. Keep it to ${max}.`);
  };
  const known = (o: Obj, fields: readonly string[], where: string): void => {
    for (const k of Object.keys(o)) if (!fields.includes(k)) say(`${where} has "${k}", which isn't used here.${meant(k, fields)}`);
  };
  const oneOf = (v: unknown, words: readonly string[], where: string, what: string): void => {
    if (typeof v !== "string" || !words.includes(v)) say(`${where} has the ${what} "${v}". Use one of: ${words.join(", ")}.`);
  };
  const list = (v: unknown, max: number, name: string): unknown[] => {
    if (v == null) return [];
    if (!Array.isArray(v)) { say(`${name} must be a list.`); return []; }
    if (v.length > max) say(`There are ${v.length} ${name}. Keep it to ${max}.`);
    return v;
  };

  const made = new Map<unknown, MadeObject>();
  if (board.objects != null) {
    problems.push(...checkMades(board.objects, MADE.board));
    for (const o of Array.isArray(board.objects) ? board.objects : []) if (isObj(o) && typeof o.name === "string") {
      made.set(o.name, o as unknown as MadeObject);
      const taken = kept.some((x) => isObj(x) && x.name === o.name) ? undefined : nameTaken(o.name);
      if (taken) say(taken);
    }
  }
  const object = (o: unknown, where: string): void => {
    if (o == null) return;
    if (!isObj(o)) { say(`${where}: the object must look like {"is": "store"}.`); return; }
    const own = made.get(o.is);
    if (!own && !isObject(o.is)) {
      const n = near(o.is, [...[...made.keys()].map(String), ...Object.keys(CATALOG), ...Object.keys(ALSO)]);
      say(`${where}: there is no object called "${o.is}".${n ? ` Did you mean "${ALSO[n] ?? n}"?` : ' Use "sign" with a short word.'}`);
      return;
    }
    const values = own ? madeValues(own) : CATALOG[o.is as string].values;
    for (const [name, spec] of Object.entries(values)) {
      const v = o[name], at = `${where}: ${o.is} ${name}`;
      if (v == null) { if (spec.required) say(`${where}: ${o.is} needs "${name}" (${spec.type}).`); continue; }
      const range = /^(\d+)-(\d+)$/.exec(spec.type), most = /up to (\d+)/.exec(spec.about);
      if (range) { if (typeof v !== "number" || v < Number(range[1]) || v > Number(range[2])) say(`${at} must be a number from ${range[1]} to ${range[2]}.`); }
      else if (spec.type === "number") { if (typeof v !== "number" || !Number.isFinite(v)) say(`${at} must be a number.`); }
      else if (spec.type === "picture") { if (!PICTURES.includes(String(v))) say(`${at} is "${v}". Use one of: ${PICTURES.join(", ")}.`); }
      else if (spec.type.includes(" | ")) { if (!spec.type.split(" | ").includes(String(v))) say(`${at} is "${v}". Use ${spec.type.replace(/ \| /g, " or ")}.`); }
      else if (spec.type.includes("numbers")) { if (!Array.isArray(v) || !v.every((n) => typeof n === "number")) say(`${at} must be a list of numbers.`); }
      else if (most && letters(String(v)).length > Number(most[1])) say(`${at} is too long. Keep it to ${most[1]} characters.`);
    }
    known(o, ["is", ...Object.keys(values)], `${where}: ${o.is}`);
  };
  const facts = (x: Obj, where: string): void => {
    const split = isObj(x.object) && x.object.is === "split";
    if (x.facts != null && !isObj(x.facts)) { say(`${where} facts must look like {"Price": "$4,900"}.`); return; }
    const all = Object.entries((x.facts as Obj | undefined) ?? {});
    if (all.length > MAX.facts) say(`${where} has ${all.length} facts. Keep it to ${MAX.facts}.`);
    if (split && all.length < 2) say(`${where}: split needs at least 2 facts, one for each share.`);
    for (const [name, v] of all) {
      if (name.length > MAX.fact) say(`${where} fact "${name}" is too long. Keep the name to ${MAX.fact} characters.`);
      text(v, MAX.factValue, `${where} fact "${name}"`);
      if (split && !(amount(v) >= 0)) say(`${where}: split can't read an amount in the fact "${name}". Start it with a number.`);
    }
  };
  const card = (x: Obj, where: string, fields: readonly string[]): void => {
    known(x, fields, where);
    if (!x.title) say(`${where} needs a title.`);
    for (const k of ["title", "note", "value", "why", "when", "source", "tag", "by", "group"] as const) text(x[k], MAX[k], `${where} ${k}`);
    if (dayLike(x.when) && !day(x.when)) say(`${where} when is "${x.when}". Use a real date like "2027-03-14" or "2027-03-14 14:00".`);
    object(x.object, where);
    facts(x, where);
  };

  known(board, FIELDS.board, "The board");
  if (!board.title) say("The board needs a title.");
  if (!board.goal) say("The board needs a goal.");
  text(board.title, MAX.boardTitle, "The title");
  text(board.goal, MAX.goal, "The goal");
  if (board.decision != null) { if (isObj(board.decision)) card(board.decision, "The decision", FIELDS.decision); else say("The decision must be an object."); }

  const ids = new Set<unknown>();
  /** Each card of a list that is one, with its name in a sentence. Its id is checked here. */
  const cards = (v: unknown, max: number, plural: string, One: string): [Obj, string][] => list(v, max, plural).flatMap((x): [Obj, string][] => {
    if (!isObj(x)) { say(`${One} must be an object.`); return []; }
    if (typeof x.id !== "string" || !x.id) say(`A ${One.toLowerCase()} needs an id.`);
    else if (!isId(x.id)) say(`The id "${x.id}" can't be used. Make it short, with letters, digits, "-" or "_" and no spaces.`);
    else if (ids.has(x.id)) say(`The id "${x.id}" is used twice.`);
    ids.add(x.id);
    return [[x, `${One} "${x.id}"`]];
  });

  const picture = isObj(board.picture) ? board.picture : {};
  known(picture, ["title", "parts", "links"], "The picture");
  text(picture.title, MAX.boardTitle, "The picture's title");
  const parts = cards(picture.parts, MAX.parts, "parts", "Part");
  if (!parts.length) say("The picture needs at least one part.");
  for (const [p, where] of parts) {
    card(p, where, FIELDS.part);
    oneOf(p.kind, Object.keys(KINDS), where, "kind");
    if (p.state != null) oneOf(p.state, Object.keys(STEP_WORDS), where, "state");
  }
  const partIds = new Set(parts.map(([p]) => p.id));
  for (const l of list(picture.links, MAX.links, "links")) {
    if (!Array.isArray(l) || l.length < 2) { say('A link is a list: ["from", "to"].'); continue; }
    for (const end of l.slice(0, 2)) if (!partIds.has(end)) say(`A link names "${end}", and no part has that id.`);
    if (l[2] != null) oneOf(l[2], LINK_WORDS, "A link", "kind");
    text(l[3], MAX.link, `The words on the link from "${l[0]}" to "${l[1]}"`);
  }
  const options = parts.map(([p]) => p).filter((p) => (p.kind === "option" || p.kind === "pick") && isObj(p.facts));
  if (options.length > 1) {
    const names = [...new Set(options.flatMap((p) => Object.keys(p.facts as Obj)))];
    for (const p of options) for (const n of names) if (!Object.hasOwn(p.facts as Obj, n)) say(`Part "${p.id}" has no "${n}", and another option does. Give every option the same facts, or write "Not known".`);
  }

  if (board.checks != null && !isObj(board.checks)) say('The checks must look like {"items": []}.');
  const checks = isObj(board.checks) ? board.checks : {};
  known(checks, ["title", "items"], "The checks");
  text(checks.title, MAX.boardTitle, "The checks' title");
  for (const [c, where] of cards(checks.items, MAX.checks, "checks", "Check")) {
    card(c, where, FIELDS.check);
    oneOf(c.state, Object.keys(CHECK_WORDS), where, "state");
    // Mini may keep the steps itself, and then nobody here can say which there are.
    if (c.blocks != null && !isId(c.blocks)) say(`${where} blocks must be the id of a step.`);
    else if (c.blocks != null && Array.isArray(board.steps) && board.steps.length && !board.steps.some((s) => isObj(s) && s.id === c.blocks)) say(`${where} blocks "${c.blocks}", and no step has that id.`);
  }
  for (const [s, where] of cards(board.steps, MAX.steps, "steps", "Step")) { card(s, where, FIELDS.step); oneOf(s.state, Object.keys(STEP_WORDS), where, "state"); }
  for (const [t, where] of cards(board.thinking, MAX.thinking, "thoughts", "Thought")) {
    card(t, where, FIELDS.thought);
    oneOf(t.kind, THOUGHTS, where, "kind");
    text(t.answer, MAX.answer, `${where} answer`);
    if (t.answer != null && t.kind !== "question") say(`${where} has an answer, but only a question can have one.`);
  }
  return problems;
}
