import { effect } from "@preact/signals";
import type { Slot } from "@mini/types";
import type { ShellRemoteStatePayload } from "../../../../apps/remote/src/protocol";
import { HostError, req } from "../api/client";
import { appCommand } from "../frame/appCommand";
import { routeEnv } from "../frame/voice/routeEnv";
import { audienceContext as audience, lockedNow, presenting, setPresenting } from "./audience";
import { activityNow, activityState, buildPresented, routeAct, withoutShellActivities } from "./islandActivities";
import { mayShow, withoutHidden } from "./inProgress";
import { TIMER_OWNER } from "./reminderTimersModel";
import { STOPWATCH_OWNER } from "./stopwatchModel";
import { buildRemoteState, parseShellRemoteCommand, remoteStateSignature, sharedOnShow } from "./remoteSyncModel";
import { SAYLAND_VIEW } from "../../../../apps/remote/src/sayland";
import { sayDigest, takeFromPhone, wireSayLand } from "./saylandStore";
import { REMOTEHAND_VIEW } from "../../../../apps/remote/src/remotehand";
import { endHand, handDigest, takeHandFromPhone, wireRemoteHand } from "./remoteHandStore";
import { RUNCARD_VIEW } from "../../../../apps/remote/src/runcard";
import { runCardDigest, takeRunCardFromPhone, wireRunCard } from "./runCardStore";
import { TOPHONE_VIEW } from "../../../../apps/remote/src/tophone";
import { takeToPhone, toPhoneDigest, wireToPhone } from "./toPhoneStore";
import { TODAY_VIEW } from "../../../../apps/remote/src/today";
import { phoneTodayDigest, takeTodayFromPhone, wirePhoneToday } from "./phoneTodayStore";
import { PHONEPAD_VIEW } from "../../../../apps/remote/src/phonepad";
import { TEAM_VIEW } from "../../../../apps/remote/src/teamcard";
import { phoneTeamDigest, takeTeamFromPhone } from "./phoneTeam";
import { MYSTATUS_VIEW } from "../../../../apps/remote/src/mystatus";
import { CHECKIN_VIEW } from "../../../../apps/remote/src/checkinpad";
import { CHANGES_VIEW } from "../../../../apps/remote/src/changes";
import { UPDATES_VIEW } from "../../../../apps/remote/src/pageupdates";
import { SHELF_VIEW } from "../../../../apps/remote/src/teamshelf";
import { MATES_VIEW } from "../../../../apps/remote/src/mates";
import { phoneStatusDigest, takeStatusFromPhone } from "./phoneStatus";
import { phoneCheckinDigest, takeCheckinFromPhone } from "./phoneCheckin";
import { phoneChangesDigest, takeChangesFromPhone } from "./phoneChanges";
import { phoneUpdatesDigest, takeUpdatesFromPhone, wirePhoneUpdates } from "./phoneUpdates";
import { phoneShelfDigest, takeShelfFromPhone } from "./phoneShelf";
import { phoneMatesDigest, takeMatesFromPhone } from "./phoneMates";
import { phonePadDigest, takePadFromPhone } from "./phonePadStore";
import { innerIdOf, isOtherItem } from "./otherWorkspaceModel";
import { viewsOnShow } from "./sharedItems";
import { statusView, wireStatus } from "./status";
import { CORE } from "./layout";
import { appById, eventTaps, focused, focusedId, focusView, islands, isRuntimeWindow, layout, openView, popMode, relayFollowHostApps, relaySessionId, setRelayFollowHostApps, titles } from "./store";

/** How often an idle shell re-sends its copy. Keep below the host's SHELL_MIRROR_STALE_MS (crates/mini-host/src/remote.rs, 90 s). */
const SHELL_STATE_HEARTBEAT_MS = 30_000;
/** A failed send is tried again after this long, doubling up to the cap. */
const RETRY_FIRST_MS = 250;
const RETRY_MAX_MS = 5_000;

let wired = false;

