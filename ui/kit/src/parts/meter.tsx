// Meter: how far along something is, or how much of a limit is used, as a bar that is thick enough to read. A dozen places drew one
// by hand (`dl-bar`, `rc-bar`, `portal-meter`, `web-pdf-bar`, `pack-bar`, four of `meter` in Flashcards). `ProgressLine` stays the
// hairline under a line of status, and has no words.
//
//   label    what it measures. Shown over the bar with `words` beside it; `hideLabel` keeps it for a screen reader.
//   words    the value as a person says it ("3 of 12", "$40 of $50"). It is what a screen reader hears, too.
//   kind     "progress" (default) goes up to done; "limit" is used up, and turns to a warning at `warnAt` and to danger when full,
//            with a mark beside the words, so it is not told by colour alone.
//   value    0 to `max` (1). undefined: it runs, and nobody knows how far.
//   decorative  the same is said in text beside it: the bar is hidden from a screen reader.
import type { JSX } from "preact";
import { Icon, useFieldId } from "../components";
import "./meter.css";

export interface MeterProps {
  label: string;
  value: number | undefined;
  max?: number;
  words?: string;
  kind?: "progress" | "limit";
  /** The part of a limit from which it warns. Default 0.8. */
  warnAt?: number;
  size?: "sm" | "md";
  hideLabel?: boolean;
  decorative?: boolean;
  class?: string;
  style?: JSX.CSSProperties;
}

export function meterLevel(kind: MeterProps["kind"], part: number, warnAt = 0.8): "ok" | "warn" | "danger" {
  return kind !== "limit" || part < warnAt ? "ok" : part < 1 ? "warn" : "danger";
}

export function Meter({ label, value, max = 1, words, kind = "progress", warnAt, size = "md", hideLabel, decorative, class: extra, style }: MeterProps) {
  const id = useFieldId("meter");
  const raw = value === undefined || !(max > 0) || !Number.isFinite(value) ? undefined : Math.max(0, value / max);
  const part = raw === undefined ? undefined : Math.min(1, raw), level = raw === undefined ? "ok" : meterLevel(kind, raw, warnAt);
  const head = !hideLabel && !decorative;
  return (
    <div class={`mini-meter${extra ? ` ${extra}` : ""}`} data-size={size} data-level={level} style={style}>
      {head && (
        <div class="mini-meter-head">
          <span id={id} class="mini-meter-label">{label}</span>
          {words && <span class="mini-meter-words" aria-hidden="true">{level !== "ok" && <Icon name="warn" size={12} />}{words}</span>}
        </div>
      )}
      <div class="mini-meter-track" data-run={part === undefined ? "" : undefined}
        {...(decorative ? { "aria-hidden": "true" as const } : {
          role: kind === "limit" && part !== undefined ? "meter" as const : "progressbar" as const, "aria-labelledby": head ? id : undefined, "aria-label": head ? undefined : label,
          "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": part === undefined ? undefined : Math.round(part * 100),
          "aria-valuetext": words && level === "danger" ? `${words}, used up` : words && level === "warn" ? `${words}, nearly used up` : words,
        })}>
        <i style={part === undefined ? undefined : { transform: `scaleX(${part})` }} />
      </div>
    </div>
  );
}
