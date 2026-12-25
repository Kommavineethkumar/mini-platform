// Watched pages, the person's side (docs/design/page-watch.md, "The screens"): the list as the watcher has it, what a press on it does,
// and the form that sets a watch up. The watching itself is the worker's (watch/worker.ts); nothing here looks at a page by itself.
//
// Other parts of the Browser open the form with `askWatch`, filled in or not. Nothing is watched until the person presses the button there.
import { signal } from "@preact/signals";
import { readPrefs, type UpdatePrefs } from "./core/updateSummary";
import { isWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { quietToast } from "./live";
import { tabs } from "./state";
import { signedAsk, signedOf, signedWatches } from "./signedWatch";
import { activate, openToolTab } from "./tabActions";
import { mini } from "./mini";
import type { PageNow, PostsNow } from "./watch/core/ask";
import { watchOffer } from "./watchOfferNow";
import { everyWords } from "./watch/core/cadence";
import { clockWords, partName, whenSaid } from "./watch/core/list";
import { hostName, cut, watchUrl } from "./watch/core/page";
import type { Check, PricePoint, ProblemCode, ShopState } from "./watch/core/types";
import { forgetLog, logOf, putLogBack, type LogCtx, type LogView } from "./watch/log/log";
import { fileName, goOn, pointAt, putTableBack } from "./watch/table/link";
import type { ShownWatch } from "./watch/worker";
import type { Version } from "./watch/core/history";
import { deleteHistory, putHistoryBack, readHistory, WATCH_KV } from "./watch/store";

/** The one name of the feature. The button, the menus, the command bar and the page itself all use these words. */
export const WATCH_LABEL = "Watch this page…";
export const WATCHED_LABEL = "Watched pages";
/** The timeline of one watched page: in its row's menu, and over the page itself. */
export const HISTORY_LABEL = "Changes over time";
export const WATCHED_URL = "mini://watched";

export interface WatchAsk {
  /** The page, or empty to ask for its address too. */
  url: string;
  title?: string;
  tabId?: string;
  /** Words to start from. The person can change them. */
  ask?: string;
  /** The watch being changed. Without it a new one is made. With no `url`, its address can be changed too. */
  watch?: ShownWatch;
}
/** The table that is kept up to date whose panel is open, by its watch, or null. ui/WatchTable.tsx draws it. */
export const tableAsk = signal<string | null>(null);
/** What the form is open for, or null. ui/WatchDialog.tsx draws it. */
export const watchAsk = signal<WatchAsk | null>(null);
export const askWatch = (ask: WatchAsk): void => {
  // "Get one thing from a page" has a form and a list of its own (pageAnswer/): this one is for things to wait for.
  if (ask.watch?.rule.kind === "answer") void openToolTab("mini://answers").catch(() => sorry("Couldn’t open Answers. Try again."));
  // A table that is kept up to date has nothing to look for: only its file, how often, and why it may be paused.
  else if (ask.watch?.table) tableAsk.value = ask.watch.id;
  else watchAsk.value = ask;
};

export const watched = signal<readonly ShownWatch[]>([]);
export const watchedStatus = signal<"loading" | "ready" | "unavailable">("loading");
/** False only when the person has notifications off, so that a watch can tell them inside Mini alone. Null while that is not known. */
export const noticesOutside = signal<boolean | null>(null);

const store: LogCtx = { cap: (capability, op, args) => mini.cap(capability, op, args), invoke: (action, input) => mini.call(action, input) };
const workspaceNow = () => mini.context?.workspace;
const call = <T>(action: string, input: unknown, timeoutMs?: number): Promise<T> => mini.call<T>(`browser.watch.${action}.v1`, input, ...(timeoutMs ? [{ timeoutMs }] : []));

let turn = 0;
export async function loadWatched(): Promise<void> {
  const mine = ++turn, ws = workspaceNow();
  try {
    const { watches } = await call<{ watches: ShownWatch[] }>("list", {});
    // An answer that a later one overtook says nothing any more.
    if (mine !== turn || ws !== workspaceNow()) return;
    watched.value = Array.isArray(watches) ? watches : [];
    watchedStatus.value = "ready";
  } catch {
    if (mine === turn && ws === workspaceNow()) watchedStatus.value = "unavailable";
  }
}
export async function loadNoticesOutside(): Promise<void> {
  try { noticesOutside.value = (await mini.notify.dnd()).outside ?? null; } catch { noticesOutside.value = null; }
}

/** Read the list now, and again whenever a check, another view or another app changes it. */
export function startWatched(): () => void {
  const load = () => { void loadWatched(); };
  const stops = [
    mini.on?.("context", () => { watched.value = []; watchedStatus.value = "loading"; watchAsk.value = null; tableAsk.value = null; load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (e.appId === mini.app?.id && e.workspace === workspaceNow() && (e.key === WATCH_KV.list || e.key?.startsWith("browser.watch.table."))) load();
    }),
  ];
  load();
  return () => { for (const stop of stops) stop?.(); };
}

// ---------------------------------------------------------------- the page in front

export type WatchTab = Pick<Tab, "id" | "url"> & Partial<Pick<Tab, "title" | "private" | "agent">>;
/** Offered on a web page of the person's own. Private and agent tabs never. */
export const canWatch = (t: WatchTab | null | undefined): t is WatchTab => !!t && !t.private && !t.agent && isWebUrl(t.url) && !!watchUrl(t.url);
/** The person's own watches of this page that still go on. */
export const watchesOf = (url: string | undefined): ShownWatch[] => {
  const u = url ? watchUrl(url) : null;
  return u ? watched.value.filter((w) => w.url === u && w.rule.kind !== "answer" && w.owner.kind !== "app" && (w.status === "on" || w.status === "paused")) : [];
};
/** The list of watched pages, in the tab that shows it already when there is one. */
export async function openWatched(): Promise<void> {
  const open = tabs.peek().tabs.find((t) => t.url === WATCHED_URL && !t.private && !t.snoozedUntil);
  if (open) await activate(open.id); else await openToolTab(WATCHED_URL);
}

/** The watched page whose timeline takes the place of the list (ui/WatchHistory.tsx), or null for the list. */
export const historyShown = signal<string | null>(null);
export async function openWatchHistory(id: string): Promise<void> {
  historyShown.value = id;
  try { await openWatched(); } catch { historyShown.value = null; sorry("Couldn’t open Watched pages. Try again."); }
}

/** The menu row and the command: a page that is watched already opens what is there; with more than one, the list. */
export function watchTab(t: WatchTab): void {
  const have = watchesOf(t.url), signed = signedOf(t.url);
  if (signed[0] && !have.length) { if (signed.length > 1) void openWatched().catch(() => sorry("Couldn’t open Watched pages. Try again.")); else signedAsk.value = { tabId: t.id, url: t.url, title: signed[0].title, watch: signed[0] }; return; }
  if (have.length > 1) void openWatched().catch(() => { mini.ui.toastError("Couldn’t open Watched pages. Try again."); });
  else askWatch({ url: t.url, title: t.title ?? "", tabId: t.id, ...(have[0] ? { watch: have[0] } : {}) });
}
/** Something is watched, as a visitor or with the person's sign-in, so there is a list to open. */
export const watchesAny = (): boolean => watched.value.length > 0 || signedWatches.value.length > 0;
export const watchLabel = (url: string | undefined): string => (watchesOf(url).length || signedOf(url).length ? "Edit this watch…" : WATCH_LABEL);

// ---------------------------------------------------------------- the form's calls

export interface Tried {
  means: string; title: string; met: boolean | null; quote?: string;
  problem?: { code: ProblemCode; says: string; lasting: boolean };
  page?: PageNow;
  /** Asked for new posts: the ones that are there now. */
  posts?: PostsNow;
}
/** What a check would find now. The site is asked once. */
export const tryWatch = (input: { url: string; ask?: string; allowModel?: boolean; tabId?: string }): Promise<Tried> => call("try", input, 125_000);
export const planWatch = (ask: string): Promise<{ needsModel: boolean; modelReady: boolean | null }> => call("plan", { ask });

export interface WatchChoice { ask: string; every: number; at: string | null; once: boolean; /** Of its own, or with the others in the daily summary (docs/design/page-updates.md). */ rightAway: boolean; days?: number; allowModel: boolean; /** Which size or price is meant, where the page has several. Null: none any more. */ shop?: ShopState | null }
const wire = (c: WatchChoice) => ({ ask: c.ask, every: `${c.every}m`, at: c.every >= 1440 ? c.at : null, once: c.once, tell: c.rightAway ? "notice" : "summary", allowModel: c.allowModel, ...(c.days ? { days: c.days } : {}), ...(c.shop !== undefined ? { shop: c.shop } : {}) });
const nameOf = (w: Pick<ShownWatch, "title" | "url">): string => cut(w.title || hostName(w.url), 50);

/** When the person hears of it, after "tells you": "right away", "in the summary at 09:00". */
export const heardWords = (rightAway: boolean, p: UpdatePrefs = readPrefs(mini.settings)): string => (rightAway ? "right away" : p.summaryAt ? `in the summary at ${clockWords(p.summaryAt)}` : "in Page updates");
/** What quiet hours change about that, or nothing without them. */
export const quietWords = (p: UpdatePrefs = readPrefs(mini.settings)): string => (p.quiet ? `Between ${clockWords(p.quiet.from)} and ${clockWords(p.quiet.to)} Mini waits.` : "");
export async function setRightAway(w: ShownWatch, on: boolean): Promise<void> {
  try { await call("edit", { id: w.id, tell: on ? "notice" : "summary" }); await loadWatched(); quietToast(`Mini tells you about “${nameOf(w)}” ${heardWords(on)}.`); }
  catch { sorry("Couldn’t save that. Try again."); }
}

/** Start it. The form closes at once; the first check, from which changes are counted, runs behind it. */
export async function startWatch(page: { url: string; title?: string; /** What to call it until its first look, when it is to go by its own title. */ name?: string; tabId?: string }, c: WatchChoice): Promise<void> {
  const { at, ...rest } = wire(c);
  const { watch, created } = await call<{ watch: ShownWatch; created: boolean }>("create", { url: page.url, ...(page.title ? { title: cut(page.title, 120) } : {}), ...(page.tabId ? { tabId: page.tabId } : {}), ...rest, ...(at ? { at } : {}), check: false });
  // The line that offers to watch this page has its answer.
  if (watchOffer.peek()?.url === page.url) watchOffer.value = null;
  await Promise.all([loadWatched(), loadNoticesOutside()]);
  if (!created) { quietToast("You already watch this page for that."); return; }
  void call("check", { id: watch.id }, 125_000).catch(() => { /* it is due, so the schedule takes it */ });
  const said = `Watching “${nameOf({ url: watch.url, title: watch.title === hostName(watch.url) && page.name ? page.name : watch.title })}”. Mini checks it ${whenSaid(everyWords(watch.every, watch.at))} and tells you ${heardWords(c.rightAway)}.`;
  // The first time it matters, and only then: a watch that can tell nobody outside Mini's window is half a watch.
  if (noticesOutside.peek() === false) quietToast(`${said} Notifications are off, so you’ll hear about it only inside Mini.`, { label: "Turn on", run: openNoticeSettings }, 9000);
  else quietToast(said, { label: "Undo", run: () => { void removeWatch(watch, true); } });
}
export async function changeWatch(was: ShownWatch, c: WatchChoice, url = was.url): Promise<void> {
  // An unchanged end stays as it was; `days` would count it from today.
  await call("edit", { id: was.id, ...wire(c), ...(url === was.url ? {} : { url }) });
  await loadWatched();
  quietToast("Saved.");
}
interface Results { checks: Check[]; prices?: PricePoint[] }
const resultsOf = async (id: string): Promise<Results> => { const r = await call<Partial<Results>>("results", { id, limit: 40 }); return { checks: r.checks ?? [], ...(r.prices?.length ? { prices: r.prices } : {}) }; };
export const lastChecks = async (id: string): Promise<Check[]> => (await resultsOf(id)).checks;
/** How the price of a watch has moved, oldest first. */
export const watchedPrices = async (id: string): Promise<PricePoint[]> => (await resultsOf(id)).prices ?? [];
/** How a watched page has changed, oldest first (watch/core/history.ts). Read here, never by an action: it is the person's alone. */
export const versionsOf = (id: string): Promise<Version[]> => readHistory(store, id);
export async function deleteWatchHistory(w: ShownWatch, changed: () => void): Promise<boolean> {
  try {
    const was = await deleteHistory(store, w.id);
    if (!was) return false;
    await loadWatched();
    quietToast(`Deleted how “${nameOf(w)}” changed.`, { label: "Undo", run: () => { void putHistoryBack(store, w.id, was).then(changed, () => { sorry("Couldn’t put that back. Try again."); }); } }, 8000);
    return true;
  } catch { sorry("Couldn’t delete that. Try again."); return false; }
}
export const openNoticeSettings = (): void => { mini.ui.openView({ app: "core", view: "settings", params: { section: "notifications", row: "show-notifications" } }); };

// ---------------------------------------------------------------- the list's presses

/** Whether what this page says is kept in Tables or Notes (ui/WatchLog.tsx): the words of the row's menu. */
export const hasLog = async (id: string): Promise<boolean> => !!(await logOf(store, id).catch(() => null));

const sorry = (text: string) => { mini.ui.toastError(text); };

export async function pauseWatch(w: ShownWatch, paused: boolean): Promise<boolean> {
  try { await call("pause", { id: w.id, paused }); await loadWatched(); return true; }
  catch { sorry(paused ? "Couldn’t pause that. Try again." : "Couldn’t start that again. Try again."); return false; }
}
export async function pauseAll(list: readonly ShownWatch[], paused: boolean): Promise<void> {
  let done = 0;
  for (const w of list) { try { await call("pause", { id: w.id, paused }); done++; } catch { /* said below */ } }
  await loadWatched();
  if (done < list.length) sorry(`${list.length - done} of ${list.length} pages couldn’t be ${paused ? "paused" : "started"}. Try again.`);
  else quietToast(paused ? `Paused ${done} pages.` : `Watching ${done} pages again.`, { label: "Undo", run: () => { void pauseAll(list, !paused); } });
}
/** Keep one that ends soon, or go on with one that is over, for another three months. */
export async function keepWatch(w: ShownWatch): Promise<boolean> {
  try { await call("edit", { id: w.id, days: 90 }); await loadWatched(); return true; }
  catch { sorry("Couldn’t keep watching that page. Try again."); return false; }
}
export async function checkNow(w: ShownWatch): Promise<void> {
  try {
    const { check } = await call<{ check: Check }>("check", { id: w.id }, 125_000);
    await loadWatched();
    if (check.result !== "match" && !(w.table && check.result === "first")) quietToast(check.result === "failed" ? `Mini couldn’t check “${nameOf(w)}”.` : `Nothing new on “${nameOf(w)}”.`);
  } catch (e) { sorry((e as { code?: string }).code === "conflict" ? (e as Error).message : "Couldn’t check that page. Try again."); }
}

/** The page moved: watch it where its address leads now, with the same words. */
export async function followWatch(w: ShownWatch): Promise<void> {
  try { await call("edit", { id: w.id, url: w.problem?.to }); await loadWatched(); quietToast("Watching the new page."); }
  catch { sorry("Couldn’t watch the new page. Try again."); }
}
/** The part that was watched is gone: the page itself is watched for the same words. Undo goes back to the part. */
export async function watchWholePage(w: ShownWatch): Promise<void> {
  const part = async (to: ShownWatch["part"] | null) => { await call("edit", { id: w.id, part: to }); await loadWatched(); };
  try { await part(null); } catch { sorry("Couldn’t change that. Try again."); return; }
  void call("check", { id: w.id }, 125_000).then(loadWatched, () => { /* it is due, so the schedule takes it */ });
  quietToast(`Watching all of “${nameOf(w)}”.`, { label: "Undo", run: () => { void part(w.part).then(() => quietToast(`Watching only “${partName(w)}” again.`), () => sorry("Couldn’t change that back. Try again.")); } }, 8000);
}
/** Where the Browser's permissions are, and where an AI service is chosen. */
export const openPermissions = (): void => { mini.ui.openView({ app: "core", view: "library", params: { appId: "dev.mini.browser" } }); };
export const openModels = (): void => { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } }); };

