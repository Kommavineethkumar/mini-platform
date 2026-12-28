import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, shortcutTitle } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { AppFace } from "../core/appIcon";
import { FaceTile } from "./AppFace";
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
  /** Builder is open where there are teammates to show the app to (ui/TeamDialog.tsx); "shown" when they have it already. */
  team?: "show" | "shown";
  /** The app is a copy of one that this teammate shows, and can be suggested to them. */
  suggestTo?: string;
  /** What the app was made from ("note"), when it can be opened again (core/seed.ts). */
  from?: string;
  /** Move or copy to another workspace: it is not switched off, and the person has another one. */
  carry?: boolean;
  /** The app is kept, so it can be kept as a starter for new ones (ui/useStarters.tsx). */
  starter?: boolean;
  /** There is nothing made yet (the first version is being made, or it failed): only the rows that need no app are shown. */
  empty?: boolean;
}

/** Where "Send to…" sends the open app (core/handoff.ts), with the same words and icons Canvas and Creative use. */
export const SEND_ROWS: readonly { label: string; to: "creative" | "canvas"; icon: string }[] = [
  { label: "Get feedback in a session", to: "creative", icon: "users" },
  { label: "Put on a board", to: "canvas", icon: "grid" },
];

/** Where a More row goes: a Builder pane, or the Start screen for another app. */
export type MoreTarget = Pane | "start" | "keys" | "send" | "about" | "team" | "origin" | "carry" | "starter" | "history";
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
      { label: "History", to: "history", icon: "history" },
      scope.from !== undefined && { label: `Open the ${scope.from} it came from`, to: "origin", icon: "link" },
      scope.team !== undefined && { label: scope.team === "shown" ? "What the team says" : scope.suggestTo ? `Suggest to ${scope.suggestTo}…` : "Show to the team…", to: "team", icon: "chat" },
      scope.org && { label: "Project reviews", to: "workshop", icon: "users" },
      scope.send === true && { label: "Send to…", to: "send", icon: "send" },
      scope.carry === true && { label: "Move or copy to another workspace…", to: "carry", icon: "layers" },
      scope.starter === true && { label: "Keep as a starter…", to: "starter", icon: "grid" },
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
    scope.org && { label: "Project reviews", to: "workshop", icon: "users" },
    scope.send === true && !scope.visual && { label: "Send to…", to: "send", icon: "send" },
    { label: "Keyboard shortcuts", to: "keys", icon: "keyboard" },
    { label: "Code", to: "code", icon: "code", dev: true },
  ];
  return rows.filter((r): r is MoreRow => r !== false);
}

const MENU_WIDTH = 240;

export interface HeaderProps {
  name: string;
  /** The app's icon, beside its name. Absent before there is an app. */
  face?: AppFace;
  /** Opens Name and icon (NameIcon.tsx). */
  onName: () => void;
  /** App first: where the stage puts how the app is shown (Try it, Edit, Map), in the middle of the header. */
  middle?: (el: HTMLElement | null) => void;
  /** Which version is on screen, in words ("Version 3"). Absent before there is one. */
  version?: string;
  /** Said beside it when people have another one: "version 3 is published". */
  live?: string;
  /** Opens History (VersionHistory.tsx). */
  onVersion?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  scope: MoreScope;
  onOpen: (to: MoreTarget) => void;
  /** The Publish button and its menu (PublishMenu.tsx). */
  publish: ComponentChildren;
  /** The Share button (ShareButton.tsx). Absent where Mini cannot share: Builder open on its own. */
  share?: ComponentChildren;
  /** The Vibe check button (Styles.tsx `VibeButton`), once there is an app. */
  vibe?: ComponentChildren;
  /** Send the open app to Creative or Canvas ("Send to…", core/handoff.ts). */
  onSend?: (to: "creative" | "canvas") => void;
  /** Put a link to the open app on a Board task. Absent where Mini is not there, and for an app that is not kept yet. */
  onToTask?: () => void;
}

/**
 * The working screen's header: Apps (back to Start, where the other apps and a new one are), the app name with its version,
 * Undo, Redo, More, Vibe check, Share and Publish. Publish is the only filled one. Undo and Redo are words, not arrows: arrows read as back and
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
        <AppName name={p.name} {...(p.face ? { face: p.face } : {})} onName={p.onName} />
        {p.version && <button type="button" class="bd-work-version muted num" aria-haspopup="dialog" onClick={p.onVersion} disabled={!p.onVersion}
          title={p.live ? `People go on using theirs until you publish. ${p.live.charAt(0).toUpperCase()}${p.live.slice(1)}. Press to see every version.` : shortcutTitle("See every version", "H")}>{p.version}{p.live && <span class="bd-work-live">{`, ${p.live}`}</span>}</button>}
      </span>
      {p.middle ? <><span class="grow" /><span class="bd-work-mode" ref={p.middle} /><span class="grow" /></> : <span class="grow" />}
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
      {!p.scope.empty && p.vibe}
      {!p.scope.empty && p.share}
      {!p.scope.empty && p.publish}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={sending ? "Send to" : "More"} onClose={close}>
          {sending ? (
            <>
              <MenuItem icon="left" onClick={() => setSending(false)}>Back</MenuItem>
              <MenuSep />
              {SEND_ROWS.map((r) => <MenuItem key={r.to} icon={r.icon} onClick={() => { close(); p.onSend?.(r.to); }}>{r.label}</MenuItem>)}
              {p.onToTask && <MenuItem icon={TASK_LINK_ICON} onClick={() => { close(); p.onToTask?.(); }}>{TASK_LINK_LABEL}</MenuItem>}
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

/** The app's icon and name as one button, which opens Name and icon. */
function AppName({ name, face, onName }: { name: string; face?: AppFace; onName: () => void }) {
  // The name is the screen's heading and its own label, so a screen reader says which app is open.
  return (
    <h1 class="bd-work-h">
      <button type="button" class="bd-work-name" title="Change the name and icon" aria-haspopup="dialog" onClick={onName}>
        {face && <FaceTile face={face} size={22} />}
        <span class="ell">{name}</span>
      </button>
    </h1>
  );
}
