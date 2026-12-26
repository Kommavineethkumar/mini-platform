import type { AudienceContext } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";
import { REMOTE_APP_ID, type RemoteLiveActivity, type ShellRemoteCommand, type ShellRemoteStatePayload, type ShellSharedItem } from "../../../../apps/remote/src/protocol";
import { digestItem, type SayDigest } from "../../../../apps/remote/src/sayland";
import { handItem, type HandDigest } from "../../../../apps/remote/src/remotehand";
import { runCardItem, type RunCardDigest } from "../../../../apps/remote/src/runcard";
import { todayItem, type Today } from "../../../../apps/remote/src/today";
import { toPhoneItem, type ToPhone } from "../../../../apps/remote/src/tophone";
import { padItem, type PadDigest } from "../../../../apps/remote/src/phonepad";
import { statusItem, type StatusDigest } from "../../../../apps/remote/src/mystatus";
import { checkinItem, type CheckinDigest } from "../../../../apps/remote/src/checkinpad";
import { changesItem, type ChangesDigest } from "../../../../apps/remote/src/changes";
import { updatesItem, type UpdatesDigest } from "../../../../apps/remote/src/pageupdates";
import { shelfItem, type ShelfDigest } from "../../../../apps/remote/src/teamshelf";
import { matesItem, type MatesDigest } from "../../../../apps/remote/src/mates";
import { teamItem, type TeamDigest } from "../../../../apps/remote/src/teamcard";
import { CORE, type ViewItem } from "./layout";
import type { SharedView } from "./sharedItems";
import type { ShownStatus } from "./statusModel";

export interface RemoteSyncInput {
  items: readonly ViewItem[];
  focused: Pick<ViewItem, "appId"> | null;
  focusedItemId: string | null;
  titles: Readonly<Record<string, { title: string; subtitle?: string }>>;
  activities: readonly PresentedActivity[];
  statusItems: readonly ShownStatus[];
  nameOf: (appId: string) => string;
  locked: boolean;
  widgetsWhenLocked: AudienceContext["widgetsWhenLocked"];
  presenting: boolean;
  /** The team's items on show (`sharedOnShow`). A locked screen keeps their titles home. */
  shared?: ShellSharedItem[];
  followHostApps?: boolean;
  /** Say it, land it (labs.sayland): the Rooms digest for the paired phone, carried as one more status item (also while locked). */
  sayland?: SayDigest | null;
  /** Phone as a remote hand (labs.remotehand): the last remote click's outcome for the paired phone, one more status item (also while locked, to say it is paused). */
  remotehand?: HandDigest | null;
  /** The run on the phone (labs.runcard): a card for each live Agent run for the paired phone, one more status item. */
  runcard?: RunCardDigest | null;
  /** Send to my phone: what the person sent to their paired phone, one more status item (also while locked: it was sent to be read elsewhere). */
  tophone?: ToPhone | null;
  /** Today on your phone (labs.phonetoday): the next events and what is due, one more status item. While locked it says only that. */
  today?: Today | null;
  /** The pad an app puts on the paired phone (`mini.phone`), one more status item; none while locked. */
  phonepad?: PadDigest | null;
  /** What teammates handed to the person and ask of them, one more status item; only how many while locked. */
  team?: TeamDigest | null;
  /** What the person says of how things are with them, for the paired phone (state/phoneStatus.ts). */
  mystatus?: StatusDigest | null;
  /** Who is here, and whom the person can write to from the paired phone (state/phoneMates.ts). */
  mates?: MatesDigest | null;
  /** The project the person can check in to from the paired phone (state/phoneCheckin.ts). */
  checkin?: CheckinDigest | null;
  /** What teammates did, for the paired phone (state/phoneChanges.ts). */
  changes?: ChangesDigest | null;
  /** What the team keeps on its shelf, for the paired phone (state/phoneShelf.ts). */
  shelf?: ShelfDigest | null;
  /** What is new on the pages the person has Mini watch, for the paired phone (state/phoneUpdates.ts). While locked it says only that. */
  pageupdates?: UpdatesDigest | null;
}

