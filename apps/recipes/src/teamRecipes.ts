// The recipes a team shares: a room of Recipes' own in the workspace or project it is open in, with one entry for each person's
// recipe. A recipe goes there only when someone presses Share, as the same file
// "Share a recipe as a file" writes (recipeFile.ts): no ids, routines, runs or typed inputs, and no secrets. What comes back was
// written by others: it is read like any file, never run, and becomes a recipe of the person's own only once they add a copy.
//
// The same room holds the changes teammates suggest (suggestions.ts), the results of runs they share (teamResults.ts), who runs
// a shared recipe (teamRuns.ts), who covers for them (teamCover.ts) and what someone asks the team before a run (teamAsks.ts).
//
// Whose an entry is goes by the portal's word (`entry.by`), never by what the entry says of itself.
import type { CollabRoomOptions, Kv, MiniCollab } from "@mini/sdk";
import { definitionDigest } from "@mini/sdk/runs";
import type { CollabEntry } from "@mini/types";
import { type Recipe, type RecipeInput, KEY, MODE_INFO, OWN_THINGS, newId, validateRecipe } from "./core";
import { type OpenedRecipe, makeRecipeFile, readRecipeFile, stepRows } from "./recipeFile";
import { changeWords, diffValues } from "./runDiff";
import { eachLong, whenWords } from "./stepEach";
import { type AnswerValue, type Offer, type Suggestion, type SuggestionValue, answerId, asOpened, authorOf, hasChanges, isRecord, noteToSend, personName, readAnswer, readSuggestion, sameContent, sorted, spent, suggestId, suggestionList } from "./suggestions";
import { ANSWER_MOST, type AskValue, QUESTION_MOST, type ReplyValue, type TeamAsk, asWritten, askId, askList, askerOf, cleanQuestion, readAsk, readReply, replyId } from "./teamAsks";
import { type Cover, type CoverOffer, type CoverValue, type CoverWord, type CoversValue, type OfferValue, type Times, coverId, coverList, coversId, coversValue, offerId, offerList, readCover, readCovers, readOffer, spentCover } from "./teamCover";
import { type RunsValue, type TeamRunner, readRuns, runnerList, runsId } from "./teamRuns";
import { type NewResult, type ResultValue, type TeamResult, cleanLine, cleanText, readResult, resultId, resultList, secretIn } from "./teamResults";

export const TEAM_ROOM = "recipe-library";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;

interface SharedValue { v: 1; kind: "recipe"; by: string; file: unknown }

export interface TeamRecipe {
  /** The recipe's id and its author, so that two people can each share a recipe of the same id. */
  key: string;
  opened: OpenedRecipe;
  /** Changes when what is shared changes, and only then. */
  digest: string;
  /** Who shared it, as they were called then. */
  by: string;
  mine: boolean;
  at: number;
  /** Not at the portal yet: on its way, or kept on this device until there is a connection. */
  waiting?: true;
}

