// What a PDF page's links point at, kept only when the Reader can follow them safely. A PDF is untrusted input: a link's
// URI may be `javascript:`, `data:`, `file:` or a lookalike with credentials in it, so only http(s) and a single mailto
// address survive, and anything doubtful is dropped rather than rerouted. Following a target is the caller's job.
import type { PdfAnnotation } from "../pdf";

/** A rectangle in PDF user space: `[x1, y1, x2, y2]`. */
export type Rect = [number, number, number, number];

export type LinkTarget =
  | { kind: "dest"; dest: unknown } // explicit array or named string, resolved by the caller
  | { kind: "action"; action: "next" | "prev" | "first" | "last" }
  | { kind: "url"; url: string } // http or https only, normalised
  | { kind: "mail"; address: string };

export interface PageLink { rect: Rect; target: LinkTarget; title: string }

/** The longest URL kept, before and after normalising. */
export const MAX_URL = 2048;
/** The name of a link inside the document (a destination or a named action). */
export const GO_TO_PAGE = "Go to page";

/** ASCII control characters, which browsers drop from a URL (so `java\tscript:` is `javascript:`). */
const CONTROL = /[\u0000-\u001f\u007f]/g;
/** What one address cannot contain: control characters, whitespace, or a separator that starts a second address. */
const NOT_ONE_ADDRESS = /[\u0000-\u001f\u007f\s,;]/;

/** An http(s) URL (normalised) or a mailto address from a link's raw URI; `null` for anything else. */
export function safeUrl(raw: unknown): LinkTarget | null {
  if (typeof raw !== "string" || raw.length > MAX_URL) return null;
  let u: URL;
  try { u = new URL(raw.replace(CONTROL, "").trim()); } catch { return null; }
  if (u.protocol === "http:" || u.protocol === "https:") {
    if (u.username || u.password || u.href.length > MAX_URL) return null;
    return { kind: "url", url: u.href };
  }
  if (u.protocol === "mailto:") {
    let address: string;
    try { address = decodeURIComponent(u.pathname); } catch { return null; }
    return address && !NOT_ONE_ADDRESS.test(address) ? { kind: "mail", address } : null;
  }
  return null;
}

const NAMED = new Map<unknown, "next" | "prev" | "first" | "last">([
  ["NextPage", "next"], ["PrevPage", "prev"], ["FirstPage", "first"], ["LastPage", "last"],
]);

/** Four finite numbers with corners ordered and a width and height above zero, or `null`. */
function rectOf(r: unknown): Rect | null {
  if (!Array.isArray(r) || r.length !== 4 || !r.every((n) => Number.isFinite(n))) return null;
  const [x1, y1, x2, y2] = r as Rect;
  const out: Rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  return out[2] > out[0] && out[3] > out[1] ? out : null;
}

/** pdf.js's order: a URI (raw before accepted), then a named action, then a destination. The first one present decides. */
function targetOf(a: PdfAnnotation): LinkTarget | null {
  const raw = a.unsafeUrl ?? a.url;
  if (raw != null) return safeUrl(raw);
  if (a.action != null) {
    const action = NAMED.get(a.action);
    return action ? { kind: "action", action } : null;
  }
  const d = a.dest;
  return (typeof d === "string" || Array.isArray(d)) && d.length > 0 ? { kind: "dest", dest: d } : null;
}

const titleOf = (t: LinkTarget): string => (t.kind === "url" ? t.url : t.kind === "mail" ? t.address : GO_TO_PAGE);

/** The page's usable links, in annotation order. Malformed input gives no links rather than an error. */
export function linksOf(annotations: readonly PdfAnnotation[]): PageLink[] {
  if (!Array.isArray(annotations)) return [];
  const out: PageLink[] = [];
  for (const a of annotations as readonly unknown[]) {
    if (typeof a !== "object" || a === null) continue;
    const an = a as PdfAnnotation;
    if (an.subtype !== "Link") continue;
    const rect = rectOf(an.rect);
    if (!rect) continue;
    const target = targetOf(an);
    if (!target) continue;
    out.push({ rect, target, title: titleOf(target) });
  }
  return out;
}
