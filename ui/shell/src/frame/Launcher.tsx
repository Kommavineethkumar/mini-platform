// The "All apps" launcher: every installed app, with search, a pin toggle on each, and groups (Pinned, Recent, All apps).
// Reached from the sidebar's "All apps" button, the palette's "Open app…" and ⌘⇧A. The model is state/launcherModel.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Icon, Kbd, useFocusScope, useOverlayHold } from "@mini/kit";
import { api } from "../api/client";
import type { LauncherApp } from "../state/launcherModel";
import { categoryIcon, launcher, launcherApps, launcherGroups, openApp, togglePin, wireLauncher } from "../state/launcher";
import { openCore } from "../state/store";
import { UpdateButton } from "./UpdateButton";
import { wireUpdates } from "../state/updates";
import "./launcher.css";

/** The DOM id of an app's tile (the combobox points at the one Return opens). */
export const launcherOptionId = (appId: string) => `lc-opt-${appId.replace(/[^\w.-]/g, "_")}`;

function Row({ row, onOpen }: { row: LauncherApp; onOpen: (r: LauncherApp) => void }) {
  const { app, pinned } = row;
  const name = app.manifest.name;
  const what = app.manifest.description ?? app.manifest.category ?? "";
  return (
    <div class="lc-row" data-app={app.id}>
      <button type="button" class="lc-open" id={launcherOptionId(app.id)} onClick={() => onOpen(row)} title={`${name}\n${row.badges.map((b) => b.label).join(" · ")}${row.required ? "\nRequired by your organisation" : ""}`}>
        <span class="lc-ico" aria-hidden="true"><AppIcon src={api.iconUrl(app.id)} size={20} fallback={categoryIcon(app)} /></span>
        <span class="lc-t">
          <span class="lc-n">{name}</span>
          {what && <span class="lc-s"><span class="d">{what}</span></span>}
        </span>
        <span class="lc-badges">
          {row.badges.slice(0, 2).map((b) => <span key={b.label} class="lc-badge" data-origin={b.origin} data-active={b.active ? "1" : "0"}>{b.label}</span>)}
          {row.badges.length > 2 && <span class="lc-badge" title={row.badges.slice(2).map((b) => b.label).join(", ")}>+{row.badges.length - 2}</span>}
          {row.required && <span class="lc-badge" data-required="1">Required</span>}
        </span>
      </button>
      <UpdateButton appId={app.id} class="lc-upd" />
      <button type="button" class="lc-pin" aria-pressed={pinned} aria-label={pinned ? `Unpin ${name} from the sidebar` : `Pin ${name} to the sidebar`} title={pinned ? "Unpin from the sidebar" : "Pin to the sidebar"} onClick={() => togglePin(app)}>
        <Icon name="pin" size={15} />
      </button>
    </div>
  );
}

function Group({ id, title, rows, onOpen, hint }: { id: string; title: string; rows: LauncherApp[]; onOpen: (r: LauncherApp) => void; hint?: string }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby={`lc-${id}`}>
      <h2 class="lc-sec" id={`lc-${id}`}>{title}<span class="n">{rows.length}</span>{hint && <span class="hint">{hint}</span>}</h2>
      <div class="lc-grid">{rows.map((r) => <Row key={r.app.id} row={r} onOpen={onOpen} />)}</div>
    </section>
  );
}

/** The launcher's nearest tile in a direction, by geometry (the grid wraps with the window, so rows and columns are not fixed). */
function neighbour(from: HTMLElement, key: string, all: HTMLElement[]): HTMLElement | null {
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best: HTMLElement | null = null, bestD = Infinity;
  for (const el of all) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const dx = b.left + b.width / 2 - cx, dy = b.top + b.height / 2 - cy;
    const ok = key === "ArrowDown" ? dy > 8 : key === "ArrowUp" ? dy < -8 : key === "ArrowRight" ? dx > 8 && Math.abs(dy) < r.height / 2 : dx < -8 && Math.abs(dy) < r.height / 2;
    if (!ok) continue;
    const d = key === "ArrowDown" || key === "ArrowUp" ? Math.abs(dy) * 3 + Math.abs(dx) : Math.abs(dx) * 3 + Math.abs(dy);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}

