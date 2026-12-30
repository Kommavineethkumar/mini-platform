// Headless worker: the data-only agent actions. Reads and writes the same storage.kv keys as the UI.
// Private tabs live in a different key and are never read here.
import { addBookmark, addFolder, emptyBookmarks } from "./core/bookmarks";
import { IMPORT_BATCHES_MAX, mergeBookmarkImport, parseBookmarkFile, undoBookmarkImport, type ImportBatch } from "./core/bookmarkImport";
import { iconsForUrls } from "./core/answerIcons";
import { historyText, withoutTop } from "./core/noteText";
import { searchHistory, type HistoryWindow } from "./core/history";
import { ABOUT_DEFAULT, ABOUT_MAX, LIST_DEFAULT, LIST_MAX, copiesToSearch, keptAboutPage, keptItem, keptList, offsetOf, waitingPages } from "./core/kept";
import { COPIES_MS, searchCopies } from "./keptCopies";
import { parseKeptItemInput } from "@mini/sdk/kept";
import { wakeEntries, type SidebarEntry } from "./core/sidebar";
import { TAB_WRITE_ATTEMPTS, tabPartKeys, tabWriter } from "./core/tabStore";
import { readAcross, readReceipt, receiveTabs, takeBack } from "./core/across";
import { mayOpenSources, openSources, readSourcePages } from "./core/noteSources";
import { dissolveConflict, planGroupEdits, type GroupEdit } from "./core/groupEdit";
import { STORE_PREFIX, profileNameOf, readProfiles, type ProjectProfile } from "./core/identity";
import { openedJustNow, readyWords, setTabs, setsDue } from "./core/pageSets";
import { backWords, returnsAt, validSnoozeUntil } from "./core/snooze";
import { keepsDateWords } from "./core/snoozeChange";
import { emptyTabs, tabsReducer } from "./core/tabs";
import { EXPORT_CHARS_AGENT, EXPORT_CHARS_PERSON, tabsMarkdown } from "./core/tabsMarkdown";
import { duplicateOf } from "./core/sameTabs";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./core/types";
import { hostOf, isWebUrl, normalizeWebUrl, pageTitle } from "./core/url";
import { snoozeLink, unsnoozeLink } from "./core/snoozeLink";
import { readRepeat } from "@mini/types/snoozeRepeat";
import { carriesSignIn } from "@mini/types/pageAddress";
import { readBookmarks, type BookmarksAsk } from "./bookmarksRead";
import { pagesScreen, tabsScreen, teamScreen } from "./launcherScreen";
import { GROUP_COLORS } from "./core/types";
import { listPageChecks } from "./pagecheck/workerList";
import { teamAnswer } from "./core/teamAnswer";
import { TEAM_PAGES_ROOM, teamUrl } from "./core/teamPages";
import { teamRoomProblem } from "./core/teamRoom";
import { readTeamCopy } from "./teamCopy";
import { tendWaits } from "./snoozeWatch";
import { keepBack } from "./watch/updates";
import { tellDue } from "./watch/worker";
import { cleanAsk } from "./core/teamWatches";
import { firstLook, teamLooker } from "./teamWatchLook";
import { runTeamWatches } from "./teamWatchRun";
import { tellRoutines } from "@mini/sdk/routineEvents";
import { laterReadyActions } from "./laterReadyRun";
import { answerActions } from "./pageAnswer/worker";
import { dataActionsForAll } from "./siteData/agents";
import { hostCall } from "./siteData/worker";
import { apiActionsForAll } from "./siteApi/agents";
import { apiHostCall } from "./siteApi/worker";
import { watchActionsForAll } from "./watch/agents";
import { phoneUpdates } from "./watch/phone";
import { watchChoices } from "./watch/recipes";
import widgetActions from "./widget-worker";

interface Ctx {
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any>;
  invoke?(action: string, input?: unknown): Promise<unknown>;
  log?(...a: unknown[]): void;
  /** Who is calling, as the host verified it (CONTRACT "Run context in handlers"). */
  actor?: { kind?: string; appId?: string };
  /** The agent run, when one invoked the action. */
  task?: string;
  /** The workspace or project the action runs in. */
  context?: { account?: string; org?: string; workspace: string; project?: string };
  /** The person's saved app settings over the manifest defaults. */
  settings?: Record<string, unknown>;
}

const get = async <T>(ctx: Ctx, key: string): Promise<T | undefined> => (await ctx.cap("storage.kv", "get", { key }))?.value ?? undefined;
const set = (ctx: Ctx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });

/** The saved list with the tabs of every part of it, and which part each of those is in. Throws when a part can't be read. */
async function readWholeTabs(ctx: Ctx): Promise<{ stored: TabsState | undefined; whole: TabsState | undefined; parts: Map<string, TabsState["tabs"]> }> {
  const root = await get<TabsState & { shards?: number }>(ctx, KV.tabs), parts = new Map<string, TabsState["tabs"]>();
  const count = root?.shards ?? 0;
  if (count === 0) return { stored: root, whole: root, parts };
  const incomplete = () => new Error("Couldn’t read all saved tabs for export.");
  const keys = tabPartKeys(root, KV.tabs);
  if (!root || !Array.isArray(root.tabs) || !keys.length || keys.length !== count) throw incomplete();
  const shards = await Promise.all(keys.map((k) => get<Pick<TabsState, "tabs">>(ctx, k).catch(() => undefined)));
  const tabs = root.tabs.slice();
  const seen = new Set(tabs.map(t => t?.id));
  shards.forEach((shard, i) => {
    if (!Array.isArray(shard?.tabs) || !shard.tabs.length) throw incomplete();
    for (const tab of shard.tabs) {
      if (!tab || typeof tab.id !== "string" || !tab.id || seen.has(tab.id) || typeof tab.url !== "string" ||
          typeof tab.private !== "boolean" || typeof tab.agent !== "boolean") throw incomplete();
      seen.add(tab.id);
      tabs.push(tab);
    }
    parts.set(keys[i] as string, shard.tabs);
  });
  return { stored: root, whole: { ...root, tabs }, parts };
}
const readExportTabs = async (ctx: Ctx): Promise<TabsState | undefined> => (await readWholeTabs(ctx)).whole;

