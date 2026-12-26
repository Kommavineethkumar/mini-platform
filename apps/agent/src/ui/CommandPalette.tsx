// The command palette (⌘K), the keyboard shortcuts sheet (⌘/) and the workspace's global shortcuts.
import { canTryIn, tryBlocked, tryFrom } from "./map/Directions";
import { MAP_KEYS, TRY_LABEL } from "./map/words";
import { directionNames } from "./run/branches";
import { chatFile, chatMarkdown, copyChatLink, copyMarkdown, downloadMarkdown, exportFileName, type ExportOutcome } from "./export";
import { openFindInChat } from "./FindInChat";
import { Icon, IconButton, Kbd, keyNow, useFocusScope } from "@mini/kit";
import { BotFaceOf } from "./BotFace";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ownPrompts, SLASH_FIRST } from "../core/promptLibrary";
import { BUILTIN_TEMPLATES } from "../core/templates";
import { sourceLabel, usable } from "../core/skills";
import { SAVE_AS_SKILL } from "./MessageMenu";
import { streamOn } from "../core/stream/gate";
import { readLook } from "../core/look";
import { nightCrewOn } from "../core/nightcrew";
import { READY_HOOKS } from "../core/ready-hooks";
import { CHAT_MODE_INFO, CHAT_MODES, chatModeOf } from "../core/chat-mode";
import type { Mode } from "../core/types";
import { modelKey } from "../platform/common";
import { openView } from "./common";
import { undoGoBackAloud } from "./GoBack";
import { undoneLine } from "./Replay";
import { undoable } from "./replayModel";
import { pickRunPause, runPauseState, runPauseWords } from "./runPause";
import { DICTATE_CHORD, dictationOffered, recognitionCtor, shadesOn } from "./shadesModel";
import { keepMore, keepSpot, pinChat } from "./chatPlace";
import type { ChatFilter, Controller, UiState } from "./controller";
import { WAITING_KEYS } from "./waitingCard";

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: string;
  sub?: string;
  keys?: string;
  /** Listed once something is typed: one of many, which would push the rest out of the list that shows at first. */
  searched?: true;
  /** Extra words the filter matches. */
  words?: string;
  /** The bot this command opens: its row shows that bot's avatar in place of the icon. */
  botId?: string;
  run: () => unknown;
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
/** "mod+shift+b" as the person's keyboard writes it. */
export function keyLabel(keys: string, mac = isMac()): string {
  return keyNow(keys.split("+").map((k) => (k === "mod" ? (mac ? "⌘" : "Ctrl") : k === "shift" ? (mac ? "⇧" : "Shift") : k === "alt" ? (mac ? "⌥" : "Alt") : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1))).join(mac ? "" : "+"));
}

