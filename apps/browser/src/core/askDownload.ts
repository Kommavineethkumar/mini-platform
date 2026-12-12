// Labs, Ask from where it asked, round fifty-eight: a download says where it came from (browse.html#ask-where, "so you can see who
// is asking and why"; LABS-BUILT.md's "Not built: the same anchored ask for pop-ups and downloads").
//
// A download starts without a prompt, and the note said only "Downloading report.pdf", so a file the page started on its own read
// the same as one from the button the person pressed. A download is not made into a new ask here (that would be a new prompt, not a
// move). With the lab on, the Browser looks at once at what was just pressed on the page, exactly as for a pop-up (askEarly.ts
// `identifyEarly`: the engine's page layer from trusted presses first, the page-script guess as fallback, never drawing), and the
// note names it: "Downloading report.pdf, from “Download” on files.example." When nothing was found it says so plainly ("Mini
// couldn't tell what started it"), since a download can also come from an address the person typed. Site information on the tab
// lists the downloads started from the page it is on, with the same words.
//
// It only tells. The download goes exactly as before (no new ask, nothing held, blocked, answered or widened; the organization's
// policy is applied before any of this), and what is kept is a label in this view's memory while the tab stays on that page, never
// stored and never for a private tab. Pure rules here; the list is kept in askWhere.ts, the look in askDownload.ts. The control's
// name can come from the page-script guess, which a page could mislead, exactly as on the permission card.
import type { AskAnchor, AskFrom } from "./askAnchor";
import { ASK_ANCHOR_FRESH_MS, askFromOf } from "./askAnchor";

/** One download started on a tab's page: the downloads list row, its file name, the page it started on and what was used there. */
export interface DownloadFrom { rowId: string; tabId: string; name: string; pageUrl: string; from?: AskFrom; at: number }
export type DownloadFroms = readonly DownloadFrom[];

export const MAX_DOWNLOAD_FROMS = 30;
/** The most entries one page keeps; the oldest goes first. */
export const DOWNLOAD_FROMS_PER_PAGE = 6;
/** How long the note waits for the page to say what was pressed before it says it couldn't tell. */
export const DOWNLOAD_LOOK_MS = 600;
/**
 * How far back a press still counts as what started a download. Longer than a permission's ASK_ANCHOR_FRESH_MS: a download begins
 * only once the server has answered, which can take a few seconds for a generated file. Still short, so an older press is not named.
 */
export const DOWNLOAD_PRESS_MS = 4000;
/** The moment the look counts presses from, for a download that arrived at `at` (identifyEarly adds ASK_ANCHOR_FRESH_MS to it). */
export const downloadLookFrom = (at: number): number => at - Math.max(0, DOWNLOAD_PRESS_MS - ASK_ANCHOR_FRESH_MS);

const quoted = (name: string) => (name ? `“${name}”` : "a control");

/** What the note knows about one download. `page` is the host of the page it started on; `agent` when the agent drove the tab. */
export interface DownloadNote { name: string; page: string; anchor: Pick<AskAnchor, "kind" | "name"> | null; agent: boolean }

/**
 * The quiet note's words. Found: "Downloading report.pdf, from “Download” on files.example." The agent: "files.example started
 * downloading report.pdf when the agent used “Export”." Not found: "Downloading report.pdf. Mini couldn't tell what started it."
 */
export function downloadNote(n: DownloadNote): string {
  const file = n.name || "a file";
  const el = n.anchor && n.anchor.kind === "element" ? n.anchor : null;
  if (el && n.agent) return `${n.page || "The page"} started downloading ${file} when the agent used ${quoted(el.name)}.`;
  if (el) return n.page ? `Downloading ${file}, from ${quoted(el.name)} on ${n.page}.` : `Downloading ${file}, from ${quoted(el.name)}.`;
  return `Downloading ${file}. Mini couldn't tell what started it.`;
}

/** Site information's line for one download: "report.pdf, started when you used “Download”", or that Mini couldn't tell. */
export function downloadFromLine(d: Pick<DownloadFrom, "name" | "from">): string {
  const file = d.name || "A file";
  if (d.from?.kind !== "control") return `${file}. Mini couldn't tell what started it.`;
  const who = d.from.agent ? "the agent" : "you";
  return `${file}, started when ${who} used ${quoted(d.from.name)}`;
}

/**
 * Keep where a download came from (replacing an earlier entry for the same row). Nothing for a private tab, without a row or tab,
 * or without a web page to name.
 */
export function noteDownloadIn(
  list: DownloadFroms,
  e: { rowId: string; tabId: string; name: string; pageUrl: string; anchor: Pick<AskAnchor, "kind" | "name"> | null; agent: boolean; private: boolean },
  now: number,
): DownloadFroms {
  if (e.private || !e.rowId || !e.tabId || !webPage(e.pageUrl)) return list;
  const from = askFromOf(e.anchor && e.anchor.kind === "element" ? e.anchor : null, null, e.agent);
  const next: DownloadFrom = { rowId: e.rowId, tabId: e.tabId, name: e.name.slice(0, 200), pageUrl: e.pageUrl, at: now, ...(from ? { from } : {}) };
  const rest = list.filter((x) => x.rowId !== e.rowId);
  const samePage = rest.filter((x) => x.tabId === e.tabId && x.pageUrl === e.pageUrl);
  const drop = new Set(samePage.slice(0, Math.max(0, samePage.length - (DOWNLOAD_FROMS_PER_PAGE - 1))));
  return [...rest.filter((x) => !drop.has(x)), next].slice(-MAX_DOWNLOAD_FROMS);
}

/** The entries whose tab closed or left the page they started on. Same array when none did. */
export function endDownloadFroms(list: DownloadFroms, tabs: readonly { id: string; url: string; private?: boolean }[]): DownloadFroms {
  if (list.length === 0) return list;
  const at = new Map(tabs.filter((t) => !t.private).map((t) => [t.id, t.url]));
  const keep = list.filter((x) => at.get(x.tabId) === x.pageUrl);
  return keep.length === list.length ? list : keep;
}

/** The downloads started from this tab while it was on the page it is on now, oldest first. Never for a private tab. */
export function downloadsStartedFrom(list: DownloadFroms, tab: { id: string; url: string; private?: boolean }): DownloadFrom[] {
  if (tab.private) return [];
  return list.filter((d) => d.tabId === tab.id && d.pageUrl === tab.url);
}

function webPage(url: string): boolean {
  try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
}
