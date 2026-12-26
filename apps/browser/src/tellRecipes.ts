// A download as what starts a routine (Recipes, Labs; docs/design/recipes-when.md): the Browser's part. When a download that
// this Browser view saw finishes, Recipes is told its name, kind and site, but only after it said that a routine of the person's
// waits for one. So with none, nothing about a download leaves the Browser. Never for a private tab, nor for one an agent works in:
// what a page makes an agent download is not something the person did.
import { type DownloadKind, downloadKind } from "./core/downloadKinds";
import type { Download } from "./core/downloads";
import { downloadChanges } from "./live";
import { mini } from "./mini";
import { tabs } from "./state";

export const DOWNLOAD_EVENT = "browser.download.finished";
export interface TellDeps {
  wanted(): Promise<readonly string[]>;
  tell(payload: { name: string; kind: DownloadKind; site?: string }): Promise<unknown>;
}

const live: TellDeps = {
  wanted: async () => (await mini.call<{ events?: string[] }>("recipes.events.wanted.v1", {}))?.events ?? [],
  // Unlike a bookmark (tellRoutines.ts), it is answered when the routines have run, which nothing here waits for.
  tell: (payload) => mini.call("recipes.trigger.event.v1", { event: DOWNLOAD_EVENT, payload }),
};

const siteOf = (d: Download): string | undefined => {
  for (const url of [d.pageUrl, d.url]) {
    try { const h = new URL(url ?? "").hostname.replace(/^www\./, ""); if (h) return h; } catch { /* a blob: or data: address has no site */ }
  }
  return undefined;
};

/** The download that has just finished well, if any. A row that was finished before is not news. */
export function justFinished(before: readonly Download[], after: readonly Download[]): Download | undefined {
  return after.find((d) => d.state === "completed" && !before.some((b) => b.id === d.id && b.state === "completed"));
}

/** Called with every live change to the downloads list (live.ts `downloadChanges`). */
export async function noteForRecipes(before: readonly Download[], after: readonly Download[], d: TellDeps = live): Promise<void> {
  const done = justFinished(before, after);
  if (!done || done.private) return;
  const tab = done.tabId ? tabs.peek().tabs.find((t) => t.id === done.tabId) : undefined;
  if (tab?.private || tab?.agent) return;
  try {
    if (!(await d.wanted()).includes(DOWNLOAD_EVENT)) return;
    const site = siteOf(done);
    await d.tell({ name: done.name, kind: downloadKind(done.name), ...(site ? { site } : {}) });
  } catch { /* Recipes is not here, or a routine failed and says so in its own history: the download is fine either way */ }
}

/** Start listening (once per view). Returns a function that stops. */
export function startTellingRecipes(): () => void {
  const fn = (before: Download[], after: Download[]) => { void noteForRecipes(before, after); };
  downloadChanges.add(fn);
  return () => { downloadChanges.delete(fn); };
}
