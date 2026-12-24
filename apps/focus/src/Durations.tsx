import { IconButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";

type Preset = { title: string; minutes: number };
type Slot = { p: Preset; i: number };

/** Which presets get a chip and which wait behind "More durations". Up to `cap` presets all show; past that `cap - 1`
 *  chips show (the row stays at `cap` controls with the "⋯" button), and the chosen one, wherever it sits, takes the
 *  last chip, so the choice is always visible. */
export function visibleDurations(presets: readonly Preset[], index: number, cap = 5): { shown: Slot[]; rest: Slot[] } {
  const all = presets.map((p, i) => ({ p, i }));
  if (all.length <= cap) return { shown: all, rest: [] };
  const chosen = index >= cap - 1 ? all[index] : undefined;
  const shown = chosen ? [...all.slice(0, cap - 2), chosen] : all.slice(0, cap - 1);
  const kept = new Set(shown.map(s => s.i));
  return { shown, rest: all.filter(s => !kept.has(s.i)) };
}

const MENU_WIDTH = 220;

/** The duration chips: one per preset, and a "More durations" menu once there are more than fit in one calm row. */
export function Durations(props: { presets: readonly Preset[]; index: number; disabled: boolean; onChoose: (p: Preset) => void }) {
  const { presets, index, disabled, onChoose } = props;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { shown, rest } = visibleDurations(presets, index);
  return <div class="durations" role="group" aria-label="Duration">
    {shown.map(({ p, i }) => <button key={i} type="button" class="duration" disabled={disabled} aria-pressed={i === index} aria-label={`${p.minutes}m, ${p.title}`} title={p.title} onClick={() => onChoose(p)}>
      <span class="num">{p.minutes}m</span>
    </button>)}
    {rest.length > 0 && <IconButton icon="more" label="More durations" haspopup="menu" expanded={!!at} disabled={disabled}
      onClick={e => {
        const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, b.right - MENU_WIDTH), y: b.bottom + 4 });
      }} />}
    {at && rest.length > 0 && <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="More durations" onClose={() => setAt(null)}>
      {rest.map(({ p, i }) => <MenuItem key={i} check={i === index} shortcut={`${p.minutes}m`} onClick={() => { setAt(null); onChoose(p); }}>{p.title}</MenuItem>)}
    </Popover>}
  </div>;
}
