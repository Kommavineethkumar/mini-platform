// Find pages by what they said (Labs, the Browser's own switch `labsPageWords`, off by default; docs/design/find-by-words.md): the
// small part the Browser always has. What reads, keeps and finds (pageWords.ts, core/pageWords*.ts, ui/PageWords*.tsx) loads with
// the switch. Off, no page is asked anything, nothing shows, and what was kept is deleted.
import { computed, effect, signal } from "@preact/signals";
import type { HistoryEntry, Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { ready, settings } from "./state";

export const pageWordsOn = computed(() => settings.value.labsPageWords === true);

/** A page of the person's own: a private tab leaves nothing behind, and what an Agent opened was not read by them. */
export const mayRead = (t: Pick<Tab, "url" | "private" | "agent"> | null | undefined): boolean => !!t && !t.private && !t.agent && isWebUrl(t.url);

/** What Mini kept of a page, shown because the words are not on it any more, or because the person asked for it. */
export interface KeptCopy { url: string; title: string; seen: number; text: string; query: string; why: "asked" | "missing" | "unread"; tabId?: string }
export const keptCopy = signal<KeptCopy | null>(null);

/** History was deleted here: the words of those pages go too. `since`: everything read from then on. No `what`: everything. */
export function forgetWordsOf(what?: { pages?: readonly Pick<HistoryEntry, "url" | "profile">[]; since?: number }): void {
  if (!pageWordsOn.peek()) return;
  void import("./pageWords").then((m) => m.forgetWords(what)).catch(() => {});
}

/** Says that something may have been kept, so a switch that went off while no Browser was open is seen at the next start. */
export const KEEPING_KEY = "browser.pageWordsKeeping";

export function watchPageWords(): () => void {
  let was: boolean | null = null, live = true, stop: (() => void) | undefined;
  const end = effect(() => {
    if (!ready.value) return;
    const on = pageWordsOn.value, before = was;
    if (on === before) return;
    was = on;
    if (on) {
      void import("./pageWords").then((m) => { if (live && !stop && pageWordsOn.peek()) stop = m.startPageWords(); }).catch(() => {});
      return;
    }
    keptCopy.value = null;
    stop?.(); stop = undefined;
    const clear = () => import("./pageWords").then((m) => m.clearPageWords());
    void (before ? clear() : mini.kv.get<unknown>(KEEPING_KEY).then((v) => (v && !pageWordsOn.peek() ? clear() : undefined))).catch(() => {});
  });
  return () => { live = false; end(); stop?.(); };
}
