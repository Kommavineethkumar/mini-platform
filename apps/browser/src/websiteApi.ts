// Website APIs, the person's side (docs/design/website-apis.md, "The screens"): the panel that listens to the page in front while it is
// used, what is saved, and one of them with its calls. Making a call, keeping and changing is the worker's (siteApi/).
import { signal } from "@preact/signals";
import { isWebUrl } from "./core/url";
import { engineById } from "./engines/registry";
import { mini } from "./mini";
import { answersScripts, engineOfTab, evalIn, webviewIdOf, type PageInfo } from "./pages";
import { blockedByOrg, neverKept } from "./neverKept";
import { onNeverList } from "./core/neverList";
import type { Candidate } from "./siteApi/core/learn";
import type { SiteApi } from "./siteApi/core/types";
import type { Heard } from "./siteApi/listen";
import type { ApiAnswer } from "./siteApi/service";
import type { Learned, SaveCall, ShownApi, ShownCall } from "./siteApi/worker";
import { API_KV, API_LIST, type Used } from "./siteApi/store";
import { tabs } from "./state";
import { activate, openToolTab } from "./tabActions";

/** The one name of each. The menus, the command bar, the panel and the page use these words. */
export const APIS_LABEL = "Website APIs", MAKE_API_LABEL = "Turn this page into an API…";
export const APIS_URL = "mini://apis";

export type SavedApi = ShownApi & { used?: Used[] };
export interface ApiUser { appId: string; name: string; changes: string[] }

const call = <T>(action: string, input: unknown, timeoutMs?: number): Promise<T> => mini.call<T>(`browser.siteapi.${action}.v1`, input, ...(timeoutMs ? [{ timeoutMs }] : []));
/** Loading a page of the site, and then the call. */
const LONG = 90_000;

// ------------------------------------------------------------------ the panel: listening

export interface Listening { tabId: string; state: "listening" | "deaf"; /** Why nothing is made of this site. */ no?: string; heard: Heard | null }
/** The tab that is listened to, or null. ui/ApiPanel.tsx draws it. */
export const listening = signal<Listening | null>(null);
export const listenTuning = { everyMs: 600, deafMs: 12_000 };

type OpenTab = { id: string; url: string; agent?: unknown; private?: boolean };
/** A page of the web in the person's own tab that Mini can see into. */
export function canMakeApi(tab: OpenTab | null | undefined, page?: PageInfo): boolean {
  return !!tab && !tab.agent && !tab.private && isWebUrl(tab.url) && !page?.failed && !!webviewIdOf(tab.id) && answersScripts(tab.id);
}
let stopListening: (() => void) | undefined;
export function closeListening(): void { stopListening?.(); stopListening = undefined; listening.value = null; }
export async function startApi(tab: OpenTab): Promise<void> {
  if (listening.peek()?.tabId === tab.id) return;
  closeListening();
  const tabId = tab.id;
  let over = false, timer: ReturnType<typeof setTimeout> | undefined, last = Date.now(), hush = () => {};
  stopListening = () => { over = true; clearTimeout(timer); hush(); };
  listening.value = { tabId, state: "listening", heard: null };
  const [{ Listener }, { trackerFor }] = await Promise.all([import("./siteApi/listen"), import("./pagecalls/live")]);
  const never = await neverKept().catch(() => null), ear = new Listener((script) => evalIn(tabId, script), trackerFor, (url) => never !== null && !onNeverList(url, never) && !blockedByOrg(url));
  hush = () => void ear.stop();
  const go = async (): Promise<void> => {
    if (over) return;
    const now = tabs.peek().tabs.find((t) => t.id === tabId);
    if (!now) { closeListening(); return; }
    const no = !isWebUrl(now.url) ? "" : never === null ? "Mini couldn’t read your list of sites it never keeps. Try again." : onNeverList(now.url, never) ? "Mini makes no API of mail, bank and sign-in sites, or of sites on your own list of sites it never keeps." : blockedByOrg(now.url) ? "Your organisation blocks this site." : undefined;
    // Such a page is not listened to at all.
    const heard = no === undefined && (await ear.listen().catch(() => false));
    if (over) return;
    if (heard) last = Date.now();
    listening.value = { tabId, state: heard || Date.now() - last < listenTuning.deafMs ? "listening" : "deaf", ...(no ? { no } : {}), heard: no === undefined ? ear.heard() : null };
    timer = setTimeout(() => void go(), listenTuning.everyMs);
  };
  await go();
}

