// The command palette (⌘K), the keyboard shortcuts sheet (⌘/) and the workspace's global shortcuts.
import { chatMarkdown, copyMarkdown, downloadMarkdown, exportFileName } from "./export";
import { Icon, IconButton, Kbd, useFocusScope } from "@mini/kit";
import { BotFaceOf } from "./BotFace";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BUILTIN_TEMPLATES } from "../core/templates";
import { INTERACTION_MODES, type Mode } from "../core/types";
import { modelKey } from "../platform/common";
import { openView } from "./common";
import type { ChatFilter, Controller, UiState } from "./controller";

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: string;
  sub?: string;
  keys?: string;
  /** Extra words the filter matches. */
  words?: string;
  /** The bot this command opens: its row shows that bot's avatar in place of the icon. */
  botId?: string;
  run: () => unknown;
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
/** "mod+shift+b" as the person's keyboard writes it. */
export function keyLabel(keys: string, mac = isMac()): string {
  return keys.split("+").map((k) => (k === "mod" ? (mac ? "⌘" : "Ctrl") : k === "shift" ? (mac ? "⇧" : "Shift") : k === "alt" ? (mac ? "⌥" : "Alt") : k.length === 1 ? k.toUpperCase() : k[0]!.toUpperCase() + k.slice(1))).join(mac ? "" : "+");
}

export const SHORTCUTS: readonly { keys: string; label: string; group: string }[] = [
  { keys: "mod+k", label: "Open the command palette", group: "Workspace" },
  { keys: "mod+/", label: "Show keyboard shortcuts", group: "Workspace" },
  { keys: "mod+i", label: "Show or hide the inspector", group: "Workspace" },
  { keys: "mod+shift+b", label: "Open Bot Studio", group: "Workspace" },
  { keys: "mod+shift+m", label: "Open memory", group: "Workspace" },
  { keys: "mod+shift+y", label: "Cycle Act, Plan and Review", group: "Workspace" },
  { keys: "mod+shift+e", label: "Copy this chat as Markdown", group: "Workspace" },
  { keys: "mod+shift+[", label: "Previous branch of this chat", group: "Workspace" },
  { keys: "mod+shift+]", label: "Next branch of this chat", group: "Workspace" },
  { keys: "mod+alt+up", label: "Previous chat", group: "Chats" },
  { keys: "mod+alt+down", label: "Next chat", group: "Chats" },
  { keys: "mod+shift+o", label: "New chat", group: "Chats" },
  { keys: "mod+shift+w", label: "New worktree thread (own branch and folder)", group: "Chats" },
  { keys: "mod+shift+d", label: "Show the changes (git status and diff)", group: "Workspace" },
  { keys: "mod+shift+l", label: "Show this chat's timeline", group: "Workspace" },
  { keys: "mod+shift+enter", label: "Review the request the run is waiting on", group: "Run" },
  { keys: "mod+.", label: "Stop the run", group: "Run" },
  { keys: "enter", label: "Send (queues or steers while a run is going)", group: "Composer" },
  { keys: "alt+enter", label: "Send the other way (steer instead of queue, or queue instead of steer)", group: "Composer" },
  { keys: "shift+enter", label: "New line", group: "Composer" },
  { keys: "alt+up", label: "Move a focused queued message up (alt+down: down)", group: "Composer" },
  { keys: "/", label: "Commands, templates and skills", group: "Composer" },
  { keys: "@", label: "Mention a bot, skill, memory or file", group: "Composer" },
];

const IMODE_LABEL = { act: "Act", plan: "Plan", review: "Review" } as const;
const IMODE_ICON = { act: "play", plan: "list", review: "eye" } as const;
const MODE_LABEL: Record<Mode, string> = { ask: "Ask", full: "Full", read: "Read" };
const FILTERS: [ChatFilter, string][] = [["all", "all chats"], ["bots", "bots"], ["running", "running chats"], ["unread", "unread chats"]];

/** The open chat out of the app: onto the clipboard, or (with what each run did) into a `.md` file. */
export async function exportChat(c: Controller, how: "copy" | "file"): Promise<void> {
  const conv = c.state.conv;
  const r = how === "file"
    ? downloadMarkdown(chatMarkdown(c.state, { steps: true }), exportFileName(conv?.title), "this chat")
    : await copyMarkdown(chatMarkdown(c.state), "this chat");
  c.set(r.ok ? { info: r.message, error: undefined } : { error: r.message });
}

