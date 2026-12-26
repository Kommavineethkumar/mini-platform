/**
 * The composer's "Add to this message" menu and "/" list, as data (flows AGT-03 and AGT-30).
 *
 * - `attachedLine`: the line under the composer, "3 attached · about 9.8k tokens", sized by the same estimate the run's
 *   context review gives each attachment (`attachmentTokens`, AGT-18).
 * - `slashSkillFilter`, `hasTeamSkills`, `skillSource`: the All / Mine / Team chips over the "/" list and each skill's
 *   source label. Mine is every skill that is not a team skill (your skills folder and your installed apps).
 * - `savableLastRun`: the open chat's last run when it has finished and has a message to keep, for the list's
 *   "Save as a skill…" row; where skills cannot be saved it does what the run view's "Save as recipe" does (`saveRunMessage`).
 */
import { attachmentTokens } from "../core/context-review";
import { FILES_APP } from "../core/customs-files";
import { sourceLabel, usable, type SlashSuggestion } from "../core/skills";
import type { ContextAttachment, Run, SkillInfo } from "../core/types";
import { tokenText } from "./contextSummary";
import type { SavedRecipe } from "./uiState";

/** "3 attached · about 9.8k tokens"; empty when nothing is attached. */
export function attachedLine(attachments: readonly ContextAttachment[]): string {
  if (!attachments.length) return "";
  const tokens = attachments.reduce((n, a) => n + attachmentTokens(a), 0);
  return `${attachments.length} attached · ${tokenText(tokens)}`;
}

export type SlashFilter = "all" | "mine" | "team";
export const SLASH_FILTERS: [SlashFilter, string][] = [["all", "All"], ["mine", "Mine"], ["team", "Team"]];

export const isTeamSkill = (s: Pick<SkillInfo, "source">) => s.source.startsWith("team:");

/** The chips show only when a team skill can be typed. */
export const hasTeamSkills = (skills: readonly SkillInfo[]) => usable([...skills]).some(isTeamSkill);

/** The skill a "/" row names (the typed one, never a shadowed duplicate). */
const skillNamed = (name: string, skills: readonly SkillInfo[]) => usable([...skills]).find((k) => k.name === name);

/** Where a skill row comes from, in words: "from your skills folder", "from your team (halden)". */
export function skillSource(name: string, skills: readonly SkillInfo[]): string | undefined {
  const k = skillNamed(name, skills);
  return k ? `from ${sourceLabel(k.source, k.scope)}` : undefined;
}

/** All keeps every row; Mine and Team keep only the skills of that kind. */
export function slashSkillFilter(items: SlashSuggestion[], skills: readonly SkillInfo[], filter: SlashFilter): SlashSuggestion[] {
  if (filter === "all") return items;
  return items.filter((it) => {
    if (it.kind === "team") return filter === "team";
    if (it.kind !== "skill") return false;
    const k = skillNamed(it.name, skills);
    return !!k && isTeamSkill(k) === (filter === "team");
  });
}

/** The open chat's last run, when it has finished and has a message to save; undefined otherwise. */
export function savableLastRun(s: { conv?: { lastRunId?: string } | null; runs?: Record<string, Run | undefined> }): Run | undefined {
  const id = s.conv?.lastRunId;
  const run = id ? s.runs?.[id] : undefined;
  if (!run?.prompt || run.status === "running" || run.status === "waiting") return undefined;
  return run;
}

/** The row's own words for the run it would save. */
export function lastRunTitle(run: Pick<Run, "title" | "prompt">): string {
  const t = (run.title || run.prompt).replace(/\s+/g, " ").trim();
  return t.length > 48 ? `${t.slice(0, 47)}…` : t;
}

/** What saving a run says once it is done: the same words wherever the save was started. */
export function saveRunMessage(r: SavedRecipe): string {
  if (r.where === "unconfirmed") return "Recipes didn’t confirm the save. Check Recipes before trying again.";
  return r.where === "recipes" ? `Saved “${r.title}” to Recipes` : r.where === "pending" ? "Saving the recipe waits for your OK in Requests" : `Saved “${r.title}” as a recipe`;
}

