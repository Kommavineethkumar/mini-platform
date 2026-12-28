// The list of "Your work across workspaces", the store's side (labs.acrossDay; the rules are in acrossWork.ts, the drawing in
// frame/HomeAcrossWork.tsx). acrossDayStore.ts says when it reads.
//
// Everything is read as the person and through their own access: each organisation's Portal is asked for their tasks and what waits on them,
// a personal workspace's Board for its tasks, and the apps they or their team made for the dates they know. Nothing of one workspace is sent
// to another, and nothing is written down: it lives in memory until Mini closes, and goes with a workspace that is no longer the person's.
import { computed, effect, signal } from "@preact/signals";
import { findDatesProviders } from "@mini/sdk/dates";
import type { Context } from "@mini/types";
import { isMiniAppId } from "@mini/types/appNames";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { api, type ShellApp } from "../api/client";
import type { Place } from "./acrossDay";
import { WORK_SHOWN, placeIn, readBoardTasks, readOrgTasks, readRecords, say, unreadWords, workRows, type Said, type WorkRecord, type WorkRow, type WorkTask } from "./acrossWork";
import { askApp, canAsk, inTime, type Got } from "./askApp";
import { scopeFor } from "./collabScope";
import { TEAMBOARD_APP } from "./crossSearch";
import { dayKey } from "./dayGlance";
import { TASKS_LIST } from "./dayGlanceAsk";
import { inboxHeard, inboxItems, inboxLoading, inboxTeam, markInboxRead, openItem, refreshInbox } from "./inbox";
import { bare, group, hush, sameWork, toItems, type InboxItem, type InboxNote } from "./inboxLogic";
import { holdApps } from "./inboxAppsLogic";
import { appChoices } from "./inboxApps";
import { keepBack } from "./inboxMuteLogic";
import { mutes } from "./inboxMutes";
import { putAway } from "./inboxSnoozeLogic";
import { snoozeNow, snoozes } from "./inboxSnoozes";
import { noteWords } from "./itemDiscussions";
import { addDays } from "./quickAdd";
import { now } from "./sidebar";
import { activeContext, contexts, failToast } from "./store";

const TASKS_MAX = 500;
/** Apps asked for their dates in one workspace, and how far ahead. */
const APPS_ASKED = 4, DAYS_AHEAD = 7;

interface Org { key: string; account: string; org: string; name: string }
/** The accounts that are signed in, with where the person is in each. */
export const signedInTree = computed(() => contexts.value && { ...contexts.value, accounts: contexts.value.accounts.filter((a) => a.status !== "signed_out") });
const orgs = computed<Org[]>(() => (signedInTree.value?.accounts ?? []).flatMap((a) => a.orgs.map((o) => ({ key: `${a.id}|${bare(o.id)}`, account: a.id, org: o.id, name: o.name }))));
const orgKey = (at: { account: string; org: string }): string => `${at.account}|${bare(at.org)}`;

interface Known {
  /** By organisation. */
  asks: ReadonlyMap<string, Said<InboxItem>>;
  /** By organisation, and by personal workspace. */
  tasks: ReadonlyMap<string, Said<WorkTask>>;
  /** By workspace and app. */
  records: ReadonlyMap<string, Said<WorkRecord>>;
}
const NOTHING: Known = { asks: new Map(), tasks: new Map(), records: new Map() };
const known = signal<Known>(NOTHING);
let watching = false;
/** What was read of a place goes when the person leaves it or signs out of it. From the first read on. */
function keepToPlaces(): void {
  if (watching) return;
  watching = true;
  effect(() => {
    const t = signedInTree.value;
    if (!t) return;
    const orgKeys = new Set(orgs.value.map((o) => o.key)), ids = new Set([...t.local, ...t.accounts.flatMap((a) => a.orgs.flatMap((o) => o.workspaces))].map((w) => w.id));
    const was = known.peek(), keep = <T,>(m: ReadonlyMap<string, Said<T>>, here: (key: string) => boolean) => new Map([...m].filter(([key]) => here(key)));
    const next: Known = { asks: keep(was.asks, (k) => orgKeys.has(k)), tasks: keep(was.tasks, (k) => orgKeys.has(k) || ids.has(k)), records: keep(was.records, (k) => ids.has(k.slice(0, k.indexOf("|")))) };
    if (next.asks.size < was.asks.size || next.tasks.size < was.tasks.size || next.records.size < was.records.size) known.value = next;
  });
}

// ------------------------------------------------------------------ what is shown

