// "What your team did" on the paired phone (docs/design/collaboration-framework.md, "What changed"), the shell's part: the list the
// sheet has (state/teamActivity.ts), without what the person did themselves, and a press that opens one of its things here or says that
// the list was looked at. Published in this shell's Remote state (state/remoteSync.ts). The phone's part is apps/remote/src/changes.ts
// and ui/Changes.tsx.
//
// A press counts only for the place the phone was shown and for a thing it listed. While Mini is locked the phone gets nothing, and no
// press counts.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { CHANGES_MAX, WHO_MAX, parseChangesWire, type Change, type ChangesDigest, type ChangesLast, type ChangesWire } from "../../../../apps/remote/src/changes";
import { lockedNow } from "./audience";
import { activeTeamScope, openItemOf } from "./itemDiscussions";
import { appById } from "./store";
import { activityOf, changesIn, lookedAt, seenIn } from "./teamActivity";
import type { ChangedItem } from "./teamActivityLogic";
import { blockedWords, reachable } from "./teamShelf";

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];

// Ids on the wire are made up here: no key or account is in them, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const ids = new Map<string, string>();
function idFor(what: string): string {
  const id = ids.get(what) ?? `${born}-${ids.size + 1}`;
  ids.set(what, id);
  return id;
}

/** What came of the last press, for the place it was pressed in. */
const pressed = signal<{ key: string; last: ChangesLast } | null>(null);

type Listed = Change & { of: ChangedItem };
/** What teammates did, as the sheet orders it. What only the person did is no news to them. */
const listed = computed<Listed[]>(() => {
  const scope = activeTeamScope.value;
  if (!scope?.self || !activityOf(scope)) return [];
  return changesIn(scope, seenIn(scope)).flatMap((of): Listed[] => {
    const others = of.who.filter((w) => !w.me), more = others.length - WHO_MAX;
    if (!others.length) return [];
    const app = appById.value.get(of.app), off = blockedWords(app);
    return [{
      id: idFor(`${scope.key}|${of.id}`), of, title: of.title, app: app?.manifest.name ?? "", at: of.theirsAt ?? of.at,
      who: others.slice(0, WHO_MAX).map(({ name, did }) => ({ name, did })),
      ...(more > 0 ? { more } : {}), ...(of.fresh ? { fresh: true as const } : {}), ...(off ? { off } : {}),
    }];
  });
});

/** What the paired phone gets, or null while there is nothing to tell. */
export const phoneChangesDigest = computed<ChangesDigest | null>(() => {
  const scope = activeTeamScope.value, all = listed.value, room = scope && activityOf(scope);
  if (!scope || !room || !all.length || lockedNow.value) return null;
  return {
    v: 1, place: idFor(scope.key), where: scope.label[scope.kind === "project" ? "project" : "workspace"] ?? "",
    items: all.slice(0, CHANGES_MAX).map(({ of: _, ...i }) => i), more: Math.max(0, all.length - CHANGES_MAX),
    // Closing the list marks what is before `head` as looked at. News that did not fit in it was not: then the mark stays.
    head: all.slice(CHANGES_MAX).some((i) => i.of.fresh) ? Math.min(seenIn(scope), room.head) : room.head,
    ...(room.status === "failed" || !reachable(scope) ? { old: true as const } : {}),
    last: pressed.value?.key === scope.key ? pressed.value.last : null,
  };
});

function act(scope: CollabScope, w: ChangesWire): Omit<ChangesLast, "cmd"> | null {
  if (w.press === "seen") {
    // Forwards only, and never past what is in the room.
    if (w.place === idFor(scope.key)) lookedAt(scope, Math.min(w.head, activityOf(scope)?.head ?? 0), false);
    return null;
  }
  if (w.place !== idFor(scope.key)) return { ok: false, say: "Another workspace is open on your computer now. Look at its list, and try again." };
  const one = listed.peek().find((i) => i.id === w.id);
  if (!one) return { ok: false, say: "It is no longer in this list." };
  if (!one.off && openItemOf({ appId: one.of.app, key: one.of.key, viewId: one.of.view })) return { ok: true, say: `${one.title} is open on your computer.` };
  return { ok: false, say: `${one.title} did not open. ${one.off ?? "Its app did not open it."}` };
}

/** A press from the paired phone (`focus_app core/changes`, which the host marked as from one). */
export function takeChangesFromPhone(params: unknown): void {
  const w = parseChangesWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const scope = activeTeamScope.peek();
  if (!scope?.self || lockedNow.peek()) return;
  const said = act(scope, w);
  if (said) pressed.value = { key: scope.key, last: { cmd: w.cmd, ...said } };
}

/** Test hook. */
export function __resetPhoneChangesForTests(): void { pressed.value = null; seen.length = 0; ids.clear(); }
