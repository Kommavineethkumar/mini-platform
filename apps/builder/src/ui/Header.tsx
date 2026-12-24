import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, shortcutTitle } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { MAX_NAME } from "../core/draftCreate";
import type { Pane } from "./App";

/** What decides which More rows apply to the draft that is open. */
export interface MoreScope {
  /** The draft is a page made in the visual editor. */
  visual: boolean;
  /** The draft has a bot surface. */
  bot: boolean;
  /** Builder runs inside an organisation, so the team Workshop is there. */
  org: boolean;
  /**
   * The open draft is an html app and Mini can open other apps: "Send to…" offers Get feedback in a session (Creative) and Put
   * on a board (Canvas). A page made in the visual editor is never an html app, so this and "Edit the page" never both show.
   */
  send?: boolean;
  /**
   * The draft is an app made by describing it. "About this app" answers what the studio's widget, readiness, access and export
   * panes did for it, so those are not listed; the panes stay reachable from Code.
   */
  app?: boolean;
  /** There is nothing made yet (the first version is being made, or it failed): only the rows that need no app are shown. */
  empty?: boolean;
}

/** Where "Send to…" sends the open app (core/handoff.ts), with the same words and icons Canvas and Creative use. */
export const SEND_ROWS: readonly { label: string; to: "creative" | "canvas"; icon: string }[] = [
  { label: "Get feedback in a session", to: "creative", icon: "users" },
  { label: "Put on a board", to: "canvas", icon: "note" },
];

/** Where a More row goes: a Builder pane, or the Start screen for another app. */
export type MoreTarget = Pane | "start" | "keys" | "send" | "about";
export interface MoreRow { label: string; to: MoreTarget; icon?: string; dev?: true }

/**
 * The More menu (build plan §2): rows that do not apply are left out, never shown disabled. At most 10 rows. Your apps and a
 * new app are the header's own Apps button, so they have no row here.
 */
export function moreRows(scope: MoreScope): MoreRow[] {
  if (scope.empty) return [{ label: "Keyboard shortcuts", to: "keys", icon: "keyboard" }];
  if (scope.app) {
    const rows: (MoreRow | false)[] = [
      { label: "About this app", to: "about", icon: "info" },
      scope.org && { label: "Share with my team", to: "workshop", icon: "users" },
      scope.send === true && { label: "Send to…", to: "send", icon: "send" },
      { label: "Keyboard shortcuts", to: "keys", icon: "keyboard" },
      { label: "Code", to: "code", icon: "code", dev: true },
      { label: "Export the project", to: "ship", icon: "download", dev: true },
    ];
    return rows.filter((r): r is MoreRow => r !== false);
  }
  const rows: (MoreRow | false)[] = [
    scope.visual && { label: "Edit the page", to: "visual", icon: "edit" },
    { label: "Home widget", to: "widget", icon: "layers" },
    scope.bot && { label: "Try the bot", to: "bot", icon: "agent" },
    { label: "Check before sharing", to: "readiness", icon: "check" },
    { label: "What it can access", to: "problems", icon: "shield" },
    { label: "Export a copy", to: "ship", icon: "download" },
    scope.org && { label: "Share with my team", to: "workshop", icon: "users" },
    scope.send === true && !scope.visual && { label: "Send to…", to: "send", icon: "send" },
    { label: "Keyboard shortcuts", to: "keys", icon: "keyboard" },
    { label: "Code", to: "code", icon: "code", dev: true },
  ];
  return rows.filter((r): r is MoreRow => r !== false);
}

const MENU_WIDTH = 240;

export interface HeaderProps {
  name: string;
  onRename: (name: string) => void;
  /** Which version is on screen, in words ("Version 3"). Absent before there is one. */
  version?: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  scope: MoreScope;
  onOpen: (to: MoreTarget) => void;
  /** The Publish button and its menu (PublishMenu.tsx). */
  publish: ComponentChildren;
  /** Send the open app to Creative or Canvas ("Send to…", core/handoff.ts). */
  onSend?: (to: "creative" | "canvas") => void;
}

/**
 * The working screen's header: Apps (back to Start, where the other apps and a new one are), the app name with its version,
 * Undo, Redo, More and Publish. Publish is the only filled one. Undo and Redo are words, not arrows: arrows read as back and
 * forward, and the kit's curved arrows are the Reload glyph. Undo, Redo and Publish wait for an app to use them on.
 */
