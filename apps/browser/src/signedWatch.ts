// Pages Mini watches in the person's own open tab, with their sign-in (docs/design/watch-signed-in.md): the list, the yes for a site and
// what a press does. What a page may be and what a reading comes to is watch/core/signed.ts; the tab is read by signedWatchRun.ts,
// which is loaded only while there is something to read.
//
// A key of its own, and no action: no agent, app, recipe, team or background run gets at any of it. The yes for a site is that a watch
// of it is in the list, so taking the last one off takes the yes back and leaves nothing behind.
import { effect, signal } from "@preact/signals";
import { NEVER_KV_KEY, readNeverList } from "./core/lookAgain";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { blockFor } from "./orgPolicy";
import { answersScripts, pages } from "./pages";
import { tabs } from "./state";
import { cut, watchUrl } from "./watch/core/page";
import { SIGNED_DAYS, SIGNED_MAX, WHY_NOT, mayRefresh, notSigned, over, readSigned, siteName, type SignedRule, type SignedWatch } from "./watch/core/signed";
import { ASK_MAX, DAY, TITLE_MAX } from "./watch/core/types";
import type { ShownWatch } from "./watch/worker";

export const SIGNED_KV = { list: "browser.signedWatch", marks: (id: string) => `browser.signedWatch.marks.${id}` } as const;

export const signedWatches = signal<readonly SignedWatch[]>([]);
/** What the form is open for, or null. ui/SignedWatch.tsx draws it. */
export interface SignedAsk { tabId: string; url: string; title: string; ask?: string; watch?: SignedWatch; /** A watch as a visitor that this one takes the place of. */ instead?: ShownWatch }
export const signedAsk = signal<SignedAsk | null>(null);

const here = () => mini.context?.workspace;
const get = async <T>(key: string): Promise<T | undefined> => (await mini.cap<{ value?: T }>("storage.kv", "get", { key }))?.value ?? undefined;
const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
export const readMarksOf = (id: string): Promise<unknown> => get(SIGNED_KV.marks(id));

/** The hosts the person told Mini never to keep. Unreadable: nothing is read then. */
export const neverKept = async (): Promise<string[]> => readNeverList(await get(NEVER_KV_KEY));
export const blockedByOrg = (url: string): boolean => !!blockFor(url);

const TRIES = 8;
/**
 * Change the list, again from the start when another view changed it first. `plan` answers null to change nothing; `marks` are written
 * in the same step, and null takes a page's marks away. The marks of a watch that is gone always go with it.
 */
export async function changeSigned<T>(plan: (list: SignedWatch[]) => { list: SignedWatch[]; result: T; marks?: Record<string, readonly string[] | null> } | null): Promise<T | null> {
  const workspace = here();
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<unknown>(SIGNED_KV.list), was = readSigned(raw), next = plan(was);
    if (!next) return null;
    if (here() !== workspace) return null; // the person went to another workspace meanwhile
    const left = new Set(next.list.map((w) => w.id)), marks = Object.entries(next.marks ?? {}).filter(([id]) => left.has(id));
    const drop = [...was.filter((w) => !left.has(w.id)).map((w) => w.id), ...marks.filter(([, m]) => !m).map(([id]) => id)];
    const done = await mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
      ...(workspace ? { expectedWorkspace: workspace } : {}), checks: { [SIGNED_KV.list]: wrap(raw) },
      entries: { ...(next.list.length ? { [SIGNED_KV.list]: { v: 1, watches: next.list } } : {}), ...Object.fromEntries(marks.flatMap(([id, m]) => (m ? [[SIGNED_KV.marks(id), { v: 1, marks: m }]] : []))) },
      deleteKeys: [...(next.list.length ? [] : [SIGNED_KV.list]), ...drop.map(SIGNED_KV.marks)],
    });
    if (done?.swapped) { if (here() === workspace) signedWatches.value = next.list; return next.result; }
  }
  throw new Error("The list of watched pages kept changing. Try again.");
}

let turn = 0;
export async function loadSigned(): Promise<void> {
  const mine = ++turn, workspace = here();
  const raw = await get<unknown>(SIGNED_KV.list).catch(() => null);
  if (raw !== null && mine === turn && workspace === here()) signedWatches.value = readSigned(raw);
}

/** Follow the list, and read the open tabs while it holds something to read. Returns the stop. */
export function startSigned(): () => void {
  let run: (() => void) | undefined, wanted = false, gone = false;
  const stops = [
    mini.on?.("context", () => { signedWatches.value = []; signedAsk.value = null; void loadSigned(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.appId === mini.app?.id && e.workspace === here() && e.key === SIGNED_KV.list) void loadSigned(); }),
    effect(() => {
      wanted = signedWatches.value.length > 0;
      if (!wanted) { run?.(); run = undefined; return; }
      if (!run) void import("./signedWatchRun").then((m) => { if (wanted && !run && !gone) run = m.startReading(); }).catch(() => { /* tried again with the next change of the list */ });
    }),
  ];
  void loadSigned();
  return () => { gone = true; run?.(); for (const stop of stops) stop?.(); };
}

// ------------------------------------------------------------------ the person's presses

