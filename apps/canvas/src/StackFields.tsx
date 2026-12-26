// What a stack keeps, as fields: which way it runs, how its items line up, the space between and round them, and how it goes on when it
// is full. The same fields stand in the bar's panel on the board (StackTools.tsx) and in Inspect.
import { useId, useRef, useState } from "preact/hooks";
import { Button, IconButton, Segmented } from "@mini/kit";
import { COLS_MAX, GAP_MAX, PAD_MAX, type Stack, type StackAlign, type StackDir } from "./autoStack";
import "./stack.css";

export const DIR_LABEL: Record<StackDir, string> = { row: "Row", column: "Column", grid: "Grid" };
/** How items line up, in the words of the way the stack runs. */
export const ALIGN_LABEL: Record<StackDir, Record<StackAlign, string>> = {
  row: { start: "Top", center: "Middle", end: "Bottom" },
  column: { start: "Left", center: "Centre", end: "Right" },
  grid: { start: "Top left", center: "Centre", end: "Bottom right" },
};

export type StackChange = Partial<Omit<Stack, "v">>;

/** A small drawing of a stack: three items the way it runs, or how they line up. */
export function StackIcon({ dir, align }: { dir: StackDir; align?: StackAlign }) {
  const cells: [number, number, number, number][] = !align
    ? dir === "row" ? [[2, 4, 3, 8], [6.5, 4, 3, 8], [11, 4, 3, 8]] : dir === "column" ? [[4, 2, 8, 3], [4, 6.5, 8, 3], [4, 11, 8, 3]] : [[2.5, 2.5, 5, 5], [8.5, 2.5, 5, 5], [2.5, 8.5, 5, 5], [8.5, 8.5, 5, 5]]
    : ([[4, 10], [9, 6]] as const).map(([p, long]) => { const q = align === "start" ? 3.5 : align === "end" ? 12.5 - long : 8 - long / 2; return dir === "column" ? [q, p, long, 3] : [p, q, 3, long]; });
  const edge = align === "start" ? 1.5 : align === "end" ? 14.5 : 8;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {align && (dir === "column" ? <rect x={edge - 0.5} y="2" width="1" height="12" /> : <rect x="2" y={edge - 0.5} width="12" height="1" />)}
      {cells.map(([x, y, w, h]) => <rect key={`${x} ${y}`} x={x} y={y} width={w} height={h} rx="1" />)}
    </svg>
  );
}

/** A whole number with a step down and up beside it. Enter or leaving the field keeps it, Escape puts back what was there. */
export function StackNumber(p: { label: string; value: number | undefined; least: number; most: number; unit?: string; disabled?: boolean; onPick(n: number): void }) {
  const [draft, setDraft] = useState<string | null>(null), field = useRef<HTMLInputElement>(null), id = useId();
  const pick = (n: number) => { const to = Math.min(p.most, Math.max(p.least, Math.round(n))); if (to !== p.value) p.onPick(to); };
  const keep = () => {
    const n = draft === null || !draft.trim() ? Number.NaN : Number(draft);
    setDraft(null);
    if (Number.isFinite(n)) pick(n);
  };
  const step = (by: number) => { setDraft(null); pick((p.value ?? p.least) + by); };
  return (
    <div class="stack-num">
      <label for={id}>{p.label}</label>
      <IconButton icon="minus" size={14} label={`Less ${p.label.toLowerCase()}`} disabled={!!p.disabled || p.value === p.least} onClick={() => step(-1)} />
      <input id={id} ref={field} type="text" inputMode="numeric" value={draft ?? (p.value === undefined ? "" : String(p.value))} placeholder={p.value === undefined ? "Mixed" : undefined} disabled={p.disabled}
        aria-label={p.unit ? `${p.label} in ${p.unit}` : p.label} onFocus={(e) => e.currentTarget.select()} onInput={(e) => setDraft(e.currentTarget.value)} onBlur={keep}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") { e.preventDefault(); keep(); }
          else if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); setDraft(null); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); step((e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 8 : 1)); }
        }} />
      <IconButton icon="plus" size={14} label={`More ${p.label.toLowerCase()}`} disabled={!!p.disabled || p.value === p.most} onClick={() => step(1)} />
    </div>
  );
}

const DIRS = (["row", "column", "grid"] as const).map((value) => ({ value, label: <span class="stack-pick"><StackIcon dir={value} />{DIR_LABEL[value]}</span> }));
const FULL: { value: "grow" | "wrap"; label: string }[] = [{ value: "grow", label: "Grow wider" }, { value: "wrap", label: "New line" }];

export function StackFields(p: { now: Partial<Stack>; disabled?: boolean; onChange(change: StackChange): void; onLoose?: (() => void) | undefined; onPlain?: (() => void) | undefined }) {
  const { now } = p, dir = now.dir, words = ALIGN_LABEL[dir ?? "row"];
  const set = (change: StackChange) => { if (!p.disabled) p.onChange(change); };
  return (
    <div class="stack-fields">
      <Segmented kind="choice" label={dir ? "Direction" : "Direction, mixed"} items={DIRS} value={dir ?? ("" as StackDir)} onChange={(to) => set({ dir: to })} />
      <div class="stack-line"><span aria-hidden="true">Align</span>
        <Segmented kind="choice" label={now.align ? "Align items" : "Align items, mixed"} items={(["start", "center", "end"] as const).map((value) => ({ value, label: words[value] }))} value={now.align ?? ("" as StackAlign)} onChange={(align) => set({ align })} />
      </div>
      <StackNumber label="Spacing" unit="pixels" value={now.gap} least={0} most={GAP_MAX} disabled={!!p.disabled} onPick={(gap) => set({ gap })} />
      <StackNumber label="Padding" unit="pixels" value={now.pad} least={0} most={PAD_MAX} disabled={!!p.disabled} onPick={(pad) => set({ pad })} />
      {dir === "grid" && <StackNumber label="Columns" value={now.cols} least={1} most={COLS_MAX} disabled={!!p.disabled} onPick={(cols) => set({ cols })} />}
      {dir === "row" && <div class="stack-line"><span aria-hidden="true">When full</span>
        <Segmented kind="choice" label="When full" items={FULL} value={now.wrap ? "wrap" : "grow"} onChange={(to) => set({ wrap: to === "wrap" })} />
      </div>}
      {(p.onLoose || p.onPlain) && !p.disabled && <div class="stack-ends">
        {p.onLoose && <Button size="sm" onClick={p.onLoose}>Turn back into loose items</Button>}
        {p.onPlain && <Button size="sm" kind="ghost" onClick={p.onPlain}>Keep as a plain frame</Button>}
      </div>}
    </div>
  );
}
