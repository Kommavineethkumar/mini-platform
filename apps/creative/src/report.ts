// A session as a report to keep or hand on: what is in it, worked out from the board as this person may read it. Pure: how it looks is
// reportPaper.ts, the table of its cards reportTable.ts, and the screen that makes it ReportDialog.tsx.
//
// It follows the recap's rules rather than having its own: the parts, their order and which card is in which come from recapOrder.ts, and
// the board handed in is the one the recap reads (veiled while the votes are hidden, without the cards that are face down, put aside or
// hidden from this person). Who voted is never in it. Who wrote a card is in it only when the person asks for it, and a card written
// while names were off stays without one; on such a board nobody is told apart by how much they wrote either.
import type { ActionView } from "./actionItems";
import type { Sealed } from "./agree";
import { readCardSource, sourceWords } from "./cardSource";
import { NO_DETAILS, type CardDetail, type Cover, type Details } from "./cardDetailRules";
import { decisionsOf, viewOf } from "./decide";
import { kindText, linkAddress, linkLine, sizeText, type PictureMedia } from "./media";
import { cardCount, cardOrigin, isLabel, KIND_LABEL, LABEL_TEXT, LIMITS, mostVotesFirst, oneLine, writerOf, type AnswersFor, type Board, type CardView, type Entry, type Item, type Kind, type Label } from "./model";
import { recapParts, type StillOpen } from "./recapOrder";
import { NO_SIZES, sizeText as sizeWords, totalOf, type CardSize, type Scale, type Sizes } from "./sizes";
import type { Theme } from "./stacks";
import type { Outcomes } from "./taskOutcome";
import { dayAt, isLate, NOBODY_YET, reach, spanWords, type Row as TimelineRow } from "./cardDays";
import { dayMonth, dayOf } from "./whoWhen";
import { creditsOf, durationText, podiumOf } from "./wrapUp";

export const MAKE_A_REPORT = "Make a report…";

// ------------------------------------------------------------------ what the person chooses

/** The parts of a report that can be left out, in the order they stand in it: the recap's own, what was agreed first. */
export const PARTS = ["numbers", "decisions", "actions", "timeline", "open", "top", "themes", "people", "parked", "cards"] as const;
export type ReportPart = (typeof PARTS)[number];

export const LOOKS = ["bright", "classic", "bold", "compact"] as const;
export type ReportLook = (typeof LOOKS)[number];
export const LOOK_NAME: Record<ReportLook, string> = { bright: "Bright", classic: "Classic", bold: "Bold", compact: "Compact" };

export const COLOURS = ["blue", "teal", "green", "orange", "plum", "grey"] as const;
export type ReportColour = (typeof COLOURS)[number];
export const COLOUR_NAME: Record<ReportColour, string> = { blue: "Blue", teal: "Teal", green: "Green", orange: "Orange", plum: "Plum", grey: "Grey" };

export interface ReportChoices { look: ReportLook; colour: ReportColour; /** Parts left out. */ off: ReportPart[]; pictures: boolean; /** Who wrote each card. */ writers: boolean }
export const FIRST_CHOICES: ReportChoices = { look: "bright", colour: "blue", off: [], pictures: true, writers: false };

const oneOf = <T extends string>(all: readonly T[], x: unknown): x is T => typeof x === "string" && (all as readonly string[]).includes(x);
/** The choices as this device kept them; whatever cannot be read is as it was at first. */
export function readChoices(kept: string | null): ReportChoices {
  try {
    const v = JSON.parse(kept ?? "null") as Partial<Record<keyof ReportChoices, unknown>> | null;
    if (typeof v !== "object" || v === null) return FIRST_CHOICES;
    return {
      look: oneOf(LOOKS, v.look) ? v.look : FIRST_CHOICES.look,
      colour: oneOf(COLOURS, v.colour) ? v.colour : FIRST_CHOICES.colour,
      off: Array.isArray(v.off) ? PARTS.filter((p) => (v.off as unknown[]).includes(p)) : [],
      pictures: v.pictures !== false,
      writers: v.writers === true,
    };
  } catch { return FIRST_CHOICES; }
}
/** The look a person last made a report with, for every session. */
export const CHOICES_KEY = "creative.reportLook";
/** Their own opening words, for one session (kept.ts keeps the newest sessions' alone). */
export const openingKey = (session: string): string => `creative.report.${session}`;
/** The longest opening: a page of it is a letter, not an opening. */
export const OPENING_MAX = 1500;