export function Launcher() {
  const [q, setQ] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = () => launcher.hide();
  useFocusScope(root, { onEscape: close, trap: true, autofocus: false });
  useOverlayHold("launcher"); // native pages are swapped for pictures while it is open
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { wireLauncher(); wireUpdates(); }, []);

  const g = launcherGroups(q);
  const installed = launcherApps.value.length;
  const open = (r: LauncherApp) => { close(); openApp(r.app); };
  // Return in the field opens the first result: point the combobox at it (Z1).
  const first = (g.results ?? g.pinned.concat(g.recent, g.all))[0];
  const shown = g.results ? g.results.length : installed;

  const tiles = () => [...(root.current?.querySelectorAll<HTMLElement>(".lc-open") ?? [])];
  const onKey = (e: KeyboardEvent) => {
    const t = tiles();
    if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      const first = (g.results ?? g.pinned.concat(g.recent, g.all))[0];
      if (first) open(first);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const cur = document.activeElement as HTMLElement | null;
      if (cur === input.current) {
        if (e.key === "ArrowDown" && t[0]) { e.preventDefault(); t[0].focus(); }
        return;
      }
      const from = cur?.classList.contains("lc-open") ? cur : (cur?.closest(".lc-row")?.querySelector<HTMLElement>(".lc-open") ?? null);
      if (!from) return;
      e.preventDefault();
      const next = neighbour(from, e.key, t);
      if (next) next.focus();
      else if (e.key === "ArrowUp") input.current?.focus();
    }
  };

  return (
    <>
      <div class="lc-scrim" aria-hidden="true" onClick={close} />
      <div ref={root} class="lc-panel" role="dialog" aria-modal="true" aria-label="All apps" onKeyDown={onKey as any}>
        <div class="lc-head">
          <Icon name="search" size={17} color="var(--muted)" />
          <input ref={input} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} placeholder="Search apps" aria-label="Search apps" autocomplete="off" spellcheck={false}
            role="combobox" aria-expanded={shown > 0} aria-controls="lc-body" aria-autocomplete="list" aria-activedescendant={q.trim() && first ? launcherOptionId(first.app.id) : undefined} />
          <span class="lc-count num" aria-hidden="true">{q.trim() ? `${g.results?.length ?? 0} of ${installed}` : `${installed} installed`}</span>
        </div>
        <div class="lc-body" id="lc-body" role="region" aria-label={g.results ? "Matching apps" : "Apps"}>
          {g.results ? (
            g.results.length ? <Group id="results" title="Results" rows={g.results} onOpen={open} />
              : <div class="lc-empty" role="status">Nothing matches "{q.trim()}".<Button size="sm" onClick={() => { close(); openCore("library"); }}>Find it in the Library</Button></div>
          ) : installed === 0 ? (
            <div class="lc-empty" role="status"><Icon name="grid" size={22} />No apps are installed in this workspace.<Button size="sm" onClick={() => { close(); openCore("library"); }}>Open the Library</Button></div>
          ) : (
            <>
              <Group id="pinned" title="Pinned" rows={g.pinned} onOpen={open} hint="Shown in the sidebar while there is room" />
              <Group id="recent" title="Recent" rows={g.recent} onOpen={open} />
              <Group id="all" title="All apps" rows={g.all} onOpen={open} />
            </>
          )}
        </div>
        <div class="lc-foot">
          <span><Kbd>↑↓←→</Kbd> move</span><span><Kbd>↵</Kbd> open</span><span>Pin an app to keep it in the sidebar</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" kind="ghost" onClick={() => { close(); openCore("library"); }}>Library</Button>
          <span><Kbd>esc</Kbd> close</span>
        </div>
      </div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{g.results ? `${g.results.length} ${g.results.length === 1 ? "app matches" : "apps match"}` : ""}</span>
    </>
  );
}
