// Under the preset fields: every saved length, each with a way to take it off, and one Undo for the last one taken off. The
// one that is left always stays, since a block needs a length.
import { IconButton, LinkButton, useListMotion, useMakesRoom } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { lengthKeys, putBack, without, type Preset, type Removed } from "./lengths";

export function PresetList(props: { presets: readonly Preset[]; disabled: boolean; /** Saves the list; false when it was not saved. */ onSave: (next: Preset[], said: string) => Promise<boolean> }) {
  const { presets, disabled, onSave } = props;
  const [removed, setRemoved] = useState<Removed | null>(null);
  const box = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const keys = lengthKeys(presets);
  // A length that goes fades where it stood and the others close up; the line with Undo drops in under them.
  useListMotion(list, keys);
  useMakesRoom(box, removed ? "undo" : "", ".preset-undo");
  /** Where focus goes once the row or the Undo it was on is gone: the Undo, or the row that came back. */
  const next = useRef<"undo" | number | null>(null);
  useLayoutEffect(() => {
    const to = next.current;
    next.current = null;
    if (to === null) return;
    const el = to === "undo" ? box.current?.querySelector<HTMLElement>(".preset-undo button") : box.current?.querySelectorAll<HTMLElement>("li button")[to];
    el?.focus();
  }, [removed]);
  const remove = async (at: number) => {
    const change = without(presets, at);
    if (!change || disabled || !(await onSave(change.next, `${change.removed.preset.title} removed.`))) return;
    next.current = "undo";
    setRemoved(change.removed);
  };
  const undo = async () => {
    if (!removed || disabled || !(await onSave(putBack(presets, removed), `${removed.preset.title} is back.`))) return;
    next.current = Math.min(removed.at, presets.length);
    setRemoved(null);
  };
  return <div class="presets" ref={box}>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul ref={list} role="list" aria-label="Saved lengths">
      {presets.map((p, i) => <li key={keys[i]} data-flip-key={keys[i]}>
        <span class="preset-t">{p.title}</span><span class="preset-m">{p.minutes} min</span>
        {presets.length > 1 && <IconButton icon="x" size={14} label={`Remove ${p.title}, ${p.minutes} minutes`} disabled={disabled} onClick={() => void remove(i)} />}
      </li>)}
    </ul>
    {removed && <p class="preset-undo">{removed.preset.title} removed. <LinkButton onClick={() => void undo()}>Undo</LinkButton></p>}
  </div>;
}
