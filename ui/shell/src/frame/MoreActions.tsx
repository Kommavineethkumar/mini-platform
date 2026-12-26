// "More actions" for the focused app's top-bar actions (docs/design/app-kinds.md § 7.5, AK17): a menu of the actions that do not
// fit in the strip, "Customise actions…" (show, hide, reorder) and "Reset to default". The default chrome's strip
// (TopbarActions.tsx) and the theme frames (frames/actions.tsx) draw their own button and open the same menu through
// `useMoreActions`. A leaf: it imports state/ modules and the kit only, so frames may reach it (see frames/registry.ts).
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { Checkbox, Dialog, Button, Icon, IconButton, MenuItem, MenuSep, Popover, Portal, formatShortcut, useListMotion } from "@mini/kit";
import type { TopbarAction } from "@mini/types/topbar";
import { lockedNow } from "../state/audience";
import { hasChoices, hideAction, moveActionTo, pressTopbarAction, resetActions, showAction, strip } from "../state/topbarActions";
import { menuActions } from "../state/topbarActionsModel";
import { appById } from "../state/store";
import { callLineShown, copyCallLine, isControlCopyKey, topbarCallLine, useCallsShown } from "./callView";
import "./topbarActions.css";

/** `Mod+N` as people read it: ⌘N on a Mac or iPad, Ctrl+N elsewhere (the kit's `formatShortcut`). */
export function shortcutLabel(sc: string): string {
  return formatShortcut(sc);
}

/** The menu's width; it opens below its button with its right edge on the button's. */
const MENU_WIDTH = 240;

/** The app whose Customize dialog was asked for from its view's own menu (ViewActions.tsx). */
export const customizing = signal<string | null>(null);

export interface MoreActions {
  /** Opens the menu under `anchor`. */
  open: (anchor: HTMLElement) => void;
  /** Whether the menu is open (the button's `aria-expanded`). */
  expanded: boolean;
  /** How many actions are in the menu. */
  count: number;
  /** The menu and the Customize dialog when open; render it beside the button. */
  element: JSX.Element;
}

/**
 * The focused app's "More actions" menu, or null while there is no action strip (no app with actions, or Mini locked). It lists
 * the actions that do not fit in the strip; with `{ all: true }` (a theme frame, which draws no strip) it lists every action the
 * person has not hidden.
 */
export function useMoreActions({ all = false }: { all?: boolean } = {}): MoreActions | null {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [customize, setCustomize] = useState(false);
  // Copy as call (labs.copycall): while the calls are shown (⌥ held on a Mac, or the show-calls toggle) each action item shows
  // its `mini call` line under its title; Return or a click copies it instead of running, and the copy key copies the focused
  // item's. Customize and Reset have no line.
  const shown = useCallsShown();
  const s = strip.value;
  const label = s ? `${s.appName} actions` : "";
  const lines = s && !s.preview && !lockedNow.value ? menuActions(s.model, all).map((a) => topbarCallLine(appById.value.get(s.appId)?.manifest, a)) : [];
  useEffect(() => {
    if (!menu || !shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isControlCopyKey(e)) return;
      const el = document.activeElement;
      const box = el?.closest("[role=menu]");
      if (!el || !box || box.getAttribute("aria-label") !== label) return;
      const line = lines[[...box.querySelectorAll('[role="menuitem"]')].indexOf(el)];
      if (line) { e.preventDefault(); e.stopPropagation(); copyCallLine(line); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menu, shown, label, lines.join("\n")]);
  if (!s || lockedNow.value) return null;
  const { model, appId, appName, preview } = s;
  const listed = menuActions(model, all);
  const press = (a: TopbarAction) => { if (!preview) void pressTopbarAction(appId, a); };
  const choose = (a: TopbarAction, i: number) => {
    setMenu(null);
    const line = shown ? lines[i] : null;
    if (line) copyCallLine(line); else press(a);
  };
  return {
    open: (anchor) => { const r = anchor.getBoundingClientRect(); setMenu({ x: r.right - MENU_WIDTH, y: r.bottom + 6 }); },
    expanded: !!menu,
    count: listed.length,
    element: (
      <>
        {menu && (
          <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`${appName} actions`} onClose={() => setMenu(null)}>
            {listed.map((a, i) => <MenuItem key={a.id} icon={a.icon} shortcut={a.shortcut ? shortcutLabel(a.shortcut) : undefined} sub={shown && lines[i] ? <span class="call-sub">{callLineShown(lines[i])}</span> : undefined} onClick={() => choose(a, i)}>{a.title}</MenuItem>)}
            {listed.length > 0 && <MenuSep />}
            <MenuItem icon="gear" onClick={() => { setMenu(null); setCustomize(true); }}>Customise actions…</MenuItem>
            <MenuItem icon="refresh" disabled={!hasChoices(appId)} onClick={() => { setMenu(null); void resetActions(appId); }}>Reset to default</MenuItem>
          </Popover>
        )}
        {/* Over the whole window: drawn in the bar, the line between two panes lay across it and took its presses. */}
        {(customize || customizing.value === appId) && <Portal><Customize appId={appId} appName={appName} onClose={() => { setCustomize(false); customizing.value = null; }} /></Portal>}
      </>
    ),
  };
}

/** Show, hide and reorder one app's actions. Changes apply at once; Reset puts back what the app declared. */
function Customize({ appId, appName, onClose }: { appId: string; appName: string; onClose: () => void }) {
  const s = strip.value;
  const all = s?.appId === appId ? s.model.all : [];
  // An action moved up or down is seen to change places with the one it passed.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, all.map((a) => a.id));
  const hidden = new Set((s?.appId === appId ? s.model.hidden : []).map((a) => a.id));
  return (
    <Dialog title="Customise actions" sub={`Choose which ${appName} actions show in the top bar, and their order. ${s?.capacity ? `The first ${s.capacity} fit; the rest are under More.` : "In a narrow window all of them are under More."}`} width={460} onClose={onClose}
      footer={<><Button kind="ghost" disabled={!hasChoices(appId)} onClick={() => void resetActions(appId)}>Reset to default</Button><span style={{ flex: 1 }} /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <ul ref={list} class="tb-cust" aria-label="Actions">
        {all.map((a, i) => (
          <li key={a.id} data-flip-key={a.id} class="tb-cust-row">
            <Icon name={a.icon} size={15} />
            <span class="tb-cust-t">
              <Checkbox checked={!hidden.has(a.id)} label={a.title} onChange={(on) => void (on ? showAction(appId, a.id) : hideAction(appId, a.id))} />
            </span>
            <IconButton icon="up" label={`Move ${a.title} up`} disabled={i === 0} onClick={() => void moveActionTo(appId, a.id, i - 1)} />
            <IconButton icon="down" label={`Move ${a.title} down`} disabled={i === all.length - 1} onClick={() => void moveActionTo(appId, a.id, i + 1)} />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
