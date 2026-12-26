// Privacy of sidebar rows (docs/design/app-kinds.md § 7.4; CONTRACT § 3.4 "Privacy of rows"). Pure, no imports beyond the redaction module.
//
// Mirror of crates/mini-contract/src/sidebar_privacy.rs; both run sdk/js/contract/sidebar-privacy.cases.json. Change the Rust side, this
// file and the fixture together. A row is *private* when it says so (`private: true`), or when it says nothing and its app declared
// `{"id": "shell.sidebar", "privacy": "private"}` in `capabilities`. The level comes from the widget function with the sidebar as the
// surface, so Presenting, the lock screen and the org's `dashboard.audience.*` ceilings treat rows like widgets.
import { widgetLevel, type AudienceContext } from "./redaction";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The capability whose request carries the app-wide declaration. */
export const SIDEBAR_CAPABILITY = "shell.sidebar";

/** What a hidden title says instead, by kind. Neutral: no word of the app's data. */
export function placeholderTitle(kind: unknown): string {
  switch (kind) {
    case "tab": return "Private tab";
    case "task": return "Private task";
    case "session": return "Private session";
    case "chat": return "Private chat";
    case "run": return "Private run";
    default: return "Private item";
  }
}

/** Does the app declare that its sidebar rows hold private data? (`capabilities[]` entry `shell.sidebar` with `privacy: "private"`.) */
export function sidebarRowsPrivate(manifest: { capabilities?: unknown } | undefined | null): boolean {
  const caps = manifest?.capabilities;
  if (!Array.isArray(caps)) return false;
  const c = caps.find((x) => isObj(x) && x.id === SIDEBAR_CAPABILITY);
  return isObj(c) && c.privacy === "private";
}

/** The longest `create` label an app may declare. */
export const SIDEBAR_CREATE_MAX = 40;
/**
 * What the plus on an open app's row says ("New board"), or null when the app offers none (`capabilities[]` entry `shell.sidebar`
 * with `create`). A press is `sidebar.create {}` (CONTRACT § 3.4).
 */
export function sidebarCreateLabel(manifest: { capabilities?: unknown } | undefined | null): string | null {
  const caps = manifest?.capabilities;
  const c = Array.isArray(caps) ? caps.find((x) => isObj(x) && x.id === SIDEBAR_CAPABILITY) : undefined;
  const label = isObj(c) && typeof c.create === "string" ? c.create.trim() : "";
  return label && label.length <= SIDEBAR_CREATE_MAX ? label : null;
}

/** The row's own mark wins; otherwise the app's declaration. */
export const rowIsPrivate = (appPrivate: boolean, entry: unknown): boolean => (isObj(entry) && typeof entry.private === "boolean" ? entry.private : appPrivate);

export type RowLevel = "full" | "redacted" | "hidden";
export interface RedactedRow<E> { level: RowLevel; entry?: E }

function redactedRow(e: Json): Json {
  const o: Json = {};
  const kind = typeof e.kind === "string" ? e.kind : "item";
  for (const k of ["id", "appId", "kind", "parentId", "pinned", "openedAt", "lastActiveAt", "snoozedUntil", "order"]) if (e[k] !== undefined) o[k] = e[k];
  o.title = placeholderTitle(kind);
  o.redacted = true;
  if (isObj(e.state)) {
    const st: Json = {};
    for (const k of ["active", "loading", "audible", "sharing", "agent", "unread"]) if (typeof e.state[k] === "boolean") st[k] = e.state[k];
    if (typeof e.state.badge === "number") st.badge = e.state.badge; // a count is structure; text in a badge is words
    o.state = st;
  }
  return o;
}

/**
 * What a viewer may see of one row: `full` (unchanged), `redacted` (neutral title, structure only, no url, icon, thumbnail, group,
 * subtitle, spark or actions) or `hidden`. `ctx.surface` is forced to the sidebar.
 */
export function redactSidebarEntry<E extends object>(entry: E, appPrivate: boolean, ctx: AudienceContext = {}): RedactedRow<E> {
  if (!rowIsPrivate(appPrivate, entry)) return { level: "full", entry };
  const level = widgetLevel("private", { ...ctx, surface: "sidebar" }).level;
  if (level === "full") return { level: "full", entry };
  if (level === "hidden") return { level: "hidden" };
  return { level: "redacted", entry: redactedRow(entry as Json) as E };
}
