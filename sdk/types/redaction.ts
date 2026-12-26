// Presentation levels of widgets (docs/design/app-kinds.md § 7.4, AK9; CONTRACT § 3.7 "Presentation levels"). Pure functions, no imports.
//
// ONE module decides what a widget may show to whom. Whatever draws a widget (the Dashboard, the widget runtime, the sidebar block, the
// top bar chip, the lock screen, a tray popover) passes the widget's output through `redactWidgetOutput` and draws only what comes back.
// Mirror of crates/mini-contract/src/redaction.rs; both run sdk/js/contract/widget-redaction.cases.json. Change the Rust side, this file
// and the fixture together. The tables of levels and widgetAudiences are in the Rust file's header.

/** How much of a widget may be seen. Ordered: hidden < glance < redacted < full. */
export type WidgetLevel = "hidden" | "glance" | "redacted" | "full";
const RANK: Record<WidgetLevel, number> = { hidden: 0, glance: 1, redacted: 2, full: 3 };
export const WIDGET_LEVELS: readonly WidgetLevel[] = ["hidden", "glance", "redacted", "full"];

/** `widgets[].privacy`: `public` (safe anywhere), `private` (default: redact when locked or shared), `secret` (glance only, none on team displays). */
export type WidgetPrivacy = "public" | "private" | "secret";
export const WIDGET_PRIVACY: readonly WidgetPrivacy[] = ["public", "private", "secret"];

/** Where the widget is drawn. `topbar` and `island` are always glance; `lock` is any place shown while Mini is locked; `team` is a team dashboard. */
export type WidgetSurface = "dashboard" | "sidebar" | "topbar" | "island" | "lock" | "team";
/** `privacy.widgetsWhenLocked`. */
export type WidgetsWhenLocked = "redact" | "hide" | "show";
export type WidgetAudience = "island" | "locked" | "presenting" | "team" | "person";

/** Organisation ceilings (`dashboard.audience.<audience>`): the most an audience may see. Absent: no ceiling. */
export interface AudiencePolicy { person?: WidgetLevel; locked?: WidgetLevel; presenting?: WidgetLevel; team?: WidgetLevel }

/** Everything the function needs to know about the viewer. */
export interface AudienceContext {
  surface?: WidgetSurface;
  /** Mini is locked (idle lock, vault locked, the person locked it). */
  locked?: boolean;
  /** The Presenting switch is on. */
  presenting?: boolean;
  widgetsWhenLocked?: WidgetsWhenLocked;
  policy?: AudiencePolicy;
}

export type WidgetLimitedBy = WidgetAudience | "policy";
export interface LevelDecision { level: WidgetLevel; interactive: boolean; limitedBy?: WidgetLimitedBy }

/** What a widget may draw. `data` at full and redacted, `glance` at glance, nothing at hidden; enable buttons only when `interactive`. */
export interface RedactedWidget {
  level: WidgetLevel;
  interactive: boolean;
  limitedBy?: WidgetLimitedBy;
  data?: Record<string, unknown>;
  glance?: { text?: string; icon?: string; tint?: string };
}

/** Longest glance text, in characters. */
export const GLANCE_MAX = 24;
const TINTS = ["accent", "agent", "ok", "warn", "danger"];

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isLevel = (v: unknown): v is WidgetLevel => typeof v === "string" && (WIDGET_LEVELS as readonly string[]).includes(v);

/** The org's `dashboard.audience` object, keeping only known levels (an unknown word never lowers a level). */
export function audiencePolicyOf(v: unknown): AudiencePolicy {
  const o = isObj(v) ? v : {};
  const out: AudiencePolicy = {};
  for (const k of ["person", "locked", "presenting", "team"] as const) if (isLevel(o[k])) out[k] = o[k] as WidgetLevel;
  return out;
}

