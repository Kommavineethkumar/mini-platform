// Tide (command.html#tide): "an item opens in the pane that owns it" for a request too. Round forty-five gave an app's live
// notice Go to <app>, but a request's toast had no way to the pane it was asked from: to see what the Agent was doing in
// the Browser before saying yes, the person had to find that pane themselves. Under the Tide switch, a request's toast now
// offers Go to Browser when the pane it belongs to is on screen in this workspace and is not the pane the person is in.
// Which pane is the Ambient rim's own rule (state/rim.ts `requestPane`): the app the request is about, else the app or the
// Agent that asked; of two panes of one app, the one whose tab the Agent's hands are in, then the first.
//
// Only that press moves focus there, the way a notice's Go to does: nothing in the app runs and nothing is answered. The
// toast stays with its Snooze and its answer, since a request is never put away by going to look at it, and once that pane
// has focus the button goes. The toast's Approve guard (frame/tideCells.tsx) starts again whenever the button comes or
// goes, so the press can never land on an Approve that slid under the pointer. No button while someone else may be
// looking (the reduced toast names no app), for Mini's own pages, or for a pane in another workspace or not on screen.
// The island card's request row (frame/Island.tsx) and the Missed notices tray's (frame/tideAsks.tsx) offer the same button
// by the same rule; their press also closes the card or tray once focus has moved, and restarts their Approve guard too.
import type { ApprovalRequest } from "@mini/types";
import { labTide } from "../state/labSignals";
import { recordLabUse } from "../state/labUse";
import { columnSlots, dockOf, type ShellLayout, type ViewItem } from "../state/layout";
import { requestPane, type RimPane } from "../state/rim";
import { openOnStage } from "../state/stageMode";
import { appById, focusView, focusedId, layout, pendingRequests } from "../state/store";
import { toolbarStates } from "../state/toolbar";
import { focusFrontView } from "./focusReturn";
import { goToLabel } from "./tideGoTo";

/** The views on screen in `l`: its shown columns and the dock. */
export function panesOnScreen(l: ShellLayout): RimPane[] {
  const shown = columnSlots(l, l.mode).filter((c): c is ViewItem => !!c);
  const dock = dockOf(l);
  const all = dock ? [...shown, dock] : shown;
  return all.map((it) => ({ id: it.id, appId: it.appId }));
}

/** Views whose Browser tab the Agent holds now (`toolbar.state.agent`). */
export function agentHolds(states: Readonly<Record<string, { agent?: unknown }>>): Set<string> {
  const out = new Set<string>();
  for (const [id, s] of Object.entries(states)) if (s.agent) out.add(id);
  return out;
}

/** The pane a waiting request belongs to, or null: none on screen, Mini's own page, or the pane already in focus. */
export function askPane(r: Pick<ApprovalRequest, "appId" | "actor" | "status">, panes: readonly RimPane[], holds: ReadonlySet<string>, focused: string | null): { item: string; app: string } | null {
  if (r.status !== "pending") return null;
  const id = requestPane(r, panes, holds, focused);
  if (!id || id === focused) return null;
  const p = panes.find((x) => x.id === id);
  if (!p || p.appId === "core") return null;
  return { item: p.id, app: p.appId };
}

const nameOf = (id: string) => appById.peek().get(id)?.manifest.name ?? "";

/** What the request's toast offers: the button's words and the pane, or null. Reads the layout, focus and the Agent's
 *  hands, so a component that calls it draws again when any of them changes. `shown`: the toast shows the request's own
 *  words (nobody else may be looking). */
export function askGoToFor(r: ApprovalRequest, shown: boolean): { label: string; item: string } | null {
  if (!shown) return null;
  const p = askPane(r, panesOnScreen(layout.value), agentHolds(toolbarStates.value), focusedId.value);
  return p ? { label: goToLabel(nameOf(p.app)), item: p.item } : null;
}

/** The press: read everything again (Tide on, the request still waiting, the pane still on screen and not in focus) and
 *  focus that pane, putting the keyboard there. Nothing is answered. Returns whether it moved. */
export function askGoToPress(id: string): boolean {
  if (!labTide.peek()) return false;
  const r = pendingRequests.peek().find((x) => x.id === id);
  if (!r) return false;
  const p = askPane(r, panesOnScreen(layout.peek()), agentHolds(toolbarStates.peek()), focusedId.peek());
  if (!p) return false;
  recordLabUse("tide");
  openOnStage(() => focusView(p.item));
  focusFrontView();
  return true;
}
