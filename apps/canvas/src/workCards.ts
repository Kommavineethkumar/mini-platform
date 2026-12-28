// The Agent's work as live cards on a board (docs/design/agent-harnesses.md, "On a board"): a chat's work, a setup, or one part of
// either by itself (its targets, its question, what it found), so that a person builds the view they want out of parts. This file is
// pure: what a card says of the Agent's answer (sdk/types/agentWork.ts), which parts there are, how all of it is laid out the first time,
// and which words an arrow brings to a card. useWorkCards.tsx reads, answers and steers; things.ts has what is stored: an id and a title.
import { isGoing, standWords, type AgentOverview, type SetupRow, type WorkRow } from "@mini/types/agentWork";
import type { Tone } from "@mini/types/agentSetup";
import { sha256Hex } from "@mini/sdk/sha256";
import { between } from "./fractional";
import { isBox, isConnector, isShapeId, type BoxShape, type Doc, type DocOp, type ParentId, type Rect, type Shape, type ShapeId } from "./model";
import type { Palette } from "./render";
import type { InsideLine, InsideWords } from "./thingInside";
import { oneTitle, THING_CARD, thingShape, thingOf, type KnownThing, type SetupThing, type Thing, type ThingPlace, type WorkPart, type WorkThing } from "./things";

/** What a part is called: on its card, and in the menu that takes it out. */
export const PART_WORDS: Readonly<Record<WorkPart, string>> = {
  ask: "What it asks", targets: "Targets", watch: "What it watches", choices: "What it chose", found: "What it found", fill: "What you filled in", time: "Your time", result: "Result",
};
/** Two cards of the usual height with the space between them, so they stand in rows with the others. */
export const WORK_CARD = { w: THING_CARD.w, h: THING_CARD.h * 2 + THING_CARD.apart } as const;

const line = (text: string, more: Partial<InsideLine> = {}): InsideLine => ({ as: "text", text, ...more });
const head = (text: string): InsideLine => ({ as: "head", text, gap: true });
const items = (list: readonly string[]): InsideLine[] => list.map((text) => ({ as: "item", text }));

const targetLines = (w: WorkRow): InsideLine[] => w.targets.flatMap((t, i) => [line(t.text, { right: t.reads ?? t.word, tone: t.tone, ...(t.way !== undefined ? { way: t.way } : {}), ...(i ? { gap: true as const } : {}) }), ...(t.line ? [line(t.line, { quiet: true })] : [])]);
const signLines = (w: WorkRow): InsideLine[] => w.signs.map((s) => line(s.label, { right: s.value, tone: s.tone }));
const askLines = (w: WorkRow): InsideLine[] => (w.ask ? [line(w.ask.by ? `${w.ask.by} asks: ${w.ask.prompt}` : w.ask.prompt), ...items(w.ask.choices.map((c) => c.label))]
  : w.review ? [line(`It needs your OK: ${w.review.title}`)] : w.stands === "asks" ? [line("It waits for you in the chat.")] : []);
const PRIVATE = "What it found stays in its chat: it used something private.";

/** What one part says now. Empty: there is nothing in it yet. */
export function partLines(part: WorkPart, w: WorkRow): InsideLine[] {
  switch (part) {
    case "ask": return askLines(w);
    case "targets": return targetLines(w);
    case "watch": return signLines(w);
    case "choices": return w.ways.flatMap((c, i) => [...(c.about ? [line(c.about, { quiet: true, ...(i ? { gap: true as const } : {}) })] : []), line(c.text), ...(c.others.length ? [line(`Or: ${c.others.join(", ")}`, { quiet: true })] : [])]);
    case "found": return [...items(w.found), ...(w.guesses.length ? [head("Taken as so"), ...items(w.guesses)] : [])];
    case "fill": return w.fill.flatMap((f, i) => [line(f.label, { quiet: true, ...(i ? { gap: true as const } : {}) }), line(f.text)]);
    case "time": return w.time ? [line(w.time)] : [];
    case "result": return w.result ? [line(w.result.text), ...(w.result.of ? [line("Requirements met", { right: `${w.result.met} of ${w.result.of}`, tone: w.result.met === w.result.of ? "ok" : "warn" })] : []), ...(w.result.left.length ? [head("Left to do"), ...items(w.result.left)] : [])] : [];
  }
}
const EMPTY: Readonly<Record<WorkPart, string>> = {
  ask: "Nothing to answer now", targets: "No targets yet", watch: "Nothing to say yet", choices: "No choices yet", found: "Nothing found yet", fill: "Nothing filled in", time: "No time given yet", result: "Not finished yet",
};
/** The parts of this work that say something now, the most useful first. */
export const partsOf = (w: WorkRow): WorkPart[] => (["ask", "targets", "watch", "choices", "found", "result", "fill", "time"] as const).filter((p) => partLines(p, w).length > 0);