/** The ceilings from the org's `dashboard` policy area (`GET /api/v1/policy` → `policy.dashboard`): flat (`"audience.locked"`) or nested (`audience: {locked}`). Mirror of `dashboard_audience` in crates/mini-host/src/policy.rs. */
export function audiencePolicyFromOrg(dashboardArea: unknown): AudiencePolicy {
  const d = isObj(dashboardArea) ? dashboardArea : {};
  const out: AudiencePolicy = {};
  const nested = isObj(d.audience) ? d.audience : {};
  for (const k of ["person", "locked", "presenting", "team"] as const) {
    const v = d[`audience.${k}`] ?? nested[k];
    if (isLevel(v)) out[k] = v;
  }
  return out;
}

/** A missing or unknown privacy is `private`: the safe default. */
export function widgetPrivacyOf(v: unknown): WidgetPrivacy {
  return v === "public" || v === "secret" ? v : "private";
}

/** The widgetAudiences that apply, in the order ties are explained. Never empty. */
export function widgetAudiences(ctx: AudienceContext = {}): WidgetAudience[] {
  const out: WidgetAudience[] = [];
  if (ctx.surface === "topbar" || ctx.surface === "island") out.push("island");
  if (ctx.locked || ctx.surface === "lock") out.push("locked");
  if (ctx.presenting) out.push("presenting");
  if (ctx.surface === "team") out.push("team");
  if (!out.length) out.push("person");
  return out;
}

function baseLevel(a: WidgetAudience, p: WidgetPrivacy, whenLocked: WidgetsWhenLocked): WidgetLevel {
  switch (a) {
    case "person": return "full";
    case "island": return "glance";
    case "locked":
      if (whenLocked === "hide") return "hidden";
      if (p === "public") return "full";
      if (p === "private") return whenLocked === "show" ? "full" : "redacted";
      return "glance";
    case "presenting": return p === "public" ? "full" : p === "private" ? "redacted" : "glance";
    case "team": return p === "public" ? "full" : p === "private" ? "redacted" : "hidden";
  }
}

/** The level a widget with `privacy` may be drawn at for this viewer. */
export function widgetLevel(privacy: WidgetPrivacy, ctx: AudienceContext = {}): LevelDecision {
  const auds = widgetAudiences(ctx);
  const whenLocked = ctx.widgetsWhenLocked === "hide" || ctx.widgetsWhenLocked === "show" ? ctx.widgetsWhenLocked : "redact";
  let best: { level: WidgetLevel; by: WidgetLimitedBy } | null = null;
  for (const a of auds) {
    const base = baseLevel(a, privacy, whenLocked);
    const ceiling = a === "island" ? undefined : ctx.policy?.[a];
    const cur = ceiling !== undefined && RANK[ceiling] < RANK[base] ? { level: ceiling, by: "policy" as WidgetLimitedBy } : { level: base, by: a as WidgetLimitedBy };
    if (!best || RANK[cur.level] < RANK[best.level]) best = cur;
  }
  const { level, by } = best ?? { level: "hidden" as WidgetLevel, by: "policy" as WidgetLimitedBy };
  const d: LevelDecision = { level, interactive: level === "full" && !auds.includes("locked") };
  if (level !== "full") d.limitedBy = by;
  return d;
}

const iconOk = (s: string) => /^[a-z0-9-]{1,40}$/.test(s);

/**
 * Never part of a glance: control characters, the marks that turn the words after them the other way until they are closed (the glance
 * stands beside other words, and its end may be cut off), and a byte order mark. The marks Arabic and Hebrew are written with stay.
 */