export interface TeamRecipes {
  canWrite(): boolean;
  status(): string;
  list(): TeamRecipe[];
  share(recipe: Recipe, o: { defaults: boolean }): Promise<void>;
  /** Take a recipe of one's own back. */
  stop(key: string): Promise<void>;
  /** What teammates suggest for the shared recipes. */
  suggestions(): Suggestion[];
  /** Offer changes to a teammate's recipe, in place of what this person offered for it before. `on`: the shared version they started from. */
  suggest(item: string, offer: Offer, on: string, note: string): Promise<void>;
  /** Take back what this person suggested. */
  withdraw(s: Suggestion): Promise<void>;
  /** Say what became of a suggestion for this person's own recipe; null takes the answer back. */
  answer(s: Suggestion, did: AnswerValue["did"] | null): Promise<void>;
  /** Share `recipe`, which a teammate suggested, in place of what this person shares under `key`. Gives the way back. */
  shareInstead(key: string, recipe: Recipe): Promise<() => Promise<void>>;
  /** What runs made, newest first. */
  results(): TeamResult[];
  /** Share what a run made. `instead`: this person's own results that make room for it, once it is there. */
  shareResult(r: NewResult, instead: readonly string[]): Promise<void>;
  /** Take a result of one's own back. */
  stopResult(key: string): Promise<void>;
  /** Who says they run a shared recipe, whoever said so last first. */
  runners(): TeamRunner[];
  /** Say that this person runs a shared recipe, and when, in place of what they said before. */
  tellRuns(item: string, when: string): Promise<void>;
  stopRuns(item: string): Promise<void>;
  /** The asks for cover that are not over, and who offers it. What changes them needs a connection: both sides have to see the same. */
  covers(): Cover[];
  offers(): CoverOffer[];
  offerCover(item: string, to: string): Promise<void>;
  stopOffering(o: CoverOffer): Promise<void>;
  askCover(item: string, times: Times, until: { until: number; day: string }): Promise<void>;
  /** Tell the team that this person's own runs are skipped while somebody covers. */
  skipsOwn(c: Cover): Promise<void>;
  /** Take the ask back: this person runs it themselves. */
  stopCover(c: Cover): Promise<void>;
  /** Say yes to an ask. Rejects when somebody else was first, or it is gone. */
  coverFor(c: Cover): Promise<void>;
  /** Tell how this person's own cover stands, as its yes said it would. */
  tellCover(c: Cover, word: CoverWord): Promise<void>;
  stopCovering(c: Pick<Cover, "item" | "person">): Promise<void>;
  /** What people ask the team, newest first, each with its answers. */
  asks(): TeamAsk[];
  /** Ask the team. `on`: what it is for (`askedFor`). `instead`: this person's own questions that make room for it, once it is there. */
  ask(text: string, on: string, instead: readonly string[]): Promise<void>;
  /** Close a question of one's own. Its answers go with it. */
  stopAsking(key: string): Promise<void>;
  /** Answer a question, in place of what this person answered before. `read`: the question as they read it. */
  reply(ask: string, text: string, read?: string): Promise<void>;
  takeBack(ask: string): Promise<void>;
  onChange(f: () => void): () => void;
  close(): void;
}

export const teamKey = (recipeId: string, person: string): string => `${recipeId}~${person}`;
const sharedId = (key: string): string => `recipe~${key}`;

const digestOf = (file: unknown): string => definitionDigest(JSON.stringify(sorted(isRecord(file) ? file.recipe : null)));
const fileOf = (recipe: Recipe, defaults: boolean): unknown => JSON.parse(makeRecipeFile(recipe, { defaults }).text);

/** By whether the values filled in go along. Each card asks for these whenever the view is drawn, so a recipe is read once. */
const digests = [new WeakMap<Recipe, string>(), new WeakMap<Recipe, string>()] as const;
function digestAs(recipe: Recipe, defaults: boolean): string {
  const kept = digests[defaults ? 1 : 0];
  let digest = kept.get(recipe);
  if (digest === undefined) { digest = digestOf(fileOf(recipe, defaults)); kept.set(recipe, digest); }
  return digest;
}
/** Which content a recipe of the person's own has now, to tell later whether they changed it. */
export const recipeDigest = (recipe: Recipe): string => digestAs(recipe, true);
/** Is what is shared still what the recipe holds, with or without the values filled in? */
export const sameAsShared = (recipe: Recipe, shared: TeamRecipe): boolean => {
  if ([true, false].some((d) => digestAs(recipe, d) === shared.digest)) return true;
  // Written another way, as a suggestion that was taken is, it can still be the same to a teammate.
  try { return [true, false].some((d) => sameContent(asOpened(recipe, d).recipe, shared.opened.recipe)); } catch { return false; }
};

type Read = { opened: OpenedRecipe; digest: string; by: string } | null;
/** An entry checked and cleaned, or null for what is not one. Reading a recipe is not free, so each value is read once. */
const known = new WeakMap<object, Read>();
function read(value: unknown): Read {
  if (!isRecord(value) || value.v !== 1) return null;
  const before = known.get(value);
  if (before !== undefined) return before;
  let out: Read = null;
  const by = personName(value.by) || "A teammate";
  if (value.kind === "recipe") {
    try { out = { opened: readRecipeFile(JSON.stringify(value.file)), digest: digestOf(value.file), by }; } catch { /* not a recipe that can be looked over */ }
  }
  known.set(value, out);
  return out;
}

