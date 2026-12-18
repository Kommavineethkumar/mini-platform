import type { ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useLayoutEffect } from "preact/hooks";
import { useComputed } from "@preact/signals";
import { Icon, Popover } from "@mini/kit";
import { fallbackIcon, siteLetter, tileColor } from "../core/icon";
import { hostOf, pageTitle } from "../core/url";
import { siteIcons } from "../icons";
import { occlude } from "../shell";

export { tileColor };

/** Icon for a site: the page's own favicon when it gave one, else a monochrome letter tile. */
export const SiteTile = memo(function SiteTile({ url, title, size = 16 }: { url: string; title?: string; size?: number }) {
  const isInternalUrl = url.startsWith("mini://");
  const host = isInternalUrl ? "" : (hostOf(url) || title || "?");
  const real = useComputed(() => (host ? siteIcons.value[host] : undefined)).value;
  if (isInternalUrl) {
    const icon = url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : url.includes("extensions") ? "puzzle" : "globe";
    return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}><Icon name={icon} size={size - 2} /></span>;
  }
  if (real) return <img aria-hidden="true" alt="" src={real} width={size} height={size} style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", objectFit: "contain" }} />;
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", background: "var(--fill2)", color: "var(--muted)", fontSize: Math.round(size * 0.62), fontWeight: "var(--fw-semibold)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{siteLetter(host)}</span>;
});

/**
 * Monochrome badge for a site on the start page: holds the page's favicon when cached, else its initial on --fill2.
 */
export const SiteBadge = memo(function SiteBadge({ url, title }: { url: string; title?: string }) {
  const isInternalUrl = url.startsWith("mini://");
  const host = isInternalUrl ? "" : (hostOf(url) || title || "?");
  const real = useComputed(() => (host ? siteIcons.value[host] : undefined)).value;
  return (
    <span class="site-badge" aria-hidden="true">
      {real ? <img alt="" src={real} width={16} height={16} /> : isInternalUrl ? <Icon name={url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : url.includes("extensions") ? "puzzle" : "globe"} size={14} /> : siteLetter(host)}
    </span>
  );
});

/**
 * A menu or popover of the Browser's own that drops over the page. While it is open the shell shows snapshots in place of the
 * native pages (`occlude`), so it is not hidden behind them.
 */
export function Popup({ onClose, children, x, y, width = 244, label, role }: { onClose: () => void; children: ComponentChildren; x: number; y: number; width?: number; label: string; role?: "dialog" }) {
  // The kit Popover holds occlusion too; this keeps the hold named after the menu, from before the first paint. It is a
  // menu with a backdrop, so it may keep the page live under it (shell.ts).
  useLayoutEffect(() => occlude(label, { live: true }), []);
  return <Popover x={Math.max(8, Math.min(x, innerWidth - Math.min(width, innerWidth - 16) - 8))} y={y} width={Math.min(width, innerWidth - 16)} onClose={onClose} label={label} role={role}>{children}</Popover>;
}

/** Where to open a popover that hangs from `el`, aligned to its right edge. */
export function anchorBelow(el: Element, width: number) {
  const r = el.getBoundingClientRect();
  return { x: Math.max(8, Math.min(r.right - width, innerWidth - width - 8)), y: r.bottom + 6 };
}

export const titleOf = pageTitle;
void fallbackIcon;