const NOT_SHOWN = /[\p{Cc}\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/** `WidgetData.glance` made safe: text without control characters, trimmed, cut to 24 characters (with an ellipsis), a known tint, a kit icon name. */
export function glanceOf(data: unknown): { text?: string; icon?: string; tint?: string } {
  const out: { text?: string; icon?: string; tint?: string } = {};
  const g = isObj(data) ? data.glance : undefined;
  if (!isObj(g)) return out;
  if (typeof g.text === "string") {
    const clean = g.text.replace(NOT_SHOWN, "").trim();
    const chars = Array.from(clean);
    const text = chars.length > GLANCE_MAX ? chars.slice(0, GLANCE_MAX - 1).join("") + "…" : clean;
    if (text) out.text = text;
  }
  if (typeof g.tint === "string" && TINTS.includes(g.tint)) out.tint = g.tint;
  if (typeof g.icon === "string" && iconOk(g.icon)) out.icon = g.icon;
  return out;
}

const hasMarks = (d: Json) => typeof d.private === "boolean" || (Array.isArray(d.items) && d.items.some((it) => isObj(it) && typeof it.private === "boolean"));
const countOf = (d: Json): number | undefined => (Array.isArray(d.items) ? d.items.length : Array.isArray(d.rows) ? d.rows.length : undefined);
const BODY = ["title", "subtitle", "value", "unit", "delta", "caption", "series", "columns", "rows", "markdown", "progress"] as const;

/** The redacted form of `d`: structure and counts, what is not marked private, bars for what is, no actions. */
function redactData(d: Json, whole: boolean): Json {
  const o: Json = { kind: d.kind === undefined ? null : d.kind, redacted: true };
  if (typeof d.updatedAt === "number") o.updatedAt = d.updatedAt;
  const count = countOf(d);
  if (whole) {
    if (count !== undefined) o.count = count;
    return o;
  }
  const topPrivate = d.private === true;
  if (typeof d.chart === "string") o.chart = d.chart;
  if (count !== undefined) o.count = count;
  if (!topPrivate) {
    for (const k of BODY) if (d[k] !== undefined) o[k] = d[k];
    if (isObj(d.footer)) o.footer = d.footer;
    if (isObj(d.empty)) { const { action: _a, ...rest } = d.empty; o.empty = rest; }
  } else if (isObj(d.progress)) {
    // The bar itself is structure; its label is words.
    const { label: _l, ...rest } = d.progress;
    o.progress = rest;
  }
  if (Array.isArray(d.items)) {
    o.items = d.items.map((it) => {
      const src: Json = isObj(it) ? it : {};
      // `private: true` on the widget covers its rows; a row that may show says so itself.
      if (src.private === true || (topPrivate && src.private !== false)) {
        const r: Json = { redacted: true };
        for (const k of ["icon", "tint"]) if (src[k] !== undefined) r[k] = src[k];
        return r;
      }
      const r: Json = {};
      for (const [k, v] of Object.entries(src)) if (k !== "action" && k !== "more" && k !== "private") r[k] = v;
      return r;
    });
  }
  return o;
}

/**
 * **The one call every widget output goes through before it is drawn.** `data` is what the widget's action returned (`WidgetData`),
 * `privacy` is `widgets[].privacy` (undefined or unknown: `private`), `ctx` says who is looking. Draw only what is returned: `data` at
 * `full` and `redacted`, `glance` at `glance`, nothing at `hidden`; enable buttons only when `interactive`.
 */
export function redactWidgetOutput(data: unknown, privacy: WidgetPrivacy | string | undefined, ctx: AudienceContext = {}): RedactedWidget {
  const p = widgetPrivacyOf(privacy);
  const d = widgetLevel(p, ctx);
  if (!isObj(data)) {
    const r: RedactedWidget = { level: "hidden", interactive: false };
    if (d.limitedBy) r.limitedBy = d.limitedBy;
    return r;
  }
  const out: RedactedWidget = { level: d.level, interactive: d.interactive };
  if (d.limitedBy) out.limitedBy = d.limitedBy;
  if (d.level === "glance") out.glance = glanceOf(data);
  else if (d.level === "redacted") out.data = redactData(data, p !== "public" && !hasMarks(data));
  else if (d.level === "full") out.data = data;
  return out;
}
