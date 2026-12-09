// Labs, Ask from where it asked (docs/design/mini-vision/browse.html#ask-where), round thirteen: the pulse on a background tab.
// "The prompt belongs to the pane that asked, so a background pane shows a pulse on its tab instead of stealing focus."
//
// The Browser says a page waits for the person's answer to a permission request through two sidebar fields it already has
// (CONTRACT § 3.4): a tab entry's `state.badge` is "asking", and its `subtitle` starts with the sentence that names the site
// ("news.example is asking to use your camera", segments joined by " · "). The shell draws a calm mark on that tab's row, and on
// the header of the pane that shows it when that pane is not focused, only while the tab is not the one in front (the card is
// then in view). Each new wait is announced politely once. Nothing here answers a request: only the person's press on the card does.
import { effect } from "@preact/signals";
import { announce } from "./announce";
import { keyOf, type SbEntry } from "./sidebarModel";

/** The badge text the Browser publishes for a tab whose permission card waits (apps/browser core/askPulse.ts `ASKING_BADGE`). */
export const ASKING_BADGE = "asking";
const FALLBACK = "A page is asking for permission";

/** The sentence for a tab whose permission card waits, or null. A row stripped of its subtitle (Glance-safe) gets a neutral one. */
export function askingOf(e: Pick<SbEntry, "kind" | "state" | "subtitle">): string | null {
  if (e.kind !== "tab" || e.state?.badge !== ASKING_BADGE) return null;
  const first = e.subtitle?.split(" · ")[0]?.trim();
  return first || FALLBACK;
}

/** The mark is for a tab the person is not looking at: not the selected row (the tab in front of the focused view). */
export const askingAway = (e: SbEntry): string | null => (e.selected ? null : askingOf(e));

/** The waiting sentence for a pane's header: its view shows a tab whose card waits, and the pane is not the focused one. */
export function paneAsking(entries: readonly SbEntry[], itemId: string, focusedId: string | null | undefined): string | null {
  if (itemId === focusedId) return null;
  for (const e of entries) if (e.ownerInstance === itemId && e.state?.active) return askingOf(e);
  return null;
}

/**
 * What to say for the waits now shown, given the keys already seen: each wait once, when it first shows while its tab is away (a
 * wait first seen in front is the card itself, which speaks for itself). Answers the sentences to speak and the keys to remember;
 * a wait that ended is forgotten, so a new one on the same tab is spoken again.
 */
export function newAsks(entries: readonly SbEntry[], seen: ReadonlySet<string>): { speak: string[]; keys: Set<string> } {
  const keys = new Set<string>();
  const speak: string[] = [];
  for (const e of entries) {
    const line = askingOf(e);
    if (!line) continue;
    const k = `${keyOf(e)}\u0001${line}`;
    keys.add(k);
    if (!seen.has(k) && !e.selected) speak.push(`${line}. Waiting in another tab.`);
  }
  return { speak, keys };
}

let started = false;
/** Announce each new background wait once (polite). Idempotent; the sidebar and the pane headers start it. */
export function startAskPulse(list: { readonly value: readonly SbEntry[] }): void {
  if (started) return;
  started = true;
  let seen = new Set<string>();
  effect(() => {
    const r = newAsks(list.value, seen);
    seen = r.keys;
    if (r.speak.length) announce(r.speak.join(" "), { key: "ask-pulse", coalesceMs: 400 });
  });
}