/** What waits on the person: the organisation in front from the inbox, which is live, and every other one as it was last read, without what they snoozed or muted. */
const asks = computed(() => {
  const front = inboxTeam.value, frontKey = front ? orgKey(front) : "", live = !!front && !(inboxLoading.value && !inboxItems.value.length);
  // Said of an organisation the person is in now. The rows of one they left go a moment later (keepToPlaces).
  const mine = new Set(orgs.value.map((o) => o.key));
  const others = [...known.value.asks].flatMap(([key, s]) => ((key === frontKey && live) || !mine.has(key) ? [] : s.rows));
  const { heard } = keepBack(holdApps(putAway(others, snoozes.value, snoozeNow.value).here, appChoices.value, noteWords).heard, mutes.value, (account) => noteWords.me?.(account));
  const all = [...(live ? inboxHeard.value : []), ...heard];
  return group(signedInTree.value, all, now.value, noteWords).filter((g) => g.id === "yours").flatMap((g) => g.items);
});

/** Every row, and what could not be read, in words. Read only while the section is drawn (acrossDayStore.ts). */
export const acrossWork = computed(() => {
  const { tasks, records } = known.value, all = <T,>(m: ReadonlyMap<string, Said<T>>): T[] => [...m.values()].flatMap((s) => s.rows);
  const list = workRows({ tree: signedInTree.value, active: activeContext.value, asks: asks.value, tasks: all(tasks), records: all(records), now: now.value, today: dayKey(now.value) });
  const lost = [...orgs.value.filter((o) => known.value.asks.get(o.key)?.ok === false || tasks.get(o.key)?.ok === false).map((o) => o.name),
    ...[...tasks].flatMap(([key, s]) => (s.ok || !isPersonalWorkspaceId(key) ? [] : [placeIn(signedInTree.value, activeContext.value, { workspace: key })?.name ?? ""]))].filter(Boolean);
  return { ...list, note: unreadWords(lost) };
});

/** What the list says before "Show more", so the page does not say it twice: the work (`workKey`) and the tasks. */
export const listedWork = (rows: readonly WorkRow[]): { works: ReadonlySet<string>; tasks: ReadonlySet<string> } => {
  const shown = rows.slice(0, WORK_SHOWN);
  return { works: new Set(shown.flatMap((r) => (r.ask ? [r.key.slice("ask/".length)] : []))), tasks: new Set(shown.flatMap((r) => (r.taskId ? [r.taskId] : []))) };
};

// ------------------------------------------------------------------ reading

const portal = async <T,>(account: string, path: string, read: (raw: unknown) => Got<T>): Promise<Got<T>> => {
  try { return read(await inTime(api.portal<unknown>(account, "GET", path))); } catch { return "failed"; }
};

/** Reads it all once. The answer puts it on the page: a newer read may have started meanwhile, and then it is dropped. */
export async function readWork(places: readonly Place[], appsIn: (p: Place) => Promise<readonly ShellApp[] | null>, t: number): Promise<() => void> {
  const today = dayKey(t), to = dayKey(addDays(t, DAYS_AHEAD)), front = inboxTeam.peek(), frontKey = front ? orgKey(front) : "";
  const boards = places.filter((p) => isPersonalWorkspaceId(p.context.workspace));
  const [asked, given, own, made] = await Promise.all([
    Promise.all(orgs.peek().filter((o) => o.key !== frontKey).map(async (o) => [o.key, await portal<InboxItem[]>(o.account, `orgs/${encodeURIComponent(o.org)}/notifications?apps=1&news=1&away=1&keeping=1`, (raw) => {
      const notes = (raw as { notifications?: InboxNote[] } | null)?.notifications;
      return Array.isArray(notes) ? hush(toItems(o.account, o.org, o.name, notes), noteWords.me?.(o.account)) : "failed";
    })] as const)),
    Promise.all(orgs.peek().map(async (o) => [o.key, await portal(o.account, `orgs/${encodeURIComponent(bare(o.org))}/tasks?assignee=me`, (raw) => readOrgTasks(raw, o.account, o.org))] as const)),
    // A personal board has one person, and its tasks seldom name them: all of them are theirs, as Board's own widget counts them.
    Promise.all(boards.map(async (p) => {
      const apps = await appsIn(p);
      return [p.context.workspace, !apps ? "failed" as const : canAsk(apps, TEAMBOARD_APP, TASKS_LIST) ? await askApp(p.context, TASKS_LIST, { limit: TASKS_MAX }, (out) => readBoardTasks(out, p.context)) : "none" as const] as const;
    })),
    Promise.all(places.map(async (p) => {
      const apps = await appsIn(p);
      return apps && Promise.all(madeWithDates(apps).map(async (a) => {
        const read = (out: unknown) => readRecords(out, { id: a.appId, name: a.appName }, p.context, today, !isPersonalWorkspaceId(p.context.workspace));
        const who = a.asksWho === "no" ? undefined : whoIn(p.context), got = await askApp(p.context, a.list, { from: today, to, ...who }, read);
        // An app that knows nothing of who asks may refuse to be told.
        return [recordKey(p.context, a.appId), who && got === "failed" && a.asksWho === "maybe" ? await askApp(p.context, a.list, { from: today, to }, read) : got] as const;
      }));
    })),
  ]);
  return () => {
    const was = known.peek(), mine = new Set(orgs.peek().map((o) => o.key));
    const next = <T,>(last: ReadonlyMap<string, Said<T>>, got: readonly (readonly [string, Got<T[]>])[]) => new Map(got.map(([key, g]) => [key, say(last.get(key), g)] as const));
    const asks = next(was.asks, asked.filter(([key]) => mine.has(key))), kept = frontKey ? was.asks.get(frontKey) : undefined;
    // The organisation in front keeps what was read of it before, for the moment the inbox needs to read it again.
    if (kept) asks.set(frontKey, kept);
    // An app list that could not be read says nothing of its apps: what they said stays.
    const lost = places.filter((_, i) => !made[i]).map((p) => recordKey(p.context, ""));
    const records = new Map([...was.records].filter(([key]) => lost.some((l) => key.startsWith(l))));
    for (const [key, s] of next(was.records, made.flatMap((m) => m ?? []))) records.set(key, s);
    keepToPlaces();
    known.value = { asks, tasks: next(was.tasks, [...given.filter(([key]) => mine.has(key)), ...own]), records };
  };
}
const recordKey = (c: Context, appId: string): string => `${c.workspace}|${c.project ?? ""}|${appId}`;

