// The launcher's inline arrange bar: the four places a tile can open (state/launcherArrange.ts). A toolbar: arrows move,
// 1–4 choose, Return presses the focused target, Escape closes the bar (not the launcher). Unavailable targets stay,
// `aria-disabled`, with the reason as their title.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon, Kbd } from "@mini/kit";
import type { ArrangeOption, ArrangeTarget } from "../../state/launcherArrange";

export interface ArrangeBarProps { label: string; options: ArrangeOption[]; onPick(t: ArrangeTarget): void; onClose(): void }

export function ArrangeBar({ label, options, onPick, onClose }: ArrangeBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const buttons = () => [...(root.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  useLayoutEffect(() => { (root.current?.querySelector<HTMLButtonElement>('button:not([aria-disabled="true"])') ?? buttons()[0])?.focus(); }, []);
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    const byKey = options.find((o) => o.shortcut === e.key);
    if (byKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); onPick(byKey.id); return; }
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (dir || e.key === "Home" || e.key === "End") {
      e.preventDefault(); e.stopPropagation();
      const b = buttons(), i = b.indexOf(document.activeElement as HTMLButtonElement);
      (e.key === "Home" ? b[0] : e.key === "End" ? b[b.length - 1] : b[(i + dir + b.length) % b.length])?.focus();
    } else if (e.key === "Enter" && e.altKey) { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  return (
    <div ref={root} class="lc-arrbar" role="toolbar" aria-label={label} aria-orientation="horizontal" onKeyDown={key as any}>
      {options.map((o) => (
        <button key={o.id} type="button" data-target={o.id} aria-disabled={o.enabled ? undefined : "true"} aria-keyshortcuts={o.shortcut} title={o.enabled ? undefined : o.reason} onClick={() => onPick(o.id)}>
          <Icon name={o.icon} size={14} /><span>{o.label}</span><Kbd>{o.shortcut}</Kbd>
        </button>
      ))}
    </div>
  );
}
