import { signal } from "@preact/signals";
import { audibleScript } from "./core/scripts";
import type { Tab } from "./core/types";
import type { PageInfo } from "./pages";
import { wv } from "./webview";

export const audible = signal<ReadonlySet<string>>(new Set());
/** Native events (including WebAudio) take precedence over the legacy media-element probe. */
export const authoritativeAudio = new Set<string>();

const sentMuted = new Map<string, boolean>();
export function forgetPageAudio(id: string) { authoritativeAudio.delete(id); sentMuted.delete(id); }
export function syncPageAudio(pages: Record<string, PageInfo>, tabs: Tab[]) {
  for (const t of tabs) {
    const id = pages[t.id]?.wvId;
    if (t.muted && audible.value.has(t.id)) { const next = new Set(audible.value); next.delete(t.id); audible.value = next; }
    if (id && t.muted !== undefined && sentMuted.get(id) !== t.muted) void mutePage(id, t.muted);
  }
}

export async function mutePage(id: string, muted: boolean) {
  sentMuted.set(id, muted);
  try {
    const result = await wv.setMuted(id, muted);
    if (result?.ok || result?.muted === muted) return;
  } catch { /* older hosts only expose eval */ }
  if (sentMuted.get(id) !== muted) return; // a newer toggle won while the host answered
  try { await wv.eval(id, `document.querySelectorAll("audio,video").forEach(el => { el.muted = ${muted}; })`); } catch { /* page closed or inaccessible */ }
}

export async function pollPageAudio(getPages: () => Record<string, PageInfo>, getTabs: () => Tab[], evaluate: <T>(id: string, script: string) => Promise<T>) {
  for (const [id, info] of Object.entries(getPages())) {
    if (info.loading || !info.wvId || info.adapter === "offscreen" || authoritativeAudio.has(info.wvId)) continue;
    try {
      const playing = await evaluate<boolean>(id, audibleScript);
      // An event can arrive during eval; merge into the latest state instead of replacing other tabs' reports.
      if (authoritativeAudio.has(info.wvId) || getPages()[id]?.wvId !== info.wvId) continue;
      const next = new Set(audible.value);
      if (playing && !getTabs().find((t) => t.id === id)?.muted) next.add(id); else next.delete(id);
      audible.value = next;
    } catch { /* keep the last known state */ }
  }
}
