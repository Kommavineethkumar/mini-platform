// The workspace's keyboard shortcuts. Kept apart from the palette so the app can listen for them at boot without
// loading the palette, its command list and the chat exporter until someone actually asks for them.
import { readLook } from "../core/look";
import type { Controller } from "./controller";
import { dictationOffered, recognitionCtor, shadesOn } from "./shadesModel";

/** What a key press asks of the workspace, if anything (all need ⌘ or Ctrl, so typing is never taken). */
export type WorkspaceShortcut =
  | "palette" | "shortcuts" | "inspector" | "studio" | "memory" | "stop" | "mode" | "export" | "branch-prev" | "branch-next" | "map"
  | "chat-prev" | "chat-next" | "chat-new" | "worktree" | "changes" | "timeline" | "review" | "dictate";

export function shortcutFor(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">): WorkspaceShortcut | undefined {
  if (e.isComposing || !(e.metaKey || e.ctrlKey)) return undefined;
  const k = e.key.toLowerCase();
  // ⌘⌥↑ / ⌘⌥↓ (Ctrl+Alt elsewhere) walk the chat list; no other chord uses Alt, so typing with AltGr is never taken.
  if (e.altKey) return !e.shiftKey && k === "arrowup" ? "chat-prev" : !e.shiftKey && k === "arrowdown" ? "chat-next" : undefined;
  if (e.shiftKey) {
    // ⌘⇧W stays free: it closes the window, and on a Mac the menu takes it before the page hears it.
    return k === "b" ? "studio" : k === "m" ? "memory" : k === "y" ? "mode" : k === "e" ? "export" : k === "[" || k === "{" ? "branch-prev" : k === "]" || k === "}" ? "branch-next"
      : k === "o" ? "chat-new" : k === "x" ? "worktree" : k === "d" ? "changes" : k === "l" ? "timeline" : k === "enter" ? "review" : k === "j" ? "dictate" : k === "." || k === ">" ? "map" : undefined;
  }
  return k === "k" ? "palette" : k === "/" ? "shortcuts" : k === "i" ? "inspector" : k === "." ? "stop" : undefined;
}

/** Whether the key means something now: the microphone is offered and the chat's message box is here and can be written to (otherwise the key is left alone). */
function dictationWanted(c: Controller): boolean {
  const settings = c.mini.settings;
  if (!dictationOffered(readLook(settings), shadesOn(settings), recognitionCtor())) return false;
  const box = document.getElementById("ag-input") as HTMLTextAreaElement | null;
  return !!box && !box.disabled && !box.readOnly;
}

/** Listen for the workspace's shortcuts. Returns a function that stops listening. */
export function installShortcuts(c: Controller, target: Pick<Document, "addEventListener" | "removeEventListener"> = document): () => void {
  const on = (ev: Event) => {
    const e = ev as KeyboardEvent;
    const what = shortcutFor(e);
    if (!what) return;
    if (what === "stop" && !c.state.session.running) return;
    if ((what === "export" || what === "map" || what === "branch-prev" || what === "branch-next") && !c.state.conv) return;
    if (what === "review" && !c.waitingRequest()) return;
    if (what === "worktree" && !c.mini.git) return;
    if (what === "dictate" && !dictationWanted(c)) return;
    // Holding the key down must not start and stop the microphone over and over.
    if (what === "dictate" && e.repeat) { e.preventDefault(); return; }
    e.preventDefault();
    if (what === "palette") c.togglePalette();
    else if (what === "shortcuts") c.toggleShortcuts();
    else if (what === "inspector") c.toggleInspector();
    else if (what === "studio") c.openBotStudio(c.state.conv?.bot ? c.state.conv.id : undefined);
    else if (what === "memory") void c.openMemory();
    else if (what === "mode") c.cycleInteractionMode();
    else if (what === "export") void import("./CommandPalette").then((m) => m.exportChat(c, "copy"));
    else if (what === "branch-prev" || what === "branch-next") void c.stepChatBranch(what === "branch-next" ? 1 : -1);
    else if (what === "map") { c.leavePage?.(); c.toggleChatMap(); }
    else if (what === "chat-prev" || what === "chat-next") void c.stepChat(what === "chat-next" ? 1 : -1);
    else if (what === "chat-new") c.newChat();
    else if (what === "worktree") c.set({ worktreeDialog: true });
    else if (what === "changes") c.toggleInspector(true, "files");
    else if (what === "timeline") c.toggleInspector(true, "timeline");
    else if (what === "review") c.reviewWaitingRequest();
    else if (what === "dictate") c.set({ dictateAsk: Date.now() });
    else c.stop();
  };
  target.addEventListener("keydown", on);
  return () => target.removeEventListener("keydown", on);
}
