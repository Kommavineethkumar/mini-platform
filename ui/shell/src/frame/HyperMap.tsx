// The Hyper map (Settings › Shortcuts, design hub settings.html#hyper): while Hyper is held (⌃⌥⇧⌘, Caps Lock when it is
// Hyper, or the page's "Hold Hyper" button), every Hyper chord lights up on the part of this window it acts on. Pane
// chords land on the panes the window has. It takes no pointer and no focus; the same chords are listed on the page.
import { useEffect, useState } from "preact/hooks";
import { useOverlayHold, useLeaving } from "@mini/kit";
import { columnSlots } from "../state/layout";
import { layout } from "../state/store";
import { launcherApps } from "../state/launcher";
import { launcherSettings } from "../state/launcherSettings";
import { activeBindings, hyperMapLit, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { buildCatalog, formatChord, mapLabels, spokenChord, type CatalogEntry, type MapLabel, type MapTarget } from "../state/shortcutsModel";
import { loadCommands } from "./commandsLoader";
import { useLauncherTitles } from "../pages/settings/launcherTitles";
import { ROW_KEY, rowEntries } from "./picker/rowKeys";
import "./hyperMap.css";

interface Box { left: number; top: number; width: number; height: number }

const visible = (el: Element | null): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
};

/** Where a target is on screen now, or null when the window does not show it. */
function boxOf(t: MapTarget): Box | null {
  if (t.kind === "sidebar") return visible(document.querySelector('.shell > .sidebar, [data-mini-region="shell.sidebar"]'));
  if (t.kind === "band") return visible(document.querySelector('[data-mini-region="shell.topband"], .topband'));
  if (t.kind === "pane") {
    const it = columnSlots(layout.value, layout.value.mode)[t.index - 1];
    return it ? visible(document.querySelector(`.pane[data-pane="${CSS.escape(it.id)}"]`)) : null;
  }
  return visible(document.querySelector("#main")) ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

const keyOf = (t: MapTarget) => (t.kind === "pane" ? `pane-${t.index}` : t.kind);

export function HyperMap() {
  const lit = hyperMapLit.value;
  const leaving = useLeaving<HTMLDivElement>();
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  // The bar's list loads with the command list, which is not on the first frame: fetched the first time the map lights.
  useEffect(() => {
    if (!lit || catalog) return;
    let live = true;
    void loadCommands().then((m) => {
      if (live) setCatalog(buildCatalog(m.PALETTE_COMMANDS, (n) => Object.prototype.hasOwnProperty.call(m.COMMANDS, n), launcherApps.peek().map((a) => ({ id: a.id, name: a.manifest.name }))));
    }, () => {});
    return () => { live = false; };
  }, [lit, catalog]);
  const rowsBound = lit && activeBindings.value.some((b) => b.cmd.startsWith(ROW_KEY));
  const titles = useLauncherTitles(rowsBound);
  // Native pages step aside while it is lit, so its labels show over them too.
  useOverlayHold("hyper-map", lit);
  if (!lit) return null;
  const panes = columnSlots(layout.value, layout.value.mode).filter(Boolean).length;
  const base = catalog ?? buildCatalog([], () => true, []);
  const list = rowsBound ? [...base, ...rowEntries(launcherSettings.value, shortcutPrefs.value.overrides, [], base, titles)] : base;
  const labels = mapLabels(activeBindings.value, list, panes);
  const groups = new Map<string, { box: Box; labels: MapLabel[] }>();
  for (const l of labels) {
    // A part this window does not show (the sidebar put away) has its labels with the window's own.
    const own = boxOf(l.target), k = own ? keyOf(l.target) : "window";
    const g = groups.get(k);
    if (g) { g.labels.push(l); continue; }
    const box = own ?? boxOf({ kind: "window" });
    if (box) groups.set(k, { box, labels: [l] });
  }
  const summary = labels.length ? `Hyper shortcuts: ${labels.map((l) => `${spokenChord(l.chord, shortcutOs)}, ${l.title}`).join("; ")}.` : "No Hyper shortcuts are set.";
  return (
    <div ref={leaving} class="hyper-map" data-testid="hyper-map">
      <span class="sr-only" role="status" aria-live="polite">{summary}</span>
      {[...groups].map(([k, g]) => (
        <div key={k} class="hm-region" data-region={k} aria-hidden="true" style={{ left: g.box.left, top: g.box.top, width: g.box.width, height: g.box.height }}>
          <div class="hm-chips">
            {g.labels.map((l) => (
              <span key={l.chord} class="hm-chip"><span class="kbd">{formatChord(l.chord, shortcutOs)}</span><span class="t">{l.title}</span></span>
            ))}
          </div>
        </div>
      ))}
      {!labels.length && <div class="hm-empty" aria-hidden="true">No Hyper shortcuts yet. Record one in Settings › General › Shortcuts.</div>}
    </div>
  );
}