// ------------------------------------------------------------------ what a report is made from

export interface ReportSource {
  title: string; kind: Kind;
  /** The board as this person may read it: veiled while the votes are hidden. */
  board: Board; veiled: boolean;
  /** The room without what is face down or hidden for this person, for who took part and what was weighed. */
  entries: readonly Entry<Item>[];
  /** The day of the session, in words, and how long it ran. */
  day: string; ran?: number;
  host?: { id: string; name: string } | null;
  /** New cards go in without a name now (namesOff.ts). */
  namesOff: boolean;
  /** How many cards are face down for this person: they are left out, and the screen says so. */
  faceDown: number;
  open: StillOpen; answers: AnswersFor; tasks: Outcomes;
  /** Each card's notes, checklist and cover (cardDetails.ts). */
  details?: Details;
  /** The size each card was given (sizes.ts). */
  sizes?: Sizes;
  /** Labs, each empty when it is off: action items, what everyone agreed on, whether choices were weighed, themes, cards put aside. */
  actions: readonly ActionView[]; /** The cards on the timeline, once somebody put one there. */ timeline?: readonly TimelineRow[]; sealed: ReadonlyMap<string, Sealed>; weighed: boolean; themes: readonly Theme[];
  parked: readonly { id: string; card: CardView["card"]; lane: string }[];
  /** Asks to look that are still open, in one line (recapLooks.ts). */
  looking: string | null;
  /** "Next: Thu, Dec 31, 3:00 PM", or nothing. */
  next: string;
}

// ------------------------------------------------------------------ the report

/** A card's size: in words ("5 points"), and apart for a spreadsheet to add up. */
export interface ReportSize { text: string; scale: Scale; size: string }
export interface ReportCard {
  id: string; text: string; lane: string; label?: Label; votes: number; at: number;
  /** Who wrote it, "Anonymous" for one without a name. Shown only when the person asks for it. */
  by: string;
  /** "From Builder", "From 17 December". */
  origin?: string;
  answers: string[];
  link?: { url: string; words: string };
  picture?: PictureMedia;
  /** A file on the board: its name, kind and size. The file itself stays where it is. */
  file?: string;
  notes?: string;
  steps?: { text: string; done: boolean }[];
  cover?: Cover;
  size?: ReportSize;
}
export interface ReportAction { id: string; text: string; owner?: string; due?: string; /** Where its task stands on the Board, until it is done. */ state?: string; done: boolean; /** What is written under it on its card: notes, and its checklist. */ notes?: string; steps?: { text: string; done: boolean }[]; size?: string }
export interface ReportSpan { id: string; text: string; owner: string; days: string; /** Where its bar starts and how long it is, in the whole of the timeline, 0 to 1; none without a date. */ bar?: { at: number; long: number }; state: string; start?: string; end?: string }
export interface ReportPerson { name: string; initials: string; /** "3 cards · 5 votes" or what they did; left out where it would give a writer away. */ line: string }
export interface ReportTop { place: number; text: string; lane: string; votes: number; /** Its votes beside the first one's, 0 to 1. */ share: number }
export interface ReportWeighed { question: string; chosen?: string; why: string[]; against: string[] }
export interface ReportLane { id: string; title: string; cards: ReportCard[]; /** What its cards come to together, once they have sizes. */ size?: string }

