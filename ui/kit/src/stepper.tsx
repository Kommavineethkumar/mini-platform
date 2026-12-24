// Stepper: named steps, each done, current or upcoming. It is the named successor of a row of dots: a done step shows a
// check, the current one is filled, an upcoming one is an outline, and the position is also in the text (the list is
// ordered, the current step has aria-current="step", done and upcoming steps say so to a screen reader). The steps are
// not controls. A name is never cut: the list is measured, and when the full names do not fit the steps that are not
// current fall back to their numbered or checked marks (the name stays for screen readers and as a title); when even
// that is too wide the row wraps. CSS in flow.css (.stepper*).
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon } from "./components";
import { nameTip } from "./tooltip";
import "./flow.css";

export type StepState = "done" | "current" | "upcoming";

export interface StepDef {
  id?: string;
  label: string;
}

/** `current` is an index; a value past the end means every step is done, and below 0 none has started. */
export function stepState(index: number, current: number): StepState {
  return index < current ? "done" : index === current ? "current" : "upcoming";
}

export type StepperFit = "full" | "compact" | "dots" | "wrap";

/** Pick the first layout that does not overflow. `overflows` lays the list out in a layout and says whether it is too wide. */
export function fitStepper(overflows: (fit: StepperFit | "measure") => boolean): StepperFit {
  if (!overflows("measure")) return "full";
  if (!overflows("compact")) return "compact";
  return overflows("dots") ? "wrap" : "dots";
}

const SR: Record<StepState, string> = { done: " completed", current: " current step", upcoming: " not started" };

export interface StepperProps {
  steps: (string | StepDef)[];
  current: number;
  /** Draw the names (default). With false only the marks are drawn and the names are read out. */
  labels?: boolean;
  /** Accessible name of the list. */
  label?: string;
  /** `horizontal` (default) is a row that falls back as it gets narrow; `vertical` is a column that always has room for every name. */
  orientation?: "horizontal" | "vertical";
}

export function Stepper({ steps, current, labels = true, label = "Progress", orientation = "horizontal" }: StepperProps) {
  const ref = useRef<HTMLOListElement>(null);
  const vertical = orientation === "vertical";
  const names = steps.map((s) => (typeof s === "string" ? s : s.label)).join("|");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A column never needs a fit; drop one left over from when it was a row.
    if (vertical) { delete el.dataset.fit; return; }
    if (!labels) return;
    const run = () => {
      el.dataset.fit = fitStepper((fit) => { el.dataset.fit = fit; return el.scrollWidth > el.clientWidth + 1; });
    };
    run();
    if (typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; run(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [names, current, labels, vertical]);
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ol role="list" ref={ref} class="stepper" aria-label={label} data-labels={labels ? "true" : "false"} data-orientation={vertical ? "vertical" : undefined}>
      {steps.map((s, i) => {
        const def = typeof s === "string" ? { label: s } : s;
        const state = stepState(i, current);
        return (
          <li key={def.id ?? i} data-state={state} {...nameTip(def.label)} aria-current={state === "current" ? "step" : undefined}>
            <span class="step-mark" aria-hidden="true">
              {state === "done" ? <Icon name="check" size={12} stroke={2} /> : i + 1}
            </span>
            <span class="step-label">{def.label}</span>
            <span class="sr-only">{SR[state]}</span>
          </li>
        );
      })}
    </ol>
  );
}