/** A list in parts goes back as it came: each tab to the part it was in, a new one to that of the tab before it. A part that changed gets a new key. */
async function saveParts(ctx: Ctx, stored: TabsState, state: TabsState, parts: ReadonlyMap<string, TabsState["tabs"]>): Promise<{ root: TabsState; added: string[]; gone: string[] }> {
  const home = new Map(stored.tabs.map((t) => [t.id, ""])), lists = new Map<string, TabsState["tabs"]>([["", []]]);
  for (const [key, list] of parts) { lists.set(key, []); for (const t of list) home.set(t.id, key); }
  let at = "";
  for (const t of state.tabs) { at = home.get(t.id) ?? at; lists.get(at)?.push(t); }
  const keys: string[] = [], added: string[] = [], gone: string[] = [];
  for (const [key, had] of parts) {
    const list = lists.get(key) ?? [];
    if (list.length === had.length && list.every((t, i) => t === had[i])) { keys.push(key); continue; }
    gone.push(key);
    if (!list.length) continue;
    const next = `${KV.tabs}.shard.${id("p")}`;
    await set(ctx, next, { tabs: list, groups: [], activeId: null, rev: state.rev });
    keys.push(next); added.push(next);
  }
  const { shards: _s, parts: _p, ...rest } = state as TabsState & { shards?: number; parts?: string[] };
  return { root: { ...rest, tabs: lists.get("") ?? [], ...(keys.length ? { shards: keys.length, parts: keys } : {}) } as TabsState, added, gone };
}
const dropParts = (ctx: Ctx, keys: readonly string[]) => Promise.all(keys.map((key) => ctx.cap("storage.kv", "delete", { key }).catch(() => {})));

/** Change the saved tab list, over what a Browser view saved meanwhile. When a part of a long list can't be read, `plan` gets its first part only. */
async function updateSharedTabs<T>(ctx: Ctx, plan: (current: TabsState) => { state: TabsState; result: T }) {
  const write = tabWriter((cap, op, args) => ctx.cap(cap, op, args), (key, value) => set(ctx, key, value));
  let unread = 0;
  for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
    // A view that saves just now takes the parts that were about to be read: look again once.
    const read = await readWholeTabs(ctx).catch(async (e) => {
      if (!unread++) return null;
      const stored = await get<TabsState>(ctx, KV.tabs);
      if (!stored) throw e;
      return { stored, whole: stored, parts: new Map<string, TabsState["tabs"]>() };
    });
    if (!read) continue;
    const { stored, whole, parts } = read, current = whole ?? emptyTabs();
    const update = plan(current);
    if (update.state === current) return update;
    if (!stored || !parts.size) { if (await write(KV.tabs, stored, update.state)) return update; continue; }
    // The parts go first and the first value, exchanged last, names them. After a failure without an answer nothing is deleted.
    const { root, added, gone } = await saveParts(ctx, stored, update.state, parts), swapped = await write(KV.tabs, stored, root);
    await dropParts(ctx, swapped ? gone : added);
    if (swapped) return update;
  }
  throw new Error("The tab list kept changing while saving.");
}

/** The Browser's own view, and the schedule it set. */
function onlyBrowser(ctx: Ctx): void {
  if (ctx.actor?.kind === "app" && ctx.actor.appId === "dev.mini.browser") return;
  throw Object.assign(new Error("Only the Browser checks the pages a team watches."), { code: "forbidden" });
}

/** A longer address carries its page's data in it, and would slow down every read of the tab list. */
const SNOOZE_URL_MAX = 2_000;
const keepWakeSchedule = (ctx: Ctx) => ctx.cap("schedule", "set", { id: "snooze.wake", action: "browser.snooze.wake.v1", every: "1m", label: "Bring snoozed tabs back" });
/** One tab's row in Mini's sidebar, with no Browser view open to draw it. */
async function showInSidebar(ctx: Ctx, state: TabsState, tabId: string, now: number): Promise<void> {
  try {
    const held = ((await ctx.cap("shell.sidebar", "list"))?.entries ?? []) as SidebarEntry[];
    const entries = wakeEntries(state, held, [tabId], now);
    if (entries.length) await ctx.cap("shell.sidebar", "upsert", { entries });
  } catch { /* the sidebar catches up when a Browser view opens */ }
}

class InvalidInput extends Error { code = "invalid_input"; }

/**
 * Tabs from another of the person's workspaces (Labs, Pages across workspaces) are only ever carried by the person, through Mini's own
 * window: any app (the Browser itself included), agent, bot, guest agent and background call is refused here, and the host refuses the
 * command line, which it knows and a worker does not (`release::MINI_WINDOW_ONLY`).
 */
function onlyThePerson(ctx: Ctx): void {
  if (ctx.actor?.kind !== "user" || ctx.task) throw Object.assign(new Error("Only the person can move tabs between workspaces, in Mini itself."), { code: "forbidden" });
}

/** Keep the sidebar's rows true while no Browser view is open here to publish them. One that is open publishes its own. */
async function tellSidebar(ctx: Ctx, state: TabsState, added: readonly string[], removed: readonly string[]): Promise<void> {
  try {
    if (removed.length) await ctx.cap("shell.sidebar", "remove", { ids: removed });
    if (!added.length) return;
    const held = ((await ctx.cap("shell.sidebar", "list"))?.entries ?? []) as SidebarEntry[];
    const entries = wakeEntries(state, held, [...added], Date.now());
    if (entries.length) await ctx.cap("shell.sidebar", "upsert", { entries });
  } catch { /* the sidebar catches up when a Browser view opens */ }
}

/**
 * The person's project profiles, or null when the list cannot be read. Null, not an empty list: a tab in a project must not be
 * called "Missing project profile" just because the list failed to load.
 */
async function readProfileList(ctx: Ctx): Promise<ProjectProfile[] | null> {
  try {
    const stored = await get<unknown>(ctx, KV.profiles);
    return Array.isArray(stored) ? readProfiles(stored) : null;
  } catch {
    return null;
  }
}

/** The profile a new tab opens in, as `Tab.profile` (profiles.ts `loadProfiles`): undefined is the personal one, also when its project profile is gone. */
async function newTabProfile(ctx: Ctx): Promise<string | undefined> {
  const stored = await get<unknown>(ctx, KV.newTabProfile);
  if (typeof stored !== "string" || !stored.startsWith(STORE_PREFIX)) return undefined;
  const key = stored.slice(STORE_PREFIX.length);
  return readProfiles(await get<unknown>(ctx, KV.profiles)).some((p) => p.key === key) ? stored : undefined;
}

/** Whether any tab the caller may see is in a project profile (so the profile list is worth reading). */
const hasProjectTabs = (tabs: readonly { private?: boolean; agent?: boolean; profile?: string }[] | undefined) =>
  !!tabs?.some((t) => !t.private && !t.agent && !!t.profile);

const MAX_EDITS = 20;
const ICON_URLS_MAX = 20;
const ICON_URL_CHARS = 2048;

