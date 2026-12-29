// Shared items (CONTRACT § 5, "Shared items"): which item each view shows that teammates can open too, by the app's own word
// (`shared.show`), and in which team scope. Who has an item open, its discussion and handing it over are all built on this one map.
//
// A title or key here goes no further than the workspace or project the view works in. Coming back from a teammate, only a key
// reaches the app, as `{ sharedItem: key }`: never other view params, which no app wrote for a stranger (state/openLink.ts).
import { computed, signal, untracked } from "@preact/signals";
import type { CollabScope, Context } from "@mini/types";
import { NO_SHARED_INFO, SHARED_PARAM, parseSharedKey, type SharedAsk, type SharedInfo, type SharedTo, type ShownItem } from "@mini/types/sharedItem";
import type { Moment } from "@mini/types/teamRules";
import { appCollabMode, frameCollabScopes } from "./collabScope";
import { CORE } from "./layout";
import { innerIdOf, isOtherItem } from "./otherWorkspaceModel";
import { STARTER_APPS } from "./starterApps";
import { appById, contexts, layout, openView } from "./store";

interface Said extends ShownItem { appId: string; viewId: string; bound: Context | undefined }

/** What a view shows, and the team scope it works in. */
export interface SharedView extends ShownItem { itemId: string; appId: string; viewId: string; scope: CollabScope }

const said = signal<ReadonlyMap<string, Said>>(new Map());

/** View `itemId` said which item it shows; null for none. */
export function sharedSaid(itemId: string, item: Said | null): void {
  const cur = said.peek().get(itemId);
  if (!item) { sharedForgot(itemId); return; }
  if (cur && cur.key === item.key && cur.title === item.title && cur.discussion === item.discussion && cur.ownPresence === item.ownPresence && cur.bound === item.bound && cur.viewId === item.viewId) return;
  said.value = new Map(said.peek()).set(itemId, item);
}

/** The view's document is gone or starts over: what it said no longer holds. */
export function sharedForgot(itemId: string): void {
  if (!said.peek().has(itemId)) return;
  const next = new Map(said.peek());
  next.delete(itemId);
  said.value = next;
}

/** The views that show a shared item, by view item id. Views in a personal workspace or a personal copy are left out: nobody else is there. */
export const sharedViews = computed<ReadonlyMap<string, SharedView>>(() => {
  const out = new Map<string, SharedView>();
  if (!said.value.size) return out;
  const tree = contexts.value;
  for (const [itemId, s] of said.value) { const view = inTeam(itemId, s, tree); if (view) out.set(itemId, view); }
  return out;
});
/** What a view named, in the team scope it works in; null when that is nobody else's. */
function inTeam(itemId: string, s: Said, tree: typeof contexts.value): SharedView | null {
  const scope = frameCollabScopes(s.appId, tree, s.bound, appCollabMode.value[s.appId])?.scope;
  return scope && scope.kind !== "personal" ? { itemId, appId: s.appId, viewId: s.viewId, key: s.key, title: s.title, scope, ...(s.discussion === undefined ? {} : { discussion: s.discussion }), ...(s.ownPresence === undefined ? {} : { ownPresence: s.ownPresence }) } : null;
}

/**
 * The views of `sharedViews` that are in this window's panes. The others are kept running out of sight, a whole workspace's after a
 * switch, and nothing on screen may count on them.
 */
export const viewsOnShow = computed<readonly SharedView[]>(() => {
  const here = new Set(layout.value.items.map((i) => (isOtherItem(i) ? innerIdOf(i.id) : i.id)));
  return [...sharedViews.value.values()].filter((v) => here.has(v.itemId));
});
/** Is an item of this workspace or project in a pane? */
export const onShowIn = (scopeKey: string): boolean => viewsOnShow.peek().some((v) => v.scope.key === scopeKey);

/** One name for an item across this window: its scope, its app and its key. */
export const sharedRef = (scopeKey: string, appId: string, key: string): string => JSON.stringify([scopeKey, appId, key]);

/** What the team has on each item, by `sharedRef`. Filled by the discussions; an item without an entry has nothing on offer. */
export const sharedInfos = signal<ReadonlyMap<string, SharedInfo>>(new Map());

export const sharedInfoOf = (v: Pick<SharedView, "scope" | "appId" | "key">): SharedInfo =>
  sharedInfos.value.get(sharedRef(v.scope.key, v.appId, v.key)) ?? NO_SHARED_INFO;

