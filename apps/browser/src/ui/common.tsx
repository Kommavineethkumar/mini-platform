import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import { hostOf } from "../core/url";

const TILE = ["#5b6cf0", "#d9822b", "#2c9f6b", "#c2477d", "#2b8fbd", "#8a5cd6", "#3d3d45", "#1f9d8b", "#2b6fd6", "#24292f"];

export function tileColor(seed: string) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE[h % TILE.length]!;
}

/** Letter tile for a site (no remote favicons: the app's CSP allows none). */
export function SiteTile({ url, title, size = 16 }: { url: string; title?: string; size?: number }) {
  if (url.startsWith("mini://")) {
    const icon = url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : "globe";
    return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: 4, display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}><Icon name={icon} size={size - 2} /></span>;
  }
  const host = hostOf(url) || title || "?";
  const letter = (host.replace(/^[^a-z0-9]+/i, "")[0] ?? "?").toUpperCase();
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: 4, background: tileColor(host), color: "#fff", fontSize: Math.round(size * 0.62), fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{letter}</span>;
}

export function Popup({ onClose, children, style, label }: { onClose: () => void; children: ComponentChildren; style: Record<string, string | number>; label: string }) {
  return (
    <>
      <div class="pop-back" onClick={onClose} />
      <div class="pop" role="menu" aria-label={label} style={style} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>{children}</div>
    </>
  );
}

export function titleOf(t: { title: string; url: string }) {
  if (t.url.startsWith("mini://")) {
    const p = t.url.slice(7);
    return p === "history" ? "History" : p === "bookmarks" ? "Bookmarks" : "New tab";
  }
  return t.title || hostOf(t.url) || t.url;
}
