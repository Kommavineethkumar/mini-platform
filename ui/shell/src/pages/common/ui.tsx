// Shared page chrome: states from X1 (loading, error, empty), icons, copy, confirm.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Skeleton, Tile } from "@mini/kit";
import { api } from "../../api/client";
import { fallbackIcon, iconSource } from "./svg";

/** Root of a page: fills the pane, positions sheets. */
export function Page({ children }: { children?: ComponentChildren }) {
  return <div style={{ position: "relative", height: "100%", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--ground)" }}>{children}</div>;
}

/** Scrolling content column. */
export function Body({ children, max = 1120, pad = "22px 28px 32px", gap = 18 }: { children?: ComponentChildren; max?: number; pad?: string; gap?: number }) {
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
      <div style={{ maxWidth: max, margin: "0 auto", padding: pad, display: "flex", flexDirection: "column", gap }}>{children}</div>
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "6px 0" }}>
      <Skeleton width={120} height={12} />
      {Array.from({ length: rows }, (_, i) => <Skeleton width={i % 2 ? "82%" : "96%"} height={10} />)}
      <Skeleton height={64} radius={10} />
    </div>
  );
}

/** X1 "Page failed to load": icon tile, what happened, one sentence of why, one primary action. */
export function ErrorState({ error, onRetry, title = "Mini cannot load this" }: { error: string; onRetry?: () => void; title?: string }) {
  return (
    <div role="alert" style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 10, padding: 36 }}>
      <Tile icon="warn" size={40} color="var(--muted)" bg="var(--wash)" radius={12} />
      <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
      <div class="muted" style={{ fontSize: 12.5, maxWidth: 380 }}>{error}</div>
      {onRetry && <Button icon="refresh" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** App glyph as a tile. Package icons are used as masks (see svg.ts); installed apps use the host icon endpoint. */
export function AppIcon({ icon, appId, name, category, size = 40 }: { icon?: string; appId?: string; name?: string; category?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = iconSource(icon) ?? (appId && !failed ? { kind: "url" as const, url: api.iconUrl(appId) } : undefined);
  const inner = Math.round(size * 0.5);
  useEffect(() => {
    if (!src || src.kind !== "url") return;
    let live = true;
    const img = new Image();
    img.onerror = () => { if (live) setFailed(true); };
    img.src = src.url;
    return () => { live = false; };
  }, [src?.url]);
  if (src && !(failed && src.kind === "url")) {
    const mask = `url("${src.url}") center / contain no-repeat`;
    return (
      <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: Math.round(size * 0.28), background: "var(--raised)", boxShadow: "var(--pill-shadow)", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--ink)" }}>
        <span style={{ width: inner, height: inner, background: "currentColor", mask, WebkitMask: mask } as JSX.CSSProperties} />
      </span>
    );
  }
  return <Tile icon={fallbackIcon(name, category)} size={size} radius={Math.round(size * 0.28)} />;
}

export function CopyButton({ text, label = "Copy", onCopied }: { text: string; label?: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(t.current), []);
  return (
    <Button size="sm" icon={done ? "check" : "copy"} onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { /* clipboard may be blocked; the text is still selectable */ }
      setDone(true); onCopied?.();
      clearTimeout(t.current);
      t.current = setTimeout(() => setDone(false), 1500);
    }}>{done ? "Copied" : label}</Button>
  );
}

/** Monospace block for commands and JSON. */
export function Code({ children, copy }: { children: string; copy?: boolean }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", background: "var(--field)", borderRadius: 8, boxShadow: "var(--pill-shadow)", padding: "8px 10px" }}>
      <pre class="mono" style={{ margin: 0, flex: 1, minWidth: 0, fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{children}</pre>
      {copy && <CopyButton text={children} />}
    </div>
  );
}

export function Chips({ items }: { items: string[] }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{items.map((s) => <span class="chip">{s}</span>)}</div>;
}

/** Caption row used above grouped lists. */
export function Cap({ children }: { children?: ComponentChildren }) {
  return <div class="cap" style={{ marginBottom: 2 }}>{children}</div>;
}

export function ConfirmDialog(props: {
  title: string; sub?: string; children?: ComponentChildren; confirm: string; danger?: boolean; busy?: boolean; error?: string;
  onConfirm: () => void; onClose: () => void; width?: number; disabled?: boolean;
}) {
  return (
    <Dialog title={props.title} sub={props.sub} width={props.width ?? 460} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={props.busy}>Cancel</Button>
        <Button kind={props.danger ? "danger" : "primary"} onClick={props.onConfirm} disabled={props.busy || props.disabled}>{props.busy ? "Working..." : props.confirm}</Button>
      </>}>
      {props.children}
      <ErrorNote error={props.error} />
    </Dialog>
  );
}

/** Row used by lists of things with an icon, text and trailing controls. */
export function ListRow({ lead, title, sub, right, onClick, selected }: { lead?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; onClick?: () => void; selected?: boolean }) {
  const common = { style: { display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 10, width: "100%", border: 0, textAlign: "left" as const, background: selected ? "var(--sel)" : "transparent" } };
  const body = (
    <>
      {lead}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 550, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
        {sub && <div class="muted" style={{ fontSize: 12, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>}
      </div>
      {right}
    </>
  );
  return onClick ? <button type="button" class="row" onClick={onClick} {...common} style={{ ...common.style, height: "auto" }}>{body}</button> : <div {...common}>{body}</div>;
}

export function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} style={{ border: 0, background: "transparent", color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 4, padding: 0, fontSize: 12.5, alignSelf: "flex-start" }}><Icon name="left" size={13} />{label}</button>;
}
