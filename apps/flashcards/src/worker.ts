// The actions: the one place that changes decks, for the view, the Agent, the launcher and the widget alike. The rules are in
// decks.ts and schedule.ts, storage in store.ts; here inputs are checked and answers put together.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { KeptList, KeptListInput } from "@mini/sdk/kept";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetChoice, WidgetData } from "@mini/types";
import {
  addCard, allCards, ANSWER_DAYS, at, begin, type Book, byName, type Card, type CardRow, CARD_ANSWERED, CARD_GONE, cardIn, changesAt, chunkOf, chunksFor, cleanCards, countAnswer, cutTo, type Deck, DECK_GONE, deckId, deckRow, type DeckRow, DECKS_MAX, FIRST_DECK,
  findCards, type How, HOWS, isNewName, learnMore, loadAhead, newADay, nameProblem, newDeck, nextText, nextUp, type Pair, pairKey, pairProblem, perDay, pickDeck, planAdd, readyCards, readyIn, Refusal,
  removeCard, replaceCard, returnCard, tidy, tidyName,
} from "./decks";
import { cutAgain, cutCards, inSteps, putCutBack, stepsFor } from "./cut";
import { capital, counted, dateText } from "./days";
import { type GapPair, hasGaps, ONE_GAP, readWritten } from "./gaps";
import { addPart, cardsIn, imports, PART_MAX, takeBackImport } from "./importRun";
import { findScreen } from "./glances";
import { keptList } from "./kept";
import { COMING_DAYS, dayAnswered, historyOf, record, type Report, report, together, wasForgotten } from "./progress";
import { cardsFromNote, deckNameFrom, type NoteCards } from "./noteCards";
import { type Answer, answered, ANSWERS, cleanPlan, comesBack, type Plan, samePlan } from "./schedule";
import type { Item } from "./session";
import { askedSource, saidAs, sourceKey, type SourceRef } from "./source";
import type { Waiting } from "./suggest";
import { dismiss, keep, type KeptAnswer, look, type Look, type SourceState, sourcesOf, suggest, type Suggested, takeBack, waiting } from "./suggestRun";
import { cardsOf, deleteDeck, editBooks, loadDecks, pastHistories, readBook, restoreDeck } from "./store";
import { bringTogether, freeName, indexProblem, INDEX_ROOM, isDay, link, type Listed, looked, newsOf, type Outgoing, touched } from "./team";
import { roomHere } from "@mini/sdk/teamCopy";
import { weekAhead } from "./widgetWeek";

const APP = "dev.mini.flashcards";
const ADD_MAX = PART_MAX;
const FIND_MAX = 100;
const IDS_MAX = 2 * ADD_MAX;

interface DeckName { id: string; name: string }
export interface Undo { action: string; input: Record<string, unknown>; title: string }
/** What of a card an undo puts back, only while the card still reads as it was left. */
type Sides = Partial<Pick<Card, "front" | "back">> & { paused?: boolean };
export interface FoundCard { id: string; deck: string; deckName: string; front: string; back: string; paused: boolean; comesBack: string; source?: SourceRef }

