import { Button, IconButton, MenuItem, MenuSep, Popover, shortcutTitle } from "@mini/kit";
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
}

/** Where a More row goes: a Builder pane, or the Start screen for another app. */
export type MoreTarget = Pane | "start" | "keys";
export interface MoreRow { label: string; to: MoreTarget; dev?: true }

/** The More menu (build plan §2): rows that do not apply are left out, never shown disabled. At most 10 rows. */
export function moreRows(scope: MoreScope): MoreRow[] {
  const rows: (MoreRow | false)[] = [
    scope.visual && { label: "Edit the page", to: "visual" },
    { label: "Home widget", to: "widget" },
    scope.bot && { label: "Try the bot", to: "bot" },
    { label: "Check before sharing", to: "readiness" },
    { label: "What it can access", to: "problems" },
    { label: "Export a copy", to: "ship" },
    scope.org && { label: "Share with my team", to: "workshop" },
    // Templates and the older ways to start (plan review item 12b) are on the Start screen, one row away from here.
    { label: "Start another app", to: "start" },
    { label: "Keyboard shortcuts", to: "keys" },
    { label: "Code", to: "code", dev: true },
  ];
  return rows.filter((r): r is MoreRow => r !== false);
}

const MENU_WIDTH = 240;

export interface HeaderProps {
  name: string;
  onRename: (name: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  scope: MoreScope;
  onOpen: (to: MoreTarget) => void;
  /** The Publish button and its menu (PublishMenu.tsx). */
  publish: ComponentChildren;
}

/**
 * The working screen's header: the app name, Undo, Redo, More and Publish. Five controls, Publish the only filled one. Undo and
 * Redo are words, not arrows: arrows read as back and forward, and the kit's curved arrows are the Reload glyph.
 */
export function Header(p: HeaderProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const rows = moreRows(p.scope);
  const everyday = rows.filter((r) => !r.dev);
  const dev = rows.filter((r) => r.dev);
  const pick = (to: MoreTarget) => () => { setMenu(null); p.onOpen(to); };
  return (
    <header class="bd-work-head">
      <AppName name={p.name} onRename={p.onRename} />
      <span class="grow" />
      <Button kind="ghost" size="sm" label="Undo" title={shortcutTitle("Undo the last change", "Mod+Z")} disabled={!p.canUndo} onClick={p.onUndo}>Undo</Button>
      <Button kind="ghost" size="sm" label="Redo" title={shortcutTitle("Redo", "Shift+Mod+Z")} disabled={!p.canRedo} onClick={p.onRedo}>Redo</Button>
      <IconButton icon="more" label="More" haspopup="menu" expanded={Boolean(menu)}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
        }} />
      {p.publish}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More" onClose={() => setMenu(null)}>
          {everyday.map((r) => <MenuItem key={r.label} onClick={pick(r.to)}>{r.label}</MenuItem>)}
          {dev.length > 0 && (
            <>
              <MenuSep />
              {/* biome-ignore lint/a11y/useSemanticElements: a group of menu items is ARIA's menu pattern; a fieldset is for form fields */}
              <div role="group" aria-label="For developers">
                <div class="bd-menu-cap" aria-hidden="true">For developers</div>
                {dev.map((r) => <MenuItem key={r.label} onClick={pick(r.to)}>{r.label}</MenuItem>)}
              </div>
            </>
          )}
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
  return (
    <button type="button" ref={(button) => {
      // Only the keyboard close owns focus. A click or Tab away keeps its own destination.
      if (button && editState.current === "restore") {
        editState.current = "closed";
        button.focus({ preventScroll: true });
      }
    }} class="bd-work-name ell" aria-label="App name" title={`Rename ${name}`} onClick={() => setEditing(true)}>
      {name}
    </button>
  );
}
