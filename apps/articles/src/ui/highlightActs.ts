// What a press does to the highlights: it shows at once what the worker answers, and says so in words when it did not work.
import { mini, sourceUrl } from "@mini/sdk";
import { call } from "../api";
import type { Anchor } from "../core/anchor";
import { HIGHLIGHTS, wordsOf, type Highlight, type HighlightColor, type MarkedArticle } from "../core/highlights";
import { saveFile } from "./saveFile";
import type { Store } from "./store";
import { plural } from "./words";

export interface ArticleOf { url: string; title: string; site?: string; post?: { siteId: string; id: string } }

const show = (store: Store, a: MarkedArticle) => store.set({ marked: [...(a.items.length ? [a] : []), ...store.state.marked.filter((x) => x.id !== a.id)].sort((x, y) => y.changedAt - x.changedAt) });

/** The letters beside a passage are counted out, so the first and the last can be half an emoji, which the host takes for no text at all. */
const withoutHalves = (s: string): string => s.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");

/** Answers the new highlight's id, or null when it was not kept. */
export async function addHighlight(store: Store, of: ArticleOf, highlight: Anchor & { color?: HighlightColor }, instead: string[]): Promise<{ article: string; id: string } | null> {
  try {
    const beside = { before: withoutHalves(highlight.before), after: withoutHalves(highlight.after) };
    const { article, id } = await call("articles.highlight.add.v1", { url: of.url, title: of.title, ...(of.site ? { site: of.site } : {}), ...(of.post ? { fromPost: of.post } : {}), highlight: { ...highlight, ...beside }, ...(instead.length ? { instead } : {}) });
    show(store, article);
    store.say("Highlighted");
    return { article: article.id, id };
  } catch (e) { store.failed("Could not keep the highlight.", e); return null; }
}
export async function changeHighlight(store: Store, article: string, id: string, change: { color?: HighlightColor; note?: string }): Promise<boolean> {
  try { show(store, (await call("articles.highlight.update.v1", { article, id, ...change })).article); store.say(change.note === undefined ? "Colour changed" : "Note saved"); return true; }
  catch (e) { store.failed(change.note === undefined ? "Could not change the colour." : "Could not save the note.", e); return false; }
}
export async function removeHighlight(store: Store, article: string, h: Highlight): Promise<void> {
  try { const r = await call("articles.highlight.remove.v1", { article, id: h.id }); if (r.article) show(store, r.article); else store.set({ marked: (await call("articles.highlights.list.v1", {})).articles }); }
  catch (e) { store.failed("Could not remove the highlight.", e); return; }
  store.toast({ text: "Highlight removed.", sub: h.text, duration: 8000, actions: [{ label: "Undo", run: async () => {
    try { show(store, (await call("articles.highlight.restore.v1", { article, id: h.id })).article); }
    catch (e) { store.failed("Could not put the highlight back.", e); }
  } }] });
}
export async function copyWords(store: Store, text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); store.toast({ text: `${what} copied.` }); }
  catch { store.toast({ text: "Could not copy the words.", kind: "danger", icon: "warn" }); }
}

/** Hands the person their highlights as one file. */
export function saveHighlights(store: Store, file: { name: string; text: string; count: number }): void {
  if (saveFile(file.name, file.text, "text/markdown")) store.toast({ text: `Saved ${plural(file.count, "highlight")} as ${file.name}.`, kind: "ok" });
  else store.toast({ text: "The file could not be saved from this window.", kind: "danger", icon: "warn" });
}

/**
 * "Save to Notes": Notes' own sheet opens with the passages and the person's notes, the article's title and its address. Nothing is
 * kept before the person presses Save there. This is the `share.text` intent, which any app may send, so it needs no permission.
 */
export async function toNotes(store: Store, a: MarkedArticle): Promise<void> {
  const { text, left } = wordsOf(a.items, HIGHLIGHTS.toNotes), url = sourceUrl(a.url), title = a.title.slice(0, 300);
  const data: { text: string; title: string } & Record<string, unknown> = { text, title, sourceTitle: title, ...(url ? { url } : {}), app: "Articles", kind: "clip" };
  try {
    const r = await mini.intents.send({ intent: "share.text", to: "dev.mini.notes", data });
    if (r.ok) { if (left) store.toast({ text: `${plural(left, "highlight")} did not fit in one note.`, sub: "Copy the rest from here.", duration: 7000 }); return; }
    if (r.status === "none") store.toast({ text: "Notes is not here.", sub: "Add Notes from the Library, then try again.", kind: "warn", icon: "warn", duration: 7000 });
    else if (r.status !== "cancelled") store.failed("Could not hand the highlights to Notes.", r.error ? new Error(r.error.message) : undefined);
  } catch (e) { store.failed("Could not hand the highlights to Notes.", e); }
}
