// The film: the board explained, one short scene after another. An agent writes the words and names what to show; Mini moves the view,
// draws the close-ups, sets the pace, and lays the same scenes out as an article. A scene holds no position, time or drawing.
//
// It has to fit any work, not one trade: a bug, a contract, a trip, a study. It has to work with small open models too, so three things
// hold here. The shape is flat, and one field is enough. Small slips are put
// right instead of sent back. And there is always a film: what an agent has not written is made from the cards themselves (`compose`).
import { isId, isObj } from "./check";
import { CLOSEUPS, type Closeup, closeupKind, readCloseup } from "./closeup";
import { CODE_LINES } from "./closeupDraw";
import type { BoardDoc, CardBase } from "./types";
import { CHECK_WORDS } from "./words";

export interface Scene {
  id: string;
  /** Its name, in the list of scenes and over its part of the article. */
  title?: string;
  /** What is said while it shows: one or two sentences. */
  say: string;
  /** The same for someone who is new to it. */
  simple?: string;
  /** What someone who wants to know more hears after it. */
  more?: string;
  /** What else was considered, and why not. */
  weighed?: string;
  /** The cards it is about. None: the whole board. */
  show?: string[];
  source?: { name: string; url?: string };
  code?: string;
  closeup?: Closeup;
  /** A small flowchart or mind map, as Mermaid text. */
  diagram?: string;
}
/** The agent's answer to something the person said to the board. */
export interface Said { id: string; text: string; show?: string[]; at: number }

export const FILM_MAX = { scenes: 12, title: 40, say: 260, code: 400, diagram: 1500, source: 60, url: 300, show: 4, answer: 400, /** All scenes together, as JSON, in bytes. */ size: 22_000 } as const;
const TEXTS = ["say", "simple", "more", "weighed"] as const;