export function Header(p: HeaderProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // "Send to…" shows its rows in place of the menu's (SIMPLE_FIRST: the kit has no submenu); Back returns.
  const [sending, setSending] = useState(false);
  const rows = moreRows(p.scope);
  const everyday = rows.filter((r) => !r.dev);
  const dev = rows.filter((r) => r.dev);
  const pick = (to: MoreTarget) => () => {
    if (to === "send") { setSending(true); return; }
    setMenu(null); p.onOpen(to);
  };
  const close = () => { setMenu(null); setSending(false); };
  return (
    <header class="bd-work-head">
      <Button kind="ghost" size="sm" class="bd-work-apps" label="Apps" title="Your apps, and a new one" onClick={pick("start")}><Icon name="left" size={14} /><span class="bd-work-apps-word">Apps</span></Button>
      <span class="bd-work-id">
        <AppName name={p.name} onRename={p.onRename} />
        {p.version && <span class="bd-work-version muted num">{p.version}</span>}
      </span>
      <span class="grow" />
      {!p.scope.empty && (
        <>
          <Button kind="ghost" size="sm" label="Undo" title={shortcutTitle("Undo the last change", "Mod+Z")} disabled={!p.canUndo} onClick={p.onUndo}>Undo</Button>
          <Button kind="ghost" size="sm" label="Redo" title={shortcutTitle("Redo", "Shift+Mod+Z")} disabled={!p.canRedo} onClick={p.onRedo}>Redo</Button>
        </>
      )}
      <IconButton icon="more" label="More" haspopup="menu" expanded={Boolean(menu)}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setSending(false);
          setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
        }} />
      {!p.scope.empty && p.publish}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={sending ? "Send to" : "More"} onClose={close}>
          {sending ? (
            <>
              <MenuItem icon="left" onClick={() => setSending(false)}>Back</MenuItem>
              <MenuSep />
              {SEND_ROWS.map((r) => <MenuItem key={r.to} icon={r.icon} onClick={() => { close(); p.onSend?.(r.to); }}>{r.label}</MenuItem>)}
            </>
          ) : <>
          {everyday.map((r) => <MenuItem key={r.label} icon={r.icon} onClick={pick(r.to)}>{r.label}</MenuItem>)}
          {dev.length > 0 && (
            <>
              <MenuSep />
              {/* biome-ignore lint/a11y/useSemanticElements: a group of menu items is ARIA's menu pattern; a fieldset is for form fields */}
              <div role="group" aria-label="For developers">
                <div class="bd-menu-cap" aria-hidden="true">For developers</div>
                {dev.map((r) => <MenuItem key={r.label} icon={r.icon} onClick={pick(r.to)}>{r.label}</MenuItem>)}
              </div>
            </>
          )}
          </>}
        </Popover>
      )}
    </header>
  );
}

/** The app name as a button; pressing it turns it into a field. Enter or leaving the field keeps the name, Escape drops it. */
function AppName({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // Enter (or Escape) closes the field, and a browser may then send blur as well: only the first close counts.
  const editState = useRef<"closed" | "editing" | "restore">("closed");
  useEffect(() => {
    if (!editing) return;
    editState.current = "editing";
    field.current?.focus();
    field.current?.select();
  }, [editing]);
  const close = (keep: boolean, fromKey = false) => {
    if (editState.current !== "editing") return;
    editState.current = fromKey ? "restore" : "closed";
    const next = field.current?.value.trim() ?? "";
    setEditing(false);
    if (keep && next && next !== name) onRename(next);
  };
  if (editing) {
    return (
      <input ref={field} class="inp bd-work-name bd-work-name-in" aria-label="App name" defaultValue={name} maxLength={MAX_NAME}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); close(true, true); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false, true); }
        }}
        onBlur={() => close(true)} />
    );
  }
  // The name is the screen's heading and its own label, so a screen reader says which app is open.
  return (
    <h1 class="bd-work-h">
      <button type="button" ref={(button) => {
        // Only the keyboard close owns focus. A click or Tab away keeps its own destination.
        if (button && editState.current === "restore") {
          editState.current = "closed";
          button.focus({ preventScroll: true });
        }
      }} class="bd-work-name ell" title={`Rename ${name}`} onClick={() => setEditing(true)}>
        {name}
      </button>
    </h1>
  );
}
