// Your page, checked as you save (Labs, `labsYourPage`): what the Browser says of the pages from this computer that are open there
// (`coding.page`), as places in the files of the workspace folder; which page is the one being built here; the words; and the
// hand-off to the Agent. Plain data in and out.
import type { Site, SiteError } from "@mini/sdk/site";
import { MAX_ASK_CHARS } from "../ask";
import { builtFiles } from "../frompage/model";
import { codeAround, type RunError } from "../runerrors/model";

export interface PageErrors { /** Those with a line in a file of this folder, file by file, each file's from the top. */ placed: RunError[]; /** The others, in the page's own order. */ loose: SiteError[] }

/** Where a page's errors are in this folder. A name that two files here could have is nobody's: a mark on the wrong line is worse than none. */
export function placeErrors(site: Site, files: readonly string[]): PageErrors {
  const placed: RunError[] = [], loose: SiteError[] = [];
  for (const e of site.errors) {
    const at = e.path && e.line ? builtFiles(e.path, files) : [];
    if (at.length === 1 && at[0] && e.line) placed.push({ file: at[0], line: e.line, ...(e.column ? { column: e.column } : {}), words: e.words, warning: false });
    else loose.push(e);
  }
  const order = [...new Set(placed.map((p) => p.file))];
  placed.sort((a, b) => order.indexOf(a.file) - order.indexOf(b.file) || a.line - b.line || (a.column ?? 0) - (b.column ?? 0));
  return { placed, loose };
}

/** Whether a page took in, or uses, what was just saved here: the sign that it is the one being built. */
export const tookSave = (site: Site, save: string): boolean => !!save && site.after?.save === save && site.after.what !== "same";

export interface PageNow extends PageErrors { site: Site }
/**
 * The page to speak of: one of `ours` (it took in a save of ours, or it is drawn by files here), and of those the one with errors,
 * else the one that took the last save, else the one used last. Another app's page on this computer is left alone.
 */
export function pageOf(sites: readonly Site[], files: readonly string[], ours: ReadonlySet<string>, save: string): PageNow | null {
  const all = sites.map((site): PageNow => ({ site, ...placeErrors(site, files) })).filter((p) => p.placed.length > 0 || ours.has(p.site.id));
  return all.find((p) => p.placed.length > 0) ?? all.find((p) => p.site.total > 0) ?? all.find((p) => tookSave(p.site, save)) ?? all[0] ?? null;
}

// ------------------------------------------------------------------ words

export type PageTone = "danger" | "ok" | "quiet";
/** The one line in the status bar. Null: nothing to say. `save`: the save this Editor made last, "" when none. */
export function pageWords(p: PageNow, save: string): { words: string; tone: PageTone; /** It goes after a moment. */ brief?: true } | null {
  const { site } = p, took = tookSave(site, save);
  if (site.busy && save && site.after?.save !== save) return { words: "Checking your page", tone: "quiet" };
  if (site.total) return { words: `${site.total} ${site.total === 1 ? "error" : "errors"} on your page`, tone: "danger" };
  if (site.busy) return null;
  if (took && site.after?.what === "waits") return { words: "Reload your page to see this", tone: "quiet" };
  if (took && site.after?.look === "same") return { words: "Page updated, looks the same", tone: "ok", brief: true };
  return took ? { words: "Page updated, no errors", tone: "ok", brief: true } : null;
}
export const CHANGED = "Changed since then";
export const timesWords = (n: number | undefined): string => (n && n > 1 ? `Said ${n} times` : "");

/** The `ask.agent` hand-off: the question filled in, not sent; the page's errors and the code around them attached. */
export function pageAsk(p: PageNow, gone: ReadonlySet<number>, texts: ReadonlyMap<string, string>) {
  const rows = [
    ...p.placed.map((e, i) => `${e.file}:${e.line}${e.column ? `:${e.column}` : ""} ${e.words}${gone.has(i) ? " (this line was changed since)" : ""}`),
    ...p.loose.map((e) => `${e.path ? `${e.path}${e.line ? `:${e.line}` : ""} ` : ""}${e.words}`),
  ];
  const rest = p.site.total - rows.length, head = [`Page: ${p.site.address}`, "", "Errors on it:", ...rows, ...(rest > 0 ? [`and ${rest} more`] : [])].join("\n");
  return {
    intent: "ask.agent" as const,
    data: { prompt: `Fix the ${p.site.total === 1 ? "error" : "errors"} on the page I am building.`, attachments: [{ kind: "text", title: `Errors on ${p.site.address}`.slice(0, 80), text: head }, ...codeAround(p.placed, texts, MAX_ASK_CHARS - head.length)] },
  };
}