// ---------------------------------------------------------------- @tab

/** An open tab the "@" list can offer: its title and its site, never its address or its id as a label. */
export interface OpenTab {
  id: string; title: string; host: string;
  /** Set only on the page the person is viewing; left out otherwise. */
  active?: true;
  /** The tab group's name, cleaned; left out when the tab is in none. Only compared, never shown or sent. */
  group?: string;
  /** The project the tab belongs to, cleaned; left out for a personal tab. Only shown after the site, never sent or searched. */
  profile?: string;
  /** Set when the page is a video the Browser can read captions of (see `videoPageOf`); left out otherwise. The address is not kept. */
  video?: true;
}

/**
 * Whether an address is a video page whose captions the Browser's `browser.page.transcript.v1` can read: a YouTube watch, shorts,
 * live or embed address, or a youtu.be link. The same rule the Browser app applies (its `videoIdOf`); an app cannot import another's
 * code, so the rule is written out here and each side has its own test.
 */
export function videoPageOf(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  let id: string | null | undefined;
  if (host === "youtu.be") id = u.pathname.split("/")[1];
  else if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") {
    id = u.pathname === "/watch" ? u.searchParams.get("v") : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1];
  }
  return !!id && /^[A-Za-z0-9_-]{11}$/.test(id);
}