type Obj = Record<string, unknown>;
type Board = Omit<BoardDoc, "title">;
const words = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** One line out of text, or out of a list of texts. Nothing else has words: asking a wild value for its text can throw. */
const line = (v: unknown): string => words(Array.isArray(v) ? v.slice(0, 40).filter((x) => typeof x === "string" || typeof x === "number").join(" ") : v);
/** The id that something was given, as text. */
const givenId = (x: unknown): string | undefined => { const id = isObj(x) ? (typeof x.id === "number" ? String(x.id) : x.id) : undefined; return isId(id) ? id : undefined; };
/** Cut at the end of a sentence, or else of a word. */
export function shorten(t: string, most: number): string {
  if (t.length <= most) return t;
  const cut = t.slice(0, most - 1), stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("。"));
  if (stop > most * 0.4) return cut.slice(0, stop + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > most * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
const cardsOf = (b: Board): (Omit<CardBase, "id"> & { id: string })[] => [{ id: "goal", title: b.goal }, ...(b.decision ? [{ ...b.decision, id: "decision" }] : []), ...b.picture.parts, ...(b.checks?.items ?? []), ...(b.thinking ?? [])];
const url = (v: unknown): string | undefined => { const u = words(v); return /^https:\/\/[^\s"'<>]+$/.test(u) && u.length <= FILM_MAX.url ? u : undefined; };

/** Other names that models give these fields. */
const SAME: Readonly<Record<string, keyof Scene>> = {
  text: "say", caption: "say", narration: "say", note: "say", description: "say", script: "say", name: "title", heading: "title", easy: "simple", simpler: "simple", deeper: "more", detail: "more", details: "more",
  card: "show", cards: "show", focus: "show", alternatives: "weighed", considered: "weighed", options: "weighed", query: "code", command: "code", mermaid: "diagram", flowchart: "diagram", close_up: "closeup", closeUp: "closeup", drawing: "closeup", visual: "closeup",
};
/** The kinds of close-up that a model may give as a field of the scene itself: {"say": "...", "timeline": [...]}. */
const AS_FIELD = [...Object.keys(CLOSEUPS), "timeline", "comparison", "table", "chart"];
/** A close-up out of a scene: under its own name, as text, in a list, or as a field of the scene. */
function closeupIn(x: Obj): unknown {
  let c = x.closeup;
  if (typeof c === "string" && /^\s*[[{]/.test(c)) try { c = JSON.parse(c); } catch { /* said below, in words */ }
  if (Array.isArray(c)) c = c[0];
  if (c != null) return c;
  const k = AS_FIELD.find((f) => x[f] != null && typeof x[f] !== "boolean"), v = k ? x[k] : undefined, is = k ? closeupKind(k) : undefined;
  if (!is) return undefined;
  // What is in it is either the whole close-up, or only its items.
  return is === "quote" && typeof v === "string" ? { is, text: v } : isObj(v) && ["items", "text", "rows", "count", "total", "take", "left", "before", "whole"].some((f) => f in v) ? { ...v, is } : { is, items: v };
}
/** Mermaid as it should be, out of what a model wrote: without a fence, and with a first line. */
function mermaid(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(/\r\n?/g, "\n").replace(/^\s*(```|~~~)\w*\n?|\n?(```|~~~)\s*$/g, "").trim();
  return !t ? "" : /^(flowchart|graph|mindmap)\b/i.test(t) ? t : /-->|---|-\.->|==>/.test(t) ? `flowchart LR\n${t}` : "";
}

export interface Read { scenes: Scene[]; /** The ids the agent gave itself; the others were numbered here. */ named: Set<string>; /** What was put right, in words. */ fixed: string[]; /** What could not be, one sentence each. Those scenes, or parts of them, are left out. */ wrong: string[] }

/**
 * The scenes in what an agent sent: a list, one scene, a list inside an object, or any of them as text. `board` tells which cards
 * there are; a card may be named by its title.
 */
export function readScenes(raw: unknown, board?: Board): Read {
  const fixed = new Set<string>(), wrong: string[] = [], out: Scene[] = [], given = new Set<string>();
  let sent = raw;
  if (typeof sent === "string") {
    const text = sent;
    try { sent = JSON.parse(text.slice(Math.max(0, text.search(/[[{]/)), Math.max(text.lastIndexOf("]"), text.lastIndexOf("}")) + 1)); fixed.add("text was read as scenes"); } catch { sent = [{ say: text }]; }
  }
  if (isObj(sent) && !("say" in sent) && Array.isArray(sent.scenes ?? sent.film)) sent = sent.scenes ?? sent.film;
  const list = Array.isArray(sent) ? sent : isObj(sent) ? [sent] : [];
  const cards = board ? cardsOf(board) : [], ids = new Set(cards.map((c) => c.id)), byTitle = new Map(cards.map((c) => [c.title.toLowerCase(), c.id]));
  // The ids it gave are kept for its own scenes: a number given here never takes one.
  const taken = new Set<string>(), theirs = new Set(list.slice(0, 40).map(givenId));
  list.slice(0, 40).forEach((item, at) => {
    const x: Obj = typeof item === "string" ? { say: item } : isObj(item) ? { ...item } : {};
    for (const [was, now] of Object.entries(SAME)) if (x[was] !== undefined && x[now] === undefined) { x[now] = x[was]; fixed.add(`"${was}" was read as "${now}"`); }
    const where = `Scene ${at + 1}`, say = line(x.say) || line(x.simple);
    if (!say) { wrong.push(`${where} needs "say": one or two sentences.`); return; }
    const gave = givenId(x), own = gave !== undefined && !taken.has(gave);
    let id = own ? gave : `s${at + 1}`;
    for (let n = 2; !own && (taken.has(id) || theirs.has(id)); n++) id = `s${at + 1}-${n}`;
    taken.add(id);
    if (own) given.add(id);
    const scene: Scene = { id, say };
    if (words(x.title)) scene.title = shorten(words(x.title), FILM_MAX.title);
    for (const k of ["simple", "more", "weighed"] as const) { const t = line(x[k]); if (t && t !== say) scene[k] = t; }
    for (const k of TEXTS) { const t = scene[k]; if (t && t.length > FILM_MAX.say) { scene[k] = shorten(t, FILM_MAX.say); fixed.add(`${where}: "${k}" was cut to ${FILM_MAX.say} characters`); } }
    const named = (Array.isArray(x.show) ? x.show : typeof x.show === "string" ? x.show.slice(0, 1000).split(",") : [x.show]).slice(0, 40).map((s) => line([isObj(s) ? s.id : s])).filter(Boolean);
    const show = [...new Set(named.flatMap((n) => (!board || ids.has(n) ? [n] : byTitle.get(n.toLowerCase()) ?? [])))].slice(0, FILM_MAX.show);
    if (board && named.length && !show.length) wrong.push(`${where} shows "${named[0].slice(0, 40)}", and no card has that id. The cards are: ${[...ids].join(", ")}.`);
    if (show.length) scene.show = show;
    if (x.source != null) {
      const s = isObj(x.source) ? x.source : { name: x.source }, link = url(s.url ?? s.link ?? s.href) ?? url(s.name);
      let name = words(s.name ?? s.title);
      if (link && (!name || name === link)) name = link.replace(/^https:\/\/(www\.)?/, "").split("/")[0];
      if (name) scene.source = { name: shorten(name, FILM_MAX.source), ...(link ? { url: link } : {}) };
    }
    if (typeof x.code === "string" && x.code.trim()) scene.code = x.code.replace(/^\s*```\w*\n?|\n?```\s*$/g, "").trimEnd();
    if (scene.code && (scene.code.length > FILM_MAX.code || scene.code.split("\n").length > CODE_LINES)) { scene.code = scene.code.split("\n").slice(0, CODE_LINES).join("\n").slice(0, FILM_MAX.code); fixed.add(`${where}: code was cut to ${CODE_LINES} lines and ${FILM_MAX.code} characters`); }
    const drawn = closeupIn(x);
    if (drawn != null) { const c = readCloseup(drawn, (what) => fixed.add(`${where}: ${what}`)); if (typeof c === "string") wrong.push(`${where}: ${c}`); else scene.closeup = c; }
    if (x.diagram != null) {
      const m = mermaid(x.diagram);
      if (!m) wrong.push(`${where}: diagram must be Mermaid text that starts with "flowchart LR" or "mindmap".`);
      else if (m.length > FILM_MAX.diagram) wrong.push(`${where}: the diagram is ${m.length} characters. Keep it to ${FILM_MAX.diagram}.`);
      else scene.diagram = m;
    }
    out.push(scene);
  });
  if (!list.length) wrong.push(`Send scenes as a list, like [{"show": "${[...ids][1] ?? "goal"}", "say": "One or two plain sentences."}].`);
  if (out.length > FILM_MAX.scenes) { fixed.add(`only the first ${FILM_MAX.scenes} scenes were kept`); out.length = FILM_MAX.scenes; }
  return { scenes: out, named: given, fixed: [...fixed], wrong };
}

/**
 * Scenes sent to a film that is there. One with an id it had, or with the title of one, takes that scene's place. One or two others are
 * added; more than that, with nothing that was there, is a new film. `left`: how many found no room.
 */
export function mergeScenes(before: readonly Scene[], sent: Pick<Read, "scenes" | "named">): { scenes: Scene[]; left: number } {
  const have = eachItsOwn(before);
  const place = (s: Scene): number => have.findIndex((x) => (sent.named.has(s.id) ? x.id === s.id : !!s.title && x.title?.toLowerCase() === s.title.toLowerCase()));
  if (!sent.scenes.some((s) => place(s) >= 0) && sent.scenes.length > 2) return { scenes: eachItsOwn(sent.scenes), left: 0 };
  const out = [...have];
  let left = 0;
  for (const s of sent.scenes) {
    const i = place(s);
    if (i >= 0) { out[i] = { ...s, id: have[i].id }; continue; }
    if (out.length >= FILM_MAX.scenes) { left++; continue; }
    let id = s.id;
    for (let n = out.length + 1; out.some((x) => x.id === id) || (sent.named.has(id) && !sent.named.has(s.id)); n++) id = `s${n}`;
    out.push({ ...s, id });
  }
  return { scenes: out, left };
}

const GOAL = "auto-goal", DECISION = "auto-decision", SIDE = "auto-side", OWN: readonly string[] = [GOAL, DECISION, SIDE];
/**
 * The id of the scene made from a card. It depends on the card's id alone, so that it is the same each time and the player finds its
 * place again. An id that is too long, or that is one of the kit's own, ends in a number worked out from all of it.
 */
function autoId(card: string): string {
  const id = `auto-${card}`;
  if (isId(id) && !OWN.includes(id)) return id;
  let sum = 2166136261;
  for (const c of card) sum = Math.imul(sum ^ (c.codePointAt(0) ?? 0), 16777619);
  return `auto-${[...card].slice(0, 27).join("").replace(/[^\p{L}\p{M}\p{N}_.-]/gu, "-")}-${(sum >>> 0).toString(36)}`;
}
/** No two scenes with one id: a board refuses a film that has them. The first keeps it, and a later one gets a number behind it. */
function eachItsOwn(film: readonly Scene[]): Scene[] {
  const all = new Set(film.map((s) => s.id)), seen = new Set<string>();
  return film.map((s) => {
    let id = s.id;
    for (let n = 2; seen.has(id) || (id !== s.id && all.has(id)); n++) id = `${[...s.id].slice(0, 36).join("")}-${n}`;
    seen.add(id);
    return id === s.id ? s : { ...s, id };
  });
}

const sentence = (t: string | undefined): string => { const s = words(t); return !s ? "" : /[.!?…。]$/.test(s) ? s : `${s}.`; };
/** What a card says of itself, as someone would say it. */
const cardSays = (c: CardBase & { state?: string }, isCheck: boolean): string => {
  const state = isCheck && c.state && Object.hasOwn(CHECK_WORDS, c.state) ? CHECK_WORDS[c.state as keyof typeof CHECK_WORDS] : "";
  const facts = Object.entries(c.facts ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ");
  return shorten([sentence(c.value ? `${c.title}: ${c.value}` : c.title), sentence(c.note), sentence(facts), state ? sentence(state) : ""].filter(Boolean).join(" "), FILM_MAX.say);
};
/** The parts in the order things move, as the links have it; parts that nothing leads to come first. */
function inOrder(b: Board): string[] {
  const ids = b.picture.parts.map((p) => p.id), links = (b.picture.links ?? []).filter((l) => l[2] !== "suggest"), left = new Set(ids), out: string[] = [];
  while (left.size) {
    const next = ids.find((id) => left.has(id) && !links.some(([from, to]) => to === id && from !== id && left.has(from))) ?? ids.find((id) => left.has(id));
    if (next === undefined) break;
    left.delete(next); out.push(next);
  }
  return out;
}

/** Options stand side by side when they are described with the same facts. Those are easier to weigh in one table than one by one. */
function sideBySide(b: Board): Scene | undefined {
  const names = (c: CardBase): string[] => Object.keys(c.facts ?? {}), like = b.picture.parts.find((p) => names(p).length > 1 && b.picture.parts.some((o) => o !== p && names(o).join() === names(p).join()));
  const parts = like ? b.picture.parts.filter((p) => names(p).join() === names(like).join()) : [];
  const closeup = like && readCloseup({ is: "table", columns: ["", ...names(like)], rows: parts.map((p) => [p.title, ...Object.values(p.facts ?? {})]) });
  return closeup && typeof closeup !== "string" ? { id: SIDE, title: "Side by side", show: parts.slice(0, FILM_MAX.show).map((p) => p.id), say: "The same facts for each, side by side.", closeup } : undefined;
}
/**
 * A film holds only so many scenes. The last ones are the checks, which say whether the work is right, so what gives way is the part
 * with the least to say, or that stands in a table, and a check only after those. The goal, the direction and what an agent wrote (`keep`) stay.
 */
function fitScenes(b: Board, scenes: readonly Scene[], keep: readonly Scene[] = []): Scene[] {
  const out = [...scenes], checks = new Set((b.checks?.items ?? []).map((c) => c.id)), told = new Set(out.find((s) => s.id === SIDE)?.show);
  const stays = new Set<Scene>([...keep, ...out.filter((s) => s.id === GOAL || s.id === DECISION)]), worth = (s: Scene): number => (stays.has(s) ? Number.POSITIVE_INFINITY : s.say.length + (checks.has(s.show?.[0] ?? "") || s.closeup ? 1000 : told.has(s.show?.[0] ?? "") ? -1000 : 0));
  while (out.length > FILM_MAX.scenes) { const all = out.map(worth); out.splice(all.lastIndexOf(Math.min(...all)), 1); }
  return fitFilm(out);
}
function fromCards(b: Board): Scene[] {
  const parts = new Map(b.picture.parts.map((p) => [p.id, p])), scenes: Scene[] = [{ id: GOAL, title: "The goal", say: sentence(b.goal) }];
  if (b.decision) scenes.push({ id: DECISION, title: "The direction", show: ["decision"], say: cardSays({ ...b.decision, id: "decision" }, false) });
  const from = (c: CardBase, isCheck = false): Scene => ({ id: autoId(c.id), title: shorten(c.title, FILM_MAX.title), show: [c.id], say: cardSays(c, isCheck), ...(c.source ? { source: { name: c.source } } : {}) });
  for (const id of inOrder(b)) { const p = parts.get(id); if (p) scenes.push(from(p)); }
  const side = sideBySide(b);
  if (side) scenes.push(side);
  for (const c of b.checks?.items ?? []) scenes.push(from(c, true));
  return scenes;
}

/** A film from the cards alone, for a board whose agent wrote none. */
export const filmOf = (b: Board): Scene[] => fitScenes(b, fromCards(b));

/**
 * The film to show: what the agent wrote, with the cards it has said nothing about filled in from the cards themselves, each at its
 * place in the order of the work. A scene the agent gave an automatic id stands in for the automatic
 * one. An agent that wrote five scenes or more chose what to leave out, so nothing is added to those.
 */
export function compose(b: Board, written: readonly Scene[]): Scene[] {
  if (!written.length) return filmOf(b);
  if (written.length >= 5) return fitFilm(written.slice(0, FILM_MAX.scenes));
  const theirs = new Set(written.map((s) => s.id)), auto = fromCards(b), covered = new Set(written.flatMap((s) => s.show ?? [])), rank = new Map(auto.map((s, i) => [s.show?.length === 1 ? s.show[0] : s.id, i]));
  const at = (s: Scene): number => (auto.includes(s) ? auto.indexOf(s) : s.show?.length ? Math.min(...s.show.map((id) => rank.get(id) ?? auto.length)) : -1);
  const out: Scene[] = [...written];
  const opens = written.some((s) => !s.show?.length || s.show.includes("goal"));
  for (const s of auto) {
    if (theirs.has(s.id) || (s.show?.length ? s.show.some((id) => covered.has(id)) : opens)) continue;
    const mine = at(s), i = out.findIndex((x) => at(x) > mine);
    if (i < 0) out.push(s); else out.splice(i, 0, s);
  }
  return fitScenes(b, out, written);
}

/** A film for a board that has steps and no picture yet: each step in turn, with what was found in it. */
export function filmOfSteps(goal: string, steps: readonly { id: string; text: string; status: string; detail?: readonly string[] }[]): Scene[] {
  const scenes = steps.filter((s) => s.status !== "skipped" && isShown(s.id)).map((s, i): Scene => ({ id: `step-${i + 1}`, title: shorten(words(s.text), FILM_MAX.title), show: [s.id], say: shorten([sentence(s.text), sentence(s.detail?.[0])].filter(Boolean).join(" "), FILM_MAX.say) }));
  return fitFilm([{ id: GOAL, title: "The goal", say: shorten(sentence(goal), FILM_MAX.say) }, ...scenes].filter((s) => s.say).slice(0, FILM_MAX.scenes));
}
/** A card's id, or a step's, which may hold a colon and be longer. */
const isShown = (v: unknown): v is string => typeof v === "string" && /^\S{1,64}$/u.test(v);
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** A film that a board takes: each id once, and no more than the room holds. What goes first is what only some ask for, from the end. */
export function fitFilm(film: readonly Scene[]): Scene[] {
  const out = eachItsOwn(film).map((s) => ({ ...s }));
  for (const drop of ["more", "weighed", "diagram", "simple", "closeup", "code"] as const) for (let i = out.length - 1; i >= 0 && bytes(out) > FILM_MAX.size; i--) delete out[i][drop];
  while (out.length > 1 && bytes(out) > FILM_MAX.size) out.pop();
  return out;
}

/** Is this a film a board can play? For what comes out of a shared room, where anyone may have written it. Null when it is. Never throws. */
export function validFilm(v: unknown): string | null {
  // Lists inside lists, thousands deep, are more than a page can even write out as text.
  try { return wrongIn(v); } catch { return "the film cannot be read"; }
}
function wrongIn(v: unknown): string | null {
  if (!Array.isArray(v) || v.length > FILM_MAX.scenes) return "the film is not a list of scenes";
  // Before anything in it is read: what is read is then never long.
  if (bytes(v) > FILM_MAX.size) return "the film is too long";
  const ids = new Set<unknown>(), text = (t: unknown, most: number): boolean => t === undefined || (typeof t === "string" && t.length <= most);
  for (const s of v) {
    if (!isObj(s) || !isId(s.id) || ids.has(s.id) || typeof s.say !== "string" || !s.say) return "a scene has no id or no words";
    ids.add(s.id);
    if (!TEXTS.every((k) => text(s[k], FILM_MAX.say)) || !text(s.title, FILM_MAX.title) || !text(s.code, FILM_MAX.code) || !text(s.diagram, FILM_MAX.diagram)) return `scene ${s.id} is too long`;
    if (s.show !== undefined && !(Array.isArray(s.show) && s.show.length <= FILM_MAX.show && s.show.every(isShown))) return `scene ${s.id} shows something that is no card`;
    if (s.source !== undefined && !(isObj(s.source) && typeof s.source.name === "string" && text(s.source.name, FILM_MAX.source) && (s.source.url === undefined || url(s.source.url) !== undefined))) return `scene ${s.id} has a source that is not one`;
    if (s.closeup !== undefined && typeof readCloseup(s.closeup) === "string") return `scene ${s.id} has a close-up that cannot be drawn`;
  }
  return null;
}

/** What an agent reads before it writes a film. Short, because a small model reads it too. */
export const filmGuide = (): string => `# Explaining the board

The person can watch the board like a short film, or read it as an article, while you work. You write the words. Mini moves the view, draws, and sets the pace.

Send a list of scenes. Only "say" is needed:
[{"show": "menu", "say": "Lunch is a buffet. A served meal is nicer, but it would use up the whole budget."}]

- say: one or two plain sentences, as you would tell a friend. Say why, not only what. At most ${FILM_MAX.say} characters.
- show: the id of the card it is about, or a few ids: any part, check or thought, or "goal" or "decision". Leave it out to show the whole board.
- title: two to five words.
- id: a short name you choose for the scene. Send the same id again later to change that scene.
- simple: the same in everyday words, for someone new to the subject.
- more: one level deeper, for someone who wants to know how it works underneath.
- weighed: what else you considered, and why you didn't choose it.
- source: where it comes from: {"name": "Lease draft, page 4"}, with "url" for a page. Only what you opened in this task.
- code: the real command, formula or error, up to 6 lines.
- closeup: a drawing. You send the words and numbers, all real and from the work, and Mini draws them. "pick" marks the one the scene is about. Pick by what the scene has to show:
${Object.entries(CLOSEUPS).map(([k, c]) => `  - ${k}: ${c.for}. ${c.example}`).join("\n")}
- diagram: Mermaid text, for a path that splits or a decision: "flowchart LR\\n a[Draft] --> b{Approved?}\\n b -->|yes| c[Send]".

Write 4 to 8 scenes, in the order that makes the work easy to follow: what was wrong or wanted, what you found, each choice and why, what is checked and what is still open. This holds for any work: code, a document, a plan, a study. Use closeup, code or diagram in the scenes where seeing helps, one in a scene. Not every scene needs one. Cards you say nothing about are explained from their own words.`;

/** For a tool's schema. Flat on purpose. */
export const sceneSchema = (): Obj => {
  const text = (description: string, maxLength?: number): Obj => ({ type: "string", description, ...(maxLength ? { maxLength } : {}) });
  return {
    type: "object",
    properties: {
      id: text("Leave out for a new scene. Send an id again to change that scene."), title: text("Two to five words."), say: text("One or two plain sentences: what this is, and why."),
      show: { type: "array", items: { type: "string" }, description: "Ids of the cards it is about." }, simple: text("The same in everyday words."), more: text("One level deeper."), weighed: text("What else you considered, and why not."),
      source: { type: "object", description: "Where it comes from: a page, a file, a person.", properties: { name: { type: "string" }, url: { type: "string" } } }, code: text("The real command, formula or error."),
      closeup: { type: "object", description: `Drawn by Mini from your words and numbers. The guide has the fields of each kind.`, properties: { is: { type: "string", enum: Object.keys(CLOSEUPS) } }, required: ["is"] },
      diagram: text("Mermaid text that starts with flowchart LR or mindmap."),
    },
    required: ["say"],
  };
};
