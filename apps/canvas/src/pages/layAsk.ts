// What the Agent, or another caller, may ask to have laid out (`canvas.pages.lay.v1`), read strictly. It names what is wanted; Canvas finds
// it, shows it to the person and asks. The caller hears that they were asked, and nothing of their tabs, a site or a project.
import type { Link } from "../linkCards";
import { rowName, type Row } from "./rows";
import { siteUrl } from "./siteMap";

export const LAY_ACTION = "canvas.pages.lay.v1";
/** Where a request waits for the view that shows it, and for how long. */
export const LAY_KEY = "mini.canvas.pages.ask.v1";
export const LAY_WAITS_MS = 60_000;

export interface LayAsk { what: "tabs" | "site" | "project" | "pages"; site?: string; project?: string; rows?: Row[]; title?: string }
const KINDS: readonly string[] = ["tabs", "site", "project", "pages"];

const pageOf = (v: unknown): Link[] => {
  const o = (typeof v === "string" ? { url: v } : v) as { url?: unknown; title?: unknown } | null, url = typeof o?.url === "string" ? siteUrl(o.url) : null, title = rowName(o?.title);
  return url ? [{ url, ...(title ? { title } : {}) }] : [];
};
/** The request, or why it is none, for the caller. */
export function readLay(input: unknown): LayAsk | string {
  const o = input as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || !KINDS.includes(o.what as string)) return '"what" is "tabs", "site", "project" or "pages".';
  const what = o.what as LayAsk["what"], title = rowName(o.title), named = title ? { title } : {};
  if (what === "tabs") return { what, ...named };
  if (what === "project") { const project = rowName(o.project); return { what, ...(project ? { project } : {}), ...named }; }
  if (what === "site") { const site = typeof o.site === "string" ? siteUrl(o.site) : null; return site ? { what, site, ...named } : '"site" is the address of a site, such as docs.example.com.'; }
  const rows = (Array.isArray(o.rows) ? o.rows : []).slice(0, 60).flatMap((r): Row[] => { const q = r as { name?: unknown; pages?: unknown } | null, pages = Array.isArray(q?.pages) ? q.pages.slice(0, 300).flatMap(pageOf) : []; return pages.length ? [{ name: rowName(q?.name), pages }] : []; });
  return rows.length ? { what, rows, ...named } : '"rows" is a list of {name, pages: [{url, title}]} with at least one web address.';
}