/** Who asks in a team's workspace, for an app that says of its shared records which are theirs (`me`, docs/design/made-app-links.md). */
function whoIn(context: Context): { shared: true; me: { id: string; name: string } } | undefined {
  const tree = contexts.peek(), self = tree && !isPersonalWorkspaceId(context.workspace) ? scopeFor({ ...tree, active: context }, "team")?.self : undefined;
  return self ? { shared: true, me: { id: self.id, name: (self.name ?? "").slice(0, 80) } } : undefined;
}

/** The apps of a workspace that did not come with Mini and offer the days they know (`dates.items`). A slim row does not say what an action takes: `maybe`. */
function madeWithDates(apps: readonly ShellApp[]): { appId: string; appName: string; list: string; asksWho: "yes" | "no" | "maybe" }[] {
  const made = apps.filter((a) => a.enabled && a.firstParty !== true && !isMiniAppId(a.id));
  const actions = made.flatMap((a) => (a.manifest.actions ?? []).map((x) => ({ ...x, appId: a.id, appName: a.manifest.name })));
  return findDatesProviders(actions).slice(0, APPS_ASKED).map((p) => {
    const takes = (actions.find((x) => x.appId === p.appId && x.id === p.list)?.input as { properties?: Record<string, unknown> } | undefined)?.properties;
    return { ...p, asksWho: !takes ? "maybe" : takes.me && takes.shared ? "yes" : "no" };
  });
}

// ------------------------------------------------------------------ opening

const inFront = (it: InboxItem): boolean => inboxItems.peek().some((i) => i.key === it.key);

/**
 * Marks what was asked read, with what else is unread about the same work (`which`: only these of them). For the organisation in front the
 * inbox does it. Another one's inbox is not on hand: it is marked here, and its Portal is told.
 */
export function readAsk(it: InboxItem, which: (n: InboxNote) => boolean = () => true): void {
  if (inFront(it)) { void markInboxRead(it.key, undefined, which); return; }
  const key = orgKey(it), read = sameWork([...(known.peek().asks.get(key)?.rows ?? [it])], it.key).filter((i) => i.note.readAt === null && which(i.note)), keys = new Set(read.map((i) => i.key));
  const mark = (readAt: number | null) => {
    const { asks } = known.peek(), said = asks.get(key);
    if (said) known.value = { ...known.peek(), asks: new Map(asks).set(key, { ...said, rows: said.rows.map((i): InboxItem => (keys.has(i.key) ? { ...i, note: { ...i.note, readAt } } : i)) }) };
  };
  mark(Date.now());
  void Promise.all(read.map((i) => api.portal(i.account, "POST", `orgs/${encodeURIComponent(i.org)}/notifications/${encodeURIComponent(i.note.id)}/read`, {})))
    // The window may have gone there meanwhile, with an inbox that was read before this.
    .then(() => { const front = inboxTeam.peek(); if (front && orgKey(front) === key) void refreshInbox(); })
    .catch((e: unknown) => { mark(null); failToast(e, { lead: "Could not mark it read. " }); });
}

/** Opens what somebody asks for, where the inbox opens it. What belongs to a whole organisation opens in that organisation's first workspace. */
export function openAsk(it: InboxItem): void {
  if (inFront(it)) { openItem(it); return; }
  const org = contexts.peek()?.accounts.find((a) => a.id === it.account)?.orgs.find((o) => bare(o.id) === bare(it.org)), first = org?.workspaces[0];
  openItem(it, { from: org && first && { account: it.account, org: org.id, workspace: first.id }, seen: (which) => readAsk(it, which) });
}

/** Tests: forget what was read. */
export function resetAcrossWorkForTests(): void { known.value = NOTHING; }
