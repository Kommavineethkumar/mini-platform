// A team's own words (teamWords.ts has the rules): reading the workspace's list, adding, explaining, asking and taking out, and telling
// people of a question and of its answer. The words are the workspace's, also from a project in it, so nobody writes them twice.
//
// The list is read once when a team's place comes up, because the command bar finds words by typing them, and then kept live.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { HostError } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bareId, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { PREVIEW } from "./packPreview";
import { randomWord } from "./starterValues";
import { connection, eventTaps, paletteOpen, toast } from "./store";
import { statusScope } from "./teamStatus";
import { AT_ONCE, WORDS_MAX, already, askedWords, countWords, parseWord, wordValue, type TeamWord, wordId } from "./teamWords";

const session = `words-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The workspace whose words these are. */
export const wordsScope = statusScope;

// ------------------------------------------------------------------ reading

const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
const read = signal<{ place: string; all: TeamWord[] } | null>(null);
/** The words of the workspace in front. Null until they were read. */
export const teamWords = computed<TeamWord[] | null>(() => { const r = read.value; return r && r.place === placeOf(wordsScope.value) ? r.all : null; });
/** The last read did not get through. */
export const wordsFailed = signal(false);

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
export async function lookWords(again = false): Promise<void> {
  const scope = wordsScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  try {
    const all = ((await readCoreRoom(scope, "words"))?.entries ?? []).flatMap((e) => parseWord(e) ?? []).slice(0, WORDS_MAX);
    if (mine !== turn) return;
    read.value = { place, all }; askedAt = Date.now(); wordsFailed.value = false;
    tellOf(scope, place, all);
  } catch { if (mine === turn) wordsFailed.value = true; }
}
let soon: ReturnType<typeof setTimeout> | undefined;
function onEvent(ev: MiniEvent): void {
  const scope = wordsScope.peek();
  if (!scope || ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/words` || !eventIn(ev, scope)) return;
  // A list that is pasted comes in several parts.
  soon ??= setTimeout(() => { soon = undefined; void lookWords(true); }, 400);
}
let stops: (() => void)[] | null = null;
/** Once per window. */
export function wireWords(): void {
  if (stops || PREVIEW) return;
  eventTaps.add(onEvent);
  stops = [() => eventTaps.delete(onEvent),
    effect(() => { const place = placeOf(wordsScope.value); if (place && connection.value === "online") untracked(() => void lookWords()); }),
    effect(() => { if (paletteOpen.value) untracked(() => void lookWords()); })];
}

// ------------------------------------------------------------------ a question, and its answer

