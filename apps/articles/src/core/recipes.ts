// What recipes and routines may read here (Recipes, dev.mini.recipes): the pages the person saved and has not finished, and the
// words they highlighted lately. Nothing more is given than a note needs: never the text of a page, how far it was read, or a site
// they follow. Pure: the worker reads the storage and asks `mayAsk` first.
//
// Three things have to hold, and each is checked here (worker.ts):
//   - the host says that Recipes itself is asking, with no run of the Agent behind it. An agent that runs a recipe keeps its own
//     name on every call the recipe makes, so it is refused as an agent;
//   - Recipes says that the person started it (`startedBy`, which it fills in at every call, over whatever a step says): not an
//     agent, another app, another recipe, or a recipe that came from the team;
//   - the person turned the switch on. A yes to Notes, which lists these too, is not a yes to recipes.
import { inOrder, type MarkedArticle } from "./highlights";
import { cutAtWord, fold } from "./text";
import { ARTICLES_APP, type SavedPage } from "./types";

export const RECIPES_APP = "dev.mini.recipes";
/** The switch, off by default. The same key and title are in manifest.json (a test checks that they match). */
export const RECIPES_KEY = "recipesReadSaved";
export const RECIPES_TITLE = "Let recipes and routines read my saved pages and highlights";
export const recipesReadSaved = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[RECIPES_KEY] === true;

export const TURN_ON = `Recipes can’t read your saved pages and highlights yet. Turn on “${RECIPES_TITLE}” in Articles’ settings, then run this again.`;
export const NOT_THEIRS = "Your saved pages and highlights are only for a run that you or your own routine started. One that an agent, another app or another recipe started can’t read them, and neither can a recipe from your team or one in a note.";

interface Asking { actor?: { kind?: string; appId?: string } | undefined; task?: unknown; settings?: unknown }
/** The person themselves, or this app: the switch is not about them. `recipes`: Recipes itself, and no agent behind it. */
export function askerOf({ actor, task }: Asking): "person" | "recipes" | "other" {
  if (task !== undefined && task !== null && task !== "") return "other";
  if (actor?.kind === "user") return "person";
  if (actor?.kind !== "app") return "other";
  return actor.appId === ARTICLES_APP ? "person" : actor.appId === RECIPES_APP ? "recipes" : "other";
}

/** Why this call gets nothing, or null when it may read. "other" is for the caller to refuse as every action here does. */
export function mayAsk(ctx: Asking, input: unknown): null | "other" | { code: "forbidden"; message: string; reason: string } {
  const asker = askerOf(ctx);
  if (asker !== "recipes") return asker === "person" ? null : "other";
  if ((input as { startedBy?: unknown } | null | undefined)?.startedBy !== "person") return { code: "forbidden", message: NOT_THEIRS, reason: "not_yours" };
  return recipesReadSaved(ctx.settings) ? null : { code: "forbidden", message: TURN_ON, reason: "switch_off" };
}

export interface ToRead { title: string; site: string; url: string }
export interface UnreadList { pages: ToRead[]; count: number; /** The same as Markdown lines. */ text: string; /** Unfinished ones that are not listed. */ left: number }
export interface MarkedLately { title: string; site: string; url: string; highlights: { text: string; note?: string }[] }
export interface MarkedList { articles: MarkedLately[]; count: number; text: string; left: number }

const PAGES = { usual: 5, most: 20 } as const;
const DAYS = { usual: 7, most: 31 } as const;
/** Highlights in one answer, and characters of their words: what fits a note a person reads through. */
const MARKS = { most: 100, chars: 20_000 } as const;
const whole = (v: unknown, { usual, most }: { usual: number; most: number }): number => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.min(Math.floor(v), most) : usual);
const given = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? input as Record<string, unknown> : {});

/** A site's words in a note: they start no link, picture or note link of their own. */
const plain = (s: string): string => s.replace(/[\\[\]]/g, "\\$&");
/** An address that ends where it ends, in a link of Markdown. */
export const address = (url: string): string => url.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`);
const linkTo = (a: ToRead): string => `[${plain(a.title)}](${address(a.url)})${a.site && a.site !== a.title ? `, ${plain(a.site)}` : ""}`;
const named = (a: { title: string; site: string; url: string }): ToRead => { const site = cutAtWord(fold(a.site), 120); return { title: cutAtWord(fold(a.title), 200) || site || a.url, site, url: a.url }; };
const quoted = (s: string): string => s.split("\n").map((l) => `> ${plain(l.trim())}`.trimEnd()).join("\n");

/** The pages saved and not finished, the one that has waited longest first. A copy Articles made by itself was never asked for, and one kept for a note is not there to be read. */
export function unread(pages: readonly SavedPage[], input: unknown): UnreadList {
  const all = pages.filter((p) => !p.auto && !p.cited && p.finishedAt === undefined).sort((a, b) => a.savedAt - b.savedAt || (a.id < b.id ? -1 : 1));
  const shown = all.slice(0, whole(given(input).limit, PAGES)).map(named);
  return { pages: shown, count: shown.length, text: shown.map((p) => `- ${linkTo(p)}`).join("\n"), left: all.length - shown.length };
}

/** What was highlighted in the last days (7 when left out), by article in the order it was marked, each in reading order. */
export function markedLately(marked: readonly MarkedArticle[], input: unknown, now: number): MarkedList {
  const since = now - whole(given(input).days, DAYS) * 86_400_000;
  let count = 0, chars = 0, left = 0;
  const articles = marked
    .map((a) => ({ a, items: inOrder(a.items.filter((h) => h.at >= since && h.at <= now)) })).filter((x) => x.items.length)
    .sort((x, y) => Math.min(...x.items.map((h) => h.at)) - Math.min(...y.items.map((h) => h.at)))
    .flatMap(({ a, items }): MarkedLately[] => {
      const highlights = items.flatMap((h) => {
        const size = h.text.length + (h.note?.length ?? 0);
        if (count >= MARKS.most || chars + size > MARKS.chars) { left++; return []; }
        count++; chars += size;
        return [{ text: h.text, ...(h.note ? { note: h.note } : {}) }];
      });
      return highlights.length ? [{ ...named(a), highlights }] : [];
    });
  const text = articles.map((a) => [`### ${linkTo(a)}`, ...a.highlights.map((h) => (h.note ? `${quoted(h.text)}\n\nMy note: ${plain(fold(h.note))}` : quoted(h.text)))].join("\n\n")).join("\n\n");
  return { articles, count, text, left };
}
