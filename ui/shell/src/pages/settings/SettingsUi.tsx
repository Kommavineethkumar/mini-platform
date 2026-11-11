import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { IconButton, MenuItem, Popover, textPx } from "@mini/kit";

/** Page head used by every settings section: title, one line of help, optional actions. */
export function SectionHead({ title, sub, right }: { title: string; sub?: string; right?: ComponentChildren }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 class="t-head" style={{ margin: 0 }}>{title}</h1>
        {sub && <div class="muted" style={{ fontSize: textPx(12.5), marginTop: 2 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

/** "..." menu for a table row. */
export function RowMenu({ label, items }: { label: string; items: { text: string; icon?: string; danger?: boolean; run: () => void }[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  return (
    <>
      <IconButton icon="more" label={label} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 180), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={180} label={label} onClose={() => setAt(undefined)}>
          {items.map((i) => <MenuItem icon={i.icon} danger={i.danger} onClick={() => { setAt(undefined); i.run(); }}>{i.text}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** Card with a lead icon used by selectable options (agent mode, onboarding choices). */
export function Choice({ selected, onClick, title, sub, lead, name }: { selected: boolean; onClick: () => void; title: ComponentChildren; sub?: ComponentChildren; lead?: ComponentChildren; name?: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onClick} data-name={name}
      style={{ display: "flex", gap: 10, alignItems: "flex-start", textAlign: "left", padding: "12px 14px", border: 0, borderRadius: 12, background: "var(--raised)", boxShadow: selected ? "0 0 0 1.5px var(--sys-accent), var(--card-shadow)" : "var(--card-shadow)", width: "100%", transition: "box-shadow var(--dur-fast) var(--ease)" }}>
      {lead}
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: textPx(13.5), fontWeight: 600 }}>{title}</span>
        {sub && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)", marginTop: 2 }}>{sub}</span>}
      </span>
      <span aria-hidden="true" style={{ width: 16, height: 16, flex: "none", borderRadius: "50%", marginTop: 2, boxShadow: `inset 0 0 0 ${selected ? "5px var(--accent)" : "1.5px var(--hair3)"}`, transition: "box-shadow var(--dur-base) var(--ease)" }} />
    </button>
  );
}