export const SHORTCUTS: readonly { keys: string; label: string; group: string }[] = [
  { keys: "mod+k", label: "Open the command bar", group: "Workspace" },
  { keys: "mod+/", label: "Show keyboard shortcuts", group: "Workspace" },
  { keys: "mod+i", label: "Show or hide details", group: "Workspace" },
  { keys: "mod+shift+b", label: "Open bot settings", group: "Workspace" },
  { keys: "mod+shift+m", label: "Open memory", group: "Workspace" },
  { keys: "mod+shift+y", label: "Switch between Work, Plan and Review", group: "Workspace" },
  { keys: "mod+shift+e", label: "Copy this chat as Markdown", group: "Workspace" },
  { keys: "mod+shift+[", label: "Previous direction of this chat", group: "Workspace" },
  { keys: "mod+shift+]", label: "Next direction of this chat", group: "Workspace" },
  { keys: MAP_KEYS, label: "Show or hide the chat map", group: "Workspace" },
  { keys: "mod+alt+up", label: "Previous chat", group: "Chats" },
  { keys: "mod+alt+down", label: "Next chat", group: "Chats" },
  { keys: "f2", label: "Rename the selected chat in the list (or double-click it)", group: "Chats" },
  { keys: "delete", label: "Delete the selected chat in the list, after asking", group: "Chats" },
  { keys: "mod+shift+o", label: "New chat", group: "Chats" },
  { keys: "mod+shift+x", label: "New chat with its own branch and folder", group: "Chats" },
  { keys: "mod+shift+d", label: "Show the changed files", group: "Workspace" },
  { keys: "mod+shift+l", label: "Show this chat's timeline", group: "Workspace" },
  { keys: "mod+shift+enter", label: "Review the request the run is waiting on", group: "Run" },
  { keys: WAITING_KEYS, label: "Go to the request or question the run is waiting on", group: "Run" },
  { keys: "mod+.", label: "Stop the run", group: "Run" },
  { keys: "enter", label: "Send, or queue or steer while a run is going", group: "Message box" },
  { keys: "alt+enter", label: "While a run is going, steer instead of queue, or the reverse", group: "Message box" },
  { keys: "shift+enter", label: "New line", group: "Message box" },
  { keys: "up", label: "Bring back your earlier messages (from an empty box)", group: "Message box" },
  { keys: "down", label: "Back to the later ones, then the empty box", group: "Message box" },
  { keys: "alt+up", label: "Move the selected queued message up", group: "Message box" },
  { keys: "alt+down", label: "Move the selected queued message down", group: "Message box" },
  { keys: "/", label: "Prompts, commands, templates and skills", group: "Message box" },
  { keys: "mod+f", label: "Find in this chat", group: "This chat" },
  { keys: "/", label: "Find in this chat (outside the message box)", group: "This chat" },
  { keys: "end", label: "Jump to the latest message (outside the message box)", group: "This chat" },
  { keys: "home", label: "Go to the top of the chat (outside the message box)", group: "This chat" },
  { keys: "enter", label: "Next match", group: "Find in this chat" },
  { keys: "shift+enter", label: "Previous match", group: "Find in this chat" },
  { keys: "escape", label: "Close find", group: "Find in this chat" },
  { keys: "enter", label: "Open the first match", group: "Search chats" },
  { keys: "down", label: "Go to the list (Up from its first row goes back)", group: "Search chats" },
  { keys: "mod+shift+u", label: "Highlight the words you selected in an answer", group: "This chat" },
  { keys: "mod+shift+a", label: "Quote the words you selected in the message box", group: "This chat" },
  { keys: "@", label: "Mention a bot, skill, memory or file", group: "Message box" },
];

const IMODE_LABEL = { plan: "Plan", review: "Review" } as const;
const IMODE_ICON = { plan: "list", review: "eye" } as const;
const MODE_LABEL: Record<Mode, string> = { ask: "Ask first", full: "Make changes in Mini", read: "Look only" };
const FILTERS: [ChatFilter, string][] = [["all", "all chats"], ["bots", "bots"], ["running", "running chats"], ["needs", "chats that need you"], ["unread", "unread chats"], ["kept", "kept answers"]];

/** The open chat out of the app: onto the clipboard, or (with what each run did) into a `.md` file. */
export async function exportChat(c: Controller, how: "copy" | "file"): Promise<void> {
  const conv = c.state.conv;
  let r: ExportOutcome;
  if (how === "file") {
    const file = await chatFile(c).catch(() => undefined);
    // The chat it was asked for is the one it reports on: a switch made while its runs were read says nothing here.
    if (c.state.conv?.id !== conv?.id) return;
    r = downloadMarkdown(file?.markdown ?? "", file?.name ?? exportFileName(conv?.title), "this chat");
  } else r = await copyMarkdown(chatMarkdown(c.state), "this chat");
  c.set(r.ok ? { info: r.message, error: undefined } : { error: r.message });
}

