import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { Icon, Popover } from "@mini/kit";
import { fallbackIcon, siteLetter, tileColor } from "../core/icon";
import { hostOf, pageTitle } from "../core/url";
import { siteIcons } from "../icons";
import { occlude } from "../shell";

export { tileColor };

/** Icon for a site: the page's own favicon when it gave one, else a letter tile. Private tabs show a plain tile. */
export function SiteTile({ url, title, size = 16 }: { url: string; title?: string; size?: number }) {
  if (url.startsWith("mini://")) {
    const icon = url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : "globe";
    return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: 4, display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}><Icon name={icon} size={size - 2} /></span>;
  }
  const host = hostOf(url) || title || "?";
  const real = siteIcons.value[host];
  if (real) return <img aria-hidden="true" alt="" src={real} width={size} height={size} style={{ width: size, height: size, flex: "none", borderRadius: 4, objectFit: "contain" }} />;
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: 4, background: tileColor(host), color: "#fff", fontSize: Math.round(size * 0.62), fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{siteLetter(host)}</span>;
}

/**
 * A menu or popover of the Browser's own that drops over the page. While it is open the shell shows snapshots in place of the
 * native pages (`occlude`), so it is not hidden behind them.
 */
export function Popup({ onClose, children, x, y, width = 244, label }: { onClose: () => void; children: ComponentChildren; x: number; y: number; width?: number; label: string }) {
  useEffect(() => occlude(label), []);
  return <Popover x={Math.max(8, Math.min(x, innerWidth - Math.min(width, innerWidth - 16) - 8))} y={y} width={Math.min(width, innerWidth - 16)} onClose={onClose} label={label}>{children}</Popover>;
}

/** Where to open a popover that hangs from `el`, aligned to its right edge. */
export function anchorBelow(el: Element, width: number) {
  const r = el.getBoundingClientRect();
  return { x: Math.max(8, Math.min(r.right - width, innerWidth - width - 8)), y: r.bottom + 6 };
}

export const titleOf = pageTitle;
void fallbackIcon;
