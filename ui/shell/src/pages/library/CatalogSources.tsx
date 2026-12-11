// LIB-27: while a catalogue source is offline, Library › Apps lists each source and where it stands: built-in apps still list and
// install, a portal shows what was saved on this device and when, with Try again. Nothing shows while every source answered.
import { Button, Pill } from "@mini/kit";
import type { SourceRow } from "./savedCatalog";

export function CatalogSources({ rows, busy, onRetry }: { rows: readonly SourceRow[]; busy?: boolean; onRetry: () => void }) {
  if (!rows.some((r) => r.state === "saved" || r.state === "none")) return null;
  return (
    <section class="lib-sources" aria-label="Catalogue sources" data-catalog-sources>
      <ul>
        {rows.map((r) => (
          <li key={r.source} data-source={r.source} data-state={r.state}>
            <b>{r.label}</b>
            <span class="muted">{r.line}</span>
            <span style={{ flex: 1 }} />
            {r.state === "saved" || r.state === "none"
              ? <Button size="sm" kind="ghost" disabled={busy} label={`Try ${r.label} again`} onClick={onRetry}>Try again</Button>
              : <Pill kind="ok" dot>{r.state === "builtin" ? "Works offline" : "Online"}</Pill>}
          </li>
        ))}
      </ul>
    </section>
  );
}
