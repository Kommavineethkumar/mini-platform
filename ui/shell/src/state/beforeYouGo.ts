// "Before you go", the part its step needs (docs/design/collaboration-framework.md): what waits on the person in the place in front, who
// could take it on, and handing it over. Loaded with the step (frame/BeforeYouGo.tsx). The rules are in beforeYouGoLogic.ts, and an
// item changes hands as "Hand to a teammate" in its discussion does it.
//
// No discussion is opened to find what waits: the index, the notifications and the room of questions say it.
import { untracked } from "@preact/signals";
import { isAppNotification, type CollabScope } from "@mini/types";
import { keepHanded } from "./awayHanded";
import type { Gone } from "./awayHandedLogic";
import { waitsHere, waitsOnYou, type Named, type Waits } from "./beforeYouGoLogic";
import { readCoreRoom } from "./coreRooms";
import { mayTake } from "./firstDay";
import { peopleOf } from "./firstDayStore";
import { inboxItems } from "./inbox";
import { activeTeamScope, changeEntry, discussedIn, entryOf, indexOf, loadIndex, readSeq } from "./itemDiscussions";
import type { Actor, DiscussedItem } from "./itemDiscussionsLogic";
import { parsePickSlot } from "./itemQuestionLogic";
import { handQuietly } from "./itemThread";
import { peopleOpen } from "./peopleHere";
import { toast } from "./store";
import { placeName } from "./teamShelf";
import { beforeGo, statusForm } from "./teamStatus";

export interface Going { waits: Waits[]; /** Teammates here who may change things. */ people: Actor[] }

/** Throws when the place cannot be read. Without the questions, the rest is still told. */
export async function readGoing(scope: CollabScope): Promise<Going> {
  const me = scope.self?.id ?? "";
  const [members, picks] = await Promise.all([peopleOf(scope, me), readCoreRoom(scope, "picks").catch(() => null), loadIndex(scope)]);
  const index = untracked(() => indexOf(scope));
  if (index?.status !== "ready") throw new Error("The discussions cannot be read.");
  const names = new Map(members.map((m) => [m.userId, m.name.trim()]));
  const notes = untracked(() => inboxItems.value.flatMap((it): Named[] => { const n = it.note, at = isAppNotification(n) ? undefined : discussedIn(it); return at?.scope.key === scope.key && !isAppNotification(n) ? [{ entry: at.entry.id, note: n }] : []; }));
  return {
    waits: waitsOnYou({ me, entries: index.entries.values(), notes, slots: (picks?.entries ?? []).map(parsePickSlot), seen: (e) => untracked(() => readSeq(scope, e.conversation)) > 0, nameOf: (id) => names.get(id) || undefined, now: Date.now() }),
    people: members.filter((m) => m.userId !== me && mayTake(m) && m.name.trim()).map((m) => ({ id: m.userId, name: m.name.trim() })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** After "Going away", which is a dialog of its own: when something waits, one line says so and "Before you go" opens the step. */
export async function offerGoing(): Promise<void> {
  const at = activeTeamScope.peek();
  if (!at?.self || !at.capabilities.canWrite) return;
  // Nothing is said when it cannot be read: that they are away is told already.
  const g = await readGoing(at).catch(() => null);
  if (!g?.waits.length || !g.people.length || activeTeamScope.peek()?.key !== at.key) return;
  toast(waitsHere(g.waits.length, placeName(at)), { icon: "users", action: "Before you go", ttl: 10_000, onAction: () => {
    // The person may have gone to another workspace while the line was up: the list beside it is that one's.
    if (activeTeamScope.peek()?.key !== at.key) return;
    statusForm.value = false; beforeGo.value = { scope: at, up: false }; peopleOpen.value = true; } });
}

export type Result = { gone: Gone } | { why: string };
/** Hand one item over. The same `clientId` is the same message, so trying again tells nobody twice. */
export async function handOne(scope: CollabScope, w: Waits, to: Actor, note: string, clientId: string): Promise<Result> {
  const e = w.entry, item: DiscussedItem = { appId: e.app, ...(e.view ? { viewId: e.view } : {}), key: e.key, title: e.title, scope };
  const now = untracked(() => entryOf(item));
  // Somebody else has it by now, or it is settled: it waits on nobody here.
  if (now?.resolved) return { why: "It is resolved by now." };
  if (now?.with && now.with.to.id !== scope.self?.id && now.with.to.id !== to.id) return { why: `${now.with.to.name} has it now.` };
  const was = now?.with?.to.id === scope.self?.id ? now?.with : undefined;
  const said = await handQuietly(item, to, note, clientId);
  if (!said.ok) return { why: said.message };
  const after = untracked(() => entryOf(item))?.with;
  // Told, and not shown as theirs; or not told, because they cannot open it.
  if (after?.to.id !== to.id) {
    // It stays with this person, from whoever gave it to them.
    if (!after && was && now) await changeEntry(item, now.conversation, { kind: "hand", seq: 0, at: was.at, by: was.by, to: was.to, ...(was.via ? { via: was.via } : {}) }, (n) => (n?.with || n?.resolved ? "Somebody was quicker." : null)).catch(() => {});
    return { why: said.warning ?? `Mini could not show it as with ${to.name}.` };
  }
  const gone: Gone = { app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, to, at: after.at, ...(was ? { was } : {}) };
  keepHanded(scope, gone);
  return { gone };
}
