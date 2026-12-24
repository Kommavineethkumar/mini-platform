// "Block out my week" (weekBlocks.ts): the choice, above the grid that shows it. Nothing is written until Add.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Checkbox, Segmented } from "@mini/kit";
import type { ScheduleEvent } from "./model";
import { WEEK_BLOCKS, blockTimes, ticked, type BlocksChoice } from "./weekBlocks";

export interface WeekBlocksPanelProps {
  choice: BlocksChoice;
  /** What Add would write. */
  events: readonly ScheduleEvent[];
  /** They go to the Only me events beside a shared schedule. */
  onlyMe: boolean;
  day: number;
  hour12: boolean;
  busy: boolean;
  onChange: (next: BlocksChoice) => void;
  onAdd: () => void;
  onClose: () => void;
}

export function WeekBlocksPanel({ choice, events, onlyMe, day, hour12, busy, onChange, onAdd, onClose }: WeekBlocksPanelProps) {
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => { root.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); }, []);
  const n = choice.ids.length;
  return (
    <section ref={root} class="week-blocks" aria-labelledby="week-blocks-title" onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <h2 id="week-blocks-title">Block out my week</h2>
      <p class="wb-sub">{onlyMe ? "Only you will see these." : "Nothing is added until you press Add."} You can drag or change any of them afterwards.</p>
      <fieldset class="wb-list" aria-label="Blocks to add">
        {WEEK_BLOCKS.map((b) => (
          <Checkbox key={b.id} checked={choice.ids.includes(b.id)} disabled={busy} onChange={(on) => onChange(ticked(choice, b.id, on))}
            label={b.title} sub={`${b.when}, ${blockTimes(b, day, hour12)}`} />
        ))}
      </fieldset>
      <div class="wb-foot">
        <Segmented kind="choice" label="How often" value={choice.weekly ? "weekly" : "once"} onChange={(v) => onChange({ ...choice, weekly: v === "weekly" })}
          items={[{ value: "weekly", label: "Every week" }, { value: "once", label: "This week only" }]} />
        <span class="wb-do">
          <Button size="sm" kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button size="sm" kind="primary" disabled={busy || events.length === 0} onClick={onAdd}>{busy ? "Adding…" : n === 1 ? "Add 1 block" : `Add ${n} blocks`}</Button>
        </span>
      </div>
    </section>
  );
}
