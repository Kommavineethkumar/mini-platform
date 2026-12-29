// The Agent button (flow SHL-07, shell.html#flow=SHL-07): the top band's Agent button, the frame menu's "Open agent panel"
// and the sidebar's Agent button open the Agent's panel view (the current task's steps, what it may do, a composer to steer
// it) as a pane on the right of what is open, the way a browser's side assistant sits beside the page. In front of a
// Browser page the Browser is asked for that page too (`browser.askAgent`) and hands it to the panel, so the Agent can read
// what the person is looking at. Pressed again, it closes wherever it is, the sidebar panel included (its header can still move it
// there). Pure, so the choice is tested without a window.
import { columns, sidePanelOf, type ShellLayout, type ViewItem } from "./layout";

export interface AgentLike { id: string; views: readonly { id: string; slots?: readonly string[] }[] }
export interface FocusedLike { id: string; appId: string; viewId: string; slot: string }
export type AgentPanelStep = { kind: "close"; id: string } | { kind: "page"; itemId: string; viewId?: string } | { kind: "pane"; viewId?: string };

/** The Agent's companion view: the one that can sit in the sidebar panel or a pane (its "panel"). */
export function agentPanelView(agent: AgentLike): string | undefined {
  return agent.views.find((v) => v.slots?.includes("sidebar-panel") && v.slots.includes("pane"))?.id;
}

/** What the Agent button does now. `browserId`: the Browser app, whose page view attaches the page itself. */
export function agentPanelStep(l: ShellLayout, agent: AgentLike, focused: FocusedLike | null, browserId: string): AgentPanelStep {
  const side = sidePanelOf(l);
  if (side?.appId === agent.id) return { kind: "close", id: side.id };
  const viewId = agentPanelView(agent);
  const pane = l.items.find((i) => i.appId === agent.id && i.slot === "pane");
  if (pane) return { kind: "close", id: pane.id };
  if (focused && focused.slot === "pane" && focused.appId === browserId && focused.viewId === "main") return { kind: "page", itemId: focused.id, ...(viewId ? { viewId } : {}) };
  return viewId ? { kind: "pane", viewId } : { kind: "pane" };
}

/**
 * The view the sidebar follows. The Agent's panel in a pane is a companion: while it has focus the sidebar keeps the
 * view it sits beside (a Browser keeps its tab list), the way a browser's side assistant leaves the tabs alone.
 */
export function sidebarViewOf(l: ShellLayout, focused: ViewItem | null, agentId: string | undefined): ViewItem | null {
  if (!focused || !agentId || focused.appId !== agentId || focused.slot !== "pane" || focused.viewId === "main") return focused;
  const cols = columns(l);
  const at = cols.findIndex((c) => c.id === focused.id);
  if (at < 0) return focused;
  return cols[at - 1] ?? cols[at + 1] ?? focused;
}

/** Whether the Agent is on screen as the band's button reads it: in the sidebar panel or in a column. */
export function agentShown(l: ShellLayout, agentId: string): boolean {
  return sidePanelOf(l)?.appId === agentId || columns(l).some((c) => c.appId === agentId);
}
