// The Agent button (flow SHL-07, shell.html#flow=SHL-07): the top band's Agent button, the frame menu's "Open agent panel"
// and the sidebar's Agent button open the Agent's panel view (the current task's steps, what it may do, a composer to steer
// it) as a pane on the right of what is open, the way a browser's side assistant sits beside the page. In front of a
// Browser page the Browser opens it instead (`browser.askAgent`), with the page attached, so the Agent can read what the
// person is looking at. It closes when shown (including in the sidebar panel), but an existing companion hidden
// while the Browser occupies the stage is shown first. Pure, so the choice is tested without a window.
import { columnSlots, columns, sidePanelOf, type ShellLayout, type ViewItem } from "./layout";

export interface AgentLike { id: string; views: readonly { id: string; slots?: readonly string[] }[] }
export interface FocusedLike { id: string; appId: string; viewId: string; slot: string }
export type AgentPanelStep = { kind: "close"; id: string } | { kind: "show"; id: string } | { kind: "page"; itemId: string } | { kind: "pane"; viewId?: string };

/** The Agent's companion view: the one that can sit in the sidebar panel or a pane (its "panel"). */
export function agentPanelView(agent: AgentLike): string | undefined {
  return agent.views.find((v) => v.slots?.includes("sidebar-panel") && v.slots.includes("pane"))?.id;
}

/** What the Agent button does now. `browserId`: the Browser app, whose page view attaches the page itself. */
export function agentPanelStep(l: ShellLayout, agent: AgentLike, focused: FocusedLike | null, browserId: string, shown?: ReadonlySet<string>): AgentPanelStep {
  const side = sidePanelOf(l);
  if (side?.appId === agent.id) return { kind: "close", id: side.id };
  const pane = l.items.find((i) => i.appId === agent.id && i.slot === "pane");
  if (pane) {
    // A narrow stage can retain a companion and show only the Browser. Use its measured slots, not window size or menu coverage.
    const slots = columnSlots(l);
    if (shown && !shown.has(pane.id) && pane.viewId === agentPanelView(agent) &&
        slots.some((i) => i?.id === pane.id) && !l.items.some((i) => i.appId === agent.id && i.slot === "pane" && i.id !== pane.id)) {
      const browser = slots.filter((i) => i?.appId === browserId && i.viewId === "main" && shown.has(i.id));
      // Keep Show through the focus change until placement sees the Agent, so a repeated press cannot close it before it appears.
      if (browser.length === 1 && (focused?.id === browser[0]?.id || focused?.id === pane.id)) {
        return { kind: "show", id: pane.id };
      }
    }
    return { kind: "close", id: pane.id };
  }
  if (focused && focused.slot === "pane" && focused.appId === browserId && focused.viewId === "main") return { kind: "page", itemId: focused.id };
  const viewId = agentPanelView(agent);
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