/** Everything the palette can do right now, in the order it lists them. */
export function paletteCommands(c: Controller, s: UiState, o: { onTasks?: () => void } = {}): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  const conv = s.conv;
  const workspaceScope = () => {
    const ctx = c.mini.context;
    return JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project]);
  };
  const scope = workspaceScope();
  const sameChat = () => c.state.conv?.id === conv?.id && workspaceScope() === scope;
  const fail = (e: unknown) => c.set({ error: e instanceof Error ? e.message : String(e) });
  out.push({ id: "chat.new", label: "New chat", group: "Chats", icon: "plus", run: () => c.newChat() });
  // Only where the microphone is in the message box (a device with speech recognition, the Look's Dictation, a model to write to).
  if (dictationOffered(readLook(c.mini.settings), shadesOn(c.mini.settings), recognitionCtor()) && !(s.modelsLoaded && !s.models.length)) {
    out.push({ id: "dictate", label: "Dictate", group: "Chats", icon: "mic", keys: DICTATE_CHORD.toLowerCase(), words: "speak voice microphone type say", run: () => c.set({ dictateAsk: Date.now() }) });
  }
  out.push({ id: "bot.new", label: "New bot…", group: "Bots", icon: "agent", words: "create bot studio", run: () => c.openBotStudio() });
  out.push({ id: "tasks", label: "Open Tasks", group: "Workspace", icon: "list", words: "runs usage", run: () => (o.onTasks ? o.onTasks() : openView(c, { view: "tasks", slot: "full-page" })) });
  out.push({ id: "send.checks", label: "Agent send checks", group: "Workspace", icon: "clock", words: "recover pending receipt needs a check",
    run: () => openView(c, { view: "agent-send-checks", slot: "pane" }) });
  out.push({ id: "playbook.checks", label: "Playbook checks", group: "Workspace", icon: "clock",
    words: "saved publication action rehearsal receipt", run: () => openView(c, { view: "playbook-checks", slot: "pane" }) });
  if (streamOn(c.mini.settings)) out.push({ id: "stream", label: "Open Stream", group: "Workspace", icon: "list", words: "labs notes timeline thoughts tags",
    run: () => openView(c, { view: "stream", slot: "full-page" }) });
  if (nightCrewOn(c.mini.settings)) out.push({ id: "nightcrew", label: "Open overnight tasks", group: "Workspace", icon: "kanban", words: "open the night crew labs night crew overnight board standup budget queue",
    run: () => openView(c, { view: "nightcrew", slot: "full-page" }) });
  out.push({ id: "memory", label: "Open memory", group: "Workspace", icon: "note", keys: "mod+shift+m", run: () => c.openMemory() });
  out.push({ id: "memory.notes", label: "Show memory in Notes", group: "Workspace", icon: "note", words: "kept shelf notes memory", run: () => c.openMemoryInNotes() });
  out.push({ id: "memory.import", label: "Import memories from another assistant", group: "Workspace", icon: "upload", words: "chatgpt claude gemini paste memory import", run: () => void c.openMemoryImport() });
  out.push({ id: "inspector", label: s.inspectorOpen && !c.leavePage ? "Hide details" : "Show details", group: "Workspace", icon: "info", keys: "mod+i", words: "inspector run plan files context", run: () => c.toggleInspector() });
  out.push({ id: "inspector.changes", label: "Show the changes", group: "Workspace", icon: "branch", keys: "mod+shift+d", words: "git diff status stage commit files", run: () => c.toggleInspector(true, "files") });
  out.push({ id: "inspector.timeline", label: "Show this chat's timeline", group: "Workspace", icon: "history", keys: "mod+shift+l", words: "history events approvals", run: () => c.toggleInspector(true, "timeline") });
  out.push({ id: "chats.import", label: "Import chats from ChatGPT or Claude", group: "Chats", icon: "download", words: "bring history conversations zip openai anthropic", run: () => c.set({ importChats: true }) });
  out.push({ id: "chats.export", label: "Export all chats", group: "Chats", icon: "download", words: "save zip markdown backup download", run: () => c.set({ importChats: true }) });
  if (c.mini.git) out.push({ id: "chat.worktree", label: "New chat with its own branch and folder…", group: "Chats", icon: "branch", keys: "mod+shift+x", words: "git worktree thread branch isolated parallel", run: () => c.set({ worktreeDialog: true }) });
  if (conv?.worktree || c.mini.git) out.push({ id: "terminal.here", label: conv?.worktree ? `Open a terminal in ${conv.worktree.branch}` : "Open a terminal in the workspace", group: "This chat", icon: "term", words: "shell worktree", run: () => c.openTerminalHere() });
  const waitingRequest = c.waitingRequest()?.request;
  if (waitingRequest) out.push({ id: "run.review", label: "Review the request the run is waiting on", group: "Run", icon: "shield", keys: "mod+shift+enter", words: "approve allow permission",
    run: () => { if (sameChat() && c.waitingRequest()?.request === waitingRequest) c.reviewWaitingRequest(); } });
  out.push({ id: "inspector.context", label: "Inspect context, pins and rules", group: "Workspace", icon: "layers", words: "tokens breakdown permission conversation memory full waste save usage cost", run: () => c.toggleInspector(true, "context") });
  if (typeof c.toggleFollowRemote === "function") {
    out.push({ id: "remote.follow", label: s.followRemote !== false ? "Stop following chats started from another device" : "Follow chats started from another device", group: "Workspace", icon: "sync", words: "switch remote prompt phone another device open here", run: () => c.toggleFollowRemote() });
  }
  if (s.convs.length) out.push({ id: "highlights", label: "Open highlights", group: "Workspace", icon: "edit", words: "marked passages notes tags quotes colour color kept saved pinned", run: () => c.set({ goPage: "highlights" }) });
  if (conv) out.push({ id: "chat.find", label: "Find in this chat", group: "This chat", icon: "search", keys: "mod+f", words: "search messages answers text", run: () => openFindInChat() });
  out.push({ id: "shortcuts", label: "Keyboard shortcuts", group: "Workspace", icon: "keyboard", keys: "mod+/", run: () => c.toggleShortcuts(true) });
  const preset = chatModeOf(s.interactionMode, s.mode);
  for (const m of CHAT_MODES) {
    out.push({ id: `chatmode.${m}`, label: `Switch to ${CHAT_MODE_INFO[m].label}`, group: "Mode", icon: CHAT_MODE_INFO[m].icon, sub: preset === m ? "Current" : undefined, words: `${m === "work" ? "act " : ""}mode ${CHAT_MODE_INFO[m].sub.toLowerCase()}`, run: () => c.setChatMode(m) });
  }
  // Carrying the request out is Work (or Chat, or Vibe) above, as the message box names it.
  for (const m of ["plan", "review"] as const) {
    out.push({ id: `imode.${m}`, label: `Switch to ${IMODE_LABEL[m]}`, group: "Mode", icon: IMODE_ICON[m], sub: s.interactionMode === m ? "Current" : undefined, words: "interaction mode", run: () => c.setInteractionMode(m) });
  }
  for (const m of ["ask", "full", "read"] as Mode[]) {
    out.push({ id: `mode.${m}`, label: `Permissions: ${MODE_LABEL[m]}`, group: "Mode", icon: "shield", sub: s.mode === m ? "Current" : undefined, words: "permission mode", run: () => c.setMode(m) });
  }
  const planFirst = c.planFirst?.();
  if (planFirst !== undefined) out.push({ id: "plan.first", label: planFirst ? "Stop showing a plan before big jobs in this chat" : "Show a plan before big jobs in this chat", group: "Mode", icon: "list", words: "plan before big jobs first approve steps on off", run: () => void c.setPlanFirst(!planFirst) });
  const pause = runPauseState(s);
  if (pause) {
    const say = runPauseWords[pause.kind];
    out.push({ id: "run.pause", label: say.label, group: "Run", icon: say.icon, words: say.words, run: () => { if (sameChat()) pickRunPause(c, pause); } });
  }
  if (s.session.running) {
    const { runId, conversationId } = s.session;
    out.push({ id: "run.stop", label: "Stop the run", group: "Run", icon: "stop", keys: "mod+.", run: () => {
      const session = c.state.session;
      if (sameChat() && session.running && session.runId === runId && session.conversationId === conversationId) c.stop();
    } });
  }
  if (conv) {
    if (!s.session.running) out.push({ id: "chat.compact", label: "Summarise older messages", group: "This chat", icon: "layers", words: "compact context", run: () => c.compact() });
    out.push({ id: "chat.fork", label: "Fork this chat", group: "This chat", icon: "split", words: "copy duplicate", run: () => c.forkChat() });
    if (typeof c.branchCompareChoices === "function" && c.branchCompareChoices().length) out.push({ id: "chat.compare", label: "Compare directions", group: "This chat", icon: "columns", words: "fork branches side by side diff versions", run: () => c.set({ branchCompare: true }) });
    // Going back in the chat: the list to pick from, undoing the last going back, and saving the point the chat is at now.
    if (typeof c.toggleCheckpoints === "function") {
      out.push({ id: "chat.checkpoints", label: s.checkpointsOpen ? "Close Go back" : "Go back in this chat…", group: "This chat", icon: "history", words: "checkpoints rewind undo revert earlier message turn restore files go back", run: () => c.toggleCheckpoints() });
      if (undoable(s)) out.push({ id: "chat.goback.undo", label: "Undo going back", group: "This chat", icon: "history", words: "undo rewind come back restore messages", run: () => undoGoBackAloud(c, undoneLine) });
      if (!s.session.running) out.push({ id: "chat.checkpoint.add", label: "Save this point in the chat", group: "This chat", icon: "flag", words: "checkpoint mark save point name rewind", run: () => c.addCheckpoint().then((r) => c.mini.ui.toast(r.ok ? `Saved “${r.mark.label}”. Find it under Go back` : r.error), (e: unknown) => c.mini.ui.toast(e instanceof Error ? e.message : String(e))) });
    }
    if (conv.lastRunId && typeof c.canRegenerate === "function" && c.canRegenerate(conv.lastRunId)) {
      const runId = conv.lastRunId;
      out.push({ id: "chat.regenerate", label: "Regenerate the last answer", group: "This chat", icon: "refresh", words: "retry again redo new answer rerun another version", run: () => { if (sameChat()) return c.regenerateAnswer(runId); } });
    }
    if (conv.items.length) out.push({ id: "chat.export", label: "Export this chat…", group: "This chat", icon: "download", words: "save share pdf picture image png web page html print word document style preview", run: () => c.set({ exportChat: { id: conv.id } }) });
    out.push({ id: "chat.export.copy", label: "Copy this chat as Markdown", group: "This chat", icon: "copy", keys: "mod+shift+e", words: "export share", run: () => exportChat(c, "copy") });
    out.push({ id: "chat.link.copy", label: "Copy link to this chat", group: "This chat", icon: "link", words: "url address share ai://", run: () => copyChatLink(c, conv.id) });
    out.push({ id: "chat.export.file", label: "Save this chat as a Markdown file", group: "This chat", icon: "download", words: "export download with steps", run: () => exportChat(c, "file") });
    out.push({ id: "chat.rename", label: "Rename this chat", group: "This chat", icon: "edit", run: () => c.startRename(conv.id) });
    out.push({ id: "chat.pin", label: conv.pinned ? "Unpin this chat" : "Pin this chat", group: "This chat", icon: "pin", run: () => pinChat(c, conv.id, !conv.pinned) });
    // Pins as places: keep the message being read in a pinned chat, so its sidebar row can bring you back to it.
    if (conv.pinned) out.push({ id: "chat.spot", label: "Remember this spot", group: "This chat", icon: "pin", words: "place bookmark where I was", run: () => keepSpot(c, conv.id).then(() => c.mini.ui.toast(`Mini will bring you back to this message in ${conv.title || "this chat"}`), (e: unknown) => c.mini.ui.toast(e instanceof Error ? e.message : String(e))) });
    // More places in one chat: another place where you are reading, once the first spot is kept (the chat's sidebar row lists it).
    if (conv.pinned) out.push({ id: "chat.place.more", label: "Keep another place in this chat", group: "This chat", icon: "pin", words: "place bookmark second spot", run: () => keepMore(c, conv.id).then(({ name }) => c.mini.ui.toast(`Mini will bring you back here too, as ${name}`), (e: unknown) => c.mini.ui.toast(e instanceof Error ? e.message : String(e))) });
    if (conv.bot) out.push({ id: "bot.studio", label: `Open settings for ${conv.title}`, words: "bot studio", group: "Bots", icon: "gear", keys: "mod+shift+b", run: () => c.openBotStudio(conv.id) });
    if (typeof c.toggleChatMap === "function" && conv.items.length) out.push({ id: "chat.map", label: "Show the chat map", group: "This chat", icon: "map", keys: MAP_KEYS, words: "tree branches directions versions overview", run: () => { c.leavePage?.(); c.toggleChatMap(true); } });
    const last = [...conv.items].reverse().find((it) => it.kind === "run");
    if (last && canTryIn(conv) && typeof c.branchChatFromItem === "function") {
      const why = tryBlocked(conv, last.id, s.session.running);
      out.push({ id: "chat.try", label: `${TRY_LABEL} after the last answer`, group: "This chat", icon: "branch", ...(why ? { sub: why } : {}), words: "branch alternative version differently", run: () => (why ? c.mini.ui.toast(why) : tryFrom(c, last.id)) });
    }
    const names = conv.branches && conv.branches.length > 1 ? directionNames(conv) : undefined;
    if (names) for (const b of conv.branches ?? []) {
      if (b.id !== conv.activeBranchId) out.push({ id: `branch.${b.id}`, label: `Switch to direction: ${names.get(b.id)}`, group: "This chat", icon: "branch", words: "branch version", run: () => c.switchChatBranch(b.id) });
    }
  }
  for (const [f, name] of FILTERS) {
    if (f !== s.chatFilter) out.push({ id: `filter.${f}`, label: `Show ${name}`, group: "Chats", icon: "filter", run: () => c.setChatFilter(f) });
  }
  for (const m of s.models) {
    const key = modelKey(m);
    out.push({ id: `model.${key}`, label: `Use model: ${m.name ?? m.id}`, group: "Models", icon: "cpu", sub: key === s.model ? "Current" : m.provider, run: () => c.setModel(key) });
  }
  // Setups (core/setups.ts): the choices for one kind of work, picked in one press. A bot keeps its own settings.
  if (!conv?.bot && c.setups) {
    if (!s.session.running) for (const x of c.setups.all?.() ?? s.setups ?? []) out.push({ id: `setup.${x.id}`, label: `Use setup: ${x.name}`, group: "Setups", icon: "gear", sub: x.id === s.setup?.id ? "Current" : undefined, words: "profile preset harness", run: () => c.setups.choose(x.id) });
    out.push({ id: "setups.open", label: "Setups…", group: "Setups", icon: "gear", sub: "Saved choices for one kind of work", words: "profile preset harness model limits apps save", run: () => c.setups.open() });
  }
  if (c.hooks) out.push({ id: "hooks.open", label: "Your rules…", group: "Workspace", icon: "shield", sub: "What the agent keeps to in every chat", words: `automatic checks ask before deleting sending hooks house rules never always guard safety log automation ${READY_HOOKS.map((h) => h.words).join(" ")}`, run: () => c.hooks.open() });
  if (!conv?.bot && !s.session.running && s.models.length > 1 && typeof c.answers === "function") {
    out.push({ id: "answers.compare", label: "Compare answers…", group: "Models", icon: "columns", sub: "Ask two or three models at once", words: "side by side models compare same question versus", run: () => c.answers((a) => a.openPick()) });
    const last = conv?.lastRunId;
    if (last) out.push({ id: "answers.another", label: "Try the last answer with another model…", group: "Models", icon: "columns", words: "compare different model side by side again", run: () => c.answers((a) => a.openPick({ runId: last })) });
  }
  if (conv && !conv.bot && conv.lastRunId && !s.session.running && s.models.length > 1 && typeof c.openModelCheck === "function") out.push({ id: "model.move", label: "Move to another model…", group: "Models", icon: "columns", sub: "Try your last messages on it first", words: "compare check migrate switch upgrade test", run: () => c.openModelCheck() });
  const seen = new Set<string>();
  let kept = 0;
  for (const t of [...(s.templates ?? []), ...BUILTIN_TEMPLATES]) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    if (t.saved) {
      const p = ownPrompts([t])[0]!;
      out.push({ id: `tpl.${t.name}`, label: `Saved prompt: ${t.title ?? t.description}`, group: "Saved prompts", icon: "pin", ...(p.folder ? { sub: p.folder } : {}), ...(++kept > SLASH_FIRST ? { searched: true as const } : {}), words: `reuse template ${t.description}`, run: () => c.prompts.use(p) });
      continue;
    }
    out.push({ id: `tpl.${t.name}`, label: `Template: /${t.name}`, group: "Templates", icon: "doc", sub: t.description, run: () => c.set({ prefill: { text: `/${t.name} `, n: (c.state.prefill?.n ?? 0) + 1 } }) });
  }
  if (c.prompts) {
    out.push({ id: "prompts.open", label: "Prompts…", group: "Saved prompts", icon: "chat", sub: "What you ask often, with blanks to fill in", words: "library template snippet reuse saved manage folder favourite import export", run: () => void c.prompts.open() });
    out.push({ id: "prompts.new", label: "New prompt…", group: "Saved prompts", icon: "plus", words: "library template write create save blank variable", run: () => c.prompts.startNew() });
    for (const p of c.prompts.ready?.() ?? []) if (!seen.has(p.name)) out.push({ id: `prompt.${p.name}`, label: `Prompt: ${p.title}`, group: "Prompts from Mini", icon: "chat", sub: p.folder, searched: true, words: "template library", run: () => c.prompts.use(p) });
  }
  // Skills (SRC-21): what "/" lists, each with its description and where it comes from; picking one starts it the same way.
  if (c.ideas) out.push({ id: "ideas", label: "What the Agent can do", group: "Workspace", icon: "sun", sub: "Things worth asking, and what each one gets you", words: "ideas help examples suggestions what can you do how", run: () => c.ideas.openSheet() });
  out.push({ id: "skills.browse", label: "Browse skills", group: "Skills", icon: "wand", sub: "Try, read, change or turn off a skill", words: "skills try gallery browse edit change customise customize reset read turn off remove delete", run: () => void c.openSkills() });
  if (c.canSaveChatSkill?.()) out.push({ id: "skills.save", label: SAVE_AS_SKILL, group: "Skills", icon: "wand", sub: "Keeps how you wanted this chat's task done, to use again", words: "save skill reuse again teach learn", run: () => void c.saveChatAsSkill() });
  for (const sk of usable(s.skills ?? [])) {
    out.push({ id: `skill.${sk.name}`, label: `Skill: /${sk.name}`, group: "Skills", icon: "wand", sub: [sk.description.replace(/\s+/g, " ").trim().slice(0, 140), `from ${sourceLabel(sk.source, sk.scope)}`].filter(Boolean).join(" · "), words: "skill run slash",
      run: () => { const r = c.startSkill(sk.name); if (!r.ok) c.set({ error: r.reason }); } });
  }
  for (const x of s.convs.filter((x) => !x.archived && x.id !== conv?.id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30)) {
    out.push({ id: `open.${x.id}`, label: x.title, group: x.bot ? "Bots" : "Chats", icon: x.bot ? "agent" : "note", sub: x.bot ? x.botRole || "Bot" : "Open chat", words: "open go to", ...(x.bot ? { botId: x.id } : {}), run: () => c.open(x.id) });
  }
  return out.map((cmd) => ({ ...cmd, run: () => { try { const r = cmd.run(); if (r instanceof Promise) r.catch(fail); } catch (e) { fail(e); } } }));
}

