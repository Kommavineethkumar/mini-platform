// The signals and the storage behind "With your team" (frame/HomeTeam.tsx); the rules are in homeTeam.ts. Everything read here is
// kept live for another place already: the faces in the top bar, the discussions, the inbox and the team layout.
import { effect, signal, untracked } from "@preact/signals";
import { ago } from "@mini/kit";
import { hereRef, markSeen, parseLooks, putLook, teamRows, type Look, type TeamNote, type TeamRow, type Thing } from "./homeTeam";
import { inboxHeard, inboxMutes, inboxSnoozed, inboxTeam } from "./inbox";
import { TEAMBOARD_APP, bare, group, isDiscussion, targetOf, type InboxItem } from "./inboxLogic";
import { activeTeamScope, indexOf, noteWords, readSeq } from "./itemDiscussions";
import { unreadIn } from "./itemDiscussionsLogic";
import { yours } from "./itemYours";
import { CORE } from "./layout";
import { peopleHere } from "./peopleHere";
import { ownLayoutRev, team } from "./sharedLayouts";
import { appName } from "./sidebar";
import { contexts } from "./store";

// ------------------------------------------------------------------ the marks

const LOOKS_KEY = "mini.home.team.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
/** What this window knows when nothing can be stored. */
let held: Record<string, Look> = {};
function looks(): Record<string, Look> {
  try { const raw = ls?.getItem(LOOKS_KEY); if (raw) return parseLooks(JSON.parse(raw)); } catch { /* what is held */ }
  return held;
}

/** The team place in front, for this person; null in a personal workspace, where nobody else is. */
export function teamPlace(): string | null {
  const s = activeTeamScope.value;
  return s?.self ? JSON.stringify([s.self.id, s.key]) : null;
}
export const readLook = (place: string): Look | null => looks()[place] ?? null;

const layoutHere = () => (team.value ? { name: team.value.bundle.name, rev: team.value.rev } : null);

/** These rows were seen. Another window may have moved the mark since, so this starts from what is stored. */
export function saveSeen(place: string, rows: readonly Pick<TeamRow, "key" | "stamp" | "at">[], now = Date.now()): void {
  const all = looks(), was = all[place] ?? null;
  const rev = place === untracked(teamPlace) ? untracked(layoutHere)?.rev : undefined;
  if (!rows.length && (!rev || was?.seen.layout)) return;
  held = putLook(all, place, markSeen(was, rows, now, rev));
  try { ls?.setItem(LOOKS_KEY, JSON.stringify(held)); } catch { /* kept for this session */ }
}

/** People whose row was pressed, until they are somewhere else. */
const gone = signal<ReadonlySet<string>>(new Set());
let stopGone: (() => void) | undefined;
export function pressedHere(row: TeamRow & { kind: "here" | "talk" }): void {
  const who = row.kind === "here" ? row.people : row.there;
  if (!who.length) return;
  gone.value = new Set([...gone.peek(), ...who.map(hereRef)]);
  stopGone ??= effect(() => {
    const now = new Set(peopleHere.value.map(hereRef)), was = gone.peek();
    const kept = [...was].filter((r) => now.has(r));
    if (kept.length !== was.size) gone.value = new Set(kept);
  });
}

// ------------------------------------------------------------------ the rows

/**
 * The inbox's unread rows of this workspace or project. A mention in the discussion of an item of this very place is that
 * discussion's row (a workspace's Home has none for its projects' items), except for someone who may only look: they read a
 * discussion once they are mentioned in it, so the mention is what they can open.
 */
function notesHere(now: number): TeamNote[] {
  const scope = activeTeamScope.value, at = inboxTeam.value;
  if (!scope || !at) return [];
  const mine = (it: InboxItem): boolean => {
    const n = it.note;
    if (it.account !== scope.account || n.readAt !== null || !n.workspaceId || bare(n.workspaceId) !== bare(scope.workspaceId) || (scope.capabilities.canWrite && isDiscussion(n) && bare(n.projectId ?? "") === bare(scope.projectId ?? ""))) return false;
    if (scope.kind === "project" && bare(n.projectId) !== bare(scope.projectId)) return false;
    // What the person's own bot did is not a teammate's doing; the Agent and "Right now" say it.
    return !(n.kind === "task_work" && scope.self && n.assignee.startsWith(`bot:${scope.self.id}/`));
  };
  return group(contexts.value, inboxHeard.value.filter(mine), now, noteWords).flatMap((g) => g.items).map((v): TeamNote => {
    const n = v.item.note, app = "packageId" in n || n.kind === "announcement" || n.kind === "time_away" || n.kind === "project_share";
    return {
      id: v.id, stamp: n.id, at: n.createdAt, who: v.who, what: v.what, title: v.title, inline: !app, appId: targetOf(v.item).appId,
      ...(n.kind === "task_assigned" ? { given: true as const } : {}), ...("taskId" in n ? { thing: { appId: TEAMBOARD_APP, key: n.taskId, title: v.title } } : {}),
    };
  });
}

/** What teammates did in the place in front, without the inbox's work (`workKey`) in `asked`. Reads signals, so a component that calls it follows them. */
export function teamNews(look: Look | null, covered: (t: Thing) => boolean, now: number, asked?: ReadonlySet<string>): TeamRow[] {
  const scope = activeTeamScope.value;
  if (!scope?.self) return [];
  const me = scope.self.id, layout = layoutHere();
  // A discussion snoozed or muted in the inbox stays off this list too, until something in it is given to this person.
  const muted = new Set(inboxMutes.value.filter((m) => m.kind === "conversation").map((m) => bare(m.id)));
  for (const { snooze: s } of inboxSnoozed.value) if (s.item.note.kind === "message") muted.add(bare(s.item.note.conversationId));
  for (const { note: n } of muted.size ? inboxHeard.value : []) if (n.readAt === null && n.kind === "message") muted.delete(bare(n.conversationId));
  return teamRows({
    me, look, covered, now, people: peopleHere.value, gone: gone.value,
    entries: scope.capabilities.canWrite ? [...(indexOf(scope)?.entries.values() ?? [])].filter((e) => e.app !== CORE && !muted.has(bare(e.conversation))) : [],
    unread: (e) => unreadIn(e, readSeq(scope, e.conversation), me),
    yours: (e) => yours(scope, e.id, e),
    notes: notesHere(now).filter((n) => !asked?.has(n.id)),
    layout: layout && layout.rev !== ownLayoutRev.value ? layout : null,
    ago: (at) => ago(at, now), appName: (id) => (id === CORE ? "Library" : appName(id)),
  });
}

/** Tests: forget what was seen and pressed. */
export function resetHomeTeamForTests(): void {
  stopGone?.(); stopGone = undefined;
  gone.value = new Set(); held = {};
  try { ls?.removeItem(LOOKS_KEY); } catch { /* none */ }
}