/** What a room holds, as the shared recipes it stands for: newest first. */
export function teamList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): TeamRecipe[] {
  const out: TeamRecipe[] = [];
  for (const e of entries) {
    const r = read(e.value);
    if (!r) continue;
    // A recipe under someone else's name is not theirs, whoever wrote it.
    const key = e.id.slice(7);
    if (e.id !== sharedId(key) || !/^[a-z0-9-]+~/.test(key) || key.slice(key.indexOf("~") + 1) !== e.by) continue;
    out.push({ key, opened: r.opened, digest: r.digest, by: r.by, mine: e.by === me, at: e.pending ? now : e.at, ...(e.pending ? { waiting: true as const } : {}) });
  }
  return out.sort((a, b) => b.at - a.at || a.opened.recipe.title.localeCompare(b.opened.recipe.title));
}

/** What a question is called in "What changed": its usual name is its own words, which would stay there after "Stop asking". */
const A_QUESTION = "A question to the team";

/** Tell Mini what this person did here by hand, for the team's "What changed": what was done, never what is in it. */
export type TellDid = (words: string, item: { key: string; title: string }) => void;

/** The recipes shared where this Recipes is open. Only for a team: in a person's own workspace there is no room to open.
 *  `tell` hears of what the team has now: not of what waits for a connection or was refused, nor of what is taken back. `gone` hears the
 *  key of what this person no longer shares. */
