// The Agent as the sidebar panel (flow SHL-07, shell.html#flow=SHL-07): the top band's Agent button, the frame menu's
// "Open agent panel" and the sidebar's Agent button open the Agent's panel view (the current task's steps, what it may do,
// a composer to steer it) as the single sidebar panel, beside the layout, when the sidebar shows in full and the panel is
// free. Otherwise (a rail, hidden or sheet sidebar, a frame pack, a runtime window, another app in the panel, an agent app
// with no panel view) it opens as a pane, as it always did. Pressed again, it closes wherever it is. The panel's own header
// keeps "Move to a pane" and Close (frame/ViewActions.tsx). Pure, so the choice is tested without a window.
import { signal } from "@preact/signals";
import { columns, sidePanelOf, type ShellLayout } from "./layout";

/** True while this window's sidebar is drawn in full with room for its panel (frame/Sidebar.tsx sets it). */
export const sidePanelRoom = signal(false);

export interface AgentLike { id: string; views: readonly { id: string; slots?: readonly string[] }[] }
export type AgentPanelStep = { kind: "close"; id: string } | { kind: "side"; viewId: string } | { kind: "pane" };

/** What the Agent button does now. */
export function agentPanelStep(l: ShellLayout, agent: AgentLike, room: boolean): AgentPanelStep {
  const side = sidePanelOf(l);
  if (side?.appId === agent.id) return { kind: "close", id: side.id };
  const pane = l.items.find((i) => i.appId === agent.id && i.slot === "pane");
  if (pane) return { kind: "close", id: pane.id };
  const view = agent.views.find((v) => v.slots?.includes("sidebar-panel"));
  if (room && view && !side) return { kind: "side", viewId: view.id };
  return { kind: "pane" };
}

/** Whether the Agent is on screen as the band's button reads it: in the sidebar panel or in a column. */
export function agentShown(l: ShellLayout, agentId: string): boolean {
  return sidePanelOf(l)?.appId === agentId || columns(l).some((c) => c.appId === agentId);
}
