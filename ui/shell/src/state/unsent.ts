// Team changes that were still waiting to be sent when the last view of their app closed
// (docs/design/collaborative-sdk-and-accessibility.md, `collab.status`). An app keeps such changes itself and sends them when it is
// open; this only remembers how many there were, so they are not forgotten. It says so once when the view closes and once when that place's account is back online.
//
// On this device only (localStorage): app id, scope key, room name and a count. No words of a change, and nothing leaves the computer.
import { effect } from "@preact/signals";
import { framesOf } from "../frame/bridge";
import type { CollabStatusReport } from "./bridgeMsg";
import { appCollabMode, frameCollabScopes } from "./collabScope";
import { openApp } from "./launcher";
import { appById, contexts, toast } from "./store";

const KEY = "mini.unsentTeamChanges.v1";
/** Past this the app was most likely removed, or the place left: nothing more is said. */
const KEEP_MS = 30 * 86_400_000;
/** A view that moves to another pane or window closes and opens again within this. */
const SETTLE_MS = 1500;
/** After coming back: long enough for a view that is open, here or in a window of its own, to send by itself. */
const BACK_MS = 8000;

export interface Unsent { appId: string; scopeKey: string; rooms: Record<string, number>; at: number }

export function parseUnsent(raw: unknown, now: number): Unsent[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): Unsent[] => {
    if (!r || typeof r !== "object" || typeof r.appId !== "string" || typeof r.scopeKey !== "string" || typeof r.at !== "number" || now - r.at > KEEP_MS || !r.rooms || typeof r.rooms !== "object") return [];
    const rooms = Object.fromEntries(Object.entries(r.rooms as Record<string, unknown>).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) > 0));
    return Object.keys(rooms).length ? [{ appId: r.appId, scopeKey: r.scopeKey, rooms, at: r.at }] : [];
  }).slice(-50);
}

/**
 * The records after one report of a room. Only "offline" starts one: online, a change waits for a moment on its way out. "live" with
 * nothing waiting ends it; "loading" and "closed" know nothing yet, or no more.
 */
export function afterReport(list: readonly Unsent[], appId: string, scopeKey: string, r: Pick<CollabStatusReport, "room" | "status" | "waiting">, now: number): readonly Unsent[] {
  if (r.status !== "live" && r.status !== "offline") return list;
  const was = list.find((u) => u.appId === appId && u.scopeKey === scopeKey), n = r.waiting ?? 0, had = was?.rooms[r.room] ?? 0;
  if (n === had || (r.status === "live" && !had)) return list;
  const { [r.room]: _was, ...others } = was?.rooms ?? {};
  const rooms = n ? { ...others, [r.room]: n } : others;
  const rest = list.filter((u) => u !== was);
  return Object.keys(rooms).length ? [...rest, { appId, scopeKey, rooms, at: now }] : rest;
}

/** `mini.messages` counts its queue under this name (`collab.keeps`). */
export const MESSAGES = "~mini.messages";
/** Messages are called messages, unless other changes wait with them. */
const onlyMessages = (u: Unsent) => Object.keys(u.rooms).every((room) => room === MESSAGES);
const changes = (n: number, messages: boolean) => `${n} ${messages ? "message" : "change"}${n === 1 ? "" : "s"}`;
export const countOf = (u: Unsent): number => Object.values(u.rooms).reduce((sum, n) => sum + n, 0);
/** "That work", not the app: an app can keep a room for each board or list, and only the open one sends. Messages all go out once the app is open. */
export const closedWords = (n: number, app: string, messages = false): string => `${changes(n, messages)} in ${app} ${n === 1 ? "is" : "are"} not sent yet. ${n === 1 ? "It goes" : "They go"} out when ${messages ? app : "that work"} is open and you are online.`;
export const backWords = (n: number, app: string, messages = false): string => `${changes(n, messages)} in ${app} ${n === 1 ? "waits" : "wait"} to be sent. Open ${messages ? app : "that work"} to send ${n === 1 ? "it" : "them"}.`;