export async function openTeamRecipes(collab: Pick<MiniCollab, "scope" | "room">, tell?: TellDid, gone?: (key: string) => void): Promise<TeamRecipes | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  type Value = SharedValue | SuggestionValue | AnswerValue | ResultValue | RunsValue | AskValue | ReplyValue | CoverValue | CoversValue | OfferValue;
  const options: CollabRoomOptions<Value> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, validate: (_id, v) => (read(v) || readSuggestion(v) || readAnswer(v) || readResult(v) || readRuns(v) || readAsk(v) || readReply(v) || readCover(v) || readCovers(v) || readOffer(v) ? null : "not a shared recipe") };
  const room = await collab.room<Value, never>(TEAM_ROOM, options);
  const by = personName(scope.self?.name) || "A teammate";
  const heard = new Set<() => void>();
  /** The room says when an entry changes, not when one's own has arrived. */
  const tried = async (go: () => Promise<unknown>) => { try { await go(); } catch (e) { throw said(e); } finally { for (const f of heard) f(); } };
  const put = async (id: string, value: Value) => {
    if (new TextEncoder().encode(JSON.stringify(value)).length > ENTRY_MOST) throw new Error(value.kind === "result" ? "This result is too long to share. Make it shorter." : "This recipe is too big to share. Make its steps or its prompt shorter.");
    await tried(() => room.update(id, value));
  };
  /** `id`: what was just written. */
  const say = (id: string, words: string, item: { key: string; title: string }) => { const e = room.get(id); if (e && !e.pending) tell?.(words, item); };
  const onRecipe = (id: string, words: string, key: string) => { const t = list().find((x) => x.key === key); if (t && !t.waiting) say(id, words, { key, title: t.opened.recipe.title }); };
  const drop = (id: string) => tried(async () => { if (room.get(id)?.by === me) await room.remove(id); });
  /** Takes back what the team knows by `key`. */
  const unshare = async (id: string, key: string) => { const mine = room.get(id)?.by === me; await drop(id); if (mine) gone?.(key); };
  const list = () => teamList(room.entries(), me);
  const close = async (key: string) => {
    if (askerOf(key) !== me) return;
    await unshare(key, key);
    // Left behind, an answer is shown nowhere, and whoever wrote it clears it with what they do next.
    for (const e of room.entries()) if (e.id === replyId(key, e.by)) await room.remove(e.id).catch(() => undefined);
  };
  const tidy = async () => { const shared = new Set(list().map((t) => t.key)); for (const id of [...spent(room.entries(), me, shared), ...spentCover(room.entries(), me, shared)]) await room.remove(id).catch(() => undefined); };
  const connected = () => { if (room.status !== "live") throw new Error("You are not connected. Try again once you are back online, so that you both see the same."); };
  /** Written for good, or not at all: what would wait for a connection is taken back, and only that, not what a teammate wrote meanwhile. `ifSeq`: only over what was read. */
  const now = async (id: string, value: Value, ifSeq?: number) => {
    connected();
    const before = room.get(id);
    await tried(async () => {
      const e = await room.update(id, value, ifSeq === undefined ? undefined : { ifSeq });
      if (!e.pending) return;
      await (before?.by === me ? room.update(id, before.value, { ifSeq: before.seq }) : room.remove(id, { ifSeq: before?.seq ?? 0 })).catch(() => undefined);
      throw new Error("not stored");
    });
  };
  const dropNow = async (id: string) => { connected(); await drop(id); };
  const covers = () => coverList(room.entries(), me);
  const still = (c: Cover) => covers().find((x) => x.item === c.item && x.person === c.person && x.id === c.id);
  const shared = (item: string) => { if (!list().some((t) => t.key === item)) throw new Error("This recipe is not shared any more."); };
  return {
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    list,
    async share(recipe, o) {
      const value: SharedValue = { v: 1, kind: "recipe", by, file: fileOf(recipe, o.defaults) };
      if (!read(value)) throw new Error("This recipe holds more than a teammate could look over. Make its steps shorter, then share it.");
      const key = teamKey(recipe.id, me), id = sharedId(key), before = room.get(id);
      await put(id, value);
      onRecipe(id, before ? "shared a newer version" : "shared it", key);
    },
    stop: (key) => unshare(sharedId(key), key),
    suggestions: () => suggestionList(room.entries(), me),
    async suggest(item, offer, on, note) {
      const words = noteToSend(note);
      const id = suggestId(`${item}~${me}`);
      await put(id, { v: 1, kind: "suggestion", id: newId("s"), by, on, file: offer.file, ...(words ? { note: words } : {}) });
      onRecipe(id, "suggested changes", item);
      await tidy();
    },
    withdraw: (s) => drop(suggestId(s.key)),
    async answer(s, did) {
      if (authorOf(s.item) !== me) return;
      const id = answerId(s.key);
      if (did) await put(id, { v: 1, kind: "answer", to: s.id, did });
      else await drop(id);
      if (did === "taken") onRecipe(id, "took suggested changes", s.item);
      await tidy();
    },
    async shareInstead(key, recipe) {
      const id = sharedId(key), before = room.get(id);
      if (before?.by !== me) throw new Error("This recipe is not shared any more.");
      const value: SharedValue = { v: 1, kind: "recipe", by, file: fileOf(recipe, true) }, now = JSON.stringify(sorted(value));
      await put(id, value);
      // One shared again since stays as it is.
      return async () => { const cur = room.get(id); if (cur?.by === me && JSON.stringify(sorted(cur.value)) === now) await put(id, before.value); };
    },
    results: () => resultList(room.entries(), me),
    async shareResult(r, instead) {
      const value: ResultValue = { v: 1, kind: "result", by, title: cleanLine(r.title), recipe: cleanLine(r.recipe), text: cleanText(r.text), ...(r.from ? { from: r.from } : {}) };
      if (!value.title || !value.text) throw new Error("There is nothing to share yet. Give it a title and some text.");
      if ([value.title, value.recipe, value.text].some(secretIn)) throw new Error("This holds what looks like a password or key. Take it out, then share it.");
      const id = resultId(newId("r"), me);
      await put(id, value);
      say(id, "shared a result", { key: id, title: value.title });
      // The new one is there: an old one that could not go now goes with the next.
      for (const key of instead) await unshare(key, key).catch(() => undefined);
    },
    stopResult: (key) => unshare(key, key),
    runners: () => runnerList(room.entries(), me),
    async tellRuns(item, when) {
      const value = readRuns({ v: 1, kind: "runs", by, when });
      if (!value) throw new Error("No routine runs this recipe any more, so there is nothing to tell.");
      if (!list().some((t) => t.key === item)) throw new Error("This recipe is not shared any more.");
      await put(runsId(item, me), value);
      await tidy();
    },
    stopRuns: (item) => drop(runsId(item, me)),
    covers,
    offers: () => offerList(room.entries(), me),
    async offerCover(item, to) {
      shared(item);
      const id = offerId(item, to, me);
      await now(id, { v: 1, kind: "offer", by });
      onRecipe(id, "offered to cover for a teammate", item);
      await tidy();
    },
    stopOffering: (o) => dropNow(offerId(o.item, o.to, me)),
    async askCover(item, times, until) {
      shared(item);
      const value = readCover({ v: 1, kind: "cover", id: newId("c"), by, ...until, ...times });
      if (!value) throw new Error("Choose a day within a year.");
      const id = coverId(item, me);
      await now(id, value);
      onRecipe(id, "asked for cover", item);
      await tidy();
    },
    async skipsOwn(c) {
      const cur = still(c), id = coverId(c.item, me), value = readCover(room.get(id)?.value);
      if (!cur?.who || !value) throw new Error("Nobody covers for you any more, so your own runs go on.");
      await now(id, { ...value, skips: true });
    },
    stopCover: (c) => dropNow(coverId(c.item, me)),
    async coverFor(c) {
      connected();
      shared(c.item);
      const cur = still(c), id = coversId(c.item, c.person);
      if (!cur) throw new Error(`${c.by} does not ask for cover any more, so nothing was turned on.`);
      // This person too, in another window: a second yes would turn a second routine on.
      if (cur.who) throw new Error(cur.who.mine ? `You cover for ${c.by} already.` : `${cur.who.by} said yes first, so nothing was turned on here.`);
      // Over an answer to an earlier ask, or over none: of two people at once the portal takes only the first.
      try { await now(id, coversValue(by, c.id, { on: true }), room.get(id)?.seq ?? 0); }
      catch (e) { const who = still(c)?.who; throw who && !who.mine ? new Error(`${who.by} said yes first, so nothing was turned on here.`) : e; }
      if (!still(c)?.who?.mine) throw new Error(`${c.by} does not ask for cover any more, so nothing was turned on.`);
      onRecipe(id, "covers for a teammate", c.item);
      await tidy();
    },
    async tellCover(c, word) {
      const id = coversId(c.item, c.person), cur = still(c);
      if (!cur?.who?.mine) throw new Error(`You do not cover for ${c.by} any more.`);
      await now(id, coversValue(by, c.id, word), room.get(id)?.seq ?? 0);
      if (!word.on) await tidy();
    },
    stopCovering: (c) => dropNow(coversId(c.item, c.person)),
    asks: () => askList(room.entries(), me),
    async ask(text, on, instead) {
      const value = readAsk({ v: 1, kind: "ask", by, text, on });
      if (!value) throw new Error("There is nothing to ask yet. Write your question.");
      if ([...text.trim()].length > QUESTION_MOST) throw new Error("This question is too long. Shorten it first.");
      if (secretIn(value.text)) throw new Error("This holds what looks like a password or key. Take it out, then ask.");
      // Two windows can both offer to ask: a second question would hide the answers to the first.
      if (on && askList(room.entries(), me).some((a) => a.mine && a.on === on && !instead.includes(a.key))) throw new Error("You ask the team for this already. Cancel this to see the answers.");
      const id = askId(newId("q"), me);
      await put(id, value);
      say(id, "asked the team something", { key: id, title: A_QUESTION });
      for (const key of instead) await close(key).catch(() => undefined);
      await tidy();
    },
    stopAsking: close,
    async reply(ask, text, read) {
      const to = room.get(ask), question = to && askerOf(ask) === to.by ? cleanQuestion(readAsk(to.value)?.text) : "";
      if (!question) throw new Error("This question is closed, so it takes no more answers.");
      if (read !== undefined && read !== question) throw new Error("The question changed while you wrote. Read it again, then send your answer.");
      const value: ReplyValue = { v: 1, kind: "reply", by, text: cleanText(text), to: asWritten(to?.value) };
      if (!value.text) throw new Error("There is no answer yet. Write one first.");
      if (value.text.length > ANSWER_MOST) throw new Error("This answer is too long. Shorten it first.");
      if (secretIn(value.text)) throw new Error("This holds what looks like a password or key. Take it out, then send it.");
      const id = replyId(ask, me), before = room.get(id);
      await put(id, value);
      if (!before) say(id, "answered", { key: ask, title: A_QUESTION });
      await tidy();
    },
    takeBack: (ask) => drop(replyId(ask, me)),
    onChange(f) { heard.add(f); const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { heard.delete(f); for (const o of off) o(); }; },
    close: () => room.close(),
  };
}