const KEY = "mini.words.told.v1", KEPT = 200, OLD_MS = 14 * 86_400_000;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: string[] = [];
function told(): string[] { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string"); } catch { /* what this window holds */ } return held; }
/** Each question is said once to whoever could answer it, each answer once to whoever asked. */
function tellOf(scope: CollabScope, place: string, all: readonly TeamWord[]): void {
  const me = scope.self?.id, known = new Set(told()), key = (what: string, w: TeamWord) => JSON.stringify([place, what, w.id]);
  const fresh = (what: string, list: TeamWord[]) => list.filter((w) => Date.now() - w.at < OLD_MS && !known.has(key(what, w)));
  const asks = scope.capabilities.canWrite ? fresh("ask", all.filter((w) => !w.means && w.asked?.id !== me && w.by.id !== me)) : [];
  const answers = fresh("answer", all.filter((w) => w.means && w.asked?.id === me && w.by.id !== me));
  if (!asks.length && !answers.length) return;
  held = [...known, ...asks.map((w) => key("ask", w)), ...answers.map((w) => key("answer", w))].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
  const say = (text: string, action: string, onAction: () => void) => { toast(text, { icon: "chat", action, onAction, ttl: 10_000 }); };
  if (answers.length === 1) say(`${answers[0].by.name} explained “${answers[0].word}”`, "Read it", () => openWords(scope, { find: answers[0].word }));
  else if (answers.length) say(`${countWords(answers.length)} you asked about are explained`, "Read them", () => openWords(scope));
  if (asks.length === 1) say(askedWords(asks[0]), "Explain it", () => openWords(scope, { explain: asks[0].id }));
  else if (asks.length) say(`${countWords(asks.length)} wait for somebody to explain them`, "See them", () => openWords(scope));
}

// ------------------------------------------------------------------ where they are used

const MARK_KEY = "mini.words.mark.v1";
/** Whether words are marked where somebody has used them. Kept on this computer: who knows them all may not want the marks. */
export const marksWords = signal(((): boolean => { try { return ls?.getItem(MARK_KEY) !== "off"; } catch { return true; } })());
export function setMarksWords(on: boolean): void {
  marksWords.value = on;
  try { if (on) ls?.removeItem(MARK_KEY); else ls?.setItem(MARK_KEY, "off"); } catch { /* kept for this window */ }
}
/** The words to mark in something that was written in `scope`: another workspace may mean something else by the same word. */
export function wordsIn(scope: CollabScope | null | undefined): readonly TeamWord[] | null {
  const here = wordsScope.value;
  return marksWords.value && scope && here && scope.account === here.account && scope.orgId === here.orgId && bareId(scope.workspaceId) === bareId(here.workspaceId) ? teamWords.value : null;
}
/** A marked word was pressed: the list, at that word. */
export const openWord = (w: { word: string }): void => openWords(undefined, { find: w.word });

// ------------------------------------------------------------------ the list

/** Whose words the dialog shows; null when it is closed. `find`: what is looked for. `explain`: the word to write a meaning for. */
export const wordsSheet = signal<{ scope: CollabScope; find?: string; explain?: string } | null>(null);
export function openWords(scope = wordsScope.peek(), at: { find?: string; explain?: string } = {}): void { if (scope?.self) { wordsSheet.value = { scope, ...at }; void lookWords(true); } }
export const closeWords = (): void => { wordsSheet.value = null; };

/** What there was before a change, so that it can be put back while nobody else has changed it. For what was taken out `seq` is 0: Portal
 *  counts it as not there. */
export interface Changed { id: string; seq: number; was: unknown }
const CHANGED = "A teammate changed this word while you had it open. Read what is there now, then save again if yours is better.";

async function write(scope: CollabScope, ops: CoreOp[]): Promise<Changed[]> {
  try {
    if (wordsScope.peek()?.key !== scope.key) throw new NotKept("Another workspace is in front now. Close this and open it again there.");
    const done: Changed[] = [], values = new Map((read.peek()?.all ?? []).map((w) => [w.id, w.value]));
    for (let i = 0; i < ops.length; i += AT_ONCE) {
      const part = ops.slice(i, i + AT_ONCE);
      for (const a of (await writeCoreRoom(scope, "words", session, part))?.applied ?? []) { const { id, op } = part[a.i]; done.push({ id, seq: op === "del" ? 0 : a.seq, was: values.get(id) ?? null }); }
    }
    return done;
  } catch (e) { throw e instanceof HostError && e.status === 413 ? new NotKept("This workspace cannot hold more words. Take out some that nobody needs.") : whyNotKept(e, scope); }
}
const nameOf = (scope: CollabScope): string => scope.self?.name || "A teammate";
const newId = (word: string): string => wordId(teamWords.peek() ?? [], word, () => randomWord(12));
/** Why a word that is there already is not added. */
const isThere = (w: TeamWord): NotKept => new NotKept(w.means ? `“${w.word}” is in the list already. Change that one instead.` : `Somebody asked about “${w.word}” already. Explain that one instead.`);

/** Add a word, or say what one means. `was`: the word this is about. Throws the reason in words. */
export async function keepWord(scope: CollabScope, word: string, means: string, was: TeamWord | null): Promise<Changed> {
  const all = teamWords.peek() ?? [], there = already(all, word, was?.id);
  if (there) throw isThere(there);
  if (!was && all.length >= WORDS_MAX) throw new NotKept(`${WORDS_MAX} words are the most a list holds.`);
  const mine = (await write(scope, [{ op: "set", id: was?.id ?? newId(word), value: wordValue({ word, means, asked: was?.asked }, nameOf(scope)), ifSeq: was?.seq ?? 0 }]))[0];
  await lookWords(true);
  if (!mine) { const first = was ? undefined : already(teamWords.peek() ?? [], word); throw first ? isThere(first) : new NotKept(CHANGED); }
  return mine;
}
/** Ask the team what a word means. */
export async function askWord(scope: CollabScope, word: string): Promise<Changed> {
  const have = () => { const w = already(teamWords.peek() ?? [], word); if (w) throw new NotKept(w.means ? `“${w.word}” is in the list already.` : `Somebody asked about “${w.word}” already.`); };
  have();
  const mine = (await write(scope, [{ op: "set", id: newId(word), value: wordValue({ word, asked: { id: scope.self?.id ?? "", name: nameOf(scope) } }, nameOf(scope)), ifSeq: 0 }]))[0];
  await lookWords(true);
  if (!mine) { have(); throw new NotKept(CHANGED); }
  return mine;
}
/** Add many, and answer what was asked. What somebody else has changed meanwhile stays theirs. */
export async function addWords(scope: CollabScope, add: readonly { word: string; means: string }[], answer: readonly { to: TeamWord; means: string }[]): Promise<Changed[]> {
  if ((teamWords.peek()?.length ?? 0) + add.length > WORDS_MAX) throw new NotKept(`${WORDS_MAX} words are the most a list holds, so these are too many.`);
  const by = nameOf(scope);
  try {
    return await write(scope, [
      ...add.map((w): CoreOp => ({ op: "set", id: newId(w.word), value: wordValue(w, by), ifSeq: 0 })),
      ...answer.map(({ to, means }): CoreOp => ({ op: "set", id: to.id, value: wordValue({ word: to.word, means, asked: to.asked }, by), ifSeq: to.seq })),
    ]);
  } finally { await lookWords(true); }
}
export async function takeOut(scope: CollabScope, w: TeamWord): Promise<Changed> {
  const mine = (await write(scope, [{ op: "del", id: w.id, ifSeq: w.seq }]))[0];
  await lookWords(true);
  if (!mine) throw new NotKept(CHANGED);
  return mine;
}
/** Put it back as it was, except what somebody has changed since. */
export async function undoWords(scope: CollabScope, made: readonly Changed[]): Promise<void> {
  try {
    const back = await write(scope, made.map((c): CoreOp => (c.was ? { op: "set", id: c.id, value: c.was, ifSeq: c.seq } : { op: "del", id: c.id, ifSeq: c.seq })));
    toast(back.length === made.length ? "The words are as they were" : back.length ? "The words are as they were, except those somebody has changed since" : "Somebody has changed it since, so it stays as it is");
  } catch (e) { toast((e as Error).message, { icon: "warn" }); }
  await lookWords(true);
}

/** For tests: forget everything this window holds. */
export function resetWordsForTests(): void { for (const s of stops ?? []) s(); stops = null; read.value = null; wordsSheet.value = null; wordsFailed.value = false; marksWords.value = true; held = []; askedAt = 0; turn++; clearTimeout(soon); soon = undefined; }