const words = (lines: InsideLine[]): InsideWords => ({ is: "words", lines });
/** Where on its way the work is: the part, which of how many, and a bar. */
const trackLines = (w: WorkRow): InsideLine[] => { const i = w.track.findIndex((t) => t.state !== "done" && t.state !== "next"); return i < 0 ? [] : [line(w.track[i]!.label, { right: `${i + 1} of ${w.track.length}`, way: (i + 1) / w.track.length })]; };
/** On the card a question is its first sentence: all of it stands where it is answered. */
const short = (p: string): string => { const at = p.search(/[?？؟]\s+\S/u); return at < 0 ? p : p.slice(0, at + 1); };
/** The whole of one work on its card: what waits, then how it goes, then what came of it. */
function bodyOf(w: WorkRow): InsideLine[] {
  const ask = w.ask ? [line(short(askLines(w)[0]!.text)), ...askLines(w).slice(1)] : askLines(w), rest = w.result ? partLines("result", w) : w.found.length ? [head("Found"), ...items(w.found.slice(-3))] : [];
  const signs = w.signs.filter((s) => s.tone === "warn" || s.tone === "bad").map((s) => line(s.label, { right: s.value, tone: s.tone }));
  const parts = [trackLines(w), ask, targetLines(w), rest, signs].filter((p) => p.length);
  return parts.flatMap((p, i) => (i && p[0] ? [{ ...p[0], gap: true as const }, ...p.slice(1)] : p));
}

const known = (title: string, said: string, body: InsideLine[], more: Partial<KnownThing>): KnownThing => {
  const inside = body.length ? { inside: words(body), more: true as const } : {};
  return { is: "known", title, line: said, mark: hash(JSON.stringify(body)), ...inside, ...more };
};
/** Short and only to tell two apart. */
const hash = (s: string): string => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return `${s.length}.${h.toString(36)}`; };

export function workNow(t: WorkThing, w: WorkRow): KnownThing {
  const stand = { state: standWords(w), ...(w.stands === "done" ? { done: true as const } : {}), ...(w.stands === "asks" ? { calls: true as const } : {}), work: w }, title = oneTitle(w.title);
  // Of the parts only the question says that it waits: the same words on each of them would say nothing.
  // A small card has one line and no body, so the time stands in the line.
  if (t.part === "time" && w.time) return known(PART_WORDS.time, `${w.time} · ${title}`, [], { work: w });
  if (t.part) { const body = partLines(t.part, w); return known(PART_WORDS[t.part], body.length ? title : `${EMPTY[t.part]} · ${title}`, body, t.part === "ask" ? stand : { work: w }); }
  // What waits is in the card's body. A small card has only this line, so there it says the question.
  const said = w.hidden ? PRIVATE : w.doing ?? w.line ?? w.result?.text ?? "";
  return known(title, [w.setup?.name, w.ask && !w.doing ? w.ask.prompt : said].filter(Boolean).join(" · "), bodyOf(w), { ...stand, brief: [w.setup?.name, w.hidden ? PRIVATE : w.doing].filter(Boolean).join(" · ") });
}
export function setupNow(t: SetupThing, s: SetupRow): KnownThing {
  if (t.part === "learned") return known("Learned", s.learned.length ? s.name : `Nothing yet · ${s.name}`, items(s.learned), { setup: s });
  const from = typeof s.from === "object" ? `From ${s.from.app}` : "", used = s.used ? `Used ${s.used} ${s.used === 1 ? "time" : "times"}` : from || "Not used yet";
  const body = [...(s.stages.length ? [head("The way it works"), ...items(s.stages)] : s.fill.length ? [head("Asks you for"), line(s.fill.join(", "))] : []), ...(s.learned.length ? [head("Learned"), ...items(s.learned)] : [])];
  return known(s.name, s.about, body, { when: used, setup: s });
}