/** Why the team's recipes could not be changed, for the screen. */
const said = (e: unknown): Error => {
  const code = (e as { collabCode?: unknown } | null)?.collabCode;
  if (code === "collab_forbidden") return new Error("You can look at what this team shares, but not change it. Ask someone who manages it.");
  if (code === "collab_too_large") return new Error("There is no room for more. Stop sharing a recipe or a result, or ask a teammate to, then try again.");
  if (code === "collab_conflict") return new Error("This was changed somewhere else a moment ago. Look at it again, then share it once more.");
  return new Error("What the team shares could not be changed. Check your connection and try again.");
};

// ---------------------------------------------------------------- what this person has of it

/** Kept on this device for a copy the person added: which shared recipe it came from. */
export interface TeamLink {
  key: string;
  /** Which team it is with. */
  scope: string;
  /** When the person's recipe was made: another one, made later under the same id, is not what the link was for. */
  made?: number;
  /** The shared content that was added, and what the copy held then. */
  digest: string;
  copy: string;
  /** The shared recipe version last adopted, used as the common ancestor for 3-way merges on upstream updates. */
  base?: Recipe;
}
export type TeamLinks = Readonly<Record<string, TeamLink>>;

const readBase = (v: unknown): Recipe | undefined => {
  if (!isRecord(v)) return undefined;
  try { return validateRecipe(v); } catch { return undefined; }
};