export type Actions = {
  "flashcards.decks.list.v1": { input: Record<string, never>; output: { decks: DeckRow[]; /** The deck used last. */ latest: string | null; ready: number; next: string | null; changesAt: number } };
  "flashcards.due.v1": { input: { deck?: string }; output: { ready: number; decks: (DeckName & { ready: number })[]; next: string | null; text: string } };
  "flashcards.answered.v1": { input: Record<string, never>; output: { days: { date: string; answers: number; decks: (DeckName & { answers: number })[] }[] } };
  "flashcards.progress.get.v1": { input: { deck?: string }; output: Report & { deck?: DeckName } };
  "flashcards.cards.search.v1": { input: { query?: string; deck?: string; limit?: number; source?: Partial<SourceRef> }; output: { cards: FoundCard[]; total: number } };
  "flashcards.cards.read.v1": { input: { text: string; title?: string }; output: NoteCards & { deck: string } };
  "flashcards.cards.add.v1": { input: { deck?: string; cards?: (Pick<Pair, "front"> & Partial<Pair>)[]; front?: string; back?: string; bothWays?: boolean; source?: Partial<SourceRef> }; output: { deck: DeckName & { created: boolean }; added: number; skipped: Pair[]; undo?: Undo } };
  "flashcards.cards.suggest.v1": { input: { source: Partial<SourceRef>; deck?: string; cards: (Pair & { quote: string; page?: number; replaces?: { deck: string; card: string } })[] }; output: Suggested };
  "flashcards.suggested.list.v1": { input: Record<string, never>; output: { waiting: Waiting[] } };
  "flashcards.suggested.get.v1": { input: { id: string }; output: Look };
  "flashcards.suggested.keep.v1": { input: { id: string; deck?: string; items: { n: number; front?: string; back?: string }[] }; output: KeptAnswer };
  "flashcards.suggested.dismiss.v1": { input: { id: string }; output: { id: string } };
  "flashcards.suggested.undo.v1": { input: { id: string }; output: { id: string; stayed: number } };
  "flashcards.sources.check.v1": { input: { deck: string }; output: { sources: SourceState[] } };
  "flashcards.review.days.v1": { input: { deck?: string; days?: number }; output: { days: { date: string; cards: number; minutes: number }[] } };
  "flashcards.cards.update.v1": { input: { deck: string; card: string; front?: string; back?: string; paused?: boolean; expected?: Sides }; output: { card: Card; undo: Undo | null } };
  "flashcards.cards.move.v1": { input: { deck: string; cards: string[]; to: string; create?: boolean; emptyDeckToo?: boolean }; output: { deck: DeckName & { created?: boolean }; cards: string[]; /** Why only some of them moved. */ stopped?: string; undo: Undo } };
  "flashcards.cards.delete.v1": { input: { deck: string; cards: string[]; emptyDeckToo?: boolean }; output: { removed: Card[]; deckRemoved: boolean; /** Why only some of them went. */ stopped?: string; undo?: Undo } };
  "flashcards.cards.restore.v1": { input: { deck: string; cards?: Card[]; kept?: string; again?: boolean }; output: { restored: number; removed?: number; undo?: Undo } };
  "flashcards.deck.get.v1": { input: { deck: string }; output: { deck: DeckRow; cards: CardRow[] } };
  "flashcards.deck.rename.v1": { input: { deck: string; name: string; expected?: string }; output: { deck: DeckName; before: string; undo: Undo | null } };
  "flashcards.deck.day.v1": { input: { deck: string; day: string; expected?: string }; output: { deck: DeckName; day: string; perDay: number; undo: Undo | null } };
  "flashcards.deck.how.v1": { input: { deck: string; how: How; expected?: How }; output: { deck: DeckName; how: How; undo: Undo | null } };
  "flashcards.deck.delete.v1": { input: { deck: string }; output: { deck: DeckName; cards: number; undo: Undo } };
  "flashcards.deck.restore.v1": { input: { deck: string; again?: string }; output: { deck: DeckName; undo: Undo } };
  "flashcards.review.list.v1": { input: { deck?: string }; output: { cards: Item[] } };
  "flashcards.review.answer.v1": { input: { deck: string; card: string; answer: Answer; reps: number }; output: { card: Card } };
  "flashcards.review.undo.v1": { input: { deck: string; card: string; before: Plan; after: Plan }; output: { card: Card } };
  "flashcards.review.more.v1": { input: { deck: string }; output: { deck: DeckRow } };
  "flashcards.import.v1": { input: { import?: string; name?: string; deck: string; cards: (Pair & { paused?: boolean; plan?: Plan })[] }; output: { import?: string; deck: DeckName & { created: boolean }; added: number; alreadyHere: number; undo?: Undo } };
  "flashcards.import.last.v1": { input: Record<string, never>; output: { last: { id: string; name: string; at: number; cards: number } | null } };
  "flashcards.import.undo.v1": { input: { import: string }; output: { removed: number; message: string } };
  "flashcards.kept.list.v1": { input: KeptListInput; output: KeptList };
  "flashcards.team.link.v1": { input: { deck?: string; name: string; place: string; where: string; id: string; again?: boolean }; output: { deck: DeckName } };
  "flashcards.team.unlink.v1": { input: { deck: string }; output: { deck: DeckName } };
  "flashcards.team.sync.v1": { input: { deck: string; id: string; cards: ({ id: string; mine?: boolean; sent?: boolean } & Pair)[]; all?: { ids: string[]; name: string }; write: boolean }; output: Outgoing };
  "flashcards.team.looked.v1": { input: { deck: string; cards: string[] }; output: { deck: DeckName } };
  "flashcards.team.pace.v1": { input: { deck: string; by?: number }; output: { deck: DeckName } };
  "flashcards.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number; unattended?: boolean }; output: { items: LinkedItem[] } };
  "flashcards.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "flashcards.widget.due.v1": { input: { deck?: string }; output: WidgetData };
  "flashcards.widget.decks.v1": { input: { deck?: string }; output: { choices: WidgetChoice[]; none?: string } };
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const now = () => at(Date.now());
const named = (d: DeckName): DeckName => ({ id: d.id, name: d.name });

/** How well a person knows a card is theirs to say: only the person, in this app's own view or in Mini, never an agent or another app. */
const byThePerson = (ctx: WorkerCtx): boolean => !ctx.task && (ctx.actor.kind === "user" || (ctx.actor.kind === "app" && ctx.actor.appId === APP));
function onlyThePerson(ctx: WorkerCtx): void {
  if (!byThePerson(ctx)) throw new Refusal("Only the person learning the cards can do this, in Flashcards.", "forbidden");
}

/** The decks an input names, or all of them. */
async function decksOf(ctx: WorkerCtx, wanted: unknown): Promise<Deck[]> {
  const decks = await loadDecks(ctx);
  return text(wanted) ? [pickDeck(decks, text(wanted))] : decks;
}
async function deckOf(ctx: WorkerCtx, wanted: unknown): Promise<Deck> {
  if (!text(wanted)) throw new Refusal("Say which deck, by its name or its id.");
  return pickDeck(await loadDecks(ctx), text(wanted));
}
function idsOf(v: unknown): string[] {
  const ids = [...new Set(Array.isArray(v) ? v.map(text).filter(Boolean) : [])];
  if (!ids.length || ids.length > IDS_MAX) throw new Refusal(`Name 1 to ${IDS_MAX} cards by their ids.`);
  return ids;
}
const chunksOf = (ids: readonly string[]) => (d: Deck) => { const wanted = new Set(ids.map(chunkOf)); return d.chunks.map(([n]) => n).filter((n) => wanted.has(n)); };
/** Tags for cards of a shared deck that no others have. They sort as they were made, so everyone gets the cards in that order. */
const newTags = () => {
  const start = Date.now().toString(36).padStart(9, "0");
  let n = 0;
  return () => `${start}${(n++).toString(36).padStart(3, "0")}${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("")}`;
};
const oneBook = ([book]: Book[]): Book => { if (!book) throw new Refusal(DECK_GONE, "not_found"); return book; };

/** The cards of an input. A front with gaps, "The capital of {{c1::France}} is Paris", is one card for each gap. */
function pairsOf(input: { cards?: unknown; front?: unknown; back?: unknown }): GapPair[] {
  const list: unknown[] = Array.isArray(input.cards) ? input.cards : [{ front: input.front, back: input.back }];
  if (!list.length || list.length > ADD_MAX) throw new Refusal(`Add 1 to ${ADD_MAX} cards at a time.`);
  const all = list.flatMap((c, i) => {
    const { front, back } = (c ?? {}) as { front?: unknown; back?: unknown }, { cards, problem } = readWritten({ front: tidy(front), back: tidy(back) });
    if (problem) throw new Refusal(list.length > 1 ? `Card ${i + 1}: ${problem}` : problem);
    return cards;
  });
  if (all.length > ADD_MAX) throw new Refusal(`These sentences make ${all.length} cards, one for each gap. Add up to ${ADD_MAX} cards at a time.`);
  return all;
}

/** Never a shared one: a card goes to others only when its deck was named or chosen. */
const lastUsed = (decks: readonly Deck[]): Deck | undefined => decks.filter((d) => !d.team).sort((a, b) => b.changedAt - a.changedAt)[0];

/** Where new cards go: the deck that was named, made when there is none of that name, else the one changed last. */
async function deckToFill(ctx: WorkerCtx, wanted: string): Promise<{ deck: Deck; create: boolean }> {
  const decks = await loadDecks(ctx);
  const latest = lastUsed(decks);
  if (!wanted && latest) return { deck: latest, create: false };
  try { return { deck: pickDeck(decks, wanted || FIRST_DECK), create: false }; } catch (e) {
    if (!isNewName(e, wanted)) throw e;
  }
  const name = tidyName(wanted) || FIRST_DECK;
  const problem = nameProblem(name);
  if (problem) throw new Refusal(problem);
  if (decks.length >= DECKS_MAX) throw new Refusal(`There is room for ${DECKS_MAX} decks. Delete one you no longer use first.`, "conflict");
  return { deck: newDeck(deckId(Date.now()), name, Date.now()), create: true };
}

export default defineWorker<Actions>({
  async "flashcards.decks.list.v1"(_input, ctx) {
    const t = now(), limit = perDay(ctx.settings);
    const decks = (await loadDecks(ctx)).sort(byName);
    const rows = decks.map((d) => deckRow(d, t, limit));
    return { decks: rows, latest: lastUsed(decks)?.id ?? null, ready: rows.reduce((n, d) => n + d.ready, 0), next: nextText(nextUp(decks, t, limit)), changesAt: changesAt(decks, t) };
  },

  async "flashcards.due.v1"(input, ctx) {
    const t = now(), limit = perDay(ctx.settings);
    const decks = await decksOf(ctx, input.deck);
    const rows = decks.map((d) => ({ ...named(d), ready: readyIn(d, t, limit) })).sort((a, b) => b.ready - a.ready || byName(a, b));
    const ready = rows.reduce((n, d) => n + d.ready, 0);
    const next = nextText(nextUp(decks, t, limit));
    const first = !decks.length ? "There are no decks yet." : ready ? `${counted(ready, "card")} ready to review: ${rows.filter((d) => d.ready).map((d) => `${d.name} ${d.ready}`).join(", ")}.` : "Nothing to review now.";
    return { ready, decks: rows, next, text: next ? `${first} Next: ${next}.` : first };
  },

  async "flashcards.answered.v1"(_input, ctx) {
    const { day: today } = now(), all = (await loadDecks(ctx)).sort(byName);
    return {
      days: Array.from({ length: ANSWER_DAYS }, (_, i) => today - i).map((day) => {
        const decks = all.flatMap((d) => { const answers = d.answers?.[day] ?? 0; return answers ? [{ ...named(d), answers }] : []; });
        return { date: dateText(day), answers: decks.reduce((n, d) => n + d.answers, 0), decks };
      }),
    };
  },

  /** Of all decks, the deleted ones count too: the days the person studied stay theirs. Their cards do not. */
  async "flashcards.progress.get.v1"(input, ctx) {
    const t = now(), limit = perDay(ctx.settings), decks = await decksOf(ctx, input?.deck), one = text(input?.deck) ? decks[0] : undefined;
    const [cards, past] = await Promise.all([cardsOf(ctx, decks), one ? [] : pastHistories(ctx, t.day)]);
    const history = together([...decks.map((d) => historyOf(d, t.day)), ...past]);
    return { ...(one ? { deck: named(one) } : {}), ...report({ cards, history, ahead: loadAhead(decks, t, limit, COMING_DAYS), ready: decks.reduce((n, d) => n + readyIn(d, t, limit), 0), now: t }) };
  },

  async "flashcards.cards.search.v1"(input, ctx) {
    const t = now();
    const limit = Math.min(FIND_MAX, Math.max(1, Math.round(Number(input.limit)) || 20));
    const cards: FoundCard[] = [], source = input.source === undefined ? null : askedSource(input.source), key = source && sourceKey(source);
    if (input.source !== undefined && !key) throw new Refusal("Name the source as a note by its id, a web page by its url, or a PDF by its path.");
    let total = 0;
    for (const d of (await decksOf(ctx, input.deck)).sort(byName)) {
      const all = allCards(await readBook(ctx, d.id)), found = findCards(key ? all.filter((c) => c.source && sourceKey(c.source) === key) : all, text(input.query));
      total += found.length;
      for (const c of found.slice(0, limit - cards.length)) cards.push({ id: c.id, deck: d.id, deckName: d.name, front: c.front, back: c.back, paused: !!c.paused, comesBack: comesBack(c.plan, t), ...(c.source ? { source: c.source } : {}) });
    }
    return { cards, total };
  },

  /** The cards a note holds, and a deck name for them: never that of a deck shared with others, who would get the cards too. */
  async "flashcards.cards.read.v1"(input, ctx) {
    const title = text(input?.title), name = deckNameFrom(title) || FIRST_DECK;
    const shared = (await loadDecks(ctx)).filter((d) => d.team).map((d) => d.name);
    return { deck: freeName(name, "mine", shared), ...cardsFromNote(String(input?.text ?? ""), title, ADD_MAX) };
  },

  async "flashcards.cards.add.v1"(input, ctx) {
    // An agent says where cards are from with cards.suggest, which looks the words up there first.
    const pairs = pairsOf(input), source = byThePerson(ctx) ? askedSource(input.source) : null;
    const { deck, create } = await deckToFill(ctx, text(input.deck));
    const done = await editBooks(ctx, [{ id: deck.id, ...(create ? { create: deck } : {}) }], (books) => {
      const book = oneBook(books);
      const plan = planAdd(new Set(allCards(book).map(pairKey)), pairs, input.bothWays === true);
      return { ids: plan.add.map(({ front, back }) => addCard(book, { front, back, ...(source ? { source, made: saidAs({ front, back }) } : {}) }).id), skipped: plan.skipped.map(({ front, back }) => ({ front, back })) };
    });
    const undo: Undo = { action: "flashcards.cards.delete.v1", input: { deck: deck.id, cards: done.ids, ...(create ? { emptyDeckToo: true } : {}) }, title: `Take ${counted(done.ids.length, "card")} back out of ${deck.name}` };
    return { deck: { ...named(deck), created: create }, added: done.ids.length, skipped: done.skipped, ...(done.ids.length ? { undo } : {}) };
  },

  async "flashcards.cards.suggest.v1"(input, ctx) { return suggest(ctx, input ?? {}); },
  async "flashcards.suggested.list.v1"(_input, ctx) { return { waiting: await waiting(ctx) }; },
  async "flashcards.suggested.get.v1"(input, ctx) { return look(ctx, input?.id); },
  /** What becomes a card is the person's to say. */
  async "flashcards.suggested.keep.v1"(input, ctx) { onlyThePerson(ctx); return keep(ctx, input ?? {}); },
  async "flashcards.suggested.dismiss.v1"(input, ctx) { return dismiss(ctx, input?.id); },
  async "flashcards.suggested.undo.v1"(input, ctx) { onlyThePerson(ctx); return takeBack(ctx, input?.id); },
  async "flashcards.sources.check.v1"(input, ctx) { return { sources: await sourcesOf(ctx, (await deckOf(ctx, input?.deck)).id) }; },

  async "flashcards.review.days.v1"(input, ctx) {
    const n = Math.min(14, Math.max(1, Math.round(Number(input?.days)) || 7));
    return { days: loadAhead(await decksOf(ctx, input?.deck), now(), perDay(ctx.settings), n).map(({ day, ...d }) => ({ date: dateText(day), ...d })) };
  },

  async "flashcards.cards.update.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck);
    const cardId = text(input.card);
    return editBooks(ctx, [{ id, chunks: chunksOf([cardId]) }], (books) => {
      const book = oneBook(books), had = cardIn(book, cardId), { paused = false, ...was } = had;
      const left = input.expected;
      if (left && ((left.front ?? had.front) !== had.front || (left.back ?? had.back) !== had.back || (left.paused ?? paused) !== paused)) throw new Refusal("This card was changed since, so it was left as it is.", "conflict");
      const next = { ...was, front: input.front === undefined ? was.front : tidy(input.front), back: input.back === undefined ? was.back : tidy(input.back) }, pause = input.paused ?? paused;
      // A front that is written with a gap becomes the card of that gap. An undo puts back what was there, as it was.
      const written = !left && input.front !== undefined && hasGaps(next.front) ? readWritten(next) : null, [gapCard, second] = written?.cards ?? [];
      const problem = written ? written.problem : pairProblem(next);
      if (problem) throw new Refusal(problem);
      if (second) throw new Refusal(`front: ${ONE_GAP} Add a card for each other gap with Add flashcards.`);
      if (gapCard) { next.front = gapCard.front; next.back = gapCard.back; }
      const card = replaceCard(book, { ...next, ...(pause ? { paused: true } : {}) }), before: Sides = {}, now: Sides = {};
      if (card.front !== had.front) { before.front = had.front; now.front = card.front; }
      if (card.back !== had.back) { before.back = had.back; now.back = card.back; }
      if (pause !== paused) { before.paused = paused; now.paused = pause; }
      const words = "front" in before || "back" in before;
      const undo: Undo | null = !Object.keys(before).length ? null
        : { action: "flashcards.cards.update.v1", input: { deck: id, card: cardId, ...before, expected: now }, title: words ? "Change the card back" : pause ? "Show the card again" : "Pause the card again" };
      return { card, undo };
    });
  },

  async "flashcards.cards.move.v1"(input, ctx) {
    const from = await deckOf(ctx, input.deck);
    if (input.create === true && !text(input.to)) throw new Refusal("Give the new deck a name.");
    const { deck: to, create } = input.create === true ? await deckToFill(ctx, text(input.to)) : { deck: await deckOf(ctx, input.to), create: false };
    if (from.id === to.id) throw new Refusal("The card is already in that deck.");
    const ids = idsOf(input.cards), there = new Map<string, string>();
    let empty = false;
    const stopped = await inSteps(await stepsFor(ctx, from.id, ids), async (some, n) => {
      const cards = await editBooks(ctx, [{ id: from.id, chunks: chunksOf(some) }, { id: to.id, ...(create && !n ? { create: to } : { chunks: (d: Deck) => chunksFor(d, some.length) }) }], ([a, b]) => {
        const source = oneBook(a ? [a] : []), target = oneBook(b ? [b] : []), moved = some.map((id) => addCard(target, removeCard(source, id)).id);
        empty = source.deck.total === 0;
        return moved;
      });
      cards.forEach((id, i) => { there.set(some[i] ?? "", id); });
    });
    const cards = ids.flatMap((id) => there.get(id) ?? []);
    if (input.emptyDeckToo === true && empty) await deleteDeck(ctx, from.id, true);
    return { deck: { ...named(to), ...(create ? { created: true } : {}) }, cards, ...(stopped ? { stopped } : {}), undo: { action: "flashcards.cards.move.v1", input: { deck: to.id, cards, to: from.id, ...(create ? { emptyDeckToo: true } : {}) }, title: `Move ${counted(cards.length, "card")} back to ${from.name}` } };
  },

  async "flashcards.cards.delete.v1"(input, ctx) {
    const { id, name } = await deckOf(ctx, input.deck);
    const { removed, deckToo, back, stopped } = await cutCards(ctx, id, idsOf(input.cards), input.emptyDeckToo === true);
    const undo: Undo = { action: "flashcards.cards.restore.v1", input: { deck: id, kept: back }, title: `Put ${counted(removed.length, "card")} back in ${name}` };
    return { removed, deckRemoved: deckToo, undo, ...(stopped ? { stopped } : {}) };
  },

  async "flashcards.cards.restore.v1"(input, ctx) {
    // By the id a delete answered with, whoever may delete may put back. Cards that come with the ask are taken from the person only.
    // `again` takes that putting back back: it deletes the same cards, while they are as they came back.
    if (input.kept !== undefined) {
      const action = "flashcards.cards.restore.v1", kept = input.kept;
      if (input.again === true) {
        const { deck, name, removed } = await cutAgain(ctx, kept);
        return { restored: 0, removed, undo: { action, input: { deck, kept }, title: `Put ${counted(removed, "card")} back in ${name}` } };
      }
      const { deck, restored, all } = await putCutBack(ctx, kept);
      return { restored, undo: { action, input: { deck, kept, again: true }, title: `Delete ${counted(all, "card")} again` } };
    }
    if (input.again !== undefined) throw new Refusal("There is nothing to delete again.");
    onlyThePerson(ctx);
    const { id } = await deckOf(ctx, input.deck);
    const cards = cleanCards({ cards: input.cards });
    if (!cards.length || cards.length > IDS_MAX) throw new Refusal("There is no card to bring back.");
    return editBooks(ctx, [{ id }], (books) => ({ restored: cards.map((c) => returnCard(oneBook(books), c)).length }));
  },

  async "flashcards.deck.get.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck);
    const book = await readBook(ctx, id);
    return { deck: deckRow(book.deck, now(), perDay(ctx.settings)), cards: allCards(book).map((c) => { const news = newsOf(book.deck.team, c.shared?.id); return news ? { ...c, news } : c; }) };
  },

  async "flashcards.deck.rename.v1"(input, ctx) {
    const decks = await loadDecks(ctx);
    const deck = pickDeck(decks, text(input.deck));
    const name = tidyName(input.name);
    const problem = nameProblem(name);
    if (problem) throw new Refusal(problem);
    if (input.expected !== undefined && input.expected !== deck.name) throw new Refusal("This deck was renamed since, so its name was left as it is.", "conflict");
    if (decks.some((d) => d.id !== deck.id && byName(d, { name }) === 0)) throw new Refusal(`You already have a deck called “${name}”.`, "conflict");
    return editBooks(ctx, [{ id: deck.id, chunks: () => [] }], (books) => {
      const book = oneBook(books), before = book.deck.name;
      if (before !== name) touched(book.deck);
      book.deck.name = name;
      return { deck: { id: deck.id, name }, before, undo: before === name ? null : { action: "flashcards.deck.rename.v1", input: { deck: deck.id, name: before, expected: name }, title: `Call it ${before} again` } };
    });
  },

  /** The day by which every card of a deck of the person's own is to be begun, or none. A shared deck has a day for everyone, set in Flashcards. */
  async "flashcards.deck.day.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck), t = now(), limit = perDay(ctx.settings), asked = text(input.day), ms = Date.parse(`${asked}T00:00:00Z`), by = ms / 86_400_000;
    if (asked && (!Number.isInteger(by) || dateText(by) !== asked)) throw new Refusal("Choose a day, like 2027-03-12.");
    if (asked && input.expected === undefined && by < t.day) throw new Refusal("Choose a day that is still to come.");
    return editBooks(ctx, [{ id, chunks: () => [] }], (books) => {
      const { deck } = oneBook(books), before = deck.by === undefined ? "" : dateText(deck.by);
      if (deck.team) throw new Refusal(`This deck is shared with ${deck.team.where}. Set its day in Flashcards, where everyone sees it.`, "conflict");
      if (input.expected !== undefined && input.expected !== before) throw new Refusal("The day was changed since, so it was left as it is.", "conflict");
      if (asked) deck.by = by; else delete deck.by;
      return { deck: named(deck), day: asked, perDay: newADay(deck, t, limit), undo: before === asked ? null
        : { action: "flashcards.deck.day.v1", input: { deck: id, day: before, expected: asked }, title: before ? "Put the day back" : "Take the day back" } };
    });
  },

  /** Turned over, typed or picked. In a shared deck too it is only how this person answers. */
  async "flashcards.deck.how.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck), { how, expected } = input;
    if (!HOWS.includes(how)) throw new Refusal(`how must be one of ${HOWS.join(", ")}.`);
    return editBooks(ctx, [{ id, chunks: () => [] }], (books) => {
      const { deck } = oneBook(books), before = deck.how ?? "flip";
      if (expected !== undefined && expected !== before) throw new Refusal("This was changed since, so it was left as it is.", "conflict");
      if (how === "flip") delete deck.how; else deck.how = how;
      return { deck: named(deck), how, undo: before === how ? null : { action: "flashcards.deck.how.v1", input: { deck: id, how: before, expected: how }, title: cutTo(`Answer ${deck.name} as before`, 80) } };
    });
  },

  async "flashcards.deck.delete.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck);
    const deck = await deleteDeck(ctx, id);
    return { deck: named(deck), cards: deck.total, undo: { action: "flashcards.deck.restore.v1", input: { deck: id }, title: `Bring back ${deck.name}` } };
  },

  async "flashcards.deck.restore.v1"(input, ctx) {
    const id = text(input.deck), action = "flashcards.deck.restore.v1";
    if (input.again !== undefined) {
      const deck = named(await deleteDeck(ctx, id, false, text(input.again)));
      return { deck, undo: { action, input: { deck: id }, title: `Bring back ${deck.name}` } };
    }
    const { deck, again } = await restoreDeck(ctx, id);
    return { deck: named(deck), undo: { action, input: { deck: id, again }, title: `Delete ${deck.name} again` } };
  },

  async "flashcards.review.list.v1"(input, ctx) {
    const t = now(), limit = perDay(ctx.settings);
    const cards: Item[] = [];
    for (const d of await decksOf(ctx, input.deck)) {
      if (!readyIn(d, t, limit)) continue;
      const book = await readBook(ctx, d.id);
      for (const card of readyCards(book, t, limit)) cards.push({ deck: d.id, deckName: d.name, card, ...(d.how ? { how: d.how } : {}) });
    }
    return { cards };
  },

  async "flashcards.review.answer.v1"(input, ctx) {
    onlyThePerson(ctx);
    const cardId = text(input.card);
    if (!ANSWERS.includes(input.answer)) throw new Refusal(`Answer with ${ANSWERS.join(", ")}.`);
    return editBooks(ctx, [{ id: text(input.deck), chunks: chunksOf([cardId]) }], (books) => {
      const book = oneBook(books), was = cardIn(book, cardId), t = now();
      if (was.plan.reps !== input.reps) throw new Refusal(CARD_ANSWERED, "conflict");
      if (was.plan.k === "new") begin(book.deck, t, 1);
      const plan = answered(was.plan, input.answer, cardId, t);
      record(book.deck, t.day, was.plan, wasForgotten(was.plan, plan), 1);
      countAnswer(book.deck, t.day, 1);
      return { card: replaceCard(book, { ...was, plan }) };
    });
  },

  async "flashcards.review.undo.v1"(input, ctx) {
    onlyThePerson(ctx);
    const cardId = text(input.card), before = cleanPlan(input.before);
    return editBooks(ctx, [{ id: text(input.deck), chunks: chunksOf([cardId]) }], (books) => {
      const book = oneBook(books), was = cardIn(book, cardId);
      if (!samePlan(was.plan, cleanPlan(input.after))) throw new Refusal("That card changed since, so it was left as it is.", "conflict");
      const t = now(), day = dayAnswered(was.plan, t);
      if (before.k === "new" && day === t.day) begin(book.deck, t, -1);
      record(book.deck, day, before, wasForgotten(before, was.plan), -1);
      countAnswer(book.deck, day, -1, t.day);
      return { card: replaceCard(book, { ...was, plan: before }) };
    });
  },

  async "flashcards.review.more.v1"(input, ctx) {
    const { id } = await deckOf(ctx, input.deck);
    const limit = perDay(ctx.settings);
    return editBooks(ctx, [{ id, chunks: () => [] }], (books) => {
      const { deck } = oneBook(books), t = now();
      if (deckRow(deck, t, limit).newWaiting === 0) throw new Refusal(`There are no more new cards in ${deck.name}.`, "conflict");
      learnMore(deck, t, limit);
      return { deck: deckRow(deck, t, limit) };
    });
  },

  async "flashcards.import.v1"(input, ctx) {
    const pairs = pairsOf(Array.isArray(input.cards) ? input : { cards: [] });
    const cards = pairs.map((p, i) => { const given = input.cards[i], plan = cleanPlan(given?.plan); return { ...p, ...(given?.paused === true ? { paused: true as const } : {}), ...(plan.k === "new" ? {} : { plan }) }; });
    // What a person has learned is theirs to bring: an agent may add cards, and they begin as new ones.
    if (cards.some((c) => c.plan)) onlyThePerson(ctx);
    if (!text(input.deck)) throw new Refusal("Say which deck, by its name or its id.");
    const { deck, create } = await deckToFill(ctx, text(input.deck)), name = cutTo(tidyName(input.name), 120) || "a file";
    const { id, added, known } = await addPart(ctx, { ...(input.import === undefined ? {} : { import: text(input.import) }), name, deck, create, cards });
    return { deck: { ...named(deck), created: create }, added, alreadyHere: known, ...(id ? { import: id, undo: { action: "flashcards.import.undo.v1", input: { import: id }, title: cutTo(`Take back the cards from ${name}`, 80) } } : {}) };
  },

  async "flashcards.import.last.v1"(_input, ctx) {
    const [last] = await imports(ctx);
    return { last: last ? { id: last.id, name: last.name, at: last.at, cards: cardsIn(last) } : null };
  },

  async "flashcards.import.undo.v1"(input, ctx) {
    return takeBackImport(ctx, input.import);
  },

  async "flashcards.team.link.v1"(input, ctx) {
    onlyThePerson(ctx);
    const to = { place: text(input.place), id: text(input.id), where: tidyName(input.where), name: tidyName(input.name) };
    const problem = nameProblem(to.name);
    if (!to.place || !to.id || problem) throw new Refusal(problem ?? "Say which shared deck.");
    const decks = await loadDecks(ctx);
    if (!text(input.deck)) {
      const have = decks.find((d) => d.team?.id === to.id && d.team.place === to.place);
      if (have) return { deck: named(have) };
      if (decks.length >= DECKS_MAX) throw new Refusal(`There is room for ${DECKS_MAX} decks. Delete one you no longer use first.`, "conflict");
    }
    const deck = text(input.deck) ? pickDeck(decks, text(input.deck)) : newDeck(deckId(Date.now()), freeName(to.name, to.where, decks.map((d) => d.name)), Date.now());
    return editBooks(ctx, [{ id: deck.id, ...(text(input.deck) ? {} : { create: deck }) }], (books) => {
      const book = oneBook(books);
      if (book.deck.team) throw new Refusal(`${book.deck.name} is already shared.`, "conflict");
      link(book, to, input.again === true);
      return { deck: named(book.deck) };
    });
  },

  async "flashcards.team.unlink.v1"(input, ctx) {
    onlyThePerson(ctx);
    return editBooks(ctx, [{ id: text(input.deck), chunks: () => [] }], (books) => {
      const { deck } = oneBook(books);
      delete deck.team;
      return { deck: named(deck) };
    });
  },

  async "flashcards.team.sync.v1"(input, ctx) {
    onlyThePerson(ctx);
    const id = text(input.deck);
    const marked = (as: "mine" | "sent") => new Set((Array.isArray(input.cards) ? input.cards : []).flatMap((c) => (c?.[as] === true ? [c.id] : [])));
    const own = marked("mine"), sent = marked("sent");
    const cards = cleanCards({ cards: input.cards }).map(({ id: card, front, back }) => ({ id: card, front, back, mine: own.has(card), sent: sent.has(card) }));
    const all = input.all && { ids: (Array.isArray(input.all.ids) ? input.all.ids : []).filter((i) => typeof i === "string"), name: tidyName(input.all.name) };
    if (all && nameProblem(all.name)) throw new Refusal("The shared deck has no name.");
    const taken = all ? (await loadDecks(ctx)).filter((d) => d.id !== id).map((d) => d.name) : [];
    return editBooks(ctx, [{ id }], (books) => {
      const book = oneBook(books);
      if (book.deck.team?.id !== text(input.id)) throw new Refusal("This deck is not shared any more.", "conflict");
      return bringTogether(book, { cards, all, write: input.write === true, taken, newId: newTags() });
    });
  },

  async "flashcards.team.looked.v1"(input, ctx) {
    onlyThePerson(ctx);
    const seen = new Set((Array.isArray(input.cards) ? input.cards : []).map(text));
    return editBooks(ctx, [{ id: text(input.deck), chunks: () => [] }], (books) => {
      const { deck } = oneBook(books);
      if (deck.team) looked(deck.team, seen);
      return { deck: named(deck) };
    });
  },

  async "flashcards.team.pace.v1"(input, ctx) {
    onlyThePerson(ctx);
    const { by } = input;
    if (by !== undefined && !isDay(by)) throw new Refusal("Choose a day.");
    return editBooks(ctx, [{ id: text(input.deck), chunks: () => [] }], (books) => {
      const { deck } = oneBook(books);
      if (!deck.team) throw new Refusal("This deck is not shared any more.", "conflict");
      if (by === undefined) delete deck.team.by; else deck.team.by = by;
      return { deck: named(deck) };
    });
  },

  async "flashcards.kept.list.v1"(input, ctx) {
    const t = now(), limit = perDay(ctx.settings);
    return keptList(await loadDecks(ctx), (d) => readyIn(d, t, limit), input ?? {});
  },

  // Decks, never what is on a card or who shared one: the list it is shown in may be on a shared screen. What teammates
  // share is named to the person alone: no action here tells an agent of it.
  async "flashcards.linked.items.v1"(input, ctx) {
    const person = whoAsksLinked(ctx.actor, ctx.task) === "person" && input?.unattended !== true;
    const [decks, here] = await Promise.all([loadDecks(ctx), person ? roomHere(ctx, INDEX_ROOM, indexProblem) : null]);
    // Found by a word, a shared deck that the person has too is one deck, theirs.
    const has = (id: string) => input?.query !== undefined && decks.some((d) => d.team?.place === here?.place && d.team?.id === id);
    const shared = (here?.entries ?? []).flatMap((e) => (e.id.startsWith("d:") && !has(e.id.slice(2)) ? [{ id: e.id.slice(2), ...(e.value as Listed) }] : []));
    return linkedItems(input, [
      ...decks.sort((a, b) => b.changedAt - a.changedAt).map((d) => ({ key: mineKey(d.id), title: d.name, kind: "Deck", detail: counted(d.total, "card") })),
      ...shared.sort(byName).map((d) => ({ key: d.id, title: d.name, kind: "Deck", detail: `${counted(d.cards, "card")}, shared with the team` })),
    ]);
  },

  async "flashcards.launcher.find.v1"(input, ctx) {
    const query = text(input?.query).slice(0, 200), cards: { deck: Deck; card: Card }[] = [];
    const decks = query ? (await loadDecks(ctx)).sort(byName) : [];
    for (const deck of decks) for (const card of findCards(allCards(await readBook(ctx, deck.id)), query).slice(0, FIND_MAX - cards.length)) cards.push({ deck, card });
    return findScreen(decks, cards, query);
  },

  async "flashcards.widget.due.v1"(input, ctx) {
    const all = await loadDecks(ctx), one = input?.deck ? all.find((d) => d.id === input.deck) : undefined;
    const w = dueWidget(one ? [one] : all, perDay(ctx.settings), one);
    return one ? { ...w, chosen: { text: one.name } } : input?.deck ? { ...w, chosen: { gone: "deck" } } : w;
  },

  /** What "Choose what it shows…" offers for that widget. */
  async "flashcards.widget.decks.v1"(_input, ctx) {
    const t = now(), limit = perDay(ctx.settings);
    const choices = (await loadDecks(ctx)).sort(byName).slice(0, 100).map((d) => { const n = readyIn(d, t, limit); return { value: d.id, label: d.name, ...(n ? { hint: `${n} to review` } : {}) }; });
    return { choices, ...(choices.length ? {} : { none: "Make a deck in Flashcards, and you can show just that one." }) };
  },
});

