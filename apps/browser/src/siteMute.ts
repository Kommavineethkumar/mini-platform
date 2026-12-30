// Mute a whole site, in the Browser's own store (`browser.siteMute`). "Mute this site" keeps a rule for the site and mutes its
// ordinary tabs; a tab that opens or navigates onto the site later is muted too. The rule reaches the page through the tab's
// own `muted` flag (pageAudio's sync), so nothing here talks to a page. Private and agent tabs neither write a rule nor
// receive one. Nothing leaves the device. Rules are per workspace, as the tabs are: nothing is read, written or applied
// across a switch. The pure rules come first; the store and the watcher follow.
import { effect, signal } from "@preact/signals";
import { KV, type Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { siteKey } from "./siteLayout";
import { dispatch, tabs } from "./state";

/** Host name (with a non-default port) → true, oldest rule first. */
export type SiteMutes = Record<string, true>;

/** The most sites kept; the oldest rule goes first. */
export const SITE_MUTE_MAX = 500;

/** What was stored, with anything unusable left out (a value that is not `true`, a key the Browser would never make). */
export function parseSiteMutes(raw: unknown): SiteMutes {
  const out: SiteMutes = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    // A stored port can be explicit for one web scheme and the implicit default for the other.
    if (v === true && (siteKey(`https://${k}/`) === k || siteKey(`http://${k}/`) === k)) out[k] = true;
  }
  return out;
}

/** Whether the site of `url` is muted. */
export function siteMutedFor(map: SiteMutes, url: string | null | undefined): boolean {
  const k = siteKey(url);
  return !!k && map[k] === true;
}

/** The rules with `url`'s site muted or not, the newest rule last and the oldest trimmed. The same object when nothing changes. */
export function withSiteMute(map: SiteMutes, url: string | null | undefined, on: boolean): SiteMutes {
  const k = siteKey(url);
  if (!k || (on ? map[k] === true : !(k in map))) return map;
  const { [k]: _old, ...rest } = map;
  if (!on) return rest;
  const entries = Object.entries(rest);
  const drop = Math.max(0, entries.length + 1 - SITE_MUTE_MAX);
  const next: SiteMutes = {};
  for (const [key] of entries.slice(drop)) next[key] = true;
  next[k] = true;
  return next;
}

/** Which tabs take a site rule: ordinary tabs on a web page. */
export const tabTakesSiteMute = (t: Pick<Tab, "private" | "agent" | "url">): boolean =>
  !t.private && !t.agent && isWebUrl(t.url) && !!siteKey(t.url);

// ---------------------------------------------------------------- store

export const siteMutes = signal<SiteMutes>({});

const sameWorkspace = (ws: string | undefined) => mini.context?.workspace === ws;
const switched = () => new Error("The tabs workspace changed.");

let writes: Promise<unknown> = Promise.resolve();
let localPublication: { workspace: string | undefined } | undefined;
let newestRead = 0;
/** Merge one change into the shared rules, retrying if another Browser view wins the write. True once it is stored. */
function change(fn: (m: SiteMutes) => SiteMutes, ws: string | undefined): Promise<boolean> {
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3 && sameWorkspace(ws); attempt++) {
        const raw = await mini.kv.get<unknown>(KV.siteMute);
        if (!sameWorkspace(ws)) return false;
        const stored = parseSiteMutes(raw);
        const next = fn(stored);
        if (next !== stored) {
          const swapped = await mini.kv.compareExchange?.(KV.siteMute, raw, next);
          if (!sameWorkspace(ws)) return false;
          if (swapped === false) continue;
          if (swapped === undefined) await mini.kv.set(KV.siteMute, next);
        }
        if (!sameWorkspace(ws)) return false;
        localPublication = { workspace: ws };
        siteMutes.value = next;
        return true;
      }
    } catch { /* Not kept; don't write over rules that could not be read. */ }
    return false;
  });
  writes = run;
  return run;
}

/** Read this workspace's rules without replacing a more recent confirmed list. */
export async function loadSiteMutes(): Promise<void> {
  const ws = mini.context?.workspace;
  const read = ++newestRead;
  const publicationAtRead = localPublication;
  try {
    const rules = parseSiteMutes(await mini.kv.get<unknown>(KV.siteMute));
    const superseded = localPublication?.workspace === ws && localPublication !== publicationAtRead;
    if (read === newestRead && sameWorkspace(ws) && !superseded) siteMutes.value = rules;
  } catch { /* retain the current rules */ }
}