const realApp = (id: string) => id !== CORE && id !== REMOTE_APP_ID;

export function lastActiveNonRemoteAppId(
  lastActiveAppId: string | null,
  focused: Pick<ViewItem, "appId"> | null,
  openViews: readonly Pick<ViewItem, "appId">[],
): string | null {
  const candidate = focused && realApp(focused.appId) ? focused.appId : lastActiveAppId;
  if (candidate && realApp(candidate) && openViews.some((v) => v.appId === candidate)) return candidate;
  return openViews.find((v) => realApp(v.appId))?.appId ?? null;
}

function remoteActivity(a: PresentedActivity): RemoteLiveActivity {
  return {
    key: a.key, appId: a.appId, appName: a.appName, id: a.id, kind: a.kind,
    title: a.title, subtitle: a.subtitle, progress: a.progress, startedAt: a.startedAt,
    endsAt: a.endsAt, stale: a.stale, priority: a.priority, icon: a.icon, tint: a.tint,
    compact: a.compact && { icon: a.compact.icon, text: a.compact.text, tint: a.compact.tint },
    expanded: a.expanded && { body: a.expanded.body, rows: a.expanded.rows?.map(({ label, value }) => ({ label, value })) },
    actions: a.actions?.map(({ id, label }) => ({ id, label })),
    proactive: !!a.proactive,
    interactive: "interactive" in a && typeof a.interactive === "boolean" ? a.interactive : undefined,
  };
}

/** Activities must already have passed through buildPresented with the current audience. */
export function buildRemoteState(input: RemoteSyncInput, lastActiveAppId: string | null): ShellRemoteStatePayload {
  const openViews = input.items.filter((v) => v.appId !== CORE).map(({ id, appId, viewId, slot }) => ({
    id, appId, viewId, slot,
    // Titles carry free text (a mail subject, a page name), so a locked screen keeps them home like the status items.
    title: input.locked ? undefined : input.titles[id]?.title, subtitle: input.locked ? undefined : input.titles[id]?.subtitle,
    focused: id === input.focusedItemId,
  }));
  return {
    activeAppId: lastActiveNonRemoteAppId(lastActiveAppId, input.focused, openViews),
    focusedItemId: input.focusedItemId,
    openViews,
    activities: input.locked && input.widgetsWhenLocked === "hide" ? [] : input.activities.map(remoteActivity),
    statusItems: [...(input.locked ? [] : input.statusItems.map((s) => ({
      appId: s.appId, appName: input.nameOf(s.appId), icon: s.icon, text: s.text,
      tooltip: s.tooltip, progress: s.progress, tint: s.tint,
      menu: s.menu?.map(({ id, label }) => ({ id, label })),
    }))), ...(input.sayland ? [digestItem(input.sayland)] : []), ...(input.remotehand ? [handItem(input.remotehand)] : []),
      ...(input.runcard ? [runCardItem(input.runcard)] : []), ...(input.phonepad ? [padItem(input.phonepad)] : []), ...(input.team ? [teamItem(input.team)] : []), ...(input.mystatus ? [statusItem(input.mystatus)] : []), ...(input.mates ? [matesItem(input.mates)] : []), ...(input.checkin ? [checkinItem(input.checkin)] : []), ...(input.changes ? [changesItem(input.changes)] : []), ...(input.shelf ? [shelfItem(input.shelf)] : []), ...(input.pageupdates ? [updatesItem(input.pageupdates)] : []),
      ...(input.tophone ? [toPhoneItem(input.tophone)] : []), ...(input.today ? [todayItem(input.today)] : [])],
    presenting: input.presenting,
    ...(input.shared?.length && !input.locked ? { shared: input.shared } : {}),
    ...(typeof input.followHostApps === "boolean" ? { followHostApps: input.followHostApps } : {}),
  };
}

