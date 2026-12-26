import { Segmented } from "@mini/kit";
import { useRef } from "preact/hooks";

const VALUES = (["1", "2", "3", "4", "5"] as const).map(value => ({ value, label: value }));

/** One of 1 to 5, as the value and the focus of an hour are given everywhere. The number itself can be typed on it too. */
export function OneToFive({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the choices inside; this only adds typing the number.
  return <div ref={box} class="one-to-five" onKeyDown={e => {
    if (!/^[1-5]$/.test(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation(); onChange(Number(e.key));
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  }}><Segmented kind="choice" label={label} items={VALUES} value={String(value) as (typeof VALUES)[number]["value"]} onChange={v => onChange(Number(v))}/></div>;
}
