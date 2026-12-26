import { Toggle } from "@mini/kit";

/** A switch with what it means beside it; pressing the words turns it too. */
export function Choice({ on, onChange, label, sub }: { on: boolean; onChange(v: boolean): void; label: string; sub: string }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the kit's Toggle, a button inside the label.
    <label class="fill-choice"><Toggle on={on} onChange={onChange} label={label} /><span><b>{label}</b><span class="muted">{sub}</span></span></label>
  );
}