const linkOf = (v: unknown): TeamLink | null => {
  if (!isRecord(v) || typeof v.key !== "string" || typeof v.scope !== "string" || typeof v.digest !== "string" || typeof v.copy !== "string") return null;
  const base = readBase(v.base);
  return { key: v.key, scope: v.scope, digest: v.digest, copy: v.copy, ...(typeof v.made === "number" ? { made: v.made } : {}), ...(base ? { base } : {}) };
};

/** The links kept for this team, by the id of the person's recipe. */
export async function readLinks(kv: Pick<Kv, "get" | "list">, scope: string, recipes: readonly Recipe[], workspace?: string): Promise<TeamLinks> {
  const kept = new Set(await kv.list(KEY.team, workspace));
  const rows = await Promise.all(recipes.filter((r) => kept.has(KEY.team + r.id)).map(async (r) => [r, linkOf(await kv.get(KEY.team + r.id, workspace))] as const));
  return Object.fromEntries(rows.flatMap(([r, l]) => (l && l.scope === scope && l.made === r.createdAt ? [[r.id, l]] : [])));
}

/** What a shared recipe is to this person: theirs, added already (perhaps with a newer version out), or not added. */
export type Standing =
  | { is: "yours"; recipe: Recipe; changed: boolean }
  | { is: "added"; recipe: Recipe; newer: boolean; edited: boolean }
  | { is: "other" };

export function standing(item: TeamRecipe, recipes: readonly Recipe[], links: TeamLinks): Standing {
  const own = item.mine ? recipes.find((r) => !r.builtin && item.key.startsWith(`${r.id}~`)) : undefined;
  if (own) return { is: "yours", recipe: own, changed: !sameAsShared(own, item) };
  const copies = recipes.filter((r) => links[r.id]?.key === item.key);
  const copy = copies.find((r) => links[r.id]?.digest === item.digest) ?? copies[0];
  if (!copy) return { is: "other" };
  const link = links[copy.id];
  const other = link?.digest !== item.digest;
  // The author took this person's changes: the copy holds what is shared now, though it was not added from it.
  if (other && !hasChanges(copy, item.opened.recipe)) return { is: "added", recipe: copy, newer: false, edited: false };
  const edited = link?.copy !== recipeDigest(copy) || (link?.base !== undefined && hasChanges(copy, link.base));
  return { is: "added", recipe: copy, newer: other, edited };
}

/** Kept on this device: which shared recipes the person said here that they run. On another computer of theirs, where no routine
 *  runs them, nothing is out of date. */
