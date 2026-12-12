// Go to on the Island app's own entry (Tide, command.html#tide: "an item opens in the pane that owns it"; LABS-BUILT round
// seventy-two, "Not built: Go to on the Island app's own entry"). Rounds seventy and seventy-two gave a request's toast, the
// shell's island card and the Missed notices tray a Go to button for the pane a request was asked from. When the Island app
// presents the island the shell's card is not drawn, and the app's Needs you entry had no way to that pane: to see what the
// Agent was doing in the Browser before saying yes, the person had to find the pane themselves.
//
// With Tide on, the Needs you entry the app gets now carries one more action, Go to Browser (or the app's name), by round
// seventy's rule (../tideAskGoTo.ts): the pane is on screen in this workspace and not the one in front, the request's own
// words may show (nobody else may be looking, Mini neither locked nor presenting), and never for Mini's own pages. It is
// offered for the request the entry names: the one waiting, or, when several wait, the longest-waiting one the entry already
// offers to answer (round sixty-two). An entry that is only a count names no request and gets no button.
//
// Only the press moves focus, after reading everything again (Tide on, the entry still names the same request, it still
// waits, its pane is still there and not in front); the host then closes the app's card. Nothing is answered, hidden,
// snoozed or timed, and the request keeps waiting. The button comes first, before Deny and Approve, and the activity
// contract's limit of three actions is kept. Approve's click guard (./tideIslandApp.ts) starts again whenever the button
// comes, goes or names another pane, so a press can never land on an Approve that slid along the row.
import type { PresentedActivity } from "@mini/sdk/island";
import type { ApprovalRequest } from "@mini/types";
import { labTide } from "../../state/labSignals";
import { livePending } from "../../state/store";
import { askGoToFor, askGoToPress } from "../tideAskGoTo";
import { REQUESTS_KEY, TIDE_APPROVE, noteTideGo, readTideGoWith, showsWords, tideGuardArmed, waitingAsks } from "./tideIslandApp";

export const TIDE_GOTO = "tide.goto";
/** The activity contract's most actions on one entry. */
const MAX_ACTIONS = 3;

/** The Needs you entry the last list offered Go to on, the request it named, and the button's words and pane. */
let goShown: { entry: PresentedActivity; id: string; key: string } | null = null;

type Readable<T> = { readonly value: T; peek(): T };

/**
 * The request the Needs you entry names, or undefined: the one it names when one waits, else, when several wait and the entry
 * already offers to answer the longest-waiting one, that one. `track` reads signals (for an effect), else peeks.
 */
export function namedAsk(entry: PresentedActivity, track = true): ApprovalRequest | undefined {
  const v = <T,>(s: Readable<T>): T => (track ? s.value : s.peek());
  const named = entry.legacy?.requestId;
  if (named) return v(livePending).find((r) => r.id === named && r.status === "pending");
  if (!entry.actions?.some((a) => a.id === TIDE_APPROVE)) return undefined;
  return waitingAsks(track)[0];
}

const goKey = (go: { label: string; item: string } | null) => (go ? `${go.label}|${go.item}` : "");

/**
 * The list for the Island app with Go to on the Needs you entry, when Tide is on and the request it names has its pane on
 * screen and not in front; otherwise the list as it is. Call it on what `tideAnswerItems` returned, before `tideWaitItems`.
 * Reads signals (the layout, focus, the Agent's hands): an effect that calls it follows every change.
 */
export function tideGoToItems(items: PresentedActivity[], now = Date.now()): PresentedActivity[] {
  goShown = null;
  if (!labTide.value) return items;
  const place = items.findIndex((a) => a.key === REQUESTS_KEY && !a.endedAt && a.legacy?.state === "needs");
  const entry = place < 0 ? undefined : items[place];
  if (!entry) return items;
  const r = namedAsk(entry, true);
  const actions = entry.actions ?? [];
  const go = r && actions.length < MAX_ACTIONS ? askGoToFor(r, showsWords(r)) : null;
  noteTideGo(goKey(go));
  // Approve's state is read again now the offer includes the button, so it is never shown enabled across a change.
  const guarded = actions.map((a) => (a.id !== TIDE_APPROVE ? a : tideGuardArmed(now) ? { id: a.id, label: a.label } : { id: a.id, label: a.label, disabled: true }));
  const out = [...items];
  if (!r || !go) {
    out[place] = { ...entry, ...(entry.actions ? { actions: guarded } : {}) };
    return out;
  }
  out[place] = { ...entry, actions: [{ id: TIDE_GOTO, label: go.label }, ...guarded] };
  goShown = { entry, id: r.id, key: goKey(go) };
  return out;
}

/** What Go to beside request `id` would be now, read without tracking: Approve's press checks it has not changed. */
export function tideGoKeyNow(id: string): string {
  if (!labTide.peek()) return "";
  const r = livePending.peek().find((x) => x.id === id && x.status === "pending");
  return r ? goKey(askGoToFor(r, showsWords(r))) : "";
}
readTideGoWith(tideGoKeyNow);

/**
 * What the Island app reported for Go to. Null when it is not Go to on the Needs you entry (the caller routes it as before).
 * "moved" when focus went to the pane, so the host closes the app's card; "ignored" when anything changed since the list was
 * sent: Tide is off, the entry names another request or none, the button would now say something else, or the pane is gone.
 */
export function routeTideGoTo(op: string, key: string, action: string | undefined): "moved" | "ignored" | null {
  if (key !== REQUESTS_KEY || op !== "action" || action !== TIDE_GOTO) return null;
  if (!labTide.peek() || !goShown) return "ignored";
  const shown = goShown;
  const r = namedAsk(shown.entry, false);
  if (!r || r.id !== shown.id) return "ignored";
  if (goKey(askGoToFor(r, showsWords(r))) !== shown.key) return "ignored";
  return askGoToPress(r.id) ? "moved" : "ignored";
}

/** Forget everything (the host unmounts; tests). */
export function stopTideGoTo(): void {
  goShown = null;
}