/** Keep what was heard for an hour, so that whoever saves names a call by its number (siteApi/worker.ts). Another window's stays. */
export async function keepLearned(l: Omit<Learned, "id" | "at">): Promise<string> {
  const now = Date.now(), id = `l_${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const had = await mini.kv.get<Learned[]>(API_KV.learned).catch(() => undefined);
    const next = [...(Array.isArray(had) ? had : []).filter((x) => now - x.at < 60 * 60_000).slice(-5), { ...l, id, at: now }];
    const swapped = await mini.kv.compareExchange?.(API_KV.learned, had, next);
    if (swapped === undefined) await mini.kv.set(API_KV.learned, next);
    if (swapped !== false) return id;
  }
  throw new Error("Couldn’t keep what the page asked for. Try again.");
}
/** Whose sign-in a tab has, and the engine it is kept in when that is not the computer's own. */
export function whereOf(tab: { id: string; agent?: unknown; profile?: string }): { as: SiteApi["as"]; engine?: string } {
  const engine = engineById(engineOfTab(tab.id));
  return { as: tab.agent ? { who: "agent" } : { who: "person", ...(tab.profile ? { profile: tab.profile } : {}) }, ...(engine && !engine.builtIn ? { engine: engine.id } : {}) };
}
export const learnedCalls = (calls: readonly Candidate[]): Learned["calls"] => calls.map((c) => ({ call: c.call, on: c.on, ...(c.cannot ? { cannot: c.cannot } : {}) }));

export async function saveCall(c: Candidate, choice: { title: string; effect: "read" | "change"; inputs: { id: string; name: string }[] }): Promise<{ api: ShownApi; call: ShownCall; created: boolean }> {
  const l = listening.peek(), tab = tabs.peek().tabs.find((t) => t.id === l?.tabId);
  if (!l?.heard || !tab) throw new Error("The tab is closed. Open the page again.");
  const learned = await keepLearned({ by: "person", origin: l.heard.origin, title: l.heard.title, ...whereOf(tab), calls: learnedCalls([c]) });
  const r = await call<{ api: ShownApi; call: ShownCall; created: boolean }>("save", { learned, call: 0, ...choice } satisfies SaveCall);
  void loadApis();
  return r;
}

// ------------------------------------------------------------------ what is saved

export const savedApis = signal<readonly SavedApi[]>([]);
export const apisStatus = signal<"loading" | "ready" | "unavailable">("loading");
/** The one that the page shows, by its id; null is the list. */
export const apiShown = signal<string | null>(null);
/** There is one saved, so there is a list to open. Read without waking the worker. */
export const hasApis = signal(false);

export function startApis(): () => void {
  const load = () => {
    void mini.kv.get<{ apis?: unknown[] }>(API_LIST).then((v) => { hasApis.value = !!v?.apis?.length; }, () => {});
    if (apisStatus.peek() === "ready") void loadApis();
  };
  const stops = [
    mini.on?.("context", () => { closeListening(); savedApis.value = []; apisStatus.value = "loading"; apiShown.value = null; hasApis.value = false; load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.key === API_LIST && e.appId === mini.app?.id && e.workspace === mini.context?.workspace) load(); }),
  ];
  load();
  return () => { closeListening(); for (const stop of stops) stop?.(); };
}
let turn = 0;
export async function loadApis(): Promise<void> {
  const mine = ++turn;
  try {
    const { apis } = await call<{ apis: SavedApi[] }>("list", {});
    if (mine !== turn) return;
    savedApis.value = Array.isArray(apis) ? [...apis].sort((a, b) => b.changedAt - a.changedAt) : [];
    apisStatus.value = "ready";
  } catch { if (mine === turn) apisStatus.value = "unavailable"; }
}
export async function openApis(id?: string): Promise<void> {
  apiShown.value = id ?? null;
  const open = tabs.peek().tabs.find((t) => t.url === APIS_URL && !t.private && !t.snoozedUntil);
  if (open) await activate(open.id); else await openToolTab(APIS_URL);
}
export const callApi = (api: string, c: Pick<ShownCall, "name" | "effect">, input: Record<string, unknown>): Promise<ApiAnswer> => call<ApiAnswer>(c.effect === "read" ? "call" : "send", { api, call: c.name, input }, LONG);
export async function editApi(api: string, change: { name?: string; agent?: boolean; call?: string; title?: string; effect?: "read" | "change"; remove?: boolean }): Promise<void> { await call("edit", { api, ...change }); await loadApis(); }
export async function removeApi(api: string): Promise<string> {
  const { name } = await call<{ name: string }>("remove", { api });
  if (apiShown.peek() === api) apiShown.value = null;
  savedApis.value = savedApis.peek().filter((a) => a.id !== api);
  return name;
}
export async function undoApi(api: string): Promise<void> { await call("undo", { api }); await loadApis(); }

export async function usersOf(uid: string): Promise<ApiUser[]> { const { users } = await mini.cap<{ users: ApiUser[] }>("web.api", "users", { uid }); return Array.isArray(users) ? users : []; }
export const stopUser = (uid: string, appId: string): Promise<unknown> => mini.cap("web.api", "stop", { uid, appId });
/** Builder, with the words for an app that uses this one in the box. Nothing is made until the person presses there. */
export async function makeAppWithApi(a: Pick<ShownApi, "id" | "name" | "site" | "calls">): Promise<void> {
  const does = a.calls.slice(0, 6).map((c) => `“${c.title.replace(/[“”"]/g, "")}”`).join(", ");
  const { draftId } = await mini.call<{ draftId: string }>("builder.draft.create.v1", {
    sentence: `One clear page for ${a.site}, made with my website API “${a.id}”. It can do ${does}. Show what it reads in a way that is easy to scan, and give each thing it can change a button that says what it does.`,
  });
  await mini.ui.openView({ app: "dev.mini.builder", view: "main", params: { project: draftId } });
}