type OwnTab = Pick<Tab, "id" | "url" | "title"> & Partial<Pick<Tab, "private" | "agent" | "profile" | "name">>;
/** The watches of the page in a tab. */
export const signedOf = (url: string | undefined, list: readonly SignedWatch[] = signedWatches.value): SignedWatch[] => {
  const u = url ? watchUrl(url) : null;
  return u ? list.filter((w) => w.url === u && (w.status === "on" || w.status === "paused")) : [];
};
/** Why the page in this tab can't be watched with the person's sign-in, in words, or null when they may say yes. */
export async function whyNotSigned(tabId: string): Promise<string | null> {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  if (!t) return "Open the page in a tab first.";
  const no = notSigned(t, { never: await neverKept(), blocked: blockedByOrg });
  if (no) return WHY_NOT[no];
  // A frame in a web browser, or an engine that does not answer: Mini could never read it.
  return pages.peek()[tabId]?.wvId && answersScripts(tabId) ? null : "Mini can’t read this tab. Open the page in the Mini app first.";
}

const newId = () => `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export interface SignedChoice { ask: string; rule: SignedRule; refresh: boolean }

/** The yes: the person pressed "Allow and watch" with this page in this tab. Checked again here, since the form may have stood open. */
export async function allowAndWatch(tab: OwnTab, c: SignedChoice): Promise<SignedWatch> {
  const now = Date.now(), live = tabs.peek().tabs.find((t) => t.id === tab.id), url = watchUrl(tab.url);
  if (!live || !url || watchUrl(live.url) !== url) throw new Error("The tab shows another page now. Open the page again.");
  const no = await whyNotSigned(tab.id);
  if (no) throw new Error(no);
  const host = siteName(url);
  const made = await changeSigned((list) => {
    const twin = list.find((w) => w.url === url && (w.profile ?? "") === (live.profile ?? "") && w.ask === c.ask && (w.status === "on" || w.status === "paused"));
    if (twin) return { list, result: twin };
    if (list.length >= SIGNED_MAX) throw new Error(`Mini can watch ${SIGNED_MAX} pages with your sign-in. Stop one first.`);
    const watch: SignedWatch = {
      id: newId(), url, host, ...(live.profile ? { profile: live.profile } : {}), title: cut(live.name || live.title || host, TITLE_MAX), ask: c.ask.slice(0, ASK_MAX), rule: c.rule,
      refresh: c.refresh && mayRefresh(live.url), allowedAt: list.find((w) => w.host === host)?.allowedAt ?? now, createdAt: now, rev: 1, status: "on", until: now + SIGNED_DAYS * DAY,
      salt: crypto.getRandomValues(new Uint32Array(1))[0] ?? 1, usedAt: now,
    };
    return { list: [watch, ...list], result: watch };
  });
  if (!made) throw new Error("Mini couldn’t save that. Try again.");
  return made;
}

/** One watch as the person wants it now. */
const change = (id: string, next: (w: SignedWatch) => SignedWatch | null, marks?: null) => changeSigned((list) => {
  const was = list.find((w) => w.id === id), now = was && next(was);
  return was && now ? { list: list.map((w) => (w.id === id ? { ...now, rev: was.rev + 1 } : w)), result: true, ...(marks === null ? { marks: { [id]: null } } : {}) } : null;
});
/** Other words start from a first look again. */
export async function editSigned(id: string, c: SignedChoice): Promise<void> {
  const same = signedWatches.peek().find((w) => w.id === id)?.ask === c.ask;
  if (same) { await change(id, (w) => ({ ...w, refresh: c.refresh && mayRefresh(w.url) })); return; }
  await change(id, ({ met: _m, news: _n, lastAt: _l, doubtAt: _d, ...w }) => ({ ...w, ask: c.ask.slice(0, ASK_MAX), rule: c.rule, refresh: c.refresh && mayRefresh(w.url), status: w.status === "paused" ? "paused" : "on" }), null);
}
export const pauseSigned = (id: string, paused: boolean): Promise<unknown> => change(id, (w) => ({ ...w, status: paused ? "paused" : "on" }));
/** Start one that is over again, for as long as a new one. */
export const againSigned = (id: string): Promise<unknown> => change(id, ({ met: _m, news: _n, ...w }) => ({ ...w, status: "on", until: Date.now() + SIGNED_DAYS * DAY }), null);
/** Stop watching, and forget everything kept of it. With `host`: every page of that site, and with them the yes for it. */
export const stopSigned = (o: { id: string } | { host: string }): Promise<number | null> => changeSigned((list) => {
  const left = list.filter((w) => ("id" in o ? w.id !== o.id : w.host !== o.host));
  return left.length < list.length ? { list: left, result: list.length - left.length } : null;
});
/** The person has seen it, from a list. */
export const seenSigned = (id: string): Promise<unknown> => change(id, ({ news, ...w }) => (news ? w : null));
/** Those whose last day passed end. */
export const endOver = (now: number): Promise<unknown> => changeSigned((list) => {
  const next = list.map((w) => over(w, now)), ended = next.filter((w, i) => w !== list[i]);
  return ended.length ? { list: next, result: ended.length, marks: Object.fromEntries(ended.map((w) => [w.id, null])) } : null;
});
