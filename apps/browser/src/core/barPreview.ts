// "The bar knows the pane", a dry run in the Browser's pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal and Files draw theirs; this is the Browser's. While the command bar is open over the Browser and the
// person arrows onto one of the Browser's own actions that stays inside the app (open an address, open a new tab, Reader,
// add a bookmark, bring snoozed tabs back), the shell asks the Browser to draw what it would do.
//
// Pure: worked out only from what the view already holds (the tab in front, whether Reader is open, the bookmarks, the tab
// list, the organization's policy as loaded, the profile new tabs open in). No page is read, nothing is fetched, written,
// stored or sent. Return in the bar runs the action as before, through the usual path.
import { findBookmark } from "./bookmarks";
import type { BookmarksState, Tab } from "./types";
import { displayUrl, hostOf, internalPage, isWebUrl, normalizeWebUrl, urlKey } from "./url";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** What the view holds now, read when the shell asks. */
export interface BrowserDryContext {
  /** The tab in front, or null when there is none. */
  tab: Pick<Tab, "id" | "url" | "title" | "private"> | null;
  /** Reader for the tab in front: open, still reading the page, or not open. */
  reader: "open" | "loading" | null;
  /** The page in front is still loading. */
  loading: boolean;
  bookmarks: BookmarksState;
  /** Every tab the view holds (for snoozed tabs and pages already open). */
  tabs: readonly Pick<Tab, "url" | "title" | "private" | "snoozedUntil">[];
  /** The profile a new tab opens in, in the words the identity chip uses ("Personal", a project's name). */
  newTabProfile: string;
  /** The organization's verdict on an address, as the tab would get it (`blockFor`), or null when it may open. */
  blocked: (url: string) => { title: string; text: string } | null;
  now: number;
}

export type BrowserDryRun =
  | { kind: "open"; url: string; profile: string; already: number }
  | { kind: "newtab"; profile: string }
  | { kind: "reader"; state: "open" | "close" | "loading" | "none"; title: string; host: string; private: boolean }
  | { kind: "bookmark"; url: string; title: string; state: "new" | "update" | "same"; folder: string | null; newFolder: boolean; was: { title: string; folder: string | null } | null }
  | { kind: "wake"; due: string[]; later: number; next: number | null }
  | { kind: "refused"; action: string; problem: string };

/** The most snoozed tabs a dry run names; the rest are counted. */
export const DRY_TABS = 5;
/** The worker keeps at most this much of a bookmark's title (`browser.bookmark.add.v1`). */
const TITLE_KEEP = 300;
const NAME_MAX = 48;
const LABEL_MAX = 120;

const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** A title or address as the bar shows it: one line, invisible characters made visible, long ones cut. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(/\s+/g, " ").trim().replace(HIDDEN, "�");
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** The first of `tries` that fits in a label. */
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? short(tries[tries.length - 1] ?? "", LABEL_MAX);
const titleOrHost = (t: { title: string; url: string }) => short(t.title.trim() || hostOf(t.url) || t.url);

const refused = (action: string, problem: string, what: string) => ({
  run: { kind: "refused", action, problem } as BrowserDryRun,
  label: fitLabel(`The Browser would refuse this ${what}: ${problem.replace(/\.$/, "")}`, `The Browser would refuse this ${what}`),
});

/** `browser.open.v1`: the address must already be a web address (the handler does not guess), and the policy must allow it. */
function openRun(ask: DryAsk, ctx: BrowserDryContext) {
  const raw = str(ask.input.url);
  if (!raw) return null;
  if (!isWebUrl(raw)) return refused(ask.action, "It needs an address that starts with http:// or https://.", "address");
  const block = ctx.blocked(raw);
  if (block) return refused(ask.action, `${block.title}. ${block.text}`, "address");
  const key = urlKey(raw);
  const already = ctx.tabs.filter((t) => !t.private && !t.snoozedUntil && isWebUrl(t.url) && urlKey(t.url) === key).length;
  const where = short(displayUrl(raw));
  return {
    run: { kind: "open", url: raw, profile: ctx.newTabProfile, already } as BrowserDryRun,
    label: fitLabel(`A new tab would open at ${where}, in ${ctx.newTabProfile}`, `A new tab would open at ${where}`, "A new tab would open at that address"),
  };
}

