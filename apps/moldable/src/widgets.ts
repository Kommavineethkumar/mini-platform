// The Moldable widget: pure shaping of the notebook pages (storage.kv `page:<id>`, pages.ts) into `WidgetData` (CONTRACT § 3.7).
// No DOM, no ctx. Pages the person never edited (the samples carry `updated: 0`) are not "recent".
import type { Page } from "./core/notebook";

export const APP_ID = "dev.mini.moldable";
/** Pages shown. */
export const MAX_ROWS = 5;
/** Pages read from storage per refresh: keys come back sorted by id, not by time, so a notebook larger than this is sampled. */
export const READ_CAP = 100;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A stored value that is a usable page, or null. Snippets that are not objects are dropped. */
export function asPage(raw: unknown): Page | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Partial<Page>;
  if (typeof p.id !== "string" || typeof p.title !== "string") return null;
  const snippets = Array.isArray(p.snippets) ? p.snippets.filter((s) => !!s && typeof s === "object") : [];
  return { id: p.id, title: p.title, snippets, updated: typeof p.updated === "number" && Number.isFinite(p.updated) ? p.updated : 0 };
}

/** "2 scripts · 1 example", or "text only". */
export function describePage(p: Page): string {
  const scripts = p.snippets.filter((s) => s.kind === "script").length;
  const examples = p.snippets.filter((s) => s.kind === "example").length;
  const parts = [scripts ? plural(scripts, "script") : "", examples ? plural(examples, "example") : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "text only";
}

export interface MoldableWidget {
  kind: "list" | "empty";
  title: string; updatedAt: number; private: true; value?: number; subtitle?: string;
  items?: { id: string; title: string; subtitle: string; time: number; icon: string; private: true; open: { app: string; view: string; params: { page: string } } }[];
  footer?: { text: string; open: { app: string; view: string; params: { newPage: string } } };
  empty?: { text: string };
  glance: { text: string; icon: string };
}

/** The pages edited last. `total` is the number of pages the notebook holds (it may exceed `pages` when the read was capped). */
export function recentPagesWidget(pages: Page[], total = pages.length, now = Date.now()): MoldableWidget {
  // The page is made when the view opens with this id (openPages.ts `pageRequest`), once: pressed twice, it comes back to the same one.
  const footer = { text: "New page", open: { app: APP_ID, view: "main", params: { newPage: `p_${now.toString(36)}` } } };
  const edited = pages.filter((p) => p.updated > 0).sort((a, b) => b.updated - a.updated);
  if (!edited.length) {
    return {
      kind: "empty", title: "Recent pages", updatedAt: now, private: true, glance: { text: total ? plural(total, "page") : "No pages", icon: "code" },
      empty: { text: total ? "No pages edited yet. Change a page and it shows up here." : "The notebook is empty. Write a page and it shows up here." }, footer,
    };
  }
  const items = edited.slice(0, MAX_ROWS).map((p) => ({
    id: p.id, title: clip(p.title.trim() || "Untitled page", 60), subtitle: describePage(p), time: p.updated, icon: "code",
    private: true as const, open: { app: APP_ID, view: "main", params: { page: p.id } },
  }));
  return {
    kind: "list", title: "Recent pages", updatedAt: now, private: true, value: total, subtitle: total === 1 ? "page" : "pages", items, footer,
    glance: { text: plural(total, "page"), icon: "code" },
  };
}