export interface Report {
  title: string; kind: string; day: string; next: string; veiled: boolean;
  numbers: { value: string; words: string }[];
  people: ReportPerson[]; /** Cards without a name. */ unnamed: number;
  top: ReportTop[];
  /** What the session's main lane came to: "Decided" in a brainstorm, "To change" in a review. */
  decided: { title: string; cards: ReportCard[] } | null;
  agreed: { text: string; who: string }[];
  weighed: ReportWeighed[];
  actions: ReportAction[];
  timeline: { rows: ReportSpan[]; /** The first and the last day of it. */ from: string; to: string } | null;
  open: ReportCard[]; looking: string | null;
  themes: { name: string; words: string }[];
  parked: ReportCard[];
  lanes: ReportLane[];
}

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const n = (many: number, one: string, more: string): string => `${many} ${many === 1 ? one : more}`;
const and = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "");

const sizeIn = (s: CardSize): ReportSize => ({ text: sizeWords(s.scale, s.size), scale: s.scale, size: s.size });
function cardIn(c: { id: string; card: CardView["card"]; votes: number }, lane: string, answers: AnswersFor, d?: CardDetail, size?: CardSize): ReportCard {
  const { card } = c, origin = cardOrigin(card), source = card.source === undefined ? null : readCardSource(card.source);
  const page = source?.ref?.kind === "page" ? linkAddress(source.ref.url) : null, m = card.media;
  const linked = m?.k === "link" ? linkAddress(m.url) : null;
  // The words of a card that is only a link are its address already.
  const link = linked && !card.text.includes(linked.href) ? { url: linked.href, words: m?.k === "link" && m.title ? m.title : linkLine(linked) } : page && source ? { url: page.href, words: sourceWords(source) } : undefined;
  return {
    id: c.id, text: card.text.trim(), lane, votes: c.votes, at: card.at, by: writerOf(card), answers: [...answers(c.id)],
    ...(isLabel(card.label) ? { label: card.label } : {}), ...(origin ? { origin } : {}), ...(link ? { link } : {}),
    ...(m?.k === "picture" ? { picture: m } : {}), ...(m?.k === "file" ? { file: [m.name, kindText(m.type, m.name), sizeText(m.size)].join(" · ") } : {}),
    ...(d?.notes.trim() ? { notes: d.notes.trim() } : {}), ...(d?.steps.length ? { steps: d.steps.map((x) => ({ text: flat(x.text), done: x.done })) } : {}), ...(d?.cover ? { cover: d.cover } : {}), ...(size ? { size: sizeIn(size) } : {}),
  };
}

