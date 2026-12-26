// A theme being tried: it is on every terminal, and this bar says so until the person keeps it or goes back.
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { themeName } from "./registry";

export function TrialBar({ id, more, onStep, onKeep, onBack }: { id: string; more: boolean; onStep: (by: 1 | -1) => void; onKeep: () => void; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>(".btn.primary")?.focus(); }, []);
  const name = themeName(id);
  return (
    <div ref={box} class="ttry" role="toolbar" aria-label="Trying a theme" onKeyDown={(e) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onBack(); }
      else if (by && more && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onStep(by); }
    }}>
      {more && <IconButton icon="left" label="Theme before" onClick={() => onStep(-1)} />}
      <span class="ttry-name" role="status"><span class="ttry-word">Trying </span><b>{name}</b></span>
      {more && <IconButton icon="right" label="Next theme" onClick={() => onStep(1)} />}
      <Button size="sm" onClick={onBack}>Go back</Button>
      <Button size="sm" kind="primary" onClick={onKeep}>Keep it</Button>
    </div>
  );
}