/** Everything the palette can do right now, in the order it lists them. */
export function paletteCommands(c: Controller, s: UiState, o: { onTasks?: () => void } = {}): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  const conv = s.conv;
  const fail = (e: unknown) => c.set({ error: e instanceof Error ? e.message : String(e) });
  out.push({ id: "chat.new", label: "New chat", group: "Chats", icon: "plus", run: () => c.newChat() });
  out.push({ id: "bot.new", label: "New bot…", group: "Bots", icon: "agent", words: "create bot studio", run: () => c.openBotStudio() });
  out.push({ id: "tasks", label: "Open Tasks", group: "Workspace", icon: "list", words: "runs usage", run: () => (o.onTasks ? o.onTasks() : openView(c, { view: "tasks", slot: "full-page" })) });
  out.push({ id: "memory", label: "Open memory", group: "Workspace", icon: "note", keys: "mod+shift+m", run: () => c.openMemory() });
  out.push({ id: "inspector", label: s.inspectorOpen ? "Hide the inspector" : "Show the inspector", group: "Workspace", icon: "sidebar", keys: "mod+i", words: "run plan files context", run: () => c.toggleInspector() });
  out.push({ id: "inspector.changes", label: "Show the changes", group: "Workspace", icon: "branch", keys: "mod+shift+d", words: "git diff status stage commit files", run: () => c.toggleInspector(true, "files") });
  out.push({ id: "inspector.timeline", label: "Show this chat's timeline", group: "Workspace", icon: "clock", keys: "mod+shift+l", words: "history events approvals", run: () => c.toggleInspector(true, "timeline") });
  if (c.mini.git) out.push({ id: "chat.worktree", label: "New worktree thread…", group: "Chats", icon: "branch", keys: "mod+shift+w", words: "git branch isolated parallel", run: () => c.set({ worktreeDialog: true }) });
  if (conv?.worktree || c.mini.git) out.push({ id: "terminal.here", label: conv?.worktree ? `Open a terminal in ${conv.worktree.branch}` : "Open a terminal in the workspace", group: "This chat", icon: "term", words: "shell worktree", run: () => c.openTerminalHere() });
  if (c.waitingRequest()) out.push({ id: "run.review", label: "Review the request the run is waiting on", group: "Run", icon: "shield", keys: "mod+shift+enter", words: "approve allow permission", run: () => c.reviewWaitingRequest() });
  out.push({ id: "inspector.context", label: "Inspect context, pins and rules", group: "Workspace", icon: "layers", words: "tokens breakdown permission", run: () => c.toggleInspector(true, "context") });
  out.push({ id: "shortcuts", label: "Keyboard shortcuts", group: "Workspace", icon: "keyboard", keys: "mod+/", run: () => c.toggleShortcuts(true) });
  for (const m of INTERACTION_MODES) {
    out.push({ id: `imode.${m}`, label: `Switch to ${IMODE_LABEL[m]}`, group: "Mode", icon: IMODE_ICON[m], sub: s.interactionMode === m ? "Current" : undefined, words: "interaction mode", run: () => c.setInteractionMode(m) });
  }
  for (const m of ["ask", "full", "read"] as Mode[]) {
    out.push({ id: `mode.${m}`, label: `Permissions: ${MODE_LABEL[m]}`, group: "Mode", icon: "shield", sub: s.mode === m ? "Current" : undefined, words: "permission mode", run: () => c.setMode(m) });
  }
  if (s.session.running) out.push({ id: "run.stop", label: "Stop the run", group: "Run", icon: "stop", keys: "mod+.", run: () => c.stop() });
  if (conv) {
    if (!s.session.running) out.push({ id: "chat.compact", label: "Summarize older messages", group: "This chat", icon: "layers", words: "compact context", run: () => c.compact() });
    out.push({ id: "chat.fork", label: "Fork this chat", group: "This chat", icon: "split", words: "copy duplicate", run: () => c.forkChat() });
    out.push({ id: "chat.export.copy", label: "Copy this chat as Markdown", group: "This chat", icon: "copy", keys: "mod+shift+e", words: "export share", run: () => exportChat(c, "copy") });
    out.push({ id: "chat.export.file", label: "Save this chat as a Markdown file", group: "This chat", icon: "doc", words: "export download with steps", run: () => exportChat(c, "file") });
    out.push({ id: "chat.rename", label: "Rename this chat", group: "This chat", icon: "edit", run: () => c.startRename(conv.id) });
    out.push({ id: "chat.pin", label: conv.pinned ? "Unpin this chat" : "Pin this chat", group: "This chat", icon: "pin", run: () => c.pin(conv.id, !conv.pinned) });
    if (conv.bot) out.push({ id: "bot.studio", label: `Open Bot Studio for ${conv.title}`, group: "Bots", icon: "wand", keys: "mod+shift+b", run: () => c.openBotStudio(conv.id) });
    for (const b of conv.branches ?? []) {
      if (b.id !== conv.activeBranchId) out.push({ id: `branch.${b.id}`, label: `Switch to branch: ${b.label}`, group: "This chat", icon: "branch", run: () => c.switchChatBranch(b.id) });
    }
  }
  for (const [f, name] of FILTERS) {
    if (f !== s.chatFilter) out.push({ id: `filter.${f}`, label: `Show ${name}`, group: "Chats", icon: "filter", run: () => c.setChatFilter(f) });
  }
  for (const m of s.models) {
    const key = modelKey(m);
    out.push({ id: `model.${key}`, label: `Use model: ${m.name ?? m.id}`, group: "Models", icon: "cpu", sub: key === s.model ? "Current" : m.provider, run: () => c.setModel(key) });
  }
  const seen = new Set<string>();
  for (const t of [...(s.templates ?? []), ...BUILTIN_TEMPLATES]) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    out.push({ id: `tpl.${t.name}`, label: `Template: /${t.name}`, group: "Templates", icon: "doc", sub: t.description, run: () => c.set({ prefill: { text: `/${t.name} `, n: (c.state.prefill?.n ?? 0) + 1 } }) });
  }
  for (const x of s.convs.filter((x) => !x.archived && x.id !== conv?.id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30)) {
    out.push({ id: `open.${x.id}`, label: x.title, group: x.bot ? "Bots" : "Chats", icon: x.bot ? "agent" : "note", sub: x.bot ? x.botRole || "Bot" : "Open chat", words: "open go to", ...(x.bot ? { botId: x.id } : {}), run: () => c.open(x.id) });
  }
  return out.map((cmd) => ({ ...cmd, run: () => { try { const r = cmd.run(); if (r instanceof Promise) r.catch(fail); } catch (e) { fail(e); } } }));
}

