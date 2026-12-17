// LIB-27: while a catalogue source is offline, Library › Apps lists each source and where it stands: built-in apps still list and
// install, a portal shows what was saved on this device and when, with Try again. Nothing shows while every source answered.
// LIB-05: the ⋯ menu's Catalogue sources opens the same list as a dialog, every source shown whether or not one is offline.
import { Button, Dialog, Pill } from "@mini/kit";
import type { SourceRow } from "./savedCatalog";

const offline = (r: SourceRow) => r.state === "saved" || r.state === "none";

function SourceList({ rows, busy, onRetry, keepRetryFocus }: { rows: readonly SourceRow[]; busy?: boolean; onRetry: () => void; keepRetryFocus?: boolean }) {
  return (
    <ul>
      {rows.map((r) => (
        <li key={r.source} data-source={r.source} data-state={r.state} tabIndex={keepRetryFocus ? -1 : undefined}>
          <b>{r.label}</b>
          <span class="muted">{r.line}</span>
          <span style={{ flex: 1 }} />
          {offline(r)
            ? <Button size="sm" kind="ghost" disabled={busy} label={`Try again: ${r.label}`} onClick={event => {
              const from = event.currentTarget;
              if (keepRetryFocus && event.detail === 0 && from instanceof HTMLButtonElement
                && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from) from.closest("li")?.focus({ preventScroll: true });
              onRetry();
            }}>Try again</Button>
            : <Pill kind="ok" dot>{r.state === "builtin" ? "Works offline" : "Online"}</Pill>}
        </li>
      ))}
    </ul>
  );
}

export function CatalogSources({ rows, busy, onRetry }: { rows: readonly SourceRow[]; busy?: boolean; onRetry: () => void }) {
  if (!rows.some(offline)) return null;
  return (
    <section class="lib-sources" aria-label="Catalogue sources" data-catalog-sources>
      <SourceList rows={rows} busy={busy} onRetry={onRetry} />
    </section>
  );
}

/** Every place the catalogue comes from and where it stands (the ⋯ menu's Catalogue sources). Portals are added in Settings › Accounts. */
export function CatalogSourcesDialog({ rows, busy, onRetry, onClose, goAccounts }: { rows: readonly SourceRow[]; busy?: boolean; onRetry: () => void; onClose: () => void; goAccounts: () => void }) {
  return (
    <Dialog title="Catalogue sources" sub="Where the apps in the Library come from." width={520} onClose={onClose}
      footer={<><Button onClick={goAccounts}>Accounts…</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <section class="lib-sources" aria-label="Catalogue sources" data-testid="catalog-sources-dialog">
        <SourceList rows={rows} busy={busy} onRetry={onRetry} keepRetryFocus />
        {busy && <p role="status">Checking catalogue sources…</p>}
      </section>
      <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>Mini’s built-in apps always list. A portal joins this list when you connect its account in Settings › Accounts.</p>
    </Dialog>
  );
}