/** Take watches off the list, with an Undo that puts them back as they were, last checks, history and log and all. */
export async function removeWatches(list: readonly ShownWatch[], quiet = false): Promise<boolean> {
  const kept = await Promise.all(list.map(async (w) => ({ watch: w, ...(await resultsOf(w.id).catch((): Results => ({ checks: [] }))), versions: await versionsOf(w.id).catch(() => []), log: await logOf(store, w.id).catch(() => null) })));
  const gone: typeof kept = [];
  for (const k of kept) { try { if ((await call<{ removed: boolean }>("remove", { id: k.watch.id })).removed) gone.push(k); } catch { /* said below */ } }
  await loadWatched();
  if (gone.length < list.length) sorry(list.length === 1 ? "Couldn’t remove that page. Try again." : `${list.length - gone.length} pages couldn’t be removed. Try again.`);
  const [first] = gone;
  if (first && !quiet) quietToast(gone.length === 1 ? (first.watch.file ? `${fileName(first.watch.file.path)} stays as it is now.` : `Stopped watching “${nameOf(first.watch)}”.`) : `Removed ${gone.length} pages.`, { label: "Undo", run: () => { void putBack(gone); } }, 8000);
  else if (first) quietToast(`Stopped watching “${nameOf(first.watch)}”.`);
  return gone.length === list.length;
}
export const removeWatch = (w: ShownWatch, quiet = false): Promise<boolean> => removeWatches([w], quiet);
/** Open the file that a page's table is kept in. */
export const openTableFile = (path: string): void => { mini.ui.openView({ app: "dev.mini.tables", view: "main", params: { path } }); };
/** The person saw why the table is paused and says that the page is right as it is now, or that the way is free. */
export async function goOnTable(w: ShownWatch, anyway: boolean): Promise<void> {
  try {
    const link = await goOn(store, w.id, anyway);
    await loadWatched();
    if (link && !link.held) quietToast(`“${nameOf(w)}” goes on.`);
  } catch { sorry("That didn’t work. Try again."); }
}
/** The person says where the file of a table is now. Answers why it can't be that one, or "". */
export async function pointTable(w: ShownWatch, file: string): Promise<string> {
  try {
    const link = await pointAt(store, w.id, file);
    if (typeof link === "string") return link;
    await loadWatched();
    if (link && !link.held) quietToast(`“${nameOf(w)}” goes on in ${fileName(link.path)}.`);
    return "";
  } catch { return "That didn’t work. Try again."; }
}
export async function setPace(w: ShownWatch, every: number): Promise<void> {
  try { await call("edit", { id: w.id, every: `${every}m` }); await loadWatched(); } catch { sorry("Couldn’t save that. Try again."); }
}
async function putBack(gone: readonly ({ watch: ShownWatch; versions: Version[]; log: LogView | null } & Results)[]): Promise<void> {
  let failed = 0;
  for (const { log, versions, ...g } of gone) {
    try { if (g.watch.file) await putTableBack(store, g.watch.id, g.watch.file); if (log) await putLogBack(store, g.watch.id, log); await call("restore", g); if (versions.length) await putHistoryBack(store, g.watch.id, { versions, checks: [], prices: [] }); }
    catch { failed++; if (log) await forgetLog(store, g.watch.id); }
  }
  await loadWatched();
  if (failed) sorry("Couldn’t put that back. Watch the page again from its menu.");
}
