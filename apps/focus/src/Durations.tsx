import { IconButton, MenuItem, Popover } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { BLOCK_MAX, BLOCK_MIN, onceAsked } from "./moreTime";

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

/** A length for the next block alone. `minutes`: the one chosen; `onStart`: Enter was pressed, so Start is what comes next. */
export interface Once { minutes: number | undefined; onSet: (minutes: number | undefined) => void; onStart: () => void }

/** The last chip: "Other", which turns into a field in its place. The length counts as it is typed; Escape puts back what was there. */
function OnceChip({ once, disabled, onWrong }: { once: Once; disabled: boolean; onWrong: (wrong: boolean) => void }) {
  const [was, setWas] = useState<{ minutes: number | undefined } | null>(null);
  const field = useRef<HTMLInputElement>(null), chip = useRef<HTMLButtonElement>(null), back = useRef(false);
  const open = was !== null;
  useLayoutEffect(() => {
    if (open) { field.current?.focus(); field.current?.select(); }
    else if (back.current) { back.current = false; chip.current?.focus(); }
  }, [open]);
  const close = () => { setWas(null); onWrong(false); };
  if (!open) return <button ref={chip} type="button" class="duration" disabled={disabled} aria-pressed={once.minutes !== undefined} aria-label={once.minutes === undefined ? "Other length, for this block" : `${once.minutes}m, for this block. Change it`} title="A length for this block, without saving it" onClick={() => setWas({ minutes: once.minutes })}>
    {once.minutes === undefined ? <span class="duration-w">Other</span> : <span class="num">{once.minutes}m</span>}
  </button>;
  const typed = () => field.current?.value.trim() ?? "";
  return <input ref={field} class="duration-in" type="number" inputMode="numeric" min={BLOCK_MIN} max={BLOCK_MAX} step={1} disabled={disabled} defaultValue={once.minutes === undefined ? "" : String(once.minutes)} placeholder="min" aria-label={`Minutes for this block, ${BLOCK_MIN} to ${BLOCK_MAX}`} aria-describedby="once-wrong"
    onInput={() => { onWrong(false); const n = onceAsked(typed()); once.onSet(n ?? was.minutes); }}
    onBlur={close}
    onKeyDown={e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back.current = true; once.onSet(was.minutes); close(); }
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (typed() && onceAsked(typed()) === undefined) { onWrong(true); return; }
      close();
      if (typed()) once.onStart(); else back.current = true;
    }} />;
}

/** The duration chips: one per preset, a "More durations" menu once there are more than fit in one calm row, and "Other" for a length used once. */
export function Durations(props: { presets: readonly Preset[]; index: number; disabled: boolean; onChoose: (p: Preset) => void; once?: Once }) {
  const { presets, index, disabled, onChoose, once } = props;
  const [wrong, setWrong] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { shown, rest } = visibleDurations(presets, index);
  return <><div class="durations" role="group" aria-label="Duration">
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
    {once && <OnceChip once={once} disabled={disabled} onWrong={setWrong} />}
  </div>
  {wrong && <p id="once-wrong" role="alert" class="custom-error">Choose {BLOCK_MIN} to {BLOCK_MAX} minutes.</p>}</>;
}