/** The `edit` and `dissolve` inputs of the group tool, checked. Nothing changes when one is wrong. */
function groupEditsOf(input: { edit?: unknown; dissolve?: unknown } | undefined): { edit: GroupEdit[]; dissolve: string[] } | null {
  if (input?.edit === undefined && input?.dissolve === undefined) return null;
  const edit: GroupEdit[] = [];
  if (input.edit !== undefined) {
    if (!Array.isArray(input.edit) || input.edit.length > MAX_EDITS) throw new InvalidInput(`Give at most ${MAX_EDITS} group edits at a time.`);
    for (const raw of input.edit as unknown[]) {
      const e = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      if (typeof e.group !== "string" || !e.group.trim()) throw new InvalidInput("Each edit needs the name of the group to change.");
      if (e.name === undefined && e.color === undefined) throw new InvalidInput(`Edit "${e.group.trim()}" needs a new name or a colour.`);
      if ((e.name !== undefined && typeof e.name !== "string") || (e.color !== undefined && typeof e.color !== "string")) {
        throw new InvalidInput(`The name and colour for "${e.group.trim()}" must be text.`);
      }
      edit.push({ group: e.group, ...(e.name !== undefined ? { name: e.name as string } : {}), ...(e.color !== undefined ? { color: e.color as string } : {}) });
    }
  }
  const dissolve: string[] = [];
  if (input.dissolve !== undefined) {
    if (!Array.isArray(input.dissolve) || input.dissolve.length > MAX_EDITS) throw new InvalidInput(`Give at most ${MAX_EDITS} groups to dissolve at a time.`);
    for (const raw of input.dissolve as unknown[]) {
      if (typeof raw !== "string" || !raw.trim()) throw new InvalidInput("Each group to dissolve needs a name.");
      dissolve.push(raw);
    }
  }
  return { edit, dissolve };
}

/** The sidebar's rows of tabs that came back. */
async function showBack(ctx: Ctx, state: TabsState, ids: string[], now: number): Promise<void> {
  try {
    const held = ((await ctx.cap("shell.sidebar", "list"))?.entries ?? []) as SidebarEntry[];
    const entries = wakeEntries(state, held, ids, now);
    if (entries.length) await ctx.cap("shell.sidebar", "upsert", { entries });
  } catch { /* the sidebar catches up when a Browser view opens */ }
}

/** Pages that are away until they change (snoozeWatch.ts): those that did come back, however many, with one notice. */
async function wakeChanged(ctx: Ctx, state: TabsState): Promise<{ state: TabsState; back: number; did: number }> {
  const { outcomes, finish } = await tendWaits(ctx, state.tabs).catch(() => ({ outcomes: [], finish: async () => {} }));
  if (!outcomes.length) return { state, back: 0, did: 0 };
  const now = Date.now();
  const { state: next, result: hit } = await updateSharedTabs(ctx, (current) => {
    const hit = current.tabs.flatMap((t) => { const o = outcomes.find((x) => x.id === t.id && x.since === t.snoozeChange?.since); return o ? [{ tab: t, ...o }] : []; });
    return { state: hit.length ? tabsReducer(current, { type: "snoozeChanged", items: hit.map(({ id, since, back }) => ({ id, since, ...(back ? { back } : {}) })), now }) : current, result: hit };
  });
  const back = hit.filter((h) => h.back);
  // Before anything else is told: with this the notice speaks for the tab and for the watches of its page.
  await keepBack(ctx, back.map((h) => ({ id: h.id, since: h.since, at: h.back?.at ?? now, ...(h.first ? { first: h.first } : {}) })));
  await finish();
  if (back.length) {
    await showBack(ctx, next, back.map((h) => h.id), now);
    // The tab is back now. The person is told when their quiet hours let Mini, and once if they also watch the page.
    await tellDue(ctx).catch((e) => ctx.log?.("snooze until a change: telling comes later", String((e as { code?: string })?.code ?? "error")));
  }
  for (const h of hit) if (h.why && h.tab.snoozedUntil) await ctx.cap("notify", "toast", { text: keepsDateWords(pageTitle(h.tab).slice(0, 40), h.why, h.tab.snoozedUntil) }).catch(() => {});
  return { state: next, back: back.length, did: hit.length };
}

const id = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Apps that may be shown highlight text through `kept.items`: Notes (the shelf) and the Browser itself. */
const KEPT_HIGHLIGHT_APPS = new Set(["dev.mini.notes", "dev.mini.browser"]);

/** The apps whose own screens draw site icons (the Agent next to the links of an answer). */
const ICON_SCREEN_APPS = new Set(["dev.mini.browser", "dev.mini.agent"]);

/** Whether the caller is the person or one of the screens in `ICON_SCREEN_APPS`, with no agent run behind the call. */
function mayReadIcons(ctx: Ctx): boolean {
  const a = ctx.actor;
  return !ctx.task && (a?.kind === "user" || (a?.kind === "app" && ICON_SCREEN_APPS.has(a.appId ?? "")));
}

/**
 * Whether a bookmark made in a private tab (`Bookmark.private`) may be listed to this caller: only to the person and to the
 * Browser itself, with no agent run behind the call. An agent, a guest agent, another app (Notes included) and Mini's own
 * background calls get the other bookmarks only, as `kept.items` never hands them out (core/kept.ts).
 */
function seesPrivateBookmarks(ctx: Ctx): boolean {
  const a = ctx.actor;
  return !ctx.task && (a?.kind === "user" || (a?.kind === "app" && a.appId === "dev.mini.browser"));
}

/**
 * `kept.items`: the stored highlights, or undefined when they may not be shown. Bookmarks go to every caller
 * `browser.bookmarks.list.v1` answers, never one made in a private tab (it gives those only to the person). Highlight text is new: no other action hands it out,
 * so it goes only with Labs' Gathered highlights on, and only to the person or to Notes, never to an agent run, a guest
 * agent or another app.
 */
async function keptHighlights(ctx: Ctx): Promise<unknown> {
  if (ctx.settings?.labsGathered === false || !isPersonOrNotes(ctx)) return undefined;
  return (await get<unknown>(ctx, KV.highlights)) ?? {};
}

/** The person, or Notes' or the Browser's own screens, with no agent run behind the call. */
function isPersonOrNotes(ctx: Ctx): boolean {
  const a = ctx.actor;
  return !ctx.task && (a?.kind === "user" || (a?.kind === "app" && KEPT_HIGHLIGHT_APPS.has(a.appId ?? "")));
}