/** Commands whose label, group or extra words hold every word typed. */
export function filterCommands(cmds: PaletteCommand[], query: string): PaletteCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return cmds;
  const hay = (x: PaletteCommand) => `${x.label} ${x.group} ${x.words ?? ""} ${x.sub ?? ""}`.toLowerCase();
  const hits = cmds.filter((x) => words.every((w) => hay(x).includes(w)));
  const first = words[0]!;
  // A match at the start of the label comes first.
  return [...hits.filter((x) => x.label.toLowerCase().startsWith(first)), ...hits.filter((x) => !x.label.toLowerCase().startsWith(first))];
}

function PaletteDialog({ c, s, onTasks }: { c: Controller; s: UiState; onTasks?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const close = () => c.togglePalette(false);
  useFocusScope(ref, { onEscape: close, trap: true, first: "input" });
  const all = useMemo(() => paletteCommands(c, s, { onTasks }), [s]);
  const list = filterCommands(all, q).slice(0, 60);
  const active = Math.min(sel, Math.max(0, list.length - 1));
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active, q]);
  const run = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    close();
    cmd.run();
  };
  let group = "";
  return (
    <div class="ag-palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} class="ag-palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input class="ag-palette-input" type="text" role="combobox" aria-expanded="true" aria-controls="ag-palette-list" aria-autocomplete="list" aria-label="Search commands, chats and bots"
          aria-activedescendant={list[active] ? `ag-pal-${active}` : undefined} placeholder="Search commands, chats and bots" value={q} autoComplete="off" spellcheck={false}
          onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (list.length) setSel((active + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); }
            else if (e.key === "Home") { e.preventDefault(); setSel(0); }
            else if (e.key === "End") { e.preventDefault(); setSel(list.length - 1); }
            else if (e.key === "Enter") { e.preventDefault(); run(list[active]); }
          }} />
        <div id="ag-palette-list" class="ag-palette-list" role="listbox" aria-label="Commands">
          {list.length === 0 && <div class="muted" role="status" style={{ padding: "10px 12px", fontSize: "var(--fs-sm)" }}>Nothing matches “{q}”.</div>}
          {list.map((cmd, i) => {
            const head = cmd.group !== group ? (group = cmd.group) : "";
            return (
              <>
                {head && <div class="menu-head" aria-hidden="true">{head}</div>}
                <button key={cmd.id} id={`ag-pal-${i}`} type="button" role="option" aria-selected={i === active} tabIndex={-1} class="ag-palette-item" onMouseMove={() => i !== active && setSel(i)} onClick={() => run(cmd)}>
                  <BotFaceOf s={s} id={cmd.botId} otherwise={<Icon name={cmd.icon} size={13} />} />
                  <span class="t" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>{cmd.label}</span>
                  {cmd.sub && <span class="muted" style={{ fontSize: "var(--fs-meta)", maxWidth: "40%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cmd.sub}</span>}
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
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px" }}>
          <Icon name="keyboard" size={14} color="var(--agent)" />
          <b style={{ flex: 1, fontSize: "var(--fs-body)" }}>Keyboard shortcuts</b>
          <IconButton icon="x" label="Close keyboard shortcuts" size={13} onClick={close} />
        </div>
        <div style={{ overflow: "auto", padding: "0 12px 12px" }}>
          {groups.map((g) => (
            <section aria-label={g}>
              <div class="menu-head" style={{ paddingLeft: 0 }}>{g}</div>
              <dl class="ag-shortcuts-grid" style={{ margin: 0 }}>
                {SHORTCUTS.filter((x) => x.group === g).map((x) => (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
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
export function CommandPalette({ c, s, onTasks }: { c: Controller; s: UiState; onTasks?: () => void }) {
  return (
    <>
      {s.paletteOpen && <PaletteDialog c={c} s={s} onTasks={onTasks} />}
      {s.shortcutsOpen && !s.paletteOpen && <ShortcutsDialog c={c} />}
    </>
  );
}

/** What a key press asks of the workspace, if anything (all need ⌘ or Ctrl, so typing is never taken). */
export type WorkspaceShortcut =
  | "palette" | "shortcuts" | "inspector" | "studio" | "memory" | "stop" | "mode" | "export" | "branch-prev" | "branch-next"
  | "chat-prev" | "chat-next" | "chat-new" | "worktree" | "changes" | "timeline" | "review";

export function shortcutFor(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">): WorkspaceShortcut | undefined {
  if (e.isComposing || !(e.metaKey || e.ctrlKey)) return undefined;
  const k = e.key.toLowerCase();
  // ⌘⌥↑ / ⌘⌥↓ (Ctrl+Alt elsewhere) walk the chat list; no other chord uses Alt, so typing with AltGr is never taken.
  if (e.altKey) return !e.shiftKey && k === "arrowup" ? "chat-prev" : !e.shiftKey && k === "arrowdown" ? "chat-next" : undefined;
  if (e.shiftKey) {
    return k === "b" ? "studio" : k === "m" ? "memory" : k === "y" ? "mode" : k === "e" ? "export" : k === "[" || k === "{" ? "branch-prev" : k === "]" || k === "}" ? "branch-next"
      : k === "o" ? "chat-new" : k === "w" ? "worktree" : k === "d" ? "changes" : k === "l" ? "timeline" : k === "enter" ? "review" : undefined;
  }
  return k === "k" ? "palette" : k === "/" ? "shortcuts" : k === "i" ? "inspector" : k === "." ? "stop" : undefined;
}

/** Listen for the workspace's shortcuts. Returns a function that stops listening. */
export function installShortcuts(c: Controller, target: Pick<Document, "addEventListener" | "removeEventListener"> = document): () => void {
  const on = (ev: Event) => {
    const e = ev as KeyboardEvent;
    const what = shortcutFor(e);
    if (!what) return;
    if (what === "stop" && !c.state.session.running) return;
    if ((what === "export" || what === "branch-prev" || what === "branch-next") && !c.state.conv) return;
    if (what === "review" && !c.waitingRequest()) return;
    if (what === "worktree" && !c.mini.git) return;
    e.preventDefault();
    if (what === "palette") c.togglePalette();
    else if (what === "shortcuts") c.toggleShortcuts();
    else if (what === "inspector") c.toggleInspector();
    else if (what === "studio") c.openBotStudio(c.state.conv?.bot ? c.state.conv.id : undefined);
    else if (what === "memory") void c.openMemory();
    else if (what === "mode") c.cycleInteractionMode();
    else if (what === "export") void exportChat(c, "copy");
    else if (what === "branch-prev" || what === "branch-next") void c.stepChatBranch(what === "branch-next" ? 1 : -1);
    else if (what === "chat-prev" || what === "chat-next") void c.stepChat(what === "chat-next" ? 1 : -1);
    else if (what === "chat-new") c.newChat();
    else if (what === "worktree") c.set({ worktreeDialog: true });
    else if (what === "changes") c.toggleInspector(true, "files");
    else if (what === "timeline") c.toggleInspector(true, "timeline");
    else if (what === "review") c.reviewWaitingRequest();
    else c.stop();
  };
  target.addEventListener("keydown", on);
  return () => target.removeEventListener("keydown", on);
}