/**
 * "Mute this site" / "Unmute this site" on a tab. Keeps or forgets the rule, then mutes (or unmutes) the site's ordinary open
 * tabs. Answers null, and changes nothing, when the tab is private, the agent's, gone, or not on a site. Unmuting sets
 * `muted: false` rather than clearing it: the page is only told about a state the tab holds.
 */
export async function setSiteMute(tabId: string, on: boolean): Promise<{ site: string } | null> {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  const site = t && tabTakesSiteMute(t) ? siteKey(t.url) : null;
  if (!t || !site) return null;
  const ws = mini.context?.workspace;
  if (!(await change((m) => withSiteMute(m, t.url, on), ws))) throw sameWorkspace(ws) ? new Error("Couldn't keep that for this site.") : switched();
  if (!sameWorkspace(ws)) throw switched();
  const todo = tabs.peek().tabs.filter((o) => tabTakesSiteMute(o) && siteKey(o.url) === site && !!o.muted !== on);
  if (todo.length) await dispatch(...todo.map((o) => ({ type: "update" as const, id: o.id, patch: { muted: on } })));
  return { site };
}

// ---------------------------------------------------------------- watcher

/** A tab that first shows up this soon after it was opened was opened just now; an older one was restored, not opened. */
const JUST_OPENED_MS = 15_000;

/**
 * Watch the tabs: an ordinary tab that opens onto a muted site, or moves onto one, is muted. A tab already on the site is left
 * as the person has it, so one they unmuted stays unmuted until it goes to another site. Tabs there when this starts, or
 * restored later, are not touched. On a workspace switch the rules are read again for the new workspace, and nothing is
 * applied until they are, so one workspace's rules never reach another's tabs.
 */
export function startSiteMute(): () => void {
  const seen = new Map<string, string | null>();
  let live = true;
  const ready = signal(false);
  let ws: string | undefined;
  let round = 0;
  const reseed = () => { seen.clear(); for (const t of tabs.peek().tabs) seen.set(t.id, siteKey(t.url)); };
  const load = async (initial = false) => {
    const mine = ++round;
    ready.value = false;
    // Keep the original tabs unchanged, but don't treat new arrivals during startup as already seen.
    if (initial) reseed(); else seen.clear();
    siteMutes.value = {};
    const asked = mini.context?.workspace;
    await loadSiteMutes();
    if (!live || mine !== round || !sameWorkspace(asked)) return;
    ws = asked;
    // The switch may have restored other tabs while storage was loading.
    if (!initial) reseed();
    ready.value = true;
  };
  const stopEffect = effect(() => {
    const list = tabs.value.tabs;
    const rules = siteMutes.value;
    // Not yet read for this workspace, or the workspace moved on before the switch was reported: apply nothing.
    if (!ready.value || !sameWorkspace(ws)) return;
    const todo: { type: "update"; id: string; patch: { muted: true } }[] = [];
    const ids = new Set<string>();
    for (const t of list) {
      ids.add(t.id);
      const key = siteKey(t.url);
      const had = seen.has(t.id);
      const before = seen.get(t.id);
      seen.set(t.id, key);
      if (had && before === key) continue;
      if (!had && Date.now() - (t.openedAt ?? t.lastActive) > JUST_OPENED_MS) continue;
      if (!t.muted && tabTakesSiteMute(t) && siteMutedFor(rules, t.url)) todo.push({ type: "update", id: t.id, patch: { muted: true } });
    }
    for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
    // dispatch changes the tabs at once; only the save can fail, and state.ts keeps the change in memory when it does (the page
    // still gets muted), so a rejection here leaves nothing to retry or tell the person.
    if (todo.length) void dispatch(...todo).catch(() => {});
  });
  const stopContext = mini.on?.("context", () => { void load(); }) ?? (() => {});
  // A site muted or unmuted in another window counts for the tabs that open next in this one.
  const stopStored = mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
    if (e.key === KV.siteMute && e.appId === mini.app?.id && e.workspace === ws && ready.peek()) void loadSiteMutes();
  }) ?? (() => {});
  void load(true);
  return () => { live = false; round++; stopEffect(); stopContext(); stopStored(); };
}