export const warnFill = (pal: Pick<Palette, "fills" | "warn">): { fill: string; stroke: string } => pal.warn ?? pal.fills.progress;
export const toneFill = (pal: Pick<Palette, "fills" | "warn">, t: Tone | undefined): string | null => (t === "ok" ? pal.fills.ok.fill : t === "warn" ? warnFill(pal).fill : t === "bad" ? pal.fills.danger.fill : null);

// ---------------------------------------------------------------- what an arrow brings

/** One thing that an arrow brings to a card: its words, and a mark so that the same words are not sent twice. */
export interface Brought { from: ShapeId; words: string; /** The result of other work: material, and not the person's own words. */ of?: string; mark: string }
/**
 * What stands at the other end of the arrows that point at this card: the words of a note, a text or a frame, the result of other work, and
 * the name of anything else. An arrow with no head points from where it was drawn; one with a head at both ends brings both ways.
 */
export function broughtTo(doc: Doc, card: ShapeId, o: { wordsOf: (id: ShapeId) => string; work: (t: WorkThing) => WorkRow | undefined }): Brought[] {
  const from = new Set<ShapeId>();
  for (const s of doc.values()) {
    if (!isConnector(s) || !("shape" in s.from) || !("shape" in s.to)) continue;
    if (s.to.shape === card && (s.toHead === "arrow" || s.fromHead === "none")) from.add(s.from.shape);
    if (s.from.shape === card && s.fromHead === "arrow") from.add(s.to.shape);
  }
  from.delete(card);
  return [...from].flatMap((id): Brought[] => {
    const s = doc.get(id), t = thingOf(s, false);
    if (t?.kind === "setup") return [];
    if (t?.kind === "work") {
      const w = o.work(t), text = w?.result ? [w.result.text, ...(w.result.left.length ? [`Left to do: ${w.result.left.join("; ")}`] : [])].join("\n") : "";
      return text && w ? [{ from: id, words: text, of: w.title, mark: markOf(`${w.chat}\n${text}`) }] : [];
    }
    const said = t ? `${THING_NAMES[t.kind]} “${t.title}”` : isBox(s) ? o.wordsOf(id).trim().slice(0, BRING_MAX) : "";
    return said ? [{ from: id, words: said, mark: markOf(`${id}\n${said}`) }] : [];
  });
}
const BRING_MAX = 4000;
const markOf = (s: string): string => sha256Hex(s).slice(0, 16);
const THING_NAMES: Readonly<Record<Exclude<Thing["kind"], "work" | "setup">, string>> = { task: "The task", note: "The note", event: "The event", file: "The file", app: "The app", session: "The session", record: "The record", item: "The item" };
/** The person's own words from the board, as one message, or "" when only results were brought. */
export const saidOf = (b: readonly Brought[]): string => b.filter((x) => !x.of).map((x) => x.words).join("\n\n").slice(0, BRING_MAX * 2);
export const sendWords = (b: readonly Brought[]): string => { const n = b.length, results = b.every((x) => x.of); return `Send ${n} ${results ? (n === 1 ? "result" : "results") : n === 1 ? "note" : "notes"}`; };

// ---------------------------------------------------------------- all of it on a board

export const WORK_BOARD = "Agent work";
const ABOUT = "Press a card to answer or steer it. Draw an arrow from a note to a card to send it the note.";
const GAP = { card: THING_CARD.apart, pad: THING_CARD.apart, frame: 56 } as const, ACROSS = 4, WIDE = 2 * (ACROSS * (WORK_CARD.w + GAP.card) - GAP.card + 2 * GAP.pad) + GAP.frame;
const LOOK = { frame: { fill: "accent", stroke: "none" }, head: { fill: "none", stroke: "none" } } as const;
const across = (n: number): number => 2 * GAP.pad + n * (WORK_CARD.w + GAP.card) - GAP.card, down = (n: number): number => 2 * GAP.pad + n * (WORK_CARD.h + GAP.card) - GAP.card;
const spot = (i: number, columns: number): { x: number; y: number } => ({ x: GAP.pad + (i % columns) * (WORK_CARD.w + GAP.card), y: GAP.pad + Math.floor(i / columns) * (WORK_CARD.h + GAP.card) });

const place = (p: ThingPlace | undefined): { place?: ThingPlace } => (p ? { place: p } : {});
export const workThing = (w: Pick<WorkRow, "chat" | "title">, from?: ThingPlace, part?: WorkPart): WorkThing => ({ kind: "work", id: w.chat, title: oneTitle(w.title), ...(part ? { part } : {}), ...place(from) });
export const setupThing = (s: Pick<SetupRow, "id" | "name">, from?: ThingPlace): SetupThing => ({ kind: "setup", id: s.id, title: oneTitle(s.name), ...place(from) });
const large = (t: Thing, at: { x: number; y: number }, pos: string, parent: ParentId): BoxShape => ({ ...thingShape(t, at, pos), ...WORK_CARD, parent: { id: parent, pos } });