export function reportOf(s: ReportSource): Report {
  const { board, veiled, details = NO_DETAILS, sizes = NO_SIZES } = s, sized = totalOf(board.lanes.flatMap((l) => l.cards), sizes);
  const views = new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, { c, lane: l.lane.title }] as const)));
  const words = (id: string) => views.get(id)?.c.card.text;
  const parts = recapParts(s.kind, board, { open: s.open, told: new Set([...s.actions.map((a) => a.card), ...[...s.sealed.values()].map((x) => x.card)]) });
  const cardsOf = (id: string) => parts.find((p) => p.id === id)?.cards.map(({ lane, c }) => cardIn(c, lane.title, s.answers, details.get(c.id), sizes.get(c.id))) ?? [];
  const lead = parts.find((p) => p.stage === "agreed" && p.id !== "actions");

  const under = (id: string): Pick<ReportAction, "notes" | "steps" | "size"> => {
    const d = details.get(id), size = sizes.get(id);
    return { ...(size ? { size: sizeWords(size.scale, size.size) } : {}), ...(d?.notes.trim() ? { notes: d.notes.trim() } : {}), ...(d?.steps.length ? { steps: d.steps.map((x) => ({ text: flat(x.text), done: x.done })) } : {}) };
  };
  const actions: ReportAction[] = [
    ...s.actions.map((a): ReportAction => {
      const task = s.tasks.get(a.card), owner = a.owner?.name ?? task?.holder;
      return { id: a.card, text: flat(a.text), done: !!task?.done, ...(owner ? { owner } : {}), ...(a.due ? { due: dayMonth(a.due) } : {}), ...under(a.card), ...(task && !task.done && task.column ? { state: task.column } : {}) };
    }),
    ...(parts.find((p) => p.id === "actions")?.cards ?? []).map(({ c }): ReportAction => {
      const task = s.tasks.get(c.id);
      return { id: c.id, text: flat(c.card.text), done: !!task?.done, ...under(c.id), ...(task?.holder ? { owner: task.holder } : {}), ...(task && !task.done && task.column ? { state: task.column } : {}) };
    }),
  ];

  const placed = s.timeline ?? [], ends = placed.flatMap((r) => { const x = reach(r); return x ? [x.from, x.to] : []; }), lo = Math.min(...ends), all = Math.max(...ends) - lo + 1;
  const today = dayOf(Date.now());
  const timeline = ends.length === 0 ? null : {
    from: dayMonth(dayAt(lo)), to: dayMonth(dayAt(lo + all - 1)),
    rows: placed.map((r): ReportSpan => {
      const x = reach(r);
      return { id: r.card, text: flat(r.text), owner: r.who?.name ?? NOBODY_YET, days: spanWords(r), state: r.done ? "Done" : isLate(r, today) ? "Late" : r.column ?? "", ...(x ? { bar: { at: (x.from - lo) / all, long: (x.to - x.from + 1) / all } } : {}), ...(r.start ? { start: r.start } : {}), ...(r.end ? { end: r.end } : {}) };
    }),
  };

  const unnamed = board.lanes.reduce((all, l) => all + l.cards.filter((c) => c.card.anon && !c.card.by).length, 0);
  // With names off, who has no card to their name would say who wrote the ones without: only the names are told then.
  const quiet = s.namesOff || unnamed > 0;
  const people = creditsOf(s.entries, board, { veiled, host: s.host ?? null }).filter((p) => !p.app)
    .map((p): ReportPerson => ({ name: p.name, initials: p.initials, line: quiet ? "" : p.line || p.roles[0] || "" }));
  if (quiet) people.sort((a, b) => a.name.localeCompare(b.name));

  const podium = podiumOf(board, veiled), most = podium[0]?.votes ?? 0;
  const opens = cardsOf("open"), ran = s.ran !== undefined && s.ran >= 60_000 ? durationText(s.ran) : "";
  const weighed = !s.weighed ? [] : decisionsOf(s.entries).flatMap((e): ReportWeighed[] => {
    const v = viewOf(s.entries, e.id, "", words);
    if (!v) return [];
    const c = v.d.done ? v.choices.find((x) => x.card === v.d.done?.card) : undefined;
    const said = (list: readonly { text: string; big: boolean }[] = []) => [...list].sort((a, b) => Number(b.big) - Number(a.big)).slice(0, 3).map((r) => flat(r.text));
    return [{ question: flat(v.d.q), ...(c ? { chosen: flat(c.text) } : {}), why: said(c?.pros), against: said(c?.cons) }];
  });

  return {
    title: oneLine(s.title, LIMITS.title) || "Untitled session", kind: KIND_LABEL[s.kind], day: s.day.trim(), next: s.next, veiled,
    numbers: [
      ...(ran ? [{ value: ran, words: "long" }] : []),
      ...(people.length > 0 ? [{ value: String(people.length), words: people.length === 1 ? "person" : "people" }] : []),
      { value: String(board.cards), words: board.cards === 1 ? "card" : "cards" },
      ...(!veiled && board.votes > 0 ? [{ value: String(board.votes), words: board.votes === 1 ? "vote" : "votes" }] : []),
      ...(sized ? sized.text.split(" · ").map((x) => { const [value = "", words] = /^\S+ (point|day)s?$/.test(x) ? x.split(" ") : [x]; return { value, words: words ?? "in shirt sizes" }; }) : []),
      ...(actions.length > 0 ? [{ value: String(actions.length), words: actions.length === 1 ? "action" : "actions" }] : []),
    ],
    people, unnamed,
    top: podium.map((p) => ({ place: p.place, text: p.text, lane: p.lane, votes: p.votes, share: most > 0 ? p.votes / most : 0 })),
    decided: lead ? { title: lead.title, cards: cardsOf(lead.id) } : null,
    agreed: [...s.sealed.values()].sort((a, b) => a.at - b.at).flatMap((x) => { const text = words(x.card); return text ? [{ text: flat(text), who: x.with.length ? `Agreed by ${and(x.with.map((p) => p.name))}` : "" }] : []; }),
    weighed, actions, timeline, open: opens, looking: s.looking,
    themes: s.themes.map((t) => ({ name: t.name, words: [t.lane, cardCount(t.cards)].join(", ") })),
    parked: s.parked.map((p) => cardIn({ id: p.id, card: p.card, votes: 0 }, p.lane, () => [], details.get(p.id), sizes.get(p.id))),
    lanes: board.lanes.filter((l) => l.cards.length > 0).map((l) => ({ id: l.lane.id, title: l.lane.title, ...(sized && totalOf(l.cards, sizes) ? { size: totalOf(l.cards, sizes)?.text ?? "" } : {}), cards: mostVotesFirst(l.cards).map((c) => cardIn(c, l.lane.title, s.answers, details.get(c.id), sizes.get(c.id))) })),
  };
}

