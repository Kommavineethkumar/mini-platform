// "Change it by pointing" inside the Agent (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini,
// the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part
// here instead of the whole pane. Keyed by the regions the UI already marks for the layout editor (`data-mini-region`). Each part
// is one a row of the Agent's own settings shapes: the message box (what a message does while a run works), its toolbar (the mode
// it starts in), the conversation (summarized when long), a run's details (most steps per run), the Tasks view (runs at once), and
// the two Labs surfaces with a switch of the Agent's own (the run card and Stream). The rest (the chat list, the header, the
// inspector) has no setting of its own, so it stays the pane. A part also lists a few more rows that shape it (the message box's
// starting mode, research and Shades; the toolbar's model and thinking; the conversation's Labs; a run's budgets). Every Agent row
// only opens the Agent's settings, never changes from the panel.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const AGENT_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  composer: { label: "Message box", section: "settings", row: "followUp", rows: ["defaultInteractionMode", "research", "labsShades"] },
  "composer/toolbar": { label: "Message box toolbar", section: "settings", row: "defaultMode", rows: ["defaultModel", "defaultThinking"] },
  thread: { label: "Conversation", section: "settings", row: "autoCompact", rows: ["labsZoom", "labsReplay"] },
  run: { label: "Run details", section: "settings", row: "maxSteps", rows: ["tokenBudget", "costBudgetUsd"] },
  tasks: { label: "Tasks", section: "settings", row: "maxConcurrentRuns" },
  "agent/porthole": { label: "Live preview", section: "settings", row: "labsPorthole" },
  stream: { label: "Stream", section: "settings", row: "labsStream" },
};

/** Name the Agent's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(AGENT_POINT_PARTS) ?? (() => {});
}