function readerRun(ctx: BrowserDryContext) {
  const t = ctx.tab;
  const base = { kind: "reader" as const, title: t ? titleOrHost(t) : "", host: t ? hostOf(t.url) : "", private: !!t?.private };
  if (!t || !isWebUrl(t.url)) {
    const page = t ? internalPage(t.url) : null;
    return { run: { ...base, state: "none" } as BrowserDryRun, label: page ? "Reader works on web pages, and this tab shows one of Mini's own pages" : "Reader needs a web page in front" };
  }
  // Never put a private tab's title in a sentence that leaves the Browser.
  const which = t.private ? "this private tab" : `“${short(base.title, 60)}”`;
  if (ctx.reader === "open") return { run: { ...base, state: "close" } as BrowserDryRun, label: fitLabel(`Reader would close and ${which} would show as the page again`, "Reader would close and the page would show again") };
  if (ctx.reader === "loading") return { run: { ...base, state: "close" } as BrowserDryRun, label: "Reader is still reading the page, and this would stop it" };
  if (ctx.loading) return { run: { ...base, state: "loading" } as BrowserDryRun, label: "The page is still loading, so Reader would ask you to wait" };
  return { run: { ...base, state: "open" } as BrowserDryRun, label: fitLabel(`Reader would show ${which} as an article, if it reads like one`, "Reader would show this page as an article, if it reads like one") };
}

/** `browser.bookmark.add.v1`, read the way its worker does: a bare host becomes an address, a named folder is found or made. */
function bookmarkRun(ask: DryAsk, ctx: BrowserDryContext) {
  const raw = str(ask.input.url);
  if (!raw) return null;
  const url = normalizeWebUrl(raw);
  if (!url) return refused(ask.action, "It needs a web address such as https://example.com.", "bookmark");
  const title = (typeof ask.input.title === "string" ? ask.input.title : "").slice(0, TITLE_KEEP);
  const fname = typeof ask.input.folder === "string" ? ask.input.folder.trim() : "";
  const found = fname ? ctx.bookmarks.folders.find((f) => f.name.toLowerCase() === fname.toLowerCase()) : undefined;
  const folderName = fname ? found?.name ?? fname : null;
  const ex = findBookmark(ctx.bookmarks, url);
  const exFolder = ex?.folder ? ctx.bookmarks.folders.find((f) => f.id === ex.folder)?.name ?? null : null;
  const where = short(displayUrl(url));
  if (!ex) {
    const run: BrowserDryRun = { kind: "bookmark", url, title: title || url, state: "new", folder: folderName, newFolder: !!fname && !found, was: null };
    return { run, label: fitLabel(folderName ? `${where} would be bookmarked in “${short(folderName, 30)}”` : `${where} would be bookmarked`, "That address would be bookmarked") };
  }
  const nextTitle = title || ex.title;
  const nextFolder = fname ? folderName : exFolder;
  const same = nextTitle === ex.title && (fname ? !!found && found.id === ex.folder : true);
  const run: BrowserDryRun = { kind: "bookmark", url, title: nextTitle, state: same ? "same" : "update", folder: nextFolder, newFolder: !!fname && !found, was: { title: ex.title, folder: exFolder } };
  return { run, label: same ? fitLabel(`${where} is already bookmarked, so nothing would change`, "That address is already bookmarked") : fitLabel(`${where} is already bookmarked, and its bookmark would change`, "That address is already bookmarked, and its bookmark would change") };
}

/** `browser.snooze.wake.v1`: the snoozed tabs that are due come back; private tabs are never counted or named. */
function wakeRun(ctx: BrowserDryContext) {
  const snoozed = ctx.tabs.filter((t) => !t.private && !!t.snoozedUntil);
  const due = snoozed.filter((t) => (t.snoozedUntil as number) <= ctx.now);
  const later = snoozed.filter((t) => (t.snoozedUntil as number) > ctx.now);
  const next = later.length ? Math.min(...later.map((t) => t.snoozedUntil as number)) : null;
  const names = due.map(titleOrHost);
  const run: BrowserDryRun = { kind: "wake", due: names, later: later.length, next };
  if (!due.length) return { run, label: later.length ? "No snoozed tab is due yet, so none would come back" : "No tab is snoozed, so nothing would come back" };
  return { run, label: due.length === 1 ? fitLabel(`“${short(names[0] ?? "", 60)}” would come back`, "1 snoozed tab would come back") : `${plural(due.length, "snoozed tab", "snoozed tabs")} would come back` };
}

/** The dry run of one of the Browser's own actions, and the one sentence the bar shows about it; null when none is drawn. */
export function browserDryRun(ask: DryAsk, ctx: BrowserDryContext): { run: BrowserDryRun; label: string } | null {
  switch (ask.action) {
    case "browser.open.v1": return openRun(ask, ctx);
    case "browser.tab.new.v1": return { run: { kind: "newtab", profile: ctx.newTabProfile }, label: fitLabel(`A new tab would open on the start page, in ${ctx.newTabProfile}`, "A new tab would open on the start page") };
    case "browser.reader.toggle.v1": return readerRun(ctx);
    case "browser.bookmark.add.v1": return bookmarkRun(ask, ctx);
    case "browser.snooze.wake.v1": return wakeRun(ctx);
    default: return null;
  }
}
