// Website data, the person's side (docs/design/website-data.md, "The screens"): what is saved, one of them with its rows, and the panel
// that finds the data on the page in front. Reading, keeping and changing is the worker's (siteData/); nothing here asks a site.
import { signal } from "@preact/signals";
import { isWebUrl } from "./core/url";
import type { PageInfo } from "./pages";
import type { Slot } from "./siteData/core/address";
import { DATA_LIST, WIDGET_SHOWS, type Live, type Source } from "./siteData/core/types";
import type { DataAnswer } from "./siteData/service";
import type { FoundSet, ShownSource } from "./siteData/worker";
import { tabs } from "./state";
import { activate, openToolTab } from "./tabActions";
import { mini } from "./mini";
import { watchUrl } from "./watch/core/page";

/** The one name of each. The menus, the command bar, the panel and the page use these words. */
export const DATA_LABEL = "Website data", USE_DATA_LABEL = "Use data from this page…";
export const DATA_URL = "mini://data";

export type SavedData = ShownSource & { at?: number; count?: number; problem?: { code: string; says: string; since: number } };
export interface PageLook { look: string; url: string; title: string; site: string; sets: FoundSet[]; inputs: Slot[]; deep: boolean; shy?: true; note?: string }
export interface Reader { appId: string; name: string }

/** The page whose data the panel shows, or null. ui/DataDialog.tsx draws it. */
export const dataAsk = signal<{ tabId: string; url: string; title: string } | null>(null);
export const savedData = signal<readonly SavedData[]>([]);
export const savedStatus = signal<"loading" | "ready" | "unavailable">("loading");
/** The one that the page shows, by its id; null is the list. */
export const dataShown = signal<string | null>(null);

const call = <T>(action: string, input: unknown, timeoutMs?: number): Promise<T> => mini.call<T>(`browser.sitedata.${action}.v1`, input, ...(timeoutMs ? [{ timeoutMs }] : []));
/** Opening a page out of sight can wait for another one. */
const LONG = 90_000;

/** A page of the web that the person has open themselves. What only a sign-in shows is not there for Mini, which the panel says. */
export function canUseData(tab: { url: string; agent?: unknown; private?: boolean } | null | undefined, page?: PageInfo): boolean {
  return !!tab && !tab.agent && !tab.private && isWebUrl(tab.url) && !!watchUrl(tab.url) && !page?.failed;
}

/** There is one saved, so there is a list to open. Read without waking the worker. */
export const hasData = signal(false);
export function startSaved(): () => void {
  const load = () => {
    void mini.kv.get<{ sources?: unknown[] }>(DATA_LIST).then((v) => { hasData.value = !!v?.sources?.length; }, () => {});
    if (savedStatus.peek() === "ready") void loadSaved();
  };
  const stops = [
    mini.on?.("context", () => { savedData.value = []; savedStatus.value = "loading"; dataAsk.value = null; dataShown.value = null; hasData.value = false; load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.key === DATA_LIST && e.appId === mini.app?.id && e.workspace === mini.context?.workspace) load(); }),
    // A press on its entry in the top bar (siteData/live.ts, `data.<id>`) leads to the data itself.
    mini.activities?.onOpen(({ id }) => { if (id.startsWith("data.")) void openData(id.slice(5)).catch(() => {}); }),
  ];
  load();
  return () => { for (const stop of stops) stop?.(); };
}

let turn = 0;
export async function loadSaved(): Promise<void> {
  const mine = ++turn;
  try {
    const { sources } = await call<{ sources: SavedData[] }>("list", {});
    if (mine !== turn) return;
    savedData.value = Array.isArray(sources) ? [...sources].sort((a, b) => b.createdAt - a.createdAt) : [];
    savedStatus.value = "ready";
  } catch { if (mine === turn) savedStatus.value = "unavailable"; }
}
/** One changed: it stands in the list as it is now, without a second question. */
const put = (s: ShownSource): void => { savedData.value = savedData.peek().map((x) => (x.id === s.id ? { ...(x.at ? { at: x.at, count: x.count } : {}), ...(x.problem ? { problem: x.problem } : {}), ...s } : x)); };

export async function openData(id?: string): Promise<void> {
  dataShown.value = id ?? null;
  const open = tabs.peek().tabs.find((t) => t.url === DATA_URL && !t.private && !t.snoozedUntil);
  if (open) await activate(open.id); else await openToolTab(DATA_URL);
}

export const lookAtPage = (url: string, deep: boolean): Promise<PageLook> => call<PageLook>("look", { url, ...(deep ? { deep: true } : {}) }, LONG);
export async function saveSet(input: { look: string; set: number; name: string; fields: string[]; inputs: { key: string; name: string }[] }): Promise<{ source: ShownSource; created: boolean }> {
  const r = await call<{ source: ShownSource; created: boolean }>("save", input);
  void loadSaved();
  return r;
}
export const readData = (id: string, input?: Record<string, string>, fresh = false): Promise<DataAnswer> => call<DataAnswer>("read", { id, ...(input ? { input } : {}), ...(fresh ? { fresh: true } : {}) }, LONG);
export async function editData(id: string, change: { name?: string; every?: number; agent?: boolean }): Promise<void> { put((await call<{ source: ShownSource }>("edit", { id, ...change })).source); }
export async function showLive(id: string, live: Live | null): Promise<void> { put((await call<{ source: ShownSource }>("live", live ? { id, do: "show", ...live } : { id, do: "stop" }, LONG)).source); }
export async function removeData(id: string): Promise<string> {
  const { name } = await call<{ name: string }>("remove", { id });
  if (dataShown.peek() === id) dataShown.value = null;
  savedData.value = savedData.peek().filter((s) => s.id !== id);
  return name;
}
/** Bring back a removed one, or how one was before it changed. */
export async function undoData(id: string): Promise<void> { await call("undo", { id }); await loadSaved(); }

export async function readersOf(id: string): Promise<Reader[]> {
  const { readers } = await mini.cap<{ readers: Reader[] }>("web.data", "readers", { id });
  return Array.isArray(readers) ? readers : [];
}
export const stopReader = (id: string, appId: string): Promise<unknown> => mini.cap("web.data", "stop", { id, appId });

/** The widget on the Dashboard, showing this one unless another is chosen on it. */
export async function addToDashboard(id: string): Promise<void> {
  await mini.kv.set(WIDGET_SHOWS, id);
  await mini.call("dashboard.tile.add.v1", { kind: "widget", app: mini.app.id, widget: "data" });
}
/** Builder, with the words for an app that shows this one in the box. Nothing is made until the person presses there. */
export async function makeAppWith(s: Pick<Source, "name"> & { site: string }): Promise<void> {
  const name = s.name.replace(/[“”"]/g, "").slice(0, 60);
  const { draftId } = await mini.call<{ draftId: string }>("builder.draft.create.v1", {
    sentence: `Show “${name}” my way: the newest data from ${s.site} on one clear page, with what matters most on top. Let me search, sort and mark the ones I care about, and show those first. Say when the site last had something new.`,
  });
  await mini.ui.openView({ app: "dev.mini.builder", view: "main", params: { project: draftId } });
}