/** An app's `shared.ask`: who draws the discussion and the hand-over listens here. */
export const sharedAsked = signal<{ view: SharedView; act: SharedAsk; to?: SharedTo; note?: string } | null>(null);
export function askShared(itemId: string, act: SharedAsk, to?: SharedTo, note?: string): void {
  const view = sharedViews.peek().get(itemId), info = view && sharedInfoOf(view);
  // What `asks` names is open to somebody who may only look too, where talking and handing over are not.
  if (view && (info?.available || info?.asks?.includes(act))) sharedAsked.value = { view, act, ...(to ? { to } : {}), ...(note ? { note } : {}) };
}

/** An item somebody did something to. */
export type DoneItem = Pick<SharedView, "scope" | "appId" | "key" | "title"> & { viewId?: string; discussion?: ShownItem["discussion"] };
/** Told of each change this person makes to an item (state/teamActivity.ts), in the words that go on from their name. */
export const didTaps = new Set<(item: DoneItem, words?: string) => void>();
export function itemDid(item: DoneItem, words?: string): void { for (const tap of didTaps) tap(item, words); }
/** Told when this person does one of the things a team's rules start with (teamRulesOpen.ts). Null: of what they said of its look, nothing is left. */
export const momentTaps = new Set<(item: DoneItem, moment: Moment | null) => void>();
export function itemMoment(item: DoneItem, moment: Moment | null): void { for (const tap of momentTaps) tap(item, moment); }
/** Told when this person hands an item to somebody, by any of the ways there are, or takes it back (null). For the app it is an item of (AppFrame). */
export const handTaps = new Set<(item: Pick<SharedView, "scope" | "appId" | "key">, to: string | null) => void>();
export function itemHanded(item: Pick<SharedView, "scope" | "appId" | "key">, to: string | null): void { for (const tap of handTaps) tap(item, to); }
/** An app's `shared.did`: about the item its view shows, or `named` (one of a list it shows), if it is one of a team's. */
export function sharedDid(itemId: string, words?: string, named?: Said): void {
  const view = named ? untracked(() => inTeam(itemId, named, contexts.value)) : sharedViews.peek().get(itemId);
  if (view) itemDid(view, words);
}

/** An item its owner has taken back: it is not the team's any more. `under`: all of the app's whose keys start with `key`. */
export type GoneItem = Pick<SharedView, "scope" | "appId" | "key"> & { viewId?: string; under?: true };
/** Told of each item this person took back (state/takenBack.ts). */
export const goneTaps = new Set<(item: GoneItem) => void>();
/** Those that are still being taken out of what the team sees, by `sharedRef(scope, "", id)`: what is said of one meanwhile waits. */
export const owing = new Set<string>();
/**
 * An app's `shared.gone`: the item named is no longer shared, in the team the view works in. `under`: nor is any whose key starts so,
 * in the whole workspace. An app that shares with a workspace is opened in its projects too, and an item is told of where it was open.
 */
export function sharedGone(named: Pick<Said, "appId" | "viewId" | "key" | "bound">, under?: true): void {
  const tree = contexts.peek(), { bound } = named;
  const projects = tree?.accounts.find((a) => a.id === bound?.account)?.orgs.find((o) => o.id === bound?.org)?.workspaces.find((w) => w.id === bound?.workspace)?.projects ?? [];
  const places = under && bound ? [undefined, ...projects.map((p) => p.id)].map((project) => ({ ...bound, project })) : [bound];
  for (const place of places) {
    const view = untracked(() => inTeam("", { ...named, title: "", bound: place }, tree));
    if (view) for (const tap of goneTaps) tap({ scope: view.scope, appId: view.appId, key: view.key, viewId: view.viewId, ...(under ? { under } : {}) });
  }
}

/**
 * Open the item a teammate has open, discussed or handed over. All three come from somebody else: the app must be one of this
 * workspace's, the view one it lists (else its first), and the key is the only thing the app is given. `context`: where the item
 * is, one of the person's own places (a link to it names one); the window goes there first, and the answer is then null.
 */
export function openShared(appId: string, key: string, viewId?: string, context?: Context): string | null {
  const app = appById.peek().get(appId);
  const clean = parseSharedKey(key);
  if (appId === CORE || !app || !clean) return null;
  const view = app.manifest.views.find((v) => v.id === viewId && v.unlisted !== true)?.id;
  return openView({ appId, ...(view ? { viewId: view } : {}), params: { [SHARED_PARAM]: clean }, ...(context ? { context } : {}) });
}
/** Bring up a task on its board. The Board app's key for one is `task:<id>` (apps/teamboard/src/Board.tsx, `taskOfKey`), not the id alone. */
export const openTaskItem = (id: string, context?: Context): string | null => openShared(STARTER_APPS.task.id, `task:${id}`, undefined, context);
