// Beside the list for a quick-add row: each part Mini understood, in plain labels, and a way to change them first.
import { Button, Kbd, formatShortcut } from "@mini/kit";
import type { QuickRow } from "./quickAdd";

export function QuickAddDetail({ row, verb, asking, onRun, onChange }: { row: QuickRow; verb: string; asking: boolean; onRun: () => void; onChange: () => void }) {
  return (
    <div class="lp-detail pal-quick" data-quick={row.quick.kind}>
      <dl>{row.parts.map((p) => <div key={p.label}><dt>{p.label}</dt><dd>{p.value}</dd></div>)}</dl>
      {row.lines.map((l) => <p key={l} class="muted pal-quick-line">{l}</p>)}
      {!asking && (
        <div class="pal-quick-acts">
          {!row.ask && <Button kind="primary" size="sm" onClick={onRun}>{verb}</Button>}
          <Button kind={row.ask ? "primary" : undefined} size="sm" icon="edit" onClick={onChange}>{row.ask ? "Choose a time" : "Change it first"}</Button>
          <span class="muted"><Kbd>{formatShortcut("Tab")}</Kbd></span>
        </div>
      )}
    </div>
  );
}
