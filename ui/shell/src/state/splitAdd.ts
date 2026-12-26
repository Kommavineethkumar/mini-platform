// One way to add something to the split: a web page, a note or a chat in the next pane, on the right of what is open.
// The pane menu rows, the command bar entries and the sidebar's New tab button (Option-click) all come here, so the room check
// and the words are the same everywhere. Nothing is ever replaced: with no room it says why and opens nothing.
import { BROWSER_APP_ID } from "./startPage";
import { announce } from "./announce";
import { columns } from "./layout";
import { openOnStage } from "./stageMode";
import { agentApp, appById, isRuntimeWindow, layout, maxPanes, openView, toast } from "./store";
import { mayMake } from "./teamWrites";

export type SplitAddKind = "page" | "note" | "chat";
export interface SplitAddChoice { kind: SplitAddKind; label: string; icon: string; appId: string }

const NOTES_APP = "dev.mini.notes";
const MAX_SPLIT = 3;

/** Whether another pane fits, and when not, the sentence that says why. */
export function splitRoom(): { ok: true } | { ok: false; reason: string } {
  if (isRuntimeWindow) return { ok: false, reason: "Splits are not available in this window." };
  const room = Math.min(MAX_SPLIT, maxPanes.value);
  if (maxPanes.value <= 1) return { ok: false, reason: "This window is too narrow for two panes." };
  if (columns(layout.value).length >= room) return { ok: false, reason: "The split is full. Close a pane to add another." };
  return { ok: true };
}

const on = (id: string) => !!appById.value.get(id)?.enabled;

/** What can be added here, in a fixed order. An app that is off or not installed is left out, never shown greyed. */
export function splitAddChoices(): SplitAddChoice[] {
  if (isRuntimeWindow) return [];
  const out: SplitAddChoice[] = [];
  if (on(BROWSER_APP_ID)) out.push({ kind: "page", label: "Add a web page", icon: "globe", appId: BROWSER_APP_ID });
  if (on(NOTES_APP) && mayMake(NOTES_APP)) out.push({ kind: "note", label: "Add a note", icon: "note", appId: NOTES_APP });
  const chat = agentApp.value;
  if (chat) out.push({ kind: "chat", label: "Add a chat", icon: "agent", appId: chat.id });
  return out;
}

const PLAIN: Record<SplitAddKind, string> = { page: "a web page", note: "a note", chat: "a chat" };

/** Add it beside. Checks the room again, so a menu left open while the layout changed cannot replace a pane. */
export function addToSplit(kind: SplitAddKind): boolean {
  const room = splitRoom();
  if (!room.ok) { toast(room.reason, { icon: "warn" }); return false; }
  const choice = splitAddChoices().find((c) => c.kind === kind);
  if (!choice) { toast("That app is not available in this workspace.", { icon: "warn" }); return false; }
  const chatOpen = kind === "chat" && layout.peek().items.some((it) => it.appId === choice.appId);
  let opened: string | null = null;
  openOnStage(() => {
    if (kind === "page") opened = openView({ appId: BROWSER_APP_ID, viewId: "main", slot: "pane", placement: "beside", newInstance: true });
    else if (kind === "note") opened = openView({ appId: NOTES_APP, placement: "beside", newInstance: true, params: { fresh: true } });
    else opened = openView({ appId: choice.appId, slot: "pane", placement: "beside" });
  });
  // The store says why on its own toast when it refuses; saying "Added" after that would be untrue.
  if (!opened) return false;
  announce(chatOpen ? "Chat is already open." : `Added ${PLAIN[kind]}.`);
  return true;
}