/** Panes told of: more than anyone has side by side. */
const SHARED_MAX = 12;
/**
 * The items on show, the one the person was in last first. An Agent chat or another pane that shows none may have come to the front
 * since: "this" is still the item beside it. `last` is the view that was in front before, `focused` the one that is now.
 */
export function sharedOnShow(views: readonly SharedView[], focused: string | null, last: string | null): { shared: ShellSharedItem[]; last: string | null } {
  const front = [focused, last].find((id) => id !== null && views.some((v) => v.itemId === id)) ?? null;
  const shared = [...views].sort((a, b) => Number(b.itemId === front) - Number(a.itemId === front)).flatMap(({ appId, viewId, key, title, scope: s, itemId }): ShellSharedItem[] => (s.account && s.orgId
    ? [{ app: appId, view: viewId, key, title, ...(itemId === front ? { front: true as const } : {}), account: s.account, org: s.orgId, workspace: s.workspaceId, ...(s.projectId ? { project: s.projectId } : {}) }] : []));
  return { shared: shared.slice(0, SHARED_MAX), last: front };
}

export function remoteStateSignature({ updatedAt: _updatedAt, ...state }: ShellRemoteStatePayload): string {
  return JSON.stringify(state);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const nonempty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
/** The host writes an absent optional field as null (`"slot": null`), so null reads as absent. */
const optionalString = (value: unknown): value is string | undefined | null => value === undefined || value === null || typeof value === "string";

export function parseShellRemoteCommand(ev: unknown): ShellRemoteCommand | null {
  if (!record(ev) || ev.type !== "remote.command") return null;
  switch (ev.op) {
    case "focus_app":
    case "open_view": {
      if (!nonempty(ev.appId) || !optionalString(ev.viewId) || !optionalString(ev.slot)) return null;
      if (ev.targetRelaySession !== undefined && !nonempty(ev.targetRelaySession)) return null;
      const common = {
        appId: ev.appId,
        viewId: ev.viewId ?? undefined,
        slot: ev.slot ?? undefined,
        params: ev.params,
        ...(ev.targetRelaySession !== undefined ? { targetRelaySession: ev.targetRelaySession } : {}),
      };
      if (ev.op === "open_view") return { op: ev.op, ...common };
      if (ev.openIfClosed !== undefined && typeof ev.openIfClosed !== "boolean") return null;
      // Who the host says sent it: a paired phone ("paired"), or the host itself ending a phone's session ("host").
      // Any other word is dropped, so it reads as unsigned.
      const via = ev.via === "paired" ? ("paired" as const) : ev.via === "host" ? ("host" as const) : undefined;
      return { op: ev.op, ...common, openIfClosed: ev.openIfClosed, ...(via ? { via } : {}) };
    }
    case "set_relay_follow": {
      if (!nonempty(ev.relaySession) || typeof ev.enabled !== "boolean") return null;
      if (ev.activeAppId !== undefined && ev.activeAppId !== null && typeof ev.activeAppId !== "string") return null;
      return {
        op: ev.op,
        relaySession: ev.relaySession,
        enabled: ev.enabled,
        ...(ev.activeAppId !== undefined ? { activeAppId: ev.activeAppId } : {}),
      };
    }
    case "activity_action":
      return nonempty(ev.key) && nonempty(ev.action) ? { op: ev.op, key: ev.key, action: ev.action } : null;
    case "activity_open":
    case "activity_dismiss":
      return nonempty(ev.key) ? { op: ev.op, key: ev.key } : null;
    case "status_act":
      return nonempty(ev.appId) && optionalString(ev.menuId) ? { op: ev.op, appId: ev.appId, menuId: ev.menuId ?? undefined } : null;
    case "set_presenting":
      return typeof ev.presenting === "boolean" ? { op: ev.op, presenting: ev.presenting } : null;
    default:
      return null;
  }
}