export function wireRemoteSync(): void {
  if (isRuntimeWindow || popMode || wired) return;
  wired = true;
  wireStatus();
  wireSayLand();
  wireRemoteHand();
  wireRunCard();
  wireToPhone();
  if (relaySessionId.peek() === null) { wirePhoneToday(); wirePhoneUpdates(); }
  let lastActiveAppId: string | null = null;
  let lastShared: string | null = null;
  let lastPushed: string | undefined;
  let pending: ShellRemoteStatePayload | undefined;
  let latest: ShellRemoteStatePayload | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pushing = false;
  let retryMs = RETRY_FIRST_MS;
  /** The connection over which this page may only look: the host refuses its state there, now and later. */
  let viewOnly: string | null = null;
  const mayNotSay = (): boolean => viewOnly !== null && viewOnly === relaySessionId.peek();

  // Serialize writes so a slow older PUT cannot overwrite a newer snapshot. A heartbeat push skips the
  // unchanged-signature check so the host's copy stays fresh while this shell is open but idle.
  async function push(heartbeat = false) {
    timer = undefined;
    if (mayNotSay()) pending = undefined;
    if (pushing || !pending) return;
    const payload = pending;
    pending = undefined;
    const signature = remoteStateSignature(payload);
    if (!heartbeat && signature === lastPushed) return;
    pushing = true;
    const over = relaySessionId.peek();
    try {
      await req("PUT", "/api/v1/remote/shell-state", { ...payload, updatedAt: Date.now() });
      lastPushed = signature;
      retryMs = RETRY_FIRST_MS;
    } catch (e) {
      if (e instanceof HostError && e.status === 403 && over !== null) { viewOnly = over; pending = undefined; }
      // Older hosts have no such route and never will; anything else (busy host, 429, 5xx, a token swap) is worth another try.
      else if (!(e instanceof HostError && (e.status === 404 || e.status === 405))) {
        pending ??= payload;
        // A failed heartbeat carries an unchanged signature, so its retry must skip the unchanged check too.
        if (timer === undefined) timer = setTimeout(() => { void push(heartbeat); }, retryMs);
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      }
    }
    finally {
      pushing = false;
      if (pending && timer === undefined) timer = setTimeout(() => { void push(); }, 60);
    }
  }

  setInterval(() => {
    if (!latest || pending) return;
    pending = latest;
    void push(true);
  }, SHELL_STATE_HEARTBEAT_MS);

  // A closing shell withdraws its copy so the phone stops listing views that are gone.
  // keepalive lets the request outlive the page.
  globalThis.addEventListener?.("pagehide", () => {
    if (mayNotSay()) return;
    void req("DELETE", "/api/v1/remote/shell-state", undefined, { keepalive: true }).catch(() => {});
  });

  effect(() => {
    const names = appById.value;
    const nameOf = (id: string) => names.get(id)?.manifest.name ?? id;
    const myRelay = relaySessionId.value;
    const front = focused.value;
    const onShow = sharedOnShow(viewsOnShow.value, front && (isOtherItem(front) ? innerIdOf(front.id) : front.id), lastShared);
    lastShared = onShow.last;
    const payload = buildRemoteState({
      items: layout.value.items, focused: focused.value, focusedItemId: focusedId.value,
      titles: titles.value,
      // A timer is for whoever left the computer, so a paired phone counts it down too. A phone paired with chosen apps only is not
      // sent it: the host drops what no chosen app owns.
      activities: buildPresented(withoutShellActivities(withoutHidden(activityState.value, mayShow), [TIMER_OWNER, STOPWATCH_OWNER]), Object.values(islands.value).filter((e) => e.kind === "needs" || mayShow(e.appId)), (id) => (id === TIMER_OWNER ? "Timer" : id === STOPWATCH_OWNER ? "Stopwatch" : nameOf(id)), activityNow.value, audience.value),
      statusItems: [...statusView.value.shown, ...statusView.value.more],
      nameOf, locked: lockedNow.value, widgetsWhenLocked: audience.value.widgetsWhenLocked,
      presenting: presenting.value, shared: onShow.shared,
      ...(myRelay ? { followHostApps: relayFollowHostApps.value } : { sayland: sayDigest.value, remotehand: handDigest.value, runcard: runCardDigest.value, phonepad: phonePadDigest.value, team: phoneTeamDigest.value, mystatus: phoneStatusDigest.value, mates: phoneMatesDigest.value, checkin: phoneCheckinDigest.value, changes: phoneChangesDigest.value, shelf: phoneShelfDigest.value, pageupdates: phoneUpdatesDigest.value, tophone: toPhoneDigest.value, today: phoneTodayDigest.value }),
    }, lastActiveAppId);
    lastActiveAppId = payload.activeAppId;
    pending = payload;
    latest = payload;
    clearTimeout(timer);
    timer = setTimeout(() => { void push(); }, 60);
  });

  eventTaps.add((ev) => {
    const cmd = parseShellRemoteCommand(ev);
    if (!cmd) return;
    const myRelay = relaySessionId.value;
    const shouldHandleViewCmd = (targetRelay?: string) => {
      if (myRelay === null) return !targetRelay;
      return targetRelay ? targetRelay === myRelay : relayFollowHostApps.value;
    };
    switch (cmd.op) {
      case "focus_app": {
        // Say it, land it (labs.sayland): a capture from the paired phone, for the desktop shell only. It opens nothing.
        if (cmd.appId === CORE && cmd.viewId === SAYLAND_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession) takeFromPhone(cmd.params);
          break;
        }
        // Phone as a remote hand (labs.remotehand): a move or click from the paired phone, for the desktop shell only. It opens nothing.
        if (cmd.appId === CORE && cmd.viewId === REMOTEHAND_VIEW) {
          // Only what the host took from a paired phone moves the cursor (never the Remote pane on this Mac, nor a relay
          // session); the host's own word that the pairing ended takes it away.
          if (myRelay !== null || cmd.targetRelaySession) break;
          if (cmd.via === "paired") takeHandFromPhone(cmd.params);
          else if (cmd.via === "host") endHand();
          break;
        }
        // The run on the phone (labs.runcard): a Stop or Steer from the paired phone's run card, for the desktop shell only. It opens
        // nothing, and only what the host took from a paired phone counts (never the Remote pane on this Mac, nor a relay session).
        if (cmd.appId === CORE && cmd.viewId === RUNCARD_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") void takeRunCardFromPhone(cmd.params);
          break;
        }
        // Today on your phone (labs.phonetoday): a look, a tick or an open from the paired phone, by an id it was given here.
        if (cmd.appId === CORE && cmd.viewId === TODAY_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") takeTodayFromPhone(cmd.params);
          break;
        }
        // Send to my phone: an item to hold or take back from Remote's own view, or a paired phone's word that it saw one or is done
        // with it, for the desktop shell only. It opens nothing. The host's word says which of the two it is.
        if (cmd.appId === CORE && cmd.viewId === TOPHONE_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via !== "host") takeToPhone(cmd.params, cmd.via === "paired");
          break;
        }
        // A pad an app put on the phone (`mini.phone`): the button that was pressed, on the same terms.
        if (cmd.appId === CORE && cmd.viewId === PHONEPAD_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") takePadFromPhone(cmd.params);
          break;
        }
        // An answer to what a teammate handed over or asks ("From your team" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === TEAM_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") void takeTeamFromPhone(cmd.params);
          break;
        }
        // What the person says to their team of how things are with them ("Your status" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === MYSTATUS_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") void takeStatusFromPhone(cmd.params);
          break;
        }
        // A check-in for the project in front ("Check-in" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === CHECKIN_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") void takeCheckinFromPhone(cmd.params);
          break;
        }
        // A thing teammates changed, opened here ("What your team did" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === CHANGES_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") takeChangesFromPhone(cmd.params);
          break;
        }
        // A thing on the team's shelf, opened here ("Team shelf" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === SHELF_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") takeShelfFromPhone(cmd.params);
          break;
        }
        // A look at the list of page updates, one that was seen there or is to open here ("Page updates" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === UPDATES_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") takeUpdatesFromPhone(cmd.params);
          break;
        }
        // A message to a teammate ("Your team" on the phone), on the same terms.
        if (cmd.appId === CORE && cmd.viewId === MATES_VIEW) {
          if (myRelay === null && !cmd.targetRelaySession && cmd.via === "paired") void takeMatesFromPhone(cmd.params);
          break;
        }
        if (!shouldHandleViewCmd(cmd.targetRelaySession)) break;
        const existing = layout.value.items.find((item) => item.appId === cmd.appId && (!cmd.viewId || item.viewId === cmd.viewId));
        if (existing && !cmd.slot && cmd.params === undefined) focusView(existing.id);
        else if (cmd.openIfClosed !== false) openView({ appId: cmd.appId, viewId: cmd.viewId, slot: cmd.slot as Slot | undefined, params: cmd.params });
        break;
      }
      case "open_view":
        if (!shouldHandleViewCmd(cmd.targetRelaySession)) break;
        openView({ appId: cmd.appId, viewId: cmd.viewId, slot: cmd.slot as Slot | undefined, params: cmd.params });
        break;
      case "set_relay_follow": {
        if (myRelay !== cmd.relaySession) break;
        setRelayFollowHostApps(myRelay, cmd.enabled);
        if (cmd.enabled && cmd.activeAppId) {
          const existing = layout.value.items.find((item) => item.appId === cmd.activeAppId);
          if (existing) focusView(existing.id);
          else openView({ appId: cmd.activeAppId });
        }
        break;
      }
      case "activity_action":
      case "activity_open":
      case "activity_dismiss":
        routeAct(routeEnv, cmd.op === "activity_action" ? "action" : cmd.op === "activity_open" ? "open" : "dismiss",
          cmd.key, cmd.op === "activity_action" ? cmd.action : undefined,
          activityState.value, Object.values(islands.value), audience.value);
        break;
      case "status_act":
        void appCommand(cmd.appId, cmd.menuId ? "status.menu" : "status.click", cmd.menuId ? { id: cmd.menuId } : {});
        break;
      case "set_presenting":
        setPresenting(cmd.presenting);
        break;
      default: {
        const exhaustive: never = cmd;
        return exhaustive;
      }
    }
  });
}
