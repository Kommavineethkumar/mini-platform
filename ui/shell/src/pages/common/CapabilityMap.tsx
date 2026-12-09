// "What it can touch": a map of Mini and this computer where the parts an app can reach are lit, sensitive ones amber.
// Every tile is also a sentence for screen readers (list semantics underneath), and the map is one Tab stop with the
// arrows moving between tiles (kit useRovingGrid). In the install review a lit tile switches that permission on or
// off; on an installed app's page a lit tile revokes it.
import { useState } from "preact/hooks";
import { Icon, useRovingGrid } from "@mini/kit";
import { tileStatus, touchAreas, type TouchLine, type TouchTile } from "./touchMap";
import "./touchMap.css";

export interface CapabilityMapProps {
  lines: readonly TouchLine[];
  /** Review: lit and off tiles switch the permission (automatic ones excepted). */
  onToggle?: (id: string, on: boolean) => void;
  /** Installed: a lit tile revokes what the app holds. */
  onRevoke?: (id: string) => void;
  busy?: boolean;
  title?: string;
}

let seq = 0;

export function CapabilityMap(props: CapabilityMapProps) {
  const areas = touchAreas(props.lines);
  const tiles = areas.flatMap((a) => a.tiles);
  const grid = useRovingGrid<HTMLDivElement>(tiles.length);
  const mode = props.onRevoke ? "installed" : "review";
  const [uid] = useState(() => `cmap${++seq}`);
  const anyLit = tiles.some((t) => t.state === "lit");
  const anyNew = tiles.some((t) => t.isNew);
  let i = -1;
  return (
    <section class="cmap" aria-labelledby={`${uid}-h`} data-mode={mode} data-testid="capability-map">
      <div class="cmap-head">
        <span class="cmap-title" id={`${uid}-h`}>{props.title ?? "What it can touch"}</span>
        <span class="cmap-legend" aria-hidden="true">
          <span><i class="cmap-key" data-k="lit" />Can reach</span>
          <span><i class="cmap-key" data-k="amber" />Sensitive</span>
          {anyNew && <span><i class="cmap-key" data-k="new" />New</span>}
          <span><i class="cmap-key" data-k="dim" />Out of reach</span>
        </span>
      </div>
      <div class="cmap-areas" {...grid.props}>
        {areas.map((a) => (
          // biome-ignore lint/a11y/useSemanticElements: an area of the map, not a form; a fieldset brings a form's box and disabled semantics
          <div class="cmap-area" role="group" aria-labelledby={`${uid}-${a.id}`}>
            <div class="cmap-area-h" id={`${uid}-${a.id}`}>{a.name}</div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
            <ul class="cmap-tiles" role="list">
              {a.tiles.map((t) => { i++; return <Tile key={t.id} t={t} mode={mode} tabIndex={grid.tabIndex(i)} busy={props.busy} onToggle={props.onToggle} onRevoke={props.onRevoke} />; })}
            </ul>
          </div>
        ))}
      </div>
      <div class="cmap-foot muted">
        {anyLit ? "Nothing else is lit: it cannot reach anything else." : "Nothing is lit: it reaches nothing outside itself."}
        {mode === "installed" && anyLit && " Press a lit area to revoke it."}
      </div>
    </section>
  );
}

function Tile({ t, mode, tabIndex, busy, onToggle, onRevoke }: {
  t: TouchTile; mode: "review" | "installed"; tabIndex: 0 | -1; busy?: boolean;
  onToggle?: (id: string, on: boolean) => void; onRevoke?: (id: string) => void;
}) {
  const status = tileStatus(t, mode);
  const body = (
    <>
      <span class="cmap-top">
        <Icon name={t.info.sensitive && t.state === "lit" ? "warn" : t.icon} size={14} />
        <span class="cmap-name">{t.name}</span>
        {t.isNew && <span class="cmap-tag" data-k="new" aria-hidden="true">New</span>}
      </span>
      {t.state !== "dim" && <span class="cmap-sentence">{t.info.sentence}</span>}
      {(t.state === "off" || t.perUse || t.autoGranted) && (
        <span class="cmap-tags" aria-hidden="true">
          {t.state === "off" && <span class="cmap-tag">Off</span>}
          {t.perUse && <span class="cmap-tag">Asks each time</span>}
          {t.autoGranted && <span class="cmap-tag">Automatic</span>}
        </span>
      )}
      <span class="sr-only">{t.state === "dim" ? ": " : ". "}{status}</span>
    </>
  );
  const attrs = {
    class: "cmap-tile",
    "data-state": t.state,
    "data-amber": t.amber ? "" : undefined,
    "data-new": t.isNew ? "" : undefined,
    "data-cap": t.id,
    title: t.state === "dim" ? `${t.name}: out of reach` : [t.info.sentence, t.reason ? `Why: ${t.reason}` : ""].filter(Boolean).join(". "),
  };
  const toggles = mode === "review" && onToggle && t.asked && !t.autoGranted;
  const revokes = mode === "installed" && onRevoke && t.state === "lit";
  if (toggles || revokes) {
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-grid-focus tabIndex={tabIndex} aria-disabled={busy ? "true" : undefined}
          aria-pressed={toggles ? t.state === "lit" : undefined}
          onClick={() => { if (busy) return; if (toggles) onToggle?.(t.id, t.state !== "lit"); else onRevoke?.(t.id); }}>{body}</button>
      </li>
    );
  }
  return <li class="cmap-cell" data-grid-cell><div {...attrs} data-grid-focus tabIndex={tabIndex}>{body}</div></li>;
}
