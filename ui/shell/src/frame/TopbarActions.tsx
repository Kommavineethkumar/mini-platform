// The fixed top-bar action strip (docs/design/app-kinds.md § 7.5, AK17): the focused app's own commands as a compact toolbar in the
// top band. Icon buttons in one tab stop (arrow keys move inside, Home and End jump), "More" for what does not fit and for
// "Customize actions…" (show, hide, reorder) and "Reset to default". Not drawn while Mini is locked. State: state/topbarActions.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Checkbox, Dialog, Button, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { shortcutMatches, type TopbarAction } from "@mini/types/topbar";
import { lockedNow } from "../state/audience";
import { paletteOpen } from "../state/store";
import { hasChoices, hideAction, moveActionTo, pressTopbarAction, resetActions, running, showAction, strip, wireTopbarActions } from "../state/topbarActions";
import "./topbarActions.css";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
/** `Mod+N` as people read it: ⌘N on a Mac, Ctrl+N elsewhere. */
export function shortcutLabel(sc: string): string {
  return sc.split("+").map((p) => (p === "Mod" ? (MAC ? "⌘" : "Ctrl") : p === "Shift" ? (MAC ? "⇧" : "Shift") : p === "Alt" ? (MAC ? "⌥" : "Alt") : p === "Ctrl" ? (MAC ? "⌃" : "Ctrl") : p === "Super" ? (MAC ? "⌘" : "Win") : p.toUpperCase())).join(MAC ? "" : "+");
}
const tip = (a: TopbarAction) => (a.shortcut ? `${a.title} (${shortcutLabel(a.shortcut)})` : a.title);

export function TopbarActions() {
  useEffect(() => { wireTopbarActions(); }, []);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [customize, setCustomize] = useState(false);
  const [cur, setCur] = useState(0);
  const bar = useRef<HTMLDivElement>(null);

  // Shortcuts declared by the focused app work while the shell has the keyboard (keys pressed inside an app frame never reach it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = strip.peek();
      if (!s || s.preview || e.defaultPrevented || lockedNow.peek() || paletteOpen.peek()) return;
      const hit = s.model.visible.concat(s.model.more).find((a) => a.shortcut && shortcutMatches(a.shortcut, e, MAC));
      if (hit) { e.preventDefault(); void pressTopbarAction(s.appId, hit); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const s = strip.value;
  if (!s || lockedNow.value) return null;
  const { model, appId, appName, preview } = s;
  const buttons = model.visible.length + 1; // the strip's actions and "More"
  const at = Math.min(cur, buttons - 1);
  const press = (a: TopbarAction) => { if (!preview) void pressTopbarAction(appId, a); };

  const move = (to: number) => {
    const all = bar.current?.querySelectorAll<HTMLButtonElement>("button[data-tbact]");
    if (!all?.length) return;
    const i = (to + all.length) % all.length;
    setCur(i);
    all[i]!.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") { e.preventDefault(); move(at + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(at - 1); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(buttons - 1); }
  };

  return (
    <div ref={bar} class="tb-acts nodrag" role="toolbar" aria-label={`${appName} actions`} data-testid="topbar-actions" data-app={appId} onKeyDown={onKeyDown as never}>
      {model.visible.map((a, i) => (
        <button key={a.id} type="button" class="ib tb-act" data-tbact={a.id} aria-label={a.title} title={tip(a)} aria-keyshortcuts={a.shortcut} tabIndex={i === at ? 0 : -1}
          disabled={running.value.has(`${appId}/${a.id}`)} onFocus={() => setCur(i)} onClick={() => press(a)}>
          <Icon name={a.icon} size={15} />
        </button>
      ))}
      <button type="button" class="ib tb-act tb-more" data-tbact="more" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={menu ? "true" : "false"}
        tabIndex={model.visible.length === at ? 0 : -1} onFocus={() => setCur(model.visible.length)}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 240, y: r.bottom + 6 }); }}>
        <Icon name="more" size={15} />
        {model.more.length > 0 && <span class="tb-act-n num" aria-hidden="true">{model.more.length}</span>}
      </button>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} label={`${appName} actions`} onClose={() => setMenu(null)}>
          {model.more.map((a) => <MenuItem key={a.id} icon={a.icon} shortcut={a.shortcut ? shortcutLabel(a.shortcut) : undefined} onClick={() => { setMenu(null); press(a); }}>{a.title}</MenuItem>)}
          {model.more.length > 0 && <MenuSep />}
          <MenuItem icon="gear" onClick={() => { setMenu(null); setCustomize(true); }}>Customize actions…</MenuItem>
          <MenuItem icon="refresh" disabled={!hasChoices(appId)} onClick={() => { setMenu(null); void resetActions(appId); }}>Reset to default</MenuItem>
        </Popover>
      )}
      {customize && <Customize appId={appId} appName={appName} onClose={() => setCustomize(false)} />}
    </div>
  );
}

/** Show, hide and reorder one app's actions. Changes apply at once; Reset puts back what the app declared. */
function Customize({ appId, appName, onClose }: { appId: string; appName: string; onClose: () => void }) {
  const s = strip.value;
  const all = s?.appId === appId ? s.model.all : [];
  const hidden = new Set((s?.appId === appId ? s.model.hidden : []).map((a) => a.id));
  return (
    <Dialog title="Customize actions" sub={`Choose which ${appName} actions show in the top bar, and their order. ${s?.capacity ? `The first ${s.capacity} fit; the rest are under More.` : "In a narrow window all of them are under More."}`} width={460} onClose={onClose}
      footer={<><Button kind="ghost" disabled={!hasChoices(appId)} onClick={() => void resetActions(appId)}>Reset to default</Button><span style={{ flex: 1 }} /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <ul class="tb-cust" aria-label="Actions">
        {all.map((a, i) => (
          <li key={a.id} class="tb-cust-row">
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
