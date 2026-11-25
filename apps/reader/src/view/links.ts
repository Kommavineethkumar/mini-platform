// What a PDF page's links point at, kept only when the Reader can follow them safely. A PDF is untrusted input: a link's
// URI may be `javascript:`, `data:`, `file:` or a lookalike with credentials in it, so only http(s) and a single plain
// mailto address survive, and anything doubtful is dropped rather than rerouted. Following a target is the caller's job.
import type { PdfAnnotation } from "../pdf";

/** A rectangle in PDF user space: `[x1, y1, x2, y2]`. */
export type Rect = [number, number, number, number];

export type LinkTarget =
  | { kind: "dest"; dest: unknown } // explicit array or named string, resolved by the caller
  | { kind: "action"; action: "next" | "prev" | "first" | "last" }
  | { kind: "url"; url: string } // http or https only, normalised
  | { kind: "mail"; address: string }; // one plain ASCII address, as written

export interface PageLink { rect: Rect; target: LinkTarget; title: string }

/** The longest URL kept, before and after normalising. */
export const MAX_URL = 2048;
/** The name of a link to a destination (its page is not known until it is resolved). */
export const GO_TO_PAGE = "Go to page";
/** The names of links that run a named action. */
export const NEXT_PAGE = "Next page";
export const PREVIOUS_PAGE = "Previous page";
export const FIRST_PAGE = "First page";
export const LAST_PAGE = "Last page";

/** ASCII control characters. The URL parser itself drops only tab and newlines inside a URL; stripping every one of them
 *  first means a hidden character can never make the string that is checked differ from the one that is shown. */
const CONTROL = /[\u0000-\u001f\u007f]/g;
/** One plain address: a local part of 1 to 64 characters from a fixed ASCII set, `@`, and a domain of 1 to 253 characters
 *  made of dot-separated labels of 1 to 63 letters, digits or inner hyphens. ASCII only, so no format character (bidi
 *  override, zero-width space) can reach a title, and no `?`, `&`, `#` or `%` can smuggle in a header. */
const LOCAL = /^[A-Za-z0-9!$'*+\-._=^`{|}~]{1,64}$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

function plainAddress(address: string): boolean {
  const at = address.split("@");
  if (at.length !== 2) return false;
  const [local, domain] = at as [string, string];
  return LOCAL.test(local) && domain.length >= 1 && domain.length <= 253 && domain.split(".").every((l) => LABEL.test(l));
}

/** An http(s) URL (normalised) or a mailto address from a link's URI; `null` for anything else. */
export function safeUrl(raw: unknown): LinkTarget | null {
  if (typeof raw !== "string" || raw.length > MAX_URL) return null;
  let u: URL;
  try { u = new URL(raw.replace(CONTROL, "")); } catch { return null; }
  if (u.protocol === "http:" || u.protocol === "https:") {
    if (u.username || u.password || u.href.length > MAX_URL) return null;
    return { kind: "url", url: u.href };
  }
  if (u.protocol === "mailto:") {
    let address: string;
    try { address = decodeURIComponent(u.pathname); } catch { return null; }
    return plainAddress(address) ? { kind: "mail", address } : null;
  }
  return null;
}

type Action = "next" | "prev" | "first" | "last";
const NAMED = new Map<unknown, Action>([["NextPage", "next"], ["PrevPage", "prev"], ["FirstPage", "first"], ["LastPage", "last"]]);
const ACTION_TITLE: Record<Action, string> = { next: NEXT_PAGE, prev: PREVIOUS_PAGE, first: FIRST_PAGE, last: LAST_PAGE };

/** Four finite numbers with corners ordered and a width and height above zero, or `null`. */
function rectOf(r: unknown): Rect | null {
  if (!Array.isArray(r) || r.length !== 4) return null;
  const [x1, y1, x2, y2] = r as unknown[];
  if (!isFiniteNumber(x1) || !isFiniteNumber(y1) || !isFiniteNumber(x2) || !isFiniteNumber(y2)) return null;
  const out: Rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  return out[2] > out[0] && out[3] > out[1] ? out : null;
}
const isFiniteNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A URI decides first, then a named action, then a destination. For a URI only pdf.js's `url` is used: it is what pdf.js
 *  accepted and repaired (`www.` hosts, UTF-8 bytes), and it is still checked like any other. A raw `unsafeUrl` with no
 *  `url` is one pdf.js refused, so the link is dropped; a link with a URI is never rerouted to its action or dest. */
function targetOf(a: PdfAnnotation): LinkTarget | null {
  if (a.url != null || a.unsafeUrl != null) return safeUrl(a.url);
  if (a.action != null) {
    const action = NAMED.get(a.action);
    return action ? { kind: "action", action } : null;
  }
  const d = a.dest;
  return (typeof d === "string" || Array.isArray(d)) && d.length > 0 ? { kind: "dest", dest: d } : null;
}

const titleOf = (t: LinkTarget): string =>
  t.kind === "url" ? t.url : t.kind === "mail" ? t.address : t.kind === "action" ? ACTION_TITLE[t.action] : GO_TO_PAGE;

/** The page's usable links, in annotation order. Malformed input gives no links rather than an error. */
export function linksOf(annotations: readonly PdfAnnotation[]): PageLink[] {
  if (!Array.isArray(annotations)) return [];
  const out: PageLink[] = [];
  for (const a of annotations as readonly unknown[]) {
    if (typeof a !== "object" || a === null) continue;
    const an = a as PdfAnnotation; // promises nothing: every field is `unknown` and checked below
    if (an.subtype !== "Link") continue;
    const rect = rectOf(an.rect);
    if (!rect) continue;
    const target = targetOf(an);
    if (!target) continue;
    out.push({ rect, target, title: titleOf(target) });
  }
  return out;
}