/** The frame a work stands in the first time: its setup's, or the one for work without. */
const OTHER = { id: "", name: "Without a setup" }, IDLE = { id: "idle", name: "Setups with no work yet" };
const homeOf = (w: WorkRow, o: AgentOverview): { id: string; name: string } => { const s = o.setups.find((x) => x.id === w.setup?.id); return s ? { id: `s:${s.id}`, name: s.name } : OTHER; };

export interface WorkMemo { v: 1; /** The chats it has or was offered, by a short hash. */ seen: string[]; frames: Record<string, ShapeId> }
export interface WorkLaid { doc: Map<ShapeId, Shape>; memo: WorkMemo }
const seenAs = (w: Pick<WorkRow, "chat">): string => markOf(w.chat);

/** A frame for each setup with work, its own card first; then the work without one, and the setups that have none yet. */
export function layWork(o: AgentOverview, nextId: () => ShapeId, from?: ThingPlace): WorkLaid {
  const doc = new Map<ShapeId, Shape>(), frames: WorkMemo["frames"] = {}, busy = o.setups.map((s) => ({ s, work: o.work.filter((w) => w.setup?.id === s.id) }));
  const groups: { id: string; name: string; cards: Thing[] }[] = [
    ...busy.filter((g) => g.work.length).map(({ s, work }) => ({ id: `s:${s.id}`, name: s.name, cards: [setupThing(s, from), ...work.map((w) => workThing(w, from))] })),
    { ...OTHER, cards: o.work.filter((w) => homeOf(w, o) === OTHER).map((w) => workThing(w, from)) }, { ...IDLE, cards: busy.filter((g) => !g.work.length).map((g) => setupThing(g.s, from)) },
  ].filter((g) => g.cards.length);
  // One place more than there are cards, so that the next one has somewhere to go.
  const sized = groups.map((g) => { const n = g.cards.length + (g.id === IDLE.id ? 0 : 1), columns = Math.min(ACROSS, n); return { ...g, columns, w: across(columns), h: down(Math.ceil(n / columns)) }; });
  const top = 72, rows: Rect[] = [];
  let x = 0, y = top + GAP.frame, tall = 0;
  for (const g of sized) {
    if (x && x + g.w > WIDE) { x = 0; y += tall + GAP.frame; tall = 0; }
    rows.push({ x, y, w: g.w, h: g.h });
    x += g.w + GAP.frame; tall = Math.max(tall, g.h);
  }
  let pos = between(null, null);
  // Two lines of text at the left, over the first frame: a banner as wide as the board would run off the screen.
  doc.set(nextId(), { kind: "text", parent: { id: "root", pos }, x: 0, y: 0, w: across(3), h: 40, rot: 0, ...LOOK.head, text: WORK_BOARD, textSize: "large" });
  pos = between(pos, null);
  doc.set(nextId(), { kind: "text", parent: { id: "root", pos }, x: 0, y: 44, w: across(3), h: 28, rot: 0, ...LOOK.head, text: ABOUT });
  for (const [i, g] of sized.entries()) {
    const id = nextId();
    pos = between(pos, null);
    doc.set(id, { kind: "frame", parent: { id: "root", pos }, ...(rows[i] as Rect), rot: 0, ...LOOK.frame, text: g.name });
    frames[g.id] = id;
    let at: string | null = null;
    for (const [n, t] of g.cards.entries()) { at = between(at, null); doc.set(nextId(), large(t, spot(n, g.columns), at, id)); }
  }
  return { doc, memo: { v: 1, seen: o.work.map(seenAs), frames } };
}

