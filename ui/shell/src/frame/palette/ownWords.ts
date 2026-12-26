// A person's own word for a row of the launcher: typing it puts that row first. A word for one of the launcher's own rows (a
// command, an app, a view) is its alias in the launcher's setting; one for a found thing is kept in state/foundWords.ts. Both
// are given, changed and taken off in the same two rows of the Actions menu, and one word never means two things. Pure but for
// the two stores it is handed.
import { LAUNCHER_ALIAS_MAX, launcherAliasOk, type LauncherChange } from "@mini/types/launcherSettings";
import type { CheckDeps, CheckedHit, CrossHit } from "../../state/crossSearch";
import { canHaveWord, foundWords, hitOfWord, setFoundWord, wordOfHit, type FoundWord } from "../../state/foundWords";
import { checkOpened } from "../../state/openedCheck";
import { placeOf } from "../../state/openedLately";
import type { PaletteItem } from "../../state/rank";
import type { RowAction } from "../picker/Actions";
import type { Place } from "../picker/Place";
import { foundOf } from "./openNow";
import { MORE_KINDS } from "./moreKinds";
import { pickUpItems } from "./pickUp";

export const OWN_WORD_TITLE = "Your own word";
export const WORD_HELP = `One short word, at most ${LAUNCHER_ALIAS_MAX} letters. Type it in the command bar and this comes first. Leave it empty to take it off.`;
const NOT_A_WORD = `Use one word with no spaces, at most ${LAUNCHER_ALIAS_MAX} letters.`;

const HITS: ReadonlySet<string> = new Set(["tab", "bookmark", "teampage", "history", "recent", "chat", "note", "file", "task", "recipe", "bot", ...MORE_KINDS]);
/** The found thing a row stands for, a view that is open and shows it included. */
export const hitOfRow = (it: PaletteItem | undefined): CrossHit | undefined => {
  const f = foundOf(it);
  const h = f && HITS.has(f.kind) ? (f.data as CrossHit | undefined) : undefined;
  return h?.phrase ? undefined : h; // a word is for the whole file, not for a line of it
};

/** Every word there is, and what a row is called. */
export interface Words { aliases: Readonly<Record<string, string>>; found: readonly FoundWord[]; name: (row: string) => string }
/** What a word is for: a row of the launcher, or a found thing in a workspace. */
export type WordFor = { row: string } | { hit: CrossHit; ws: string };

/** The word a row has, for its tag. */
export const wordOfRow = (it: PaletteItem, aliases: Words["aliases"], found: readonly FoundWord[], ws: string): string | undefined =>
  aliases[it.id] ?? (found.length ? wordOfHit(found, hitOfRow(it), ws) : undefined);

/** `typed` as the word for `f`: null takes the word off, and `problem` says in a sentence why it cannot be used. */
export function readWord(typed: unknown, f: WordFor, w: Words): { word: string | null } | { problem: string } {
  const word = typeof typed === "string" ? typed.trim().toLowerCase() : "";
  if (!word) return { word: null };
  if (!launcherAliasOk(word)) return { problem: NOT_A_WORD };
  const row = Object.keys(w.aliases).find((r) => w.aliases[r] === word && !("row" in f && f.row === r));
  const taken = row ? w.name(row) : w.found.find((o) => o.word === word && ("row" in f || (o.ws === f.ws && placeOf(o) !== placeOf({ ...f.hit, ws: f.ws }))))?.title;
  return taken ? { problem: `“${word}” is already your word for ${taken}. Pick another, or take it off there first.` } : { word };
}

/** The found thing whose word was typed, as the row its app's search would give, once its app is in Mini. */
export function foundByWord(list: readonly FoundWord[], typed: string, ws: string, appName: (appId: string) => string | null, asRows: (hits: CrossHit[]) => PaletteItem[]): { item: PaletteItem; rest: string } | null {
  const o = hitOfWord(list, typed, ws);
  const it = o && pickUpItems([o], appName, asRows)[0];
  return it ? { item: { ...it, id: o.id, data: { ...(it.data as CrossHit), word: o.word } }, rest: "" } : null;
}
/** The thing of a row that is there by its word. It was kept a while ago, so its app is asked before it opens. */
export const wordHitOf = (it: PaletteItem): CrossHit | null => (hitOfRow(it) && typeof (it.data as { word?: unknown }).word === "string" ? (it.data as CrossHit) : null);