/** The decks with cards to review now. `one`: the person set the card to this deck, so the row says how large it is and the last line starts it. */
function dueWidget(decks: readonly Deck[], limit: number, one?: Deck): WidgetData {
  const t = now();
  const rows = decks.map((d) => ({ ...named(d), ready: readyIn(d, t, limit) })).filter((d) => d.ready).sort((a, b) => b.ready - a.ready || byName(a, b));
  const next = nextText(nextUp(decks, t, limit)), days = weekAhead(decks, t.day, rows.reduce((n, d) => n + d.ready, 0));
  if (!rows.length) {
    const words = !decks.length ? "No cards yet. Make your first deck in Flashcards." : next ? `Nothing to review now. ${capital(next)}.` : "Nothing to review now.";
    return { kind: "empty", title: "Flashcards", ...(days ? { days } : {}), empty: { text: words, icon: decks.length ? "check" : "layers" }, glance: { text: "Nothing to review", icon: "check" } };
  }
  const count = rows.reduce((n, d) => n + d.ready, 0), ready = counted(count, "card");
  return {
    kind: "list", title: "Flashcards", value: count, unit: count === 1 ? "card" : "cards", glance: { text: ready, icon: "layers" }, ...(days ? { days } : {}),
    items: rows.slice(0, 20).map((d) => ({ id: d.id, title: d.name, badge: String(d.ready), icon: "layers", ...(one ? { subtitle: `${counted(one.total, "card")} in the deck` } : {}), open: { app: APP, view: "main", params: { review: true, deck: d.id } } })),
    footer: { text: `Review ${ready}`, open: { app: APP, view: "main", params: { review: true, ...(one ? { deck: one.id } : {}) } } },
  };
}