/** The parts that have something to say in this session, with their name on the list of parts and how much is in each. */
export function partsIn(r: Report): { part: ReportPart; name: string; count: number }[] {
  const decided = (r.decided?.cards.length ?? 0) + r.agreed.length + r.weighed.length;
  const all: Record<ReportPart, { name: string; count: number }> = {
    numbers: { name: "The numbers", count: r.numbers.length },
    people: { name: "People", count: r.people.length },
    top: { name: "Most votes", count: r.top.length },
    decisions: { name: r.decided?.title ?? "Decisions", count: decided },
    actions: { name: "Actions", count: r.actions.length },
    timeline: { name: "Timeline", count: r.timeline?.rows.length ?? 0 },
    open: { name: "Open questions", count: r.open.length + (r.looking ? 1 : 0) },
    themes: { name: "Themes", count: r.themes.length },
    parked: { name: "Parked for later", count: r.parked.length },
    cards: { name: "All cards by lane", count: r.lanes.reduce((x, l) => x + l.cards.length, 0) },
  };
  return PARTS.flatMap((part) => (all[part].count > 0 ? [{ part, ...all[part] }] : []));
}

const COUNTED: Record<number, string> = { 4: "Four", 5: "Five", 6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten", 11: "Eleven", 12: "Twelve" };
/** The opening a report starts with, until the person writes their own: what the session came to, in two or three plain sentences. */
export function suggestedOpening(r: Report): string {
  const cards = r.lanes.reduce((x, l) => x + l.cards.length, 0), ran = r.numbers.find((x) => x.words === "long")?.value;
  const who = r.people.length === 0 ? "We" : r.people.length <= 3 ? and(r.people.map((p) => p.name)) : `${COUNTED[r.people.length] ?? r.people.length} people`;
  const over = ran ? ` in ${ran}` : "";
  const first = `${who} put ${n(cards, "card", "cards")} on the board${over}.`;
  const lead = r.decided?.cards ?? [], one = lead.length === 1 ? lead[0] : undefined;
  const came: string[] = [];
  if (r.decided?.title === "Decided") came.push(one ? `we decided on “${oneLine(one.text, 80)}”` : `we decided ${n(lead.length, "thing", "things")}`);
  else if (r.decided) came.push(`${n(lead.length, "card is", "cards are")} under ${r.decided.title}`);
  if (r.agreed.length > 0) came.push(`we agreed together on ${n(r.agreed.length, "card", "cards")}`);
  if (r.actions.length > 0) came.push(`there ${r.actions.length === 1 ? "is 1 action" : `are ${r.actions.length} actions`} to follow up`);
  const second = came.length ? `${and(came).replace(/^./, (c) => c.toUpperCase())}.` : r.top[0] ? `“${oneLine(r.top[0].text, 80)}” got the most votes.` : "";
  const third = r.open.length > 0 ? `${r.open.length === 1 ? "1 question is" : `${r.open.length} questions are`} still open.` : "";
  return [first, second, third].filter(Boolean).join(" ");
}

export const labelText = (label: Label): string => LABEL_TEXT[label];