/** One line of plain text: control, direction and zero-width characters dropped, spaces folded, cut to `max` with an ellipsis. */
export function tabText(s: unknown, max: number): string {
  const t = (typeof s === "string" ? s : "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Most tabs the "@" list reads in; the menu itself shows far fewer. */
const MAX_OPEN_TABS = 50;

/**
 * The person's tabs the "@" list may offer, from what `browser.tabs.list.v1` answered: web pages only, newest first.
 * Agent tabs and private tabs are never offered. A snoozed or sleeping tab is left out too, because reading it would end
 * the snooze or wake it. The address stays here: a row carries its site only.
 */
export function openTabsFrom(raw: unknown): OpenTab[] {
  const rows = typeof raw === "object" && raw ? (raw as { tabs?: unknown }).tabs : undefined;
  if (!Array.isArray(rows)) return [];
  const found: (OpenTab & { last: number })[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || !r) continue;
    const t = r as Record<string, unknown>;
    if (typeof t.id !== "string" || !t.id || t.agent === true || t.private === true || t.snoozedUntil || t.sleeping === true) continue;
    let host: string;
    try {
      const u = new URL(String(t.url));
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      host = u.hostname.replace(/^www\./, "");
    } catch { continue; }
    const group = tabText(t.group, 40);
    const profile = tabText(t.profile, 40);
    found.push({ id: t.id, title: tabText(t.title, 60) || host, host, ...(videoPageOf(String(t.url)) ? { video: true as const } : {}), ...(t.active === true ? { active: true as const } : {}), ...(group ? { group } : {}), ...(profile ? { profile } : {}), last: typeof t.lastActive === "number" ? t.lastActive : -Infinity });
  }
  return found.sort((a, b) => b.last - a.last).slice(0, MAX_OPEN_TABS).map(({ id, title, host, active, group, profile, video }) => ({ id, title, host, ...(active ? { active } : {}), ...(group ? { group } : {}), ...(profile ? { profile } : {}), ...(video ? { video } : {}) }));
}

/** A page the person visited or bookmarked, as the "@" list offers it. The address stays here; a row shows its site only. */
export interface PagePick {
  /** The same page however it was reached (`pageKey`); also the chip's `link:` id. */
  key: string;
  url: string;
  title: string;
  host: string;
  from: "history" | "bookmark";
  /** When it was visited or bookmarked, in epoch milliseconds. */
  at: number;
}

/** Longest address a page pick may carry; a longer one is dropped rather than cut, because a cut address is another page. */
const MAX_PAGE_URL = 500;

/** The page an address points at, for telling one page from another: site without `www.`, path without a trailing slash, query kept; fragment and login dropped. */
export function pageKey(url: unknown): string | undefined {
  try {
    const u = new URL(String(url));
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  } catch {
    return undefined;
  }
}

/** One stored page as a pick, or nothing for a row that is not a web page or whose address is too long to carry whole. */
function pagePick(url: unknown, title: unknown, at: unknown, from: PagePick["from"]): PagePick | undefined {
  const key = pageKey(url);
  if (!key || typeof url !== "string") return undefined;
  const u = new URL(url);
  u.hash = "";
  u.username = "";
  u.password = "";
  const clean = u.href;
  if (clean.length > MAX_PAGE_URL) return undefined;
  const host = u.hostname.replace(/^www\./, "");
  return { key, url: clean, title: tabText(title, 60) || host, host, from, at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

/** A page handed over by its address (a tab dropped on the chat), as a pick, or nothing when the address is too long to carry whole. */
export const pagePickOf = (url: string, title: string | undefined): PagePick | undefined => pagePick(url, title, 0, "history");

/** Keeps the newest pick of each page. */
function newestPerPage(picks: PagePick[]): PagePick[] {
  const best = new Map<string, PagePick>();
  for (const p of picks) {
    const held = best.get(p.key);
    if (!held || p.at > held.at) best.set(p.key, p);
  }
  return [...best.values()];
}

/**
 * The pages the person visited, from what `browser.history.search.v1` answered. Visits an agent made and entries of a project
 * profile are never offered: they are not the person's own browsing, or not this chat's to see.
 */
export function historyPicksFrom(raw: unknown): PagePick[] {
  const rows = typeof raw === "object" && raw ? (raw as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(rows)) return [];
  const out: PagePick[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || !r) continue;
    const e = r as Record<string, unknown>;
    if (e.by !== "you" || e.profile) continue;
    const p = pagePick(e.url, e.title, e.visitedAt, "history");
    if (p) out.push(p);
  }
  return newestPerPage(out);
}

/** The person's bookmarks, from what `browser.bookmarks.list.v1` answered. Browser already withholds a private bookmark; one that arrives marked private is dropped again. */
export function bookmarkPicksFrom(raw: unknown): PagePick[] {
  const rows = typeof raw === "object" && raw ? (raw as { bookmarks?: unknown }).bookmarks : undefined;
  if (!Array.isArray(rows)) return [];
  const out: PagePick[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || !r) continue;
    const b = r as Record<string, unknown>;
    if (b.private === true) continue;
    const p = pagePick(b.url, b.title, b.addedAt, "bookmark");
    if (p) out.push(p);
  }
  return newestPerPage(out);
}

/** Whether every word of `q` is in the page's title or address. An empty query matches every page. */
export function pageMatches(p: PagePick, q: string): boolean {
  const hay = `${p.title} ${p.key}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/**
 * The pages worth offering for what was typed. Every word must be in the title or the address. A page is listed once (the
 * bookmark wins over a visit); a page that is already a chip, or already open in a tab (same site and title: an open tab
 * carries no address), is left out. From three typed letters a page whose title or site starts with the words comes first;
 * then the newest, then by title. The caller caps the list. `picks` is not changed.
 */
export function suggestPages(picks: readonly PagePick[], q: string, o: { open: readonly OpenTab[]; attached: ReadonlySet<string | undefined>; now?: number }): PagePick[] {
  const query = q.trim().toLowerCase();
  const isOpen = (p: PagePick) => o.open.some((t) => t.host === p.host && t.title.toLowerCase() === p.title.toLowerCase());
  const once = new Map<string, PagePick>();
  for (const p of picks) {
    const held = once.get(p.key);
    if (!held || (p.from === "bookmark" && held.from !== "bookmark") || (p.from === held.from && p.at > held.at)) once.set(p.key, p);
  }
  const starts = (p: PagePick) => query.length >= 3 && (p.title.toLowerCase().startsWith(query) || p.host.startsWith(query) || p.title.toLowerCase().split(/\s+/).some((w) => w.startsWith(query)) ? 1 : 0);
  return [...once.values()]
    .filter((p) => pageMatches(p, query) && !o.attached.has(`link:${p.key}`) && !isOpen(p))
    .sort((a, b) => Number(starts(b)) - Number(starts(a)) || b.at - a.at || a.title.localeCompare(b.title));
}

/**
 * What a page chip holds when the page was picked from history or bookmarks: its title and address, and a line saying the page
 * itself was not opened or read, so the model never mistakes it for the page's words.
 */
export function linkChipText(p: Pick<PagePick, "title" | "url">): string {
  return `${p.title}\n${p.url}\nThe page was not opened or read: this is only its title and address. The person can open it in Browser for the model to read.`;
}

/** A quiet suggestion for the empty chat. The prompt is fixed words: a page title or group name is shown at most, never sent. */
export interface PageStarter {
  slug: string; label: string; prompt: string;
  /** The tab a starter reads and sends by itself; the prompt is what is sent when there is no way to read it. */
  tab?: { id: string; title: string };
  /** What the starter reads from that tab: its captions, not its page. Left out to read the page. */
  read?: "captions";
}

/** What a page starter sends along with the page it read. */
export const PAGE_SUMMARY_PROMPT = "Summarise this page";
/** What the starter for a video sends along with the captions it read. */
export const VIDEO_SUMMARY_PROMPT = "Summarise this video from its captions";

/** Most tabs in a group that still read as "these tabs" to compare. */
const COMPARE_MIN = 2;
const COMPARE_MAX = 6;

/** A title that is really a web address: one with a scheme, or a dotted site followed by a path ("AC/DC" is a title, not this). */
const ADDRESS_LIKE = /^(?:[a-z][a-z0-9+.-]*:\/\/|[^\s/]+\.[^\s/]+\/\S*$)/i;

const activeTab = (tabs: readonly OpenTab[]): OpenTab | undefined => tabs.find((t) => t.active === true);

/** The page the person is viewing (the active tab), as `sendPage` takes it; undefined when no tab is in front. */
export function currentPage(tabs: readonly OpenTab[]): { id: string; title: string } | undefined {
  const here = activeTab(tabs);
  return here && { id: here.id, title: here.title };
}

/**
 * Up to two chips for the page being viewed: "Sum up" it, and "Compare" the tabs in its group. Pure: no page is read here.
 * With no viewed tab in the list (private, agent, asleep or snoozed tabs are left out by openTabsFrom) it offers nothing.
 */
export function pageStarters(tabs: readonly OpenTab[]): PageStarter[] {
  const here = activeTab(tabs);
  if (!here) return [];
  const title = tabText(here.title, 40);
  const name = !title || ADDRESS_LIKE.test(title) ? here.host : title;
  // A video's label never carries its title: a title is a stranger's text, and "this video" says all the chip needs to.
  const out: PageStarter[] = [here.video
    ? { slug: "sum-up-video", label: "Sum up this video", prompt: "Summarise this video from its captions", tab: { id: here.id, title: here.title }, read: "captions" }
    : { slug: "sum-up-page", label: `Sum up “${name}”`, prompt: "Summarise the page I'm viewing in Browser", tab: { id: here.id, title: here.title } }];
  const n = here.group ? tabs.filter((t) => t.group === here.group).length : 0;
  if (n >= COMPARE_MIN && n <= COMPARE_MAX) {
    // No count in the label: sleeping tabs are left out of `tabs`, so the number could differ from the group's real size.
    out.push({ slug: "compare-tabs", label: "Compare these tabs", prompt: "Compare the open tabs in Browser that are awake and in the same group as the page I'm viewing" });
  }
  return out;
}

/** A tab that could not be read, as the Browser answered: what `tabReadErrors` names and `retryTabReads` goes back to. */
export interface TabFailure { id: string; title: string; status: string; code?: string }

/** Why a tab could not be read, in words that never claim who decided (a Stop also reads as a denial). */
type TabReadWhy = "pending" | "closed" | "expired" | "not-shared" | "desktop-only" | "other";
const tabReadWhy = (status: string, code?: string): TabReadWhy =>
  status === "pending" ? "pending" : code === "not_found" ? "closed" : code === "request_expired" ? "expired" : code === "request_denied" || code === "forbidden" ? "not-shared" : code === "unsupported_role" ? "desktop-only" : "other";

/** Trying again can help for every reason except a tab that is gone. */
export const tabReadRetryable = (f: Pick<TabFailure, "status" | "code">): boolean => { const why = tabReadWhy(f.status, f.code); return why !== "closed" && why !== "desktop-only"; }

/** Why a video's captions could not be read, as `browser.page.transcript.v1` answered. */
export type VideoReadReason = "no_captions" | "unavailable" | "loading";

/** What a video tab that gave no captions says, naming it the way `tabReadError` does. Only fixed words and the cleaned title. */
export function videoReadError(reason: VideoReadReason | string | undefined, title?: string): string {
  const name = tabText(title, 40);
  const why = reason === "no_captions" ? "it has no captions." : reason === "loading" ? "the page is still loading." : "its captions could not be read right now.";
  return name ? `Could not read “${name}”: ${why}` : `Could not read that tab: ${why}`;
}

/**
 * The words that go with a video's captions in the chip: that they are captions, and when they are less than a person might
 * think (written by a machine, or cut short and how far they reach). Built from the Browser's flags only; nothing from the page.
 */
export function videoChipText(out: { text?: unknown; auto?: unknown; truncated?: unknown; coveredSeconds?: unknown }, max = Number.POSITIVE_INFINITY): string {
  let text = typeof out.text === "string" ? out.text : "";
  let truncated = out.truncated === true;
  let covered = typeof out.coveredSeconds === "number" && Number.isFinite(out.coveredSeconds) ? out.coveredSeconds : 0;
  const lead = ["Captions of this video."];
  if (out.auto === true) lead.push("A machine wrote them from the sound, so names and terms may be wrong.");
  // The chip is cut at `max` by the composer; cut here instead, at a line edge, so the words below say how far the captions reach.
  const room = max - lead.join(" ").length - 140;
  if (text.length > room) {
    const edge = text.lastIndexOf("\n", Math.max(0, room));
    text = edge > 0 ? text.slice(0, edge) : text.slice(0, Math.max(0, room));
    const stamps = [...text.matchAll(/^\[(?:(\d+):)?(\d+):(\d\d)\]/gm)];
    const last = stamps[stamps.length - 1];
    covered = last ? Number(last[1] ?? 0) * 3600 + Number(last[2]) * 60 + Number(last[3]) + 30 : 0;
    truncated = true;
  }
  if (truncated) {
    const minutes = Math.max(1, Math.floor(covered / 60));
    lead.push(`The video is longer: only the first ${minutes} ${minutes === 1 ? "minute" : "minutes"} are here.`);
  }
  return `${lead.join(" ")}\n\n${text}`;
}

/**
 * What a tab that could not be read says. With the tab's `title` the line names it ("Could not read “Morning news”: it was
 * closed."); without one it says "that tab". The title is plain text, cleaned and cut the way a chip's is.
 */
export function tabReadError(status: string, code?: string, title?: string): string {
  const name = tabText(title, 40);
  const why = tabReadWhy(status, code);
  if (!name) {
    if (why === "pending") return "Waiting for an answer in the Browser.";
    if (why === "closed") return "That tab was closed.";
    if (why === "expired") return "There was no answer in time. Try again.";
    if (why === "not-shared") return "That tab was not shared.";
    if (why === "desktop-only") return "This page can only be read in the Mini desktop app.";
    return "Could not read that tab.";
  }
  if (why === "pending") return `Waiting for an answer in the Browser to read “${name}”.`;
  const reason = why === "closed" ? "it was closed" : why === "expired" ? "there was no answer in time" : why === "not-shared" ? "it was not shared" : why === "desktop-only" ? "this page did not load here. The Mini desktop app can read it" : "it could not be read";
  return `Could not read “${name}”: ${reason}.`;
}

/** How many tab names one line carries before it says "and N more". */
const TAB_NAMES_SHOWN = 3;

/**
 * One line for every tab of a drop or a group that could not be read: the names, and why when it is the same for all of
 * them. One failure reads as `tabReadError` does. Empty when nothing failed.
 */
export function tabReadErrors(failed: readonly TabFailure[]): string {
  if (!failed.length) return "";
  const [only] = failed;
  if (only && failed.length === 1) return tabReadError(only.status, only.code, only.title);
  const named = failed.map((f) => tabText(f.title, 40)).filter(Boolean);
  const shown = named.slice(0, TAB_NAMES_SHOWN).map((n) => `“${n}”`);
  const rest = failed.length - shown.length;
  const names = !shown.length ? `${rest} tabs` : !rest ? (shown.length === 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`) : `${shown.join(", ")} and ${rest} more`;
  const whys = new Set(failed.map((f) => tabReadWhy(f.status, f.code)));
  const why = whys.size === 1 ? [...whys][0] : undefined;
  if (why === "pending") return `Waiting for an answer in the Browser to read ${names}.`;
  const reason = why === "closed" ? "they were closed" : why === "expired" ? "there was no answer in time" : why === "not-shared" ? "they were not shared" : why === "desktop-only" ? "they did not load here. The Mini desktop app can read them" : why === "other" ? "they could not be read" : undefined;
  return reason ? `Could not read ${names}: ${reason}.` : `Could not read ${names}.`;
}

