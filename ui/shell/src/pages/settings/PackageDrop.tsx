// Settings › Developer › Install from file: a drop zone with Choose…, and the preview of the package before anything is
// installed (flow SET-33; the reading is pages/settings/packageRead.ts). The preview says what the package is, its SHA-256,
// that a file carries no signature Mini can check, and the permissions it will ask for. "Review and install" then runs the
// usual install, whose review asks for each permission; nothing is installed before that.
import { useRef, useState } from "preact/hooks";
import { Button, Pill, textPx } from "@mini/kit";
import { PackageError, previewChip, readPackage, type PackagePreview } from "./packageRead";

export type PackagePick = { preview: PackagePreview; source: Record<string, unknown> };

/** The drop zone and Choose…; `onRead` gets the preview and the install source of a package that read cleanly. */
export function PackageDropZone({ onRead }: { onRead: (p: PackagePick) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const take = async (files: FileList | null | undefined) => {
    const f = files?.[0];
    if (!f) return;
    if (files && files.length > 1) { setError("Drop one package at a time."); return; }
    setError(undefined); setBusy(true);
    try {
      const { preview, base64 } = await readPackage(f);
      onRead({ preview, source: { kind: "bytes", base64 } });
    } catch (e) {
      setError(e instanceof PackageError ? e.message : "Mini could not read that file.");
    } finally { setBusy(false); }
  };
  return (
    <section class="pkg-drop" aria-label="Drop a package" data-over={over ? "" : undefined} data-testid="package-drop"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer?.files); }}>
      <div style={{ fontSize: "var(--fs-body)" }}>{busy ? "Reading the package…" : <>Drop a <b style={{ fontWeight: "var(--fw-semibold)" }}>.minipkg</b> here</>}</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Mini reads it here and shows what it asks for before anything installs.</div>
      <Button icon="folder" disabled={busy} onClick={() => input.current?.click()}>Choose…</Button>
      <input ref={input} type="file" accept=".minipkg" hidden aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const el = e.currentTarget; void take(el.files).finally(() => { el.value = ""; }); }} />
      {error && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{error}</div>}
    </section>
  );
}

/** What the package is and asks for, with Review and install. */
export function PackagePreviewCard({ preview: p, onInstall, onCancel }: { preview: PackagePreview; onInstall: () => void; onCancel: () => void }) {
  const asks = p.lines.filter((l) => l.asks);
  return (
    <section class="pkg-preview" aria-label={`Package ${p.name}`} data-testid="package-preview">
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <b style={{ fontWeight: "var(--fw-semibold)" }}>{p.name}</b>
        {p.version && <span class="num muted">{p.version}</span>}
        <span class="mono muted" style={{ fontSize: "var(--fs-sm)" }}>{p.appId}</span>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>By {p.publisher} (not verified) · SHA-256 <span class="mono">{p.sha256.slice(0, 12)}</span></div>
      <div><Pill kind={p.grants ? "warn" : "ok"}>{previewChip(p)}</Pill></div>
      {asks.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "var(--sp-35)", fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: "var(--sp-05)" }} aria-label="Permissions it asks for">
          {asks.map((l) => <li key={l.id}><b style={{ fontWeight: "var(--fw-semibold)" }}>{l.title}</b>{l.reason ? <span class="muted"> · {l.reason}</span> : null}</li>)}
        </ul>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Mini can't check who made a file, so the publisher is only what the file says. You choose each permission in the review.</div>
      <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" icon="upload" onClick={onInstall}>Review and install</Button>
      </div>
    </section>
  );
}