export function readWorkMemo(raw: unknown): WorkMemo | null {
  const m = raw as { v?: unknown; seen?: unknown; frames?: unknown } | null | undefined;
  if (!m || typeof m !== "object" || m.v !== 1 || !Array.isArray(m.seen)) return null;
  const frames = Object.fromEntries(Object.entries((m.frames as object | undefined) ?? {}).filter((e): e is [string, ShapeId] => isShapeId(e[1])).slice(0, 60));
  return { v: 1, seen: m.seen.filter((s): s is string => typeof s === "string" && /^[0-9a-f]{16}$/.test(s)).slice(-1000), frames };
}
export const rememberWork = (m: WorkMemo, work: readonly WorkRow[], frames: WorkMemo["frames"] = {}): WorkMemo => ({ v: 1, seen: [...new Set([...m.seen, ...work.map(seenAs)])].slice(-1000), frames: { ...m.frames, ...frames } });
/** Work that started since and was neither put on the board nor passed over. */
export function newWorkFor(o: AgentOverview, memo: WorkMemo, doc: Doc): WorkRow[] {
  const seen = new Set(memo.seen), here = new Set([...doc.values()].flatMap((s) => { const t = thingOf(s, false); return t?.kind === "work" ? [t.id] : []; }));
  return o.work.filter((w) => !here.has(w.chat) && !seen.has(seenAs(w)));
}

const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Puts new work in the free places of its setup's frame. What finds none there goes in a new frame under everything. Nothing else moves. */
export function addWork(doc: Doc, memo: WorkMemo, o: AgentOverview, work: readonly WorkRow[], nextId: () => ShapeId, from?: ThingPlace): { ops: DocOp[]; ids: ShapeId[]; frames: WorkMemo["frames"] } {
  const ops: DocOp[] = [], ids: ShapeId[] = [], frames: WorkMemo["frames"] = {}, homes = new Map<string, { name: string; work: WorkRow[] }>();
  for (const w of work) { const h = homeOf(w, o), g = homes.get(h.id); if (g) g.work.push(w); else homes.set(h.id, { name: h.name, work: [w] }); }
  const tops = [...doc.values()].flatMap((s) => (isBox(s) && s.parent.id === "root" ? [s] : [])), left = tops.length ? Math.min(...tops.map((s) => s.x)) : 0;
  let under = tops.length ? Math.max(...tops.map((s) => s.y + s.h)) + GAP.frame : 0, front = tops.map((s) => s.parent.pos).sort().at(-1) ?? null;
  const put = (w: WorkRow, frame: ShapeId, at: { x: number; y: number }, pos: string) => { const id = nextId(); ops.push({ op: "create", id, shape: large(workThing(w, from), at, pos, frame) }); ids.push(id); };
  for (const [key, g] of homes) {
    const id = memo.frames[key], f = id && doc.get(id);
    let rest = g.work;
    if (id && isBox(f) && f.kind === "frame" && !f.rot) {
      const kids = [...doc.values()].filter((s): s is BoxShape => isBox(s) && s.parent.id === id), columns = Math.max(0, Math.floor((f.w - 2 * GAP.pad + GAP.card) / (WORK_CARD.w + GAP.card)));
      let pos = kids.map((k) => k.parent.pos).sort().at(-1) ?? null;
      for (let i = 0; columns && rest.length && i < 400; i++) {
        const at = spot(i, columns);
        if (at.y + WORK_CARD.h > f.h) break;
        if (kids.some((k) => meets({ ...at, ...WORK_CARD }, k))) continue;
        pos = between(pos, null);
        put(rest[0] as WorkRow, id, at, pos);
        rest = rest.slice(1);
      }
    }
    if (!rest.length) continue;
    const frame = nextId(), n = rest.length + 1, columns = Math.min(ACROSS, n), size = { w: across(columns), h: down(Math.ceil(n / columns)) };
    front = between(front, null);
    ops.push({ op: "create", id: frame, shape: { kind: "frame", parent: { id: "root", pos: front }, x: left, y: under, ...size, rot: 0, ...LOOK.frame, text: id ? `More in ${g.name}` : g.name } });
    frames[key] = frame;
    under += size.h + GAP.frame;
    let pos: string | null = null;
    for (const [i, w] of rest.entries()) { pos = between(pos, null); put(w, frame, spot(i, columns), pos); }
  }
  return { ops, ids, frames };
}
export const newWords = (work: readonly WorkRow[]): { text: string; names: string } => ({ text: work.length === 1 ? "1 new task by the Agent" : `${work.length} new tasks by the Agent`, names: `${work.slice(0, 3).map((w) => w.title).join(", ")}${work.length > 3 ? ` and ${work.length - 3} more` : ""}` });
/** Whether any of these can change by itself soon, so the cards are read again within seconds and not after a minute. */
export const anyGoing = (states: Iterable<{ is: string; work?: WorkRow }>): boolean => { for (const s of states) if (s.is === "known" && s.work && isGoing(s.work)) return true; return false; };