// ---------------------------------------------------------------- PDF by path

/** The last part of a typed path, whether it was written with `/` or `\`: how a file chip is named. Empty when the path ends in a separator. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? "";
}

/** The app whose text action reads a PDF. */
const READER_APP = "dev.mini.reader";

/**
 * The Reader's text action, when it is installed and only reads (the newest version): how a typed `.pdf` path gets its words.
 * The action must come from the Reader app: any app can declare an id of that shape, and the typed path goes to it.
 */
export function pdfSource(actions: readonly { id: string; appId?: string; sideEffect?: string }[]): string | undefined {
  return actions.filter((a) => a.appId === READER_APP && /^reader\.text\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
}

/**
 * What to call the chip for the PDF the Reader has open: its file name, else the last part of its path, else its title,
 * else "PDF". Cleaned like a page title (one line, no control or direction marks, at most 60 characters).
 */
export function openPdfName(output: unknown): string {
  const o = typeof output === "object" && output ? (output as Record<string, unknown>) : {};
  const fromPath = typeof o.path === "string" ? fileNameOf(o.path) : "";
  for (const v of [o.name, fromPath, o.title]) {
    const t = tabText(v, 60);
    if (t) return t;
  }
  return "PDF";
}

/**
 * One plain sentence for a PDF that could not be read from the Reader's open document. The Reader's own messages are
 * written for the model (they name actions and arguments), so they are matched, never shown; anything not known
 * gets the generic line. `status` is the host's answer ("pending", "denied") or "failed" for a call that threw.
 */
export function openPdfError(status: string, message?: string): string {
  if (status === "pending") return "Waiting for your approval to read the PDF in the Reader.";
  const m = message ?? "";
  if (/no pdf is open/i.test(m)) return "No PDF is open. Open one in the Reader, then try again.";
  if (/selectable text|scanned/i.test(m)) return "This PDF is a scan, so there is no text to add.";
  if (/password/i.test(m)) return "This PDF is protected with a password. Unlock it in the Reader first.";
  if (/prepare the text/i.test(m)) return "The Reader couldn't read the words in this PDF.";
  if (/changed while/i.test(m)) return "The open PDF changed while it was being read. Try again.";
  if (status === "denied" && /\b(approv|not allowed|permission|denied it)/i.test(m)) return "Reading the PDF wasn't allowed.";
  return "The PDF couldn't be read. Try again.";
}

/** How many page numbers the empty-pages line names before it says "and N more". */
const EMPTY_PAGES_LISTED = 6;

/** The line that names pages with no text, in plain words. `pages` is sorted and not empty. */
function emptyPagesLine(pages: number[]): string {
  const shown = pages.slice(0, EMPTY_PAGES_LISTED).map(String);
  const more = pages.length - shown.length;
  if (more > 0) shown.push(`${more} more`);
  if (shown.length === 1) return `Page ${shown[0]} has no text (blank or a scan), so nothing from it is here.`;
  const list = `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `Pages ${list} have no text (blank or a scan), so nothing from them is here.`;
}

/**
 * The chip text for what `reader.text.vN` answered: each page under a "[Page N]" heading, never longer than `max`.
 * The Reader budgets only the page text, so the headings and the closing lines are made room for here, and a page
 * that does not fit is left out whole. Pages that came back with no text (blank, or a scan) are named in a line
 * after the text, so the answer cannot pass for the whole document; that line is the first thing dropped when the
 * cap needs the room. Whenever text was left out, the last line says where it stops; that line is never cut. With no
 * room for any text (`max` under the note's length) the note alone is returned. Undefined when there are no pages
 * with words in them.
 */
export function pdfAttachText(output: unknown, max: number): string | undefined {
  const o = typeof output === "object" && output ? (output as Record<string, unknown>) : undefined;
  if (!o || !Array.isArray(o.pages)) return undefined;
  const blocks: { page: number; text: string }[] = [];
  const empty: number[] = [];
  for (const p of o.pages) {
    const r = typeof p === "object" && p ? (p as Record<string, unknown>) : undefined;
    if (!r || typeof r.page !== "number" || typeof r.text !== "string") continue;
    if (!r.text.trim()) {
      if (Number.isInteger(r.page) && r.page > 0 && !empty.includes(r.page)) empty.push(r.page);
      continue;
    }
    const label = tabText(r.label, 40);
    blocks.push({ page: r.page, text: `[Page ${r.page}${label && label !== String(r.page) ? ` (${label})` : ""}]\n${r.text}` });
  }
  if (!blocks.length) return undefined;
  empty.sort((a, b) => a - b);
  const whole = blocks.map((b) => b.text).join("\n\n");
  const truncated = o.truncated === true;
  if (!truncated && whole.length <= max) {
    if (!empty.length) return whole;
    const withEmpty = `${whole}\n\n${emptyPagesLine(empty)}`;
    return withEmpty.length <= max ? withEmpty : whole;
  }
  const total = typeof o.totalPages === "number" ? o.totalPages : 0;
  const note = (page: number, partial: boolean) => `The PDF goes on: the text stops on page ${page} of ${Math.max(total, page)}${partial ? `, and page ${page} may be cut short` : ""}.`;
  const room = 2 + Math.max(...blocks.map((b) => note(b.page, true).length));
  let body = "";
  let kept = 0;
  for (const b of blocks) {
    const next = kept ? `${body}\n\n${b.text}` : b.text;
    if (next.length > max - room) break;
    body = next;
    kept++;
  }
  // The first page alone is too long: keep its start, and say the page may be cut short.
  const partial = !kept || (truncated && blocks.length === 1);
  const last = blocks[Math.max(kept - 1, 0)].page;
  if (!kept) body = blocks[0].text.slice(0, Math.max(max - room, 0)).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  const stop = note(last, partial);
  // Only pages before the stop are named: the pages after it are covered by the stop line.
  const before = empty.filter((n) => n <= last);
  const emptyLine = before.length ? emptyPagesLine(before) : "";
  const tail = emptyLine && (body ? body.length + 2 : 0) + emptyLine.length + 2 + stop.length <= max ? `${emptyLine}\n\n${stop}` : stop;
  return body ? `${body}\n\n${tail}` : tail;
}

// ---------------------------------------------------------------- pick a file by name

/** One workspace file the "Attach files…" list can offer: `path` is what is attached; `name` and `folder` are only what a row shows. */
export interface FileMatch { path: string; name: string; folder: string }

/** Most files the list offers, how many characters a search needs, and how long typing must pause before it runs. */
const MAX_FILE_MATCHES = 6;
const FILE_SEARCH_MIN = 2;
const FILE_SEARCH_MAX = 100;
export const FILE_SEARCH_WAIT_MS = 400;

/** What the list says when a search answered and found no file by that name. It claims nothing about the rest of the workspace. */
export const NO_FILE_FOUND = "Nothing found by that name. Try more letters or the full path.";

/**
 * The Files app's own search action, when it is installed and only reads (the newest version): how a typed name finds files.
 * The action must come from the Files app: any app can declare an id of that shape, and what is typed here goes to it.
 */
export function fileSearchSource(actions: readonly { id: string; appId?: string; sideEffect?: string }[]): string | undefined {
  return actions.filter((a) => a.appId === FILES_APP && /^files\.search\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
}

/**
 * The text to search for, trimmed: undefined when it is too short, when it is longer than a name anyone types (so a pasted line
 * is never sent), or when it is a typed path (a slash, a backslash or a leading `~`) rather than a name.
 */
export function fileSearchQuery(typed: string): string | undefined {
  const q = typed.trim();
  return q.length < FILE_SEARCH_MIN || q.length > FILE_SEARCH_MAX || /[\\/]/.test(q) || q.startsWith("~") ? undefined : q;
}

/** A workspace-relative path that is safe to offer and to attach: not absolute, not `~`, no drive letter, backslash, `..` part or hidden control, direction or zero-width character. */
function plainRelativePath(p: string): boolean {
  return !!p && !/^[/~]|^[A-Za-z]:|[\\\p{Cc}\p{Cf}]/u.test(p) && !p.split("/").includes("..");
}

/**
 * The files a name search may offer, from what `files.search.vN` answered: name hits only, never a text hit and never its
 * snippet, never a row the Files app marked blocked. Paths that could look like another file (or leave the workspace)
 * are left out. Names that start with `query` come first, then fewer folders, then shorter paths; at most six.
 */
export function fileMatchesFrom(raw: unknown, query = ""): FileMatch[] {
  const rows = typeof raw === "object" && raw ? (raw as { results?: unknown }).results : undefined;
  if (!Array.isArray(rows)) return [];
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const found: { path: string; first: boolean; depth: number }[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || !r) continue;
    const f = r as Record<string, unknown>;
    if (f.match !== "name" || f.blocked === true || typeof f.path !== "string" || !plainRelativePath(f.path) || !fileNameOf(f.path) || seen.has(f.path)) continue;
    seen.add(f.path);
    found.push({ path: f.path, first: !!q && fileNameOf(f.path).toLowerCase().startsWith(q), depth: f.path.split("/").length });
  }
  found.sort((a, b) => Number(b.first) - Number(a.first) || a.depth - b.depth || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return found.slice(0, MAX_FILE_MATCHES).map(({ path }) => {
    const name = fileNameOf(path);
    return { path, name: tabText(name, 60), folder: tabText(path.slice(0, path.length - name.length).replace(/\/$/, ""), 60) };
  });
}
