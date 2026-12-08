// The fixed top-bar action strip (docs/design/app-kinds.md § 7.5, AK17): the focused app's own commands as a compact toolbar in the
// top band. Icon buttons in one tab stop (arrow keys move inside, Home and End jump), "More" for what does not fit and for
// "Customize actions…" (show, hide, reorder) and "Reset to default" (that menu: MoreActions.tsx). Not drawn while Mini is locked.
// State: state/topbarActions.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, isApplePlatform } from "@mini/kit";
import { type TopbarAction } from "@mini/types/topbar";
import { lockedNow } from "../state/audience";
import { pressTopbarAction, running, strip, topbarShortcut, wireTopbarActions } from "../state/topbarActions";
import { shortcutLabel, useMoreActions } from "./MoreActions";
import "./topbarActions.css";

export { shortcutLabel };

const MAC = isApplePlatform();
const tip = (a: TopbarAction) => (a.shortcut ? `${a.title} (${shortcutLabel(a.shortcut)})` : a.title);

export function TopbarActions() {
  useEffect(() => { wireTopbarActions(); }, []);
  const more = useMoreActions();
  const [cur, setCur] = useState(0);
  const bar = useRef<HTMLDivElement>(null);

  // Shortcuts declared by the focused app work while the shell has the keyboard (keys pressed inside an app frame never reach it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const hit = topbarShortcut(e, MAC);
      if (hit) { e.preventDefault(); void pressTopbarAction(hit.appId, hit.action); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const s = strip.value;
  if (!s || !more || lockedNow.value) return null;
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
    <div ref={bar} class="tb-acts nodrag" data-mini-region="shell.topbar-actions" data-mini-region-label={`${appName} actions`} role="toolbar" aria-label={`${appName} actions`} data-testid="topbar-actions" data-app={appId} onKeyDown={onKeyDown as never}>
      {model.visible.map((a, i) => (
        <button key={a.id} type="button" class="ib tb-act" data-tbact={a.id} {...(preview || !/^[A-Za-z0-9_.:-]{1,60}$/.test(a.id) ? {} : { "data-mini-region": `shell.topbar-action.${a.id}`, "data-mini-region-label": a.title, "data-mini-topbar-app": appId, "data-mini-topbar-action": a.id })} aria-label={a.title} title={tip(a)} aria-keyshortcuts={a.shortcut} tabIndex={i === at ? 0 : -1}
          disabled={running.value.has(`${appId}/${a.id}`)} onFocus={() => setCur(i)} onClick={() => press(a)}>
          <Icon name={a.icon} size={15} />
        </button>
      ))}
      <button type="button" class="ib tb-act tb-more" data-tbact="more" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={more.expanded ? "true" : "false"}
        tabIndex={model.visible.length === at ? 0 : -1} onFocus={() => setCur(model.visible.length)}
        onClick={(e) => more.open(e.currentTarget as HTMLElement)}>
        <Icon name="more" size={15} />
        {model.more.length > 0 && <span class="tb-act-n num" aria-hidden="true">{model.more.length}</span>}
      </button>
      {more.element}
    </div>
  );
}