/** `kept.items`: the pages waiting on Read later, for the person and Notes only, as highlights are. Undefined for anyone else. */
const keptLater = async (ctx: Ctx): Promise<unknown> => (isPersonOrNotes(ctx) ? await get<unknown>(ctx, KV.readLater).catch(() => undefined) : undefined);

function keptLimit(v: unknown, fallback: number, max: number): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) throw new InvalidInput(`limit must be a whole number from 1 to ${max}.`);
  return v;
}

/** The optional `since` / `until` of a history search: a time in epoch milliseconds, or not given. */
function historyWindowOf(input: { since?: unknown; until?: unknown } | undefined): HistoryWindow {
  const time = (name: "since" | "until"): number | undefined => {
    const v = input?.[name];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new InvalidInput(`${name} must be a time in milliseconds, such as 1700000000000.`);
    return v;
  };
  const since = time("since");
  const until = time("until");
  if (since !== undefined && until !== undefined && since > until) throw new InvalidInput("since must not be later than until.");
  return { since, until };
}

export default {
  /** Page watches ("Tell me when"): src/watch/, documented in docs/design/page-watch.md. */
  ...watchActionsForAll,
  /** Data from websites (docs/design/website-data.md). `hostCall` is what the host asks for other apps; it runs from src/data-worker.ts where that file is known. */
  ...dataActionsForAll,
  ...hostCall,
  /** Websites as APIs (docs/design/website-apis.md), and what the host asks for other apps. */
  ...apiActionsForAll,
  ...apiHostCall,
  /** "Get one thing from a page": src/pageAnswer/, documented in docs/design/page-answers.md. */
  ...answerActions,
  /** A few pages of Read later, ready at a time the person set: src/laterReadyRun.ts, documented in docs/design/reading-ready.md. */
  ...laterReadyActions,
  ...watchChoices,
  ...phoneUpdates,
  /** What a widget reads: src/widget-worker.ts, which Mini runs on its own. Here for a Mini that does not know that file. */
  ...widgetActions,
  "browser.checks.list.v1": (_input: unknown, ctx: Ctx) => listPageChecks(ctx),
  /**
   * Each open tab the person may share (never a private one). A tab in a project profile also carries `profile`: the project's
   * plain name. Personal and agent tabs have none, and nobody gets one when the profile list cannot be read.
   */
  async "browser.tabs.list.v1"(_input: unknown, ctx: Ctx) {
    const s = await readExportTabs(ctx).catch(() => get<TabsState>(ctx, KV.tabs));
    const groups = new Map((s?.groups ?? []).map((g) => [g.id, g.name]));
    const visible = (s?.tabs ?? []).filter((t) => !t.private);
    const profiles = hasProjectTabs(visible) ? await readProfileList(ctx) : null;
    const tabs = visible.map((t) => {
      const profile = profileNameOf(t, profiles);
      return {
        id: t.id, url: t.url, title: t.title, pinned: t.pinned, agent: t.agent,
        group: t.group ? groups.get(t.group) ?? null : null, sleeping: !!t.sleeping,
        active: t.id === s?.activeId, lastActive: t.lastActive,
        snoozedUntil: t.snoozedUntil ?? null,
        ...(profile !== null ? { profile } : {}),
      };
    });
    return { tabs };
  },

  /**
   * The person's tabs and bookmarks as Markdown. Read-only. Private tabs, snoozed tabs and the agent's tabs are not in it. A
   * bookmark made in a private tab, and the long budget, are only for the person, as in `browser.bookmarks.list.v1`.
   */
  async "browser.tabs.export.v1"(_input: unknown, ctx: Ctx) {
    const person = seesPrivateBookmarks(ctx);
    const [tabs, bookmarks] = await Promise.all([readExportTabs(ctx), get<BookmarksState>(ctx, KV.bookmarks)]);
    const profiles = hasProjectTabs(tabs?.tabs) ? await readProfileList(ctx) : null;
    const max = person ? EXPORT_CHARS_PERSON : EXPORT_CHARS_AGENT;
    const out = tabsMarkdown(tabs, bookmarks, { privateBookmarks: person, max, profiles });
    // `text` is the open tabs alone, for a note about them; private tabs are in neither.
    return { ...out, count: out.tabs, text: withoutTop(tabsMarkdown(tabs, null, { max, profiles }).markdown) };
  },

  /**
   * The agent tidies the person's tabs. Without `groups` it only lists what it may plan with: for each open tab its id, title,
   * host and group name, and `duplicateOf` (the id of a tab already showing the same page, as "Close duplicate tabs" decides it),
   * never the full address, so a path or query string with a token in it stays out of the model's hands.
   * With `groups` it files tabs into named groups (an existing group of that name is reused) and with `ungroup` takes tabs out.
   * With `edit` it renames and recolours groups by name, and with `dissolve` it removes groups by name; their tabs stay open.
   * Private tabs are not in storage the worker reads; pinned and snoozed tabs are left where they are.
   */
  async "browser.tabs.group.v1"(input: { groups?: { name?: string; tabIds?: string[]; color?: string }[]; ungroup?: string[]; edit?: unknown; dissolve?: unknown } | undefined, ctx: Ctx) {
    const wanted = Array.isArray(input?.groups) ? input.groups : [];
    if (wanted.length > 20) throw new InvalidInput("Give at most 20 groups at a time.");
    for (const g of wanted) {
      const name = typeof g?.name === "string" ? g.name.trim() : "";
      if (!name || name.length > 40) throw new InvalidInput("Each group needs a name of 1 to 40 characters.");
      if (!Array.isArray(g.tabIds) || g.tabIds.length === 0 || g.tabIds.length > 60 || g.tabIds.some((x) => typeof x !== "string")) throw new InvalidInput(`Group "${name}" needs 1 to 60 tab ids from this list.`);
    }
    if (input?.ungroup !== undefined && (!Array.isArray(input.ungroup) || input.ungroup.length > 100 || input.ungroup.some((x) => typeof x !== "string"))) throw new InvalidInput("ungroup must list up to 100 tab ids.");
    const groupEdits = groupEditsOf(input);
    if (groupEdits) {
      const clash = dissolveConflict({ filled: wanted.map((g) => g.name ?? ""), ...groupEdits });
      if (clash !== null) throw new InvalidInput(`Fill or dissolve a group, not both: "${clash}".`);
    }
    const { state, result: applied } = await updateSharedTabs(ctx, (current) => {
      let state = current;
      const skipped: { id: string; reason: string }[] = [];
      let grouped = 0, ungrouped = 0;
      const liveById = new Map<string, (typeof current.tabs)[number]>();
      for (const t of current.tabs) if (!t.private) liveById.set(t.id, t);
      const groupByLower = new Map<string, string>();
      for (const x of current.groups) groupByLower.set(x.name.toLowerCase(), x.id);
      for (const g of wanted) {
        const name = g.name!.trim();
        let grpId = groupByLower.get(name.toLowerCase());
        const usable = g.tabIds!.filter((tid) => {
          const t = liveById.get(tid);
          const why = !t ? "not_found" : t.pinned ? "pinned" : t.snoozedUntil ? "snoozed" : null;
          if (why) skipped.push({ id: tid, reason: why });
          return !why;
        });
        if (!usable.length) continue;
        if (!grpId) {
          const color = typeof g.color === "string" && /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : GROUP_COLORS[state.groups.length % GROUP_COLORS.length];
          state = tabsReducer(state, { type: "createGroup", id: id("g"), name, color });
          grpId = state.groups[state.groups.length - 1].id;
          groupByLower.set(name.toLowerCase(), grpId);
        }
        for (const tid of usable) {
          state = tabsReducer(state, { type: "setGroup", id: tid, group: grpId });
          const cur = liveById.get(tid);
          if (cur) liveById.set(tid, { ...cur, group: grpId });
          grouped++;
        }
      }
      for (const tid of input?.ungroup ?? []) {
        const t = liveById.get(tid);
        if (!t) { skipped.push({ id: tid, reason: "not_found" }); continue; }
        if (t.group) {
          state = tabsReducer(state, { type: "setGroup", id: tid, group: null });
          liveById.set(tid, { ...t, group: null });
          ungrouped++;
        }
      }
      if ((grouped || ungrouped) && !tabPartKeys(current, KV.tabs).length) {
        // A group nobody is in any more is not worth keeping. With more parts to the list, one of them may not have been read.
        const usedGroups = new Set<string>();
        for (const t of state.tabs) if (t.group) usedGroups.add(t.group);
        for (const grp of state.groups) if (!usedGroups.has(grp.id)) state = tabsReducer(state, { type: "removeGroup", id: grp.id });
      }
      const plan = groupEdits ? planGroupEdits(state, groupEdits) : null;
      if (plan) state = plan.state;
      return { state, result: { grouped, ungrouped, skipped, ...(plan ? { edited: plan.edited, skippedGroups: plan.skipped } : {}) } };
    });
    const names = new Map(state.groups.map((x) => [x.id, x.name]));
    const groupCounts = new Map<string, number>();
    const twins = duplicateOf(state.tabs, state.activeId);
    const tabs: { id: string; title: string; host: string; group: string | null; pinned: boolean; agent: boolean; duplicateOf: string | null }[] = [];
    for (const t of state.tabs) {
      if (t.group) groupCounts.set(t.group, (groupCounts.get(t.group) ?? 0) + 1);
      if (!t.private && !t.snoozedUntil) {
        tabs.push({
          id: t.id, title: (t.title || hostOf(t.url)).slice(0, 120), host: hostOf(t.url), group: t.group ? names.get(t.group) ?? null : null, pinned: t.pinned, agent: t.agent,
          duplicateOf: twins.get(t.id) ?? null,
        });
      }
    }
    return { tabs, groups: state.groups.map((x) => ({ name: x.name, count: groupCounts.get(x.id) ?? 0 })), applied };
  },

  /**
   * Tabs the person moves here from another of their workspaces: added in the background, asleep, with their title, own name and
   * group (core/across.ts). The answer is what Undo takes back. A tab in a project profile that this workspace does not have is
   * not added, and `stays` says so. A long list keeps its other parts as they are: the new tabs go in its first part, in one write.
   */
  async "browser.tabs.receive.v1"(input: { tabs?: unknown } | undefined, ctx: Ctx) {
    onlyThePerson(ctx);
    const tabs = readAcross(input?.tabs);
    if (typeof tabs === "string") throw new InvalidInput(tabs);
    // The list as it is saved, not "could not read it": a tab whose profile can't be checked must not be added, so a failed read throws.
    const profiles = tabs.some((t) => t.profile) ? readProfiles(await get<unknown>(ctx, KV.profiles)) : [];
    const now = Date.now();
    const { state, result } = await updateSharedTabs(ctx, (current) => {
      const { state, receipt } = receiveTabs(current, tabs, profiles, { now, id });
      return { state: receipt.added.length ? state : current, result: receipt };
    });
    await tellSidebar(ctx, state, result.added.map((t) => t.id), []);
    return result;
  },

  /** Undo of the above, with its own answer: the same tabs go out again, but for any the person has used since (`kept`). */
  async "browser.tabs.receive.undo.v1"(input: { added?: unknown; groups?: unknown } | undefined, ctx: Ctx) {
    onlyThePerson(ctx);
    const receipt = readReceipt(input);
    if (typeof receipt === "string") throw new InvalidInput(receipt);
    const { state, result } = await updateSharedTabs(ctx, (current) => {
      const { state, ...result } = takeBack(current, receipt, !(current as TabsState & { shards?: number }).shards);
      return { state, result };
    });
    const gone = new Set(result.removed);
    await tellSidebar(ctx, state, [], receipt.added.filter((t) => gone.has(t.index)).map((t) => t.id));
    return result;
  },

  /** The web pages of a note, opened from its sources in Notes: asleep, in one group named after the note (core/noteSources.ts). */
  async "browser.tabs.sources.v1"(input: unknown, ctx: Ctx) {
    if (!mayOpenSources(ctx.actor, ctx.task)) throw Object.assign(new Error("Only the person can open a note's pages, from Notes."), { code: "forbidden" });
    const ask = readSourcePages(input);
    if (typeof ask === "string") throw new InvalidInput(ask);
    const now = Date.now();
    const { state, result } = await updateSharedTabs(ctx, (current) => openSources(current, ask, { now, id }));
    const { ids, ...said } = result;
    await tellSidebar(ctx, state, ids, []);
    return said;
  },

  /**
   * Runs every minute while a tab is snoozed or a set of pages opens by itself (the Browser sets the schedule). Brings back tabs
   * whose time has come and opens the sets that are due (core/pageSets.ts), even with no Browser view open: the tab list and the
   * sidebar entries are fixed up here, and a toast says what came back.
   */
  async "browser.snooze.wake.v1"(_input: unknown, ctx: Ctx) {
    const now = Date.now();
    let { state: next, result: due } = await updateSharedTabs(ctx, (current) => {
      const due = current.tabs.filter((t) => !t.private && (returnsAt(t) ?? Infinity) <= now);
      return { state: due.length || setsDue(current.sets, now) ? tabsReducer(current, { type: "wakeDue", now }) : current, result: due };
    });
    // A set speaks for its pages, and one that nobody has looked at for days says nothing.
    const opened = (next.sets ?? []).filter((set) => set.opened?.at === now), ofSets = new Set(opened.flatMap((set) => setTabs(next, set).map((t) => t.id)));
    // Not those of a set whose day has passed: its tabs are gone again.
    const back = due.filter((t) => !ofSets.has(t.id) && next.tabs.some((x) => x.id === t.id));
    if (back.length || opened.length) {
      await showBack(ctx, next, [...back.map((t) => t.id), ...ofSets], now);
      const said = [readyWords(openedJustNow(next, now)), back.length ? backWords(back.map(pageTitle)) : ""].filter(Boolean);
      if (said.length) await ctx.cap("notify", "toast", { text: said.join(". ") }).catch(() => {});
    }
    // Timed returns are done; pages that wait for a change may have to be read, which takes a while.
    const { state: after, back: changed, did } = await wakeChanged(ctx, next);
    next = after;
    const hasSnoozed = (state: TabsState | undefined) => !!state?.sets?.length || state?.tabs.some((t) => !t.private && !!t.snoozedUntil);
    if (!hasSnoozed(next)) {
      try {
        if (!hasSnoozed(await readExportTabs(ctx))) {
          await ctx.cap("schedule", "remove", { id: "snooze.wake" });
          // A pane may have added a snooze (and renewed this same schedule) while the remove was in flight.
          if (hasSnoozed(await readExportTabs(ctx))) {
            await keepWakeSchedule(ctx);
          }
        }
      } catch { /* the Browser also manages this schedule while its view is open */ }
    }
    const woken = back.length + ofSets.size + changed;
    // Said each minute for as long as something is snoozed: the host logs such rounds once an hour.
    return { woken, ...(woken || did ? {} : { nothingToDo: true }) };
  },

  /**
   * Puts a page away until a time, from its address alone: nothing is loaded, and no Browser view has to be open. It comes back as
   * one of the person's own tabs, by the same schedule as any snoozed tab. Mini's launcher asks this for a pasted link.
   * With `repeat` it comes back on that rule, `until` being the first time.
   */
  async "browser.page.snooze.v1"(input: { url?: unknown; until?: unknown; repeat?: unknown } | undefined, ctx: Ctx) {
    const raw = typeof input?.url === "string" ? input.url.trim() : "";
    const url = raw.length <= SNOOZE_URL_MAX && isWebUrl(raw) ? normalizeWebUrl(raw) : null;
    if (!url) throw new InvalidInput("url must be a web address that starts with http or https.");
    if (carriesSignIn(raw) || carriesSignIn(url)) throw new InvalidInput("This link may hold a sign-in code, so Mini does not keep it. Open it instead.");
    const now = Date.now(), until = validSnoozeUntil(typeof input?.until === "string" ? Date.parse(input.until) : undefined, now);
    if (until === null) throw new InvalidInput("until must be a time ahead, within a year, such as 2026-12-25T09:00:00+01:00.");
    const repeat = input?.repeat === undefined || input.repeat === null ? undefined : readRepeat(input.repeat);
    if (repeat === null) throw new InvalidInput("repeat must be a time and the days it holds for, such as {\"at\": \"09:00\", \"days\": [1, 4]}, or {\"at\": \"09:00\", \"monthDay\": 1}.");
    const profile = await newTabProfile(ctx);
    const { state, result } = await updateSharedTabs(ctx, (current) => snoozeLink(current, { id: id("t"), url, until, now, ...(repeat ? { repeat } : {}), ...(profile ? { profile } : {}) }));
    // Set first: should the sidebar fail, the page still comes back.
    await keepWakeSchedule(ctx);
    await showInSidebar(ctx, state, result.tabId, now);
    return {
      tabId: result.tabId, url, until: new Date(until).toISOString(), created: result.was === null,
      undo: { action: "browser.page.snooze.undo.v1", title: result.was === null ? "Take the page out of Snoozed" : "Put the earlier time back", input: { tabId: result.tabId, until: new Date(until).toISOString(), ...(result.was === null ? {} : { was: new Date(result.was).toISOString() }), ...(result.wasRepeat ? { wasRepeat: result.wasRepeat } : {}) } },
    };
  },

  /** Takes back what `browser.page.snooze.v1` did, while the page is still away until the time it was given. Only for the person. */
  async "browser.page.snooze.undo.v1"(input: { tabId?: unknown; until?: unknown; was?: unknown; wasRepeat?: unknown } | undefined, ctx: Ctx) {
    if (ctx.task || ctx.actor?.kind !== "user") throw new InvalidInput("Only the person can take a snoozed page back.");
    const tabId = typeof input?.tabId === "string" ? input.tabId : "", until = typeof input?.until === "string" ? Date.parse(input.until) : Number.NaN;
    const now = Date.now(), was = input?.was === undefined ? null : validSnoozeUntil(Date.parse(String(input.was)), now);
    // The earlier time has passed by now: the page was due, so it stays where it is rather than go missing.
    if (input?.was !== undefined && was === null) return { undone: false, message: "The earlier time has passed, so the page keeps its new one." };
    const { state, result: undone } = await updateSharedTabs(ctx, (current) => unsnoozeLink(current, { tabId, until, was, wasRepeat: readRepeat(input?.wasRepeat), now }));
    if (!undone) return { undone, message: "That page has already come back or was changed." };
    if (was !== null) await showInSidebar(ctx, state, tabId, now);
    else await ctx.cap("shell.sidebar", "remove", { ids: [tabId] }).catch(() => {});
    return { undone, message: was === null ? "The page is no longer snoozed." : "The earlier time is back." };
  },

  /** "Switch to a tab" in Mini's launcher: every shared tab, or the main list alone when a part of a long one cannot be read. */
  async "browser.launcher.tabs.v1"(_input: unknown, ctx: Ctx) {
    return tabsScreen(await readExportTabs(ctx).catch(() => get<TabsState>(ctx, KV.tabs)));
  },

  /**
   * "Search bookmarks and history" in Mini's launcher. The manifest marks it as reading sealed content, as history search is, and
   * a bookmark made in a private tab is only for the person, as in `browser.bookmarks.list.v1`.
   */
  async "browser.launcher.pages.v1"(input: { query?: unknown } | undefined, ctx: Ctx) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    const mine = seesPrivateBookmarks(ctx);
    // What waits on Read later is the person's own list too: nobody else asks for it here.
    const [history, bookmarks, later] = await Promise.all([get<HistoryEntry[]>(ctx, KV.history), get<BookmarksState>(ctx, KV.bookmarks), mine ? get<unknown>(ctx, KV.readLater).catch(() => undefined) : undefined]);
    return pagesScreen((bookmarks?.items ?? []).filter((b) => mine || !b.private), searchHistory(history ?? [], query, 200), query, waitingPages(later));
  },

  async "browser.history.search.v1"(input: { q?: string; limit?: number; since?: unknown; until?: unknown } | undefined, ctx: Ctx) {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(input?.limit) || 25)));
    const window = historyWindowOf(input);
    const list = (await get<HistoryEntry[]>(ctx, KV.history)) ?? [];
    const entries = searchHistory(list, String(input?.q ?? ""), limit, undefined, window);
    return { entries, count: entries.length, text: historyText(entries) };
  },

  /**
   * The small icons of sites the person already opened in normal tabs, for a list of addresses (Agent answers show them next to
   * links). Reads only the icon store; never fetches. Only the person and the screens that draw the icons are answered: a site
   * having an icon says the person visited it, which no agent, external client or other app may learn this way (history search
   * is held behind the person's approval for them).
   */
  async "browser.icons.v1"(input: { urls?: unknown } | undefined, ctx: Ctx) {
    const urls = input?.urls;
    if (!Array.isArray(urls) || urls.length < 1 || urls.length > ICON_URLS_MAX) throw new InvalidInput(`Give between 1 and ${ICON_URLS_MAX} addresses in urls.`);
    if (urls.some((u) => typeof u !== "string" || u.length > ICON_URL_CHARS)) throw new InvalidInput(`Each address must be text of at most ${ICON_URL_CHARS} characters.`);
    if (!mayReadIcons(ctx)) return { icons: {} };
    const stored = await get<Record<string, unknown>>(ctx, KV.icons).catch(() => undefined);
    return { icons: iconsForUrls(urls as string[], stored) };
  },

  async "browser.bookmarks.list.v1"(input: BookmarksAsk, ctx: Ctx) {
    const b = (await get<BookmarksState>(ctx, KV.bookmarks)) ?? emptyBookmarks();
    const mine = seesPrivateBookmarks(ctx);
    return readBookmarks(b, b.items.filter((x) => mine || !x.private), input, mine);
  },

  /**
   * `kept.items` v1 (Notes lists what each app keeps): bookmarks, and with Labs' Gathered highlights on the highlighted
   * pages (core/kept.ts). Reads only; never history or tabs. Newest first; `query` words over title and address and, for the
   * person and Notes, over highlights, the notes on them and the saved copies of Read later.
   */
  /** The pages of the team in front, from the copy this device keeps of what the team shares. Nothing here says which pages anybody has open. */
  async "browser.team.pages.v1"(input: { screen?: unknown } | undefined, ctx: Ctx) {
    const now = Date.now(), answer = teamAnswer(await readTeamCopy(ctx, TEAM_PAGES_ROOM, teamRoomProblem), now);
    // In Mini's launcher the person steps into the list. An agent gets the answer, with its word that teammates wrote it.
    return input?.screen === true && seesPrivateBookmarks(ctx) ? teamScreen(answer, now) : answer;
  },

  /**
   * The round over the pages the team in front watches together: what is due here is looked at, news is told, and a change that was to be
   * a task becomes one (teamWatchRun.ts). Runs by itself every five minutes on the computer of somebody who is told; `id` is "Check now".
   * Only the Browser itself asks: a page is looked at for a team on a person's press or by the schedule it set, never for an agent.
   */
  async "browser.team.watch.run.v1"(input: { id?: unknown } | undefined, ctx: Ctx) {
    onlyBrowser(ctx);
    const id = typeof input?.id === "string" ? input.id : undefined;
    return runTeamWatches(ctx, teamLooker(ctx, id !== undefined), id);
  },

  /** One page as anybody would see it, signed in nowhere: what the dialog shows before a page is watched for a team. Nothing is kept. */
  async "browser.team.watch.look.v1"(input: { url?: unknown; ask?: unknown } | undefined, ctx: Ctx) {
    onlyBrowser(ctx);
    const url = typeof input?.url === "string" ? teamUrl(input.url) : null;
    if (!url) throw new InvalidInput("url must be the address of a page the team can open.");
    return firstLook(ctx, url, typeof input?.ask === "string" ? cleanAsk(input.ask) : "");
  },

  async "browser.kept.list.v1"(input: { source?: unknown; query?: unknown; limit?: unknown; cursor?: unknown } | undefined, ctx: Ctx) {
    const source = input?.source;
    if (source !== undefined && source !== null && typeof source !== "string") throw new InvalidInput("source must be the id of one of the sources listed.");
    const query = input?.query;
    if (query !== undefined && query !== null && (typeof query !== "string" || query.length > 500)) throw new InvalidInput("query must be text of at most 500 characters.");
    const limit = keptLimit(input?.limit, LIST_DEFAULT, LIST_MAX);
    let offset = 0;
    if (input?.cursor !== undefined && input.cursor !== null) {
      const at = typeof input.cursor === "string" ? offsetOf(input.cursor) : null;
      if (at === null) throw new InvalidInput("cursor must be the nextCursor of an earlier answer.");
      offset = at;
    }
    const [bookmarks, highlights, later] = await Promise.all([get<BookmarksState>(ctx, KV.bookmarks), keptHighlights(ctx), keptLater(ctx)]);
    const words = (query as string | undefined) ?? "", ids = !source || source === "later" ? copiesToSearch(later, words) : [];
    const copies = ids.length ? await searchCopies(ids, words, async (keys) => (await ctx.cap("storage.kv", "getMany", { keys }))?.values ?? {}, Date.now() + COPIES_MS) : undefined;
    return keptList({ bookmarks, highlights, later, copies }, { source: source || undefined, query: words, limit, offset });
  },

  /** `kept.items` 1.1: one row again, and for a highlight its whole words. Asks who is calling exactly as the list does. */
  async "browser.kept.item.v1"(input: unknown, ctx: Ctx) {
    const asked = parseKeptItemInput(input);
    if (!asked) return { item: null };
    const [bookmarks, highlights, later] = await Promise.all([
      asked.source === "bookmarks" ? get<BookmarksState>(ctx, KV.bookmarks) : undefined,
      asked.source === "highlights" ? keptHighlights(ctx) : undefined, asked.source === "later" ? keptLater(ctx) : undefined,
    ]);
    return keptItem({ bookmarks, highlights, later }, asked);
  },

  /** `kept.items` v1 "about": what the Browser keeps about a page (the bookmark, others from the site, its highlights). */
  async "browser.kept.about.v1"(input: { subject?: { kind?: unknown; url?: unknown }; limit?: unknown } | undefined, ctx: Ctx) {
    const subject = input?.subject;
    if (!subject || typeof subject !== "object") throw new InvalidInput("subject must say what to look up, such as { kind: \"page\", url }.");
    const limit = keptLimit(input?.limit, ABOUT_DEFAULT, ABOUT_MAX);
    if (subject.kind !== "page") return { sections: [] };
    const [bookmarks, highlights] = await Promise.all([get<BookmarksState>(ctx, KV.bookmarks), keptHighlights(ctx)]);
    return keptAboutPage({ bookmarks, highlights }, subject.url, limit);
  },

  async "browser.bookmark.add.v1"(input: { url?: string; title?: string; folder?: string }, ctx: Ctx) {
    const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
    if (!url) throw new InvalidInput("url must be a web address such as https://example.com.");
    const write = tabWriter((cap, op, args) => ctx.cap(cap, op, args), (key, value) => set(ctx, key, value));
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      const stored = await get<BookmarksState>(ctx, KV.bookmarks);
      let b = stored ?? emptyBookmarks();
      let folder: string | null = null;
      const fname = typeof input.folder === "string" ? input.folder.trim() : "";
      if (fname) {
        let f = b.folders.find((x) => x.name.toLowerCase() === fname.toLowerCase());
        if (!f) { b = addFolder(b, id("f"), fname); f = b.folders.find((x) => x.name.toLowerCase() === fname.toLowerCase()); }
        folder = f?.id ?? null;
      }
      const before = b.items.length;
      const existing = b.items.find((x) => x.url === url);
      const bid = existing?.id ?? id("b");
      b = addBookmark(b, { id: bid, url, title: String(input.title ?? "").slice(0, 300), folder: fname ? folder : undefined, at: Date.now() });
      if (!await write(KV.bookmarks, stored, b)) continue;
      const final = b.items.find((x) => x.id === bid) ?? b.items.find((x) => x.url === url)!;
      // a page newly bookmarked can start a routine (docs/design/cross-app-flow.md); one already here is not news
      if (!existing) await tellRoutines(ctx, "dev.mini.browser", "browser.bookmarked", { url: final.url, title: final.title });
      return { id: final.id, created: b.items.length > before };
    }
    throw new Error("Bookmarks kept changing while saving.");
  },

  /**
   * Import a bookmarks file: the HTML Safari, Chrome, Arc, Edge and Firefox export, Chrome's `Bookmarks` file or a Firefox `.json` backup. With `dryRun` nothing is
   * stored: it says what would move. Otherwise new bookmarks are merged in (folders matched by name or created, bookmarks
   * already here left alone) and the import is remembered by id, so `browser.bookmarks.import.undo.v1` can take it back.
   * Only http(s) links are kept; the file is read as text and nothing in it is loaded or run.
   */
  async "browser.bookmarks.import.v1"(input: { html?: string; dryRun?: boolean; source?: string } | undefined, ctx: Ctx) {
    const html = typeof input?.html === "string" ? input.html : "";
    if (!html.trim()) throw new InvalidInput("html must be the text of an exported bookmarks file.");
    const source = (typeof input?.source === "string" ? input.source : "").replace(/[^\w .-]/g, "").trim().slice(0, 40) || "file";
    const write = tabWriter((cap, op, args) => ctx.cap(cap, op, args), (key, value) => set(ctx, key, value));
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      const stored = await get<BookmarksState>(ctx, KV.bookmarks);
      const cur = stored ?? emptyBookmarks();
      const imp = parseBookmarkFile(html, { existing: cur.items.map((b) => b.url) });
      const known = new Set(cur.folders.map((f) => f.name.toLowerCase()));
      const base = {
        recognized: imp.recognized, found: imp.found, duplicates: imp.skipped.duplicate, overCap: imp.skipped.overCap, unsafe: imp.skipped.unsafe,
        newFolders: imp.folders.filter((f) => !known.has(f.toLowerCase())).length,
      };
      if (input?.dryRun === true || !imp.items.length) return { ...base, added: input?.dryRun === true ? imp.items.length : 0, foldersAdded: 0, batch: null };
      const r = mergeBookmarkImport(cur, imp, id);
      if (!r.added) return { ...base, added: 0, foldersAdded: 0, batch: null };
      // The undo record goes in first: if anything below fails, a stray record only undoes nothing, whereas bookmarks
      // written without a record could never be taken back.
      const batch: ImportBatch = { id: id("imp"), at: Date.now(), source, ids: r.ids, folderIds: r.folderIds };
      const raw = (await get<ImportBatch[]>(ctx, KV.bookmarkImports)) ?? [];
      const prior = Array.isArray(raw) ? raw : [];
      await set(ctx, KV.bookmarkImports, [...prior, batch].slice(-IMPORT_BATCHES_MAX));
      let wrote = false;
      try {
        wrote = await write(KV.bookmarks, stored, r.state);
      } finally {
        if (!wrote) await set(ctx, KV.bookmarkImports, prior).catch(() => undefined);
      }
      if (!wrote) continue;
      return { ...base, added: r.added, foldersAdded: r.foldersAdded, batch: batch.id };
    }
    throw new Error("Bookmarks kept changing while saving.");
  },

  /** Take back one import made by `browser.bookmarks.import.v1`: only the bookmarks and empty folders it added go. */
  async "browser.bookmarks.import.undo.v1"(input: { batch?: string } | undefined, ctx: Ctx) {
    const want = typeof input?.batch === "string" ? input.batch : "";
    if (!want) throw new InvalidInput("batch must be the id an import returned.");
    const raw = (await get<ImportBatch[]>(ctx, KV.bookmarkImports)) ?? [];
    const batches = Array.isArray(raw) ? raw : [];
    const rec = batches.find((b) => b && b.id === want);
    if (!rec) return { found: false, removed: 0, foldersRemoved: 0 };
    const write = tabWriter((cap, op, args) => ctx.cap(cap, op, args), (key, value) => set(ctx, key, value));
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      const stored = await get<BookmarksState>(ctx, KV.bookmarks);
      const cur = stored ?? emptyBookmarks();
      const r = undoBookmarkImport(cur, { ids: Array.isArray(rec.ids) ? rec.ids : [], folderIds: Array.isArray(rec.folderIds) ? rec.folderIds : [] });
      if (r.state !== cur && !await write(KV.bookmarks, stored, r.state)) continue;
      await set(ctx, KV.bookmarkImports, batches.filter((b) => b !== rec));
      return { found: true, removed: r.removed, foldersRemoved: r.foldersRemoved };
    }
    throw new Error("Bookmarks kept changing while saving.");
  },
};