function read(): Unsent[] {
  try { return parseUnsent(JSON.parse(localStorage.getItem(KEY) ?? "[]"), Date.now()); } catch { return []; }
}

/** The place a view's changes go to. A personal copy sends nothing, so with a team place beside it (Notes) the team one is meant. */
export const sendingScope = (s: ReturnType<typeof frameCollabScopes>) => s?.teamScope ?? s?.scope;

/** The workspace a scope key is in: `w:<account>/<org>/<workspace>`, or `j:` and the same with a project after it. A workspace's own id may begin with its account. */
const workspaceOf = (key: string) => /^[wj]:(([^/]*)\/[^/]*\/(?:\2\/)?[^/]+)/.exec(key)?.[1] ?? key;

/** A view's room reported (`collab.status`), in the scope its frame works in. */
export function noteUnsent(appId: string, scopeKey: string, report: Pick<CollabStatusReport, "room" | "status" | "waiting">): void {
  const was = read(), now = Date.now();
  // An app has one queue of messages for a whole workspace and sends all of it from any place there, so what it counts holds for its records in the others too.
  const alike = report.room === MESSAGES ? was.filter((u) => u.appId === appId && u.scopeKey !== scopeKey && u.rooms[MESSAGES] && workspaceOf(u.scopeKey) === workspaceOf(scopeKey)).map((u) => u.scopeKey) : [];
  const next = [scopeKey, ...alike].reduce((list, key) => afterReport(list, appId, key, report, now), was as readonly Unsent[]);
  if (next === was) return;
  try { if (next.length) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* storage is full or off: nothing is said later */ }
}

const enabledApp = (appId: string) => { const app = appById.peek().get(appId); return app?.enabled ? app : undefined; };
/** What `appId` still holds for the place it would open in now, if no view of it is open to send it. */
function heldBy(appId: string): Unsent | undefined {
  const scope = sendingScope(frameCollabScopes(appId, contexts.peek(), contexts.peek()?.active, appCollabMode.peek()[appId]));
  if (!scope?.capabilities.canWrite || framesOf(appId).length) return undefined;
  return read().find((u) => u.appId === appId && u.scopeKey === scope.key);
}

/** The view of `appId` in `scopeKey` closed. Says what stays behind, unless the view only moved. */
export function unsentClosed(appId: string, scopeKey: string): void {
  if (!read().some((u) => u.appId === appId && u.scopeKey === scopeKey)) return;
  setTimeout(() => {
    const held = heldBy(appId), app = enabledApp(appId);
    if (held && held.scopeKey === scopeKey && app) toast(closedWords(countOf(held), app.manifest.name, onlyMessages(held)), { icon: "cloudoff", ttl: 7000 });
  }, SETTLE_MS);
}

let stop: (() => void) | null = null;
/** Say what still waits when the active place's account comes online (the start of Mini and a switch of place count too), once each time. */
export function wireUnsent(): () => void {
  if (stop) return stop;
  let was = "", timer: ReturnType<typeof setTimeout> | undefined;
  const end = effect(() => {
    const tree = contexts.value, act = tree?.active;
    const online = !!act?.account && tree?.accounts.find((a) => a.id === act.account)?.status === "online";
    const place = online ? [act.account, act.org, act.workspace, act.project].join("/") : "";
    if (place === was) return;
    was = place;
    clearTimeout(timer);
    if (!place) return;
    timer = setTimeout(() => {
      for (const appId of new Set(read().map((u) => u.appId))) {
        const held = heldBy(appId), app = enabledApp(appId);
        if (held && app) toast(backWords(countOf(held), app.manifest.name, onlyMessages(held)), { icon: "upload", action: `Open ${app.manifest.name}`, onAction: () => openApp(app), ttl: 12_000 });
      }
    }, BACK_MS);
  });
  stop = () => { end(); clearTimeout(timer); stop = null; };
  return stop;
}
