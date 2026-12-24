// Ranked horizontal bars: one hue, largest first, the value at the tip, 4 px rounded data end, square at the baseline, no more
// than 10 px thick. A bar only draws the number written beside it: it is not a control, so it takes no focus and has no
// focus ring or hit target, and assistive technology reads the row's name, value and note as text instead of an image.
import type { ComponentChildren } from "preact";

export interface BarRow { id: string; label: string; value: number; display: string; note?: string; actions?: ComponentChildren; tone?: "accent" | "faint" }

export function Bars({ rows, label, max }: { rows: BarRow[]; label: string; max?: number }) {
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 1);
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul class="bars" role="list" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} class="bar-row">
          <div class="bar-head">
            <span class="bar-name">{r.label}</span>
            <span class="bar-val num">{r.display}</span>
          </div>
          <div class="bar-track" aria-hidden="true" title={`${r.label}: ${r.display}${r.note ? `\n${r.note}` : ""}`}>
            <div class={`bar-fill${r.tone === "faint" ? " faint" : ""}`} style={{ width: `${Math.max(r.value > 0 ? 0.8 : 0, (r.value / top) * 100)}%` }} />
          </div>
          {(r.note || r.actions) && (
            <div class="bar-foot">
              {r.note && <span class="muted">{r.note}</span>}
              {r.actions && <span class="bar-actions">{r.actions}</span>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