/** Is it still there? A tab that was closed opens again as its page; a word for something that has gone is free again. */
export async function checkWord(h: CrossHit, deps: CheckDeps): Promise<CheckedHit> {
  const r = await checkOpened(h, deps);
  if (r.ok || !r.gone) return r;
  if (h.kind === "tab" && h.url) return { ok: true, target: { appId: h.appId, params: { url: h.url } } };
  const word = wordOfHit(foundWords.peek(), h, h.workspace ?? "");
  if (!word || setFoundWord(h, h.workspace ?? "", null)) return r;
  return { ...r, message: `${r.message} Your word “${word}” is free again.` };
}

// ---------------------------------------------------------------- the Actions menu

export interface WordMenu { words: Words; change: (c: LauncherChange) => Promise<string | null>; push: (p: Place) => void; pop: () => void; say: (text: string) => void; notice: (text: string) => void;
  /** The word a row of the launcher has now. */ aliasNow: (row: string) => string | undefined; /** Keep a change with its way back (state/launcherUndo.ts). */ changed: (said: string, back: () => unknown, o: { done: string }) => unknown }

/** "Give it your own word…", and once it has one, a way to change it and one to take it off. */
export function wordActions(title: string, f: WordFor, d: WordMenu): RowAction[] {
  const section = "Your command bar", now = "row" in f ? d.words.aliases[f.row] : wordOfHit(d.words.found, f.hit, f.ws);
  const put = async (word: string | null): Promise<string | null> => ("row" in f ? d.change({ do: "alias", row: f.row, alias: word }) : setFoundWord(f.hit, f.ws, word));
  const wordNow = () => ("row" in f ? d.aliasNow(f.row) : wordOfHit(foundWords.peek(), f.hit, f.ws)) ?? null;
  const keep = async (word: string | null): Promise<string | null> => {
    const was = now ?? null, no = await put(word);
    if (!no && was !== word) d.changed(word ? `Gave ${title} your word ${word}` : `Took your word ${was} off ${title}`, async () => {
      const why = wordNow() === word ? await put(was) : `Your word for ${title} was changed since, so it stays as it is.`;
      if (why) d.notice(why);
      return !why;
    }, { done: was ? `Your word for ${title} is ${was} again.` : `${title} has no word of yours now.` });
    if (!no) d.say(word ? `Type ${word} to put ${title} first.` : `${title} has no word of yours now.`);
    return no;
  };
  const keywords = ["alias", "nickname", "abbreviation", "keyword"];
  return [
    { id: "alias", section, icon: "tag", keywords, title: now ? `Change your word, ${now}…` : "Give it your own word…", run: () => d.push({
      kind: "form", title: `${OWN_WORD_TITLE} for ${title}`, icon: "tag", submit: "Save", note: WORD_HELP,
      fields: [{ key: "alias", label: "Your word", type: "string", required: false }], values: { alias: now ?? "" },
      done: async ({ alias }) => {
        const r = readWord(alias, f, d.words);
        if ("problem" in r) return r.problem;
        const no = await keep(r.word);
        if (!no) d.pop();
        return no;
      },
    }) },
    ...(now ? [{ id: "alias-off", section, icon: "x", keywords, title: "Take your word off", run: () => { void keep(null).then((no) => { if (no) d.notice(no); }); } }] : []),
  ];
}
/** The same rows for a found thing; none for one that cannot be kept. */
export const hitWordActions = (it: PaletteItem, ws: string, d: WordMenu): RowAction[] => {
  const hit = hitOfRow(it);
  return hit && canHaveWord(hit, ws) ? wordActions(hit.title, { hit, ws: hit.workspace ?? ws }, d) : [];
};