/** What is listed before anything is typed. */
export const listedAtFirst = (cmds: PaletteCommand[]): PaletteCommand[] => cmds.filter((x) => !x.searched);

/** Commands whose label, group or extra words hold every word typed. */
export function filterCommands(cmds: PaletteCommand[], query: string): PaletteCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return cmds;
  const hay = (x: PaletteCommand) => `${x.label} ${x.group} ${x.words ?? ""} ${x.sub ?? ""}`.toLowerCase();
  const hits = cmds.filter((x) => words.every((w) => hay(x).includes(w)));
  const first = words[0];
  // A match at the start of the label comes first.
  return [...hits.filter((x) => x.label.toLowerCase().startsWith(first)), ...hits.filter((x) => !x.label.toLowerCase().startsWith(first))];
}

function PaletteDialog({ c, s, onTasks, onSearch }: { c: Controller; s: UiState; onTasks?: () => void; onSearch?: ((query: string) => void) | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // A chat can move in the results while the palette is open. Keep an explicit selection by identity, not position.
  const [sel, renderSelection] = useState<string>();
  const selection = useRef<string>();
  const setSel = (id?: string) => { selection.current = id; renderSelection(id); };
  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    c.togglePalette(false);
  };
  useFocusScope(ref, { onEscape: close, trap: true, first: "input" });
  const all = useMemo(() => paletteCommands(c, s, { onTasks }), [s]);
  const commands = filterCommands(q.trim() ? all : listedAtFirst(all), q).slice(0, 60);
  // Whatever the words find here, they may have been said in a chat: the last row looks there.
  const list = onSearch && q.trim() ? [...commands, { id: "said.search", label: `Search all chats for “${q.trim()}”`, group: "Everything said", icon: "search", run: () => onSearch(q.trim()) }] : commands;
  const indexOf = (id?: string) => id === undefined ? 0 : list.findIndex((cmd) => cmd.id === id);
  const active = indexOf(sel);
  const currentQuery = () => input.current?.value === q;
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active, q]);
  const run = (cmd: PaletteCommand | undefined) => {
    if (!cmd || closed.current || !currentQuery()) return;
    close();
    cmd.run();
  };
  let group = "";
  return (
    <div class="ag-palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} class="ag-palette" role="dialog" aria-modal="true" aria-label="Command bar">
        <input ref={input} class="ag-palette-input" type="text" role="combobox" aria-expanded="true" aria-controls="ag-palette-list" aria-autocomplete="list" aria-label="Search commands, chats, bots and skills"
          aria-activedescendant={list[active] ? `ag-pal-${active}` : undefined} placeholder="Search commands, chats, bots and skills" value={q} autoComplete="off" spellcheck={false}
          onInput={(e) => { setQ(e.currentTarget.value); setSel(); }}
          onKeyDown={(e) => {
            if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
            const index = indexOf(selection.current);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (list.length && currentQuery()) {
                const down = e.key === "ArrowDown";
                const next = index < 0 ? (down ? 0 : list.length - 1) : (index + (down ? 1 : -1) + list.length) % list.length;
                setSel(list[next]?.id);
              }
            } else if (e.key === "Home") { e.preventDefault(); if (currentQuery()) setSel(list[0]?.id); }
            else if (e.key === "End") { e.preventDefault(); if (currentQuery()) setSel(list[list.length - 1]?.id); }
            else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) run(list[index]); }
          }} />
        <div id="ag-palette-list" class="ag-palette-list" role="listbox" aria-label="Commands">
          {commands.length === 0 && <div class="muted" role="status" style={{ padding: "var(--sp-25) var(--sp-3)", fontSize: "var(--fs-sm)" }}>Nothing matches “{q}”.</div>}
          {list.map((cmd, i) => {
            const head = cmd.group !== group ? (group = cmd.group) : "";
            return (
              <>
                {head && <div class="menu-head" aria-hidden="true">{head}</div>}
                <button key={cmd.id} id={`ag-pal-${i}`} type="button" role="option" aria-selected={i === active} tabIndex={-1} class="ag-palette-item" onMouseMove={() => { if (currentQuery()) setSel(cmd.id); }} onClick={() => run(cmd)}>
                  <BotFaceOf s={s} id={cmd.botId} otherwise={<Icon name={cmd.icon} size={14} />} />
                  <span class="t" title={cmd.label} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>{cmd.label}</span>
                  {cmd.sub && <span class="muted" title={cmd.sub} style={{ fontSize: "var(--fs-meta)", maxWidth: "40%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cmd.sub}</span>}
                  {cmd.keys && <Kbd>{keyLabel(cmd.keys)}</Kbd>}
                </button>
              </>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ShortcutsDialog({ c }: { c: Controller }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = () => c.toggleShortcuts(false);
  useFocusScope(ref, { onEscape: close, trap: true, first: "button" });
  const groups = [...new Set(SHORTCUTS.map((x) => x.group))];
  return (
    <div class="ag-palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} class="ag-palette" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "var(--sp-25) var(--sp-3)" }}>
          <Icon name="keyboard" size={14} color="var(--agent)" />
          <b style={{ flex: 1, fontSize: "var(--fs-body)" }}>Keyboard shortcuts</b>
          <IconButton icon="x" label="Close keyboard shortcuts" size={14} onClick={close} />
        </div>
        <div style={{ overflow: "auto", padding: "0 var(--sp-3) var(--sp-3)" }}>
          {groups.map((g) => (
            <section aria-label={g}>
              <div class="menu-head" style={{ paddingLeft: 0 }}>{g}</div>
              <dl class="ag-shortcuts-grid" style={{ margin: 0 }}>
                {SHORTCUTS.filter((x) => x.group === g).map((x) => (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-25)", minWidth: 0 }}>
                    <dt style={{ fontSize: "var(--fs-sm)", minWidth: 0 }}>{x.label}</dt>
                    <dd style={{ margin: 0, flex: "none" }}><Kbd>{keyLabel(x.keys)}</Kbd></dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The palette and the shortcuts sheet, each shown while its flag is on. */
export function CommandPalette({ c, s, onTasks, onSearch }: { c: Controller; s: UiState; onTasks?: () => void; onSearch?: (query: string) => void }) {
  return (
    <>
      {s.paletteOpen && <PaletteDialog c={c} s={s} onTasks={onTasks} onSearch={onSearch} />}
      {s.shortcutsOpen && !s.paletteOpen && <ShortcutsDialog c={c} />}
    </>
  );
}

export { installShortcuts, shortcutFor, type WorkspaceShortcut } from "./shortcuts";
