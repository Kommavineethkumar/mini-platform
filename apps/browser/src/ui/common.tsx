import type { ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useLayoutEffect } from "preact/hooks";
import { useComputed } from "@preact/signals";
import { Icon, Popover, toneOf } from "@mini/kit";
import { fallbackIcon, siteLetter, tileColor } from "../core/icon";
import { hostOf, pageTitle, parseUrl } from "../core/url";
import { siteIcons } from "../icons";
import { occlude } from "../shell";

export { tileColor };

/** Icon for a site: the page's own favicon when it gave one, else a monochrome letter tile. */
export const SiteTile = memo(function SiteTile({ url, title, size = 16 }: { url: string; title?: string; size?: number }) {
  const isInternalUrl = url.startsWith("mini://");
  const host = isInternalUrl ? "" : (hostOf(url) || title || "?");
  const real = useComputed(() => (host ? siteIcons.value[host] : undefined)).value;
  if (isInternalUrl) {
    const icon = url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : url.includes("readlater") ? "book" : url.includes("collections") ? "layers" : url === "mini://answers" ? "agent" : url === "mini://watched" ? "eye" : url.includes("extensions") ? "puzzle" : url.startsWith("mini://updates") ? "eye" : url.startsWith("mini://compare") ? "columns" : "globe";
    return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}><Icon name={icon} size={size - 2} /></span>;
  }
  if (real) return <img aria-hidden="true" alt="" src={real} width={size} height={size} style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", objectFit: "contain" }} />;
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-xs)", background: "var(--fill2)", color: "var(--muted)", fontSize: Math.round(size * 0.62), fontWeight: "var(--fw-semibold)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{siteLetter(host)}</span>;
});

/**
 * Badge for a site on the start page: holds the page's favicon when cached, else its initial in a colour of its own.
 */
export const SiteBadge = memo(function SiteBadge({ url, title, initial }: { url: string; title?: string; /** The letter to show until the site gives an icon, when its name does not start like its address. */ initial?: string }) {
  const isInternalUrl = url.startsWith("mini://");
  const host = isInternalUrl ? "" : (hostOf(url) || title || "?");
  const real = useComputed(() => (host ? siteIcons.value[host] : undefined)).value;
  return (
    <span class={`site-badge${host && !real ? " mini-tone lettered" : ""}`} data-tone={host && !real ? toneOf(host) : undefined} aria-hidden="true">
      {real ? <img alt="" src={real} width={16} height={16} /> : isInternalUrl ? <Icon name={url.includes("history") ? "history" : url.includes("bookmarks") ? "bookmark" : url.includes("readlater") ? "book" : url.includes("collections") ? "layers" : url === "mini://answers" ? "agent" : url === "mini://watched" ? "eye" : url.includes("extensions") ? "puzzle" : url.startsWith("mini://updates") ? "eye" : url.startsWith("mini://compare") ? "columns" : "globe"} size={14} /> : initial ?? siteLetter(host)}
    </span>
  );
});

/**
 * The quiet words beside a page's name in a list: its site. A page with no title, or whose title is only its site's address (as
 * while it loads), is already named by its site, so it gets the rest of its address instead of the same words twice.
 */
export function placeOf(url: string, title: string | undefined): string {
  const host = hostOf(url);
  if (!host) return url;
  if (title && title.replace(/^www\./, "") !== host) return host;
  const u = parseUrl(url);
  const rest = u ? u.pathname + u.search : "";
  if (rest.length < 2) return "";
  try { return decodeURI(rest); } catch { return rest; }
}

/** A page's name in search results, with the words that were typed marked where they appear in it. */
export function Found({ text, words }: { text: string; words: readonly string[] }) {
  const low = text.toLowerCase();
  // Lowercasing can change the length of a few letters; then the places would be off, so nothing is marked.
  if (!words.length || low.length !== text.length) return <>{text}</>;
  const hit = new Uint8Array(text.length);
  for (const w of words) for (let at = low.indexOf(w); w && at >= 0; at = low.indexOf(w, at + w.length)) hit.fill(1, at, at + w.length);
  const out: ComponentChildren[] = [];
  for (let i = 0; i < text.length;) {
    let j = i + 1;
    while (j < text.length && hit[j] === hit[i]) j++;
    out.push(hit[i] ? <mark class="found">{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return <>{out}</>;
}

/**
 * A menu or popover of the Browser's own that drops over the page. While it is open the shell shows snapshots in place of the
 * native pages (`occlude`), so it is not hidden behind them.
 */
export function Popup({ onClose, children, x, y, width = 244, label, role, ownPlace }: { onClose: () => void; children: ComponentChildren; x: number; y: number; width?: number; label: string; role?: "dialog"; ownPlace?: boolean }) {
  // The kit Popover holds occlusion too; this keeps the hold named after the menu, from before the first paint. It is a
  // menu with a backdrop, so it may keep the page live under it (shell.ts).
  useLayoutEffect(() => occlude(label, { live: true }), []);
  return <Popover x={Math.max(8, Math.min(x, innerWidth - Math.min(width, innerWidth - 16) - 8))} y={y} width={Math.min(width, innerWidth - 16)} onClose={onClose} label={label} role={role} ownPlace={ownPlace}>{children}</Popover>;
}

/** Where to open a popover that hangs from `el`, aligned to its right edge. */
export function anchorBelow(el: Element, width: number) {
  const r = el.getBoundingClientRect();
  return { x: Math.max(8, Math.min(r.right - width, innerWidth - width - 8)), y: r.bottom + 6 };
}

export const titleOf = pageTitle;
void fallbackIcon;