const toldKey = (scope: string, item: string): string => KEY.teamRuns + definitionDigest(`${scope} ${item}`);
export const keepTold = (kv: Pick<Kv, "set" | "delete">, scope: string, item: string, told: boolean, workspace?: string): Promise<void> =>
  told ? kv.set(toldKey(scope, item), { scope, item }, workspace) : kv.delete(toldKey(scope, item), workspace);
export async function readTold(kv: Pick<Kv, "get" | "list">, scope: string, workspace?: string): Promise<ReadonlySet<string>> {
  const rows = await Promise.all((await kv.list(KEY.teamRuns, workspace)).map((k) => kv.get<unknown>(k, workspace)));
  return new Set(rows.flatMap((v) => (isRecord(v) && v.scope === scope && typeof v.item === "string" ? [v.item] : [])));
}

/** A newer version for the person's copy: the note, task or event they chose for it stays chosen, as that is never shared. */
export const withNotesOf = (copy: Recipe, next: Recipe): Recipe => ({
  ...next,
  inputs: next.inputs.map((i) => {
    const chosen = OWN_THINGS.has(i.type) && copy.inputs.find((c) => c.name === i.name && c.type === i.type)?.default;
    return chosen ? { ...i, default: chosen } : i;
  }),
});

// ---------------------------------------------------------------- what a newer version changes

const inputHolds = (i: RecipeInput): string => [i.type, i.required ? "needed" : "optional", i.default ?? "", (i.options ?? []).join(", "), i.placeholder ?? ""].filter(Boolean).join(", ");

/** A recipe as named lines, so that two of them can be told apart line by line. */
function lines(r: Recipe): Map<string, string> {
  const out = new Map<string, string>();
  const put = (name: string, value: string) => { let n = name; for (let i = 2; out.has(n); i++) n = `${name} (${i})`; out.set(n, value); return n; };
  put("Name", r.title);
  put("Description", r.description);
  for (const i of r.inputs) put(`What it asks you for, ${i.label}`, inputHolds(i));
  for (const s of r.steps) {
    const step = put(`Step “${s.label ?? s.action}”`, [s.action, s.onFail === "retry" ? "tries again" : s.onFail ? "carries on" : ""].filter(Boolean).join(", "));
    put(`${step}, its “Ask me first”`, s.ask ? "on" : "");
    put(`${step}, when it runs`, [s.each ? eachLong(s.each) : "", s.when ? whenWords(s.when, r.inputs) : ""].filter(Boolean).join(", "));
    for (const row of stepRows(s.input)) if (row.value) put(`${step}, ${row.label}`, row.value);
  }
  put("What the agent is asked", r.prompt);
  put("What the agent may use", r.prompt.trim() ? r.actions.join(", ") : "");
  put("Mode", MODE_INFO[r.mode].label);
  return out;
}

/** Lines that hold names only Mini uses: that they changed is said, not how. */
const unsaid = (name: string): boolean => name === "What the agent may use" || /^Step “.*”( \(\d+\))?$/.test(name);

/** What `shared` holds that `copy` does not, and the other way round, each a line. */
export function changesIn(copy: Recipe, shared: Recipe): string[] {
  const [before, after] = [copy, shared].map((r) => lines((fileOf(r, true) as { recipe: Recipe }).recipe)) as [Map<string, string>, Map<string, string>];
  // A step that is new or gone is one line, whatever it holds.
  const alone = (m: Map<string, string>, other: Map<string, string>) => [...m.keys()].filter((n) => n.startsWith("Step ") && unsaid(n) && !other.has(n));
  const whole = [...alone(after, before), ...alone(before, after)];
  const out: string[] = [];
  for (const n of new Set([...after.keys(), ...before.keys()])) {
    const b = before.get(n) ?? "", a = after.get(n) ?? "";
    if (b === a || whole.some((w) => n.startsWith(`${w}, `))) continue;
    if (!b || !a) out.push(`${n} is ${b ? "gone" : "new"}`);
    else if (unsaid(n)) out.push(`${n} is different`);
    else for (const c of diffValues(b, a)) out.push(changeWords({ ...c, where: n }));
  }
  return out.length ? out : ["Something small, such as the order of its steps"];
}
