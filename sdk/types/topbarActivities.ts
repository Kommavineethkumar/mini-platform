// Proactive top-bar activities (docs/design/app-kinds.md § 7.5, AK18; CONTRACT § 3.11 "Proactive activities"). Pure functions.
//
// An app declares `topbar.activities[]` (a template per alert) with `triggers[]`; the host evaluates the triggers
// (crates/mini-host/src/proactive.rs) and starts an ordinary § 3.11 island activity. This file is the twin of
// crates/mini-contract/src/topbar_activities.rs: declaration checks, the decision (priority ceiling, Do Not Disturb, mute, consent,
// `minIntervalSec`, coalescing, hourly and daily limits), the instance an event produces, expiry, and the presentation for who is
// looking (through `redactWidgetOutput`). Both run sdk/js/contract/activity-triggers.cases.json. Change the Rust file, this file and
// the fixture together. The Builder uses `parseActivities` and `decide` to preview what a trigger would do.
import { checkEventType, EVENT_PREFIX } from "./eventsAllowlist";
import { redactWidgetOutput, type AudienceContext, type WidgetPrivacy } from "./redaction";

export const ACTIVITIES_MAX = 8;
export const TRIGGERS_MAX = 6;
export const ACTIONS_MAX = 3;
export const EXPIRES_DEFAULT_SEC = 900;
export const EXPIRES_MIN_SEC = 30;
/** Eight hours, the registry's ceiling for an activity that is never ended. */
export const EXPIRES_MAX_SEC = 8 * 3600;
export const MIN_INTERVAL_FLOOR_SEC = 30;
export const MIN_INTERVAL_DEFAULT_SEC = 60;
export const MIN_INTERVAL_MAX_SEC = 86_400;
/** Starts per app in an hour and in a day; starts across all apps in an hour. */
export const PER_APP_HOUR = 6;
export const PER_APP_DAY = 30;
export const ALL_APPS_HOUR = 20;
/** The 4th identical activity inside ten minutes is folded into the one already showing. */
export const COALESCE_AFTER = 3;
export const COALESCE_WINDOW_SEC = 600;
export const HIDDEN_TITLE = "Details hidden";
/** The pseudo-capability that carries the person's consent: a line in the install review, stored as a grant. */
export const CONSENT_ID = "topbar.alerts";
export const CONSENT_LABEL = "Can show alerts in the top bar when something happens";

const TITLE_MAX = 80, SUBTITLE_MAX = 120, LABEL_MAX = 24, COMPACT_TEXT_MAX = 24, BODY_MAX = 300, ROWS_MAX = 4, ROW_LABEL_MAX = 32, ROW_VALUE_MAX = 80, INPUT_MAX_BYTES = 4096;
export const ACTIVITY_KINDS = ["progress", "timer", "recording", "media", "agent", "download", "call", "generic"] as const;
export const ACTIVITY_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const ACTIVITY_TINTS = ["accent", "agent", "ok", "warn", "danger"] as const;
export const ACTIVITY_PRIVACY = ["public", "private", "secret"] as const;
export type ActivityPrivacy = (typeof ACTIVITY_PRIVACY)[number];

export type TriggerSource = "app" | "schedule" | "host";
export interface TriggerWhen { field: string; negate: boolean; value: string }
export interface TriggerDecl { id: string; source: TriggerSource; name: string; when?: TriggerWhen; minIntervalSec: number; priority?: string }
export interface ActionDecl { id: string; label: string; action?: string; input?: Record<string, unknown> }
export interface ActivityDecl {
  id: string; kind: string; title: string; subtitle?: string; priority: string; expiresSec: number; icon?: string; tint?: string;
  compact?: Record<string, unknown>; expanded?: Record<string, unknown>; actions: ActionDecl[]; privacy: string; triggers: TriggerDecl[];
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const CONTROL = /\p{Cc}/u;
const len = (s: string) => [...s].length;
const trim = (s: string) => s.trim();

class Bad extends Error {}
const bad = (m: string): never => { throw new Bad(m); };

const idOk = (s: string, max: number) => s.length > 0 && s.length <= max && /^[a-z0-9._-]+$/.test(s);
const nameOk = (s: string) => s.length > 0 && s.length <= 64 && /^[A-Za-z0-9._:-]+$/.test(s);
const iconOk = (s: string) => s.length > 0 && s.length <= 40 && /^[a-z0-9-]+$/.test(s);
const textOk = (s: string, max: number) => len(s) <= max && !CONTROL.test(s);

function strField(o: Json, k: string, at: string): string | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v === "string") return v;
  return bad(`${at}.${k} must be text`);
}

function parseWhen(s: string, at: string): TriggerWhen {
  let field: string, negate: boolean, value: string;
  const ne = s.indexOf("!="), eq = s.indexOf("=");
  if (ne >= 0) { field = s.slice(0, ne); negate = true; value = s.slice(ne + 2); }
  else if (eq >= 0) { field = s.slice(0, eq); negate = false; value = s.slice(eq + 1); }
  else return bad(`${at}.when must look like field=value or field!=value`);
  if (!(field.length > 0 && field.length <= 40 && /^[A-Za-z0-9_.]+$/.test(field)) || !textOk(value, 64)) {
    return bad(`${at}.when must look like field=value or field!=value (field: letters, digits, _ and .; value: up to 64 characters)`);
  }
  return { field, negate, value };
}

function checkTemplate(s: string, at: string): void {
  let rest = s;
  for (;;) {
    const i = rest.indexOf("{");
    if (i < 0) return;
    const j = rest.slice(i).indexOf("}");
    if (j < 0) bad(`${at}: \`{\` has no closing \`}\``);
    const name = rest.slice(i + 1, i + j);
    if (!(name.length > 0 && name.length <= 40 && /^[A-Za-z0-9_.]+$/.test(name))) bad(`${at}: \`{${name}}\` is not a field name (letters, digits, _ and .)`);
    rest = rest.slice(i + j + 1);
  }
}

function templateText(o: Json, k: string, max: number, at: string): string | undefined {
  const s = strField(o, k, at);
  if (s === undefined) return undefined;
  const t = trim(s);
  if (!t) return undefined;
  if (!textOk(t, max)) bad(`${at}.${k} must be 1 to ${max} characters`);
  checkTemplate(t, `${at}.${k}`);
  return t;
}

function parseTrigger(t: unknown, i: number, base: string): TriggerDecl {
  const at = `${base}.triggers[${i}]`;
  if (!isObj(t)) return bad(`${at} must be an object`);
  const on = strField(t, "on", at) ?? "";
  let id = `t${i}`;
  const rawId = strField(t, "id", at);
  if (rawId !== undefined) { if (!idOk(rawId, 40)) bad(`${at}.id must be 1 to 40 characters of a-z, 0-9, . - _`); id = rawId; }
  let source: TriggerSource, name: string;
  if (on.startsWith("app:")) {
    const n = on.slice(4);
    if (!nameOk(n)) bad(`${at}.on: \`${on}\` must name the app's event: app:<name> (letters, digits and . _ : -, up to 64)`);
    source = "app"; name = n;
  } else if (on === "schedule") {
    const s = strField(t, "schedule", at) ?? "";
    if (s !== "*" && !nameOk(s)) bad(`${at}.schedule must be the id of one of the app's schedules, or * for any of them`);
    source = "schedule"; name = s;
  } else if (on.startsWith("host:") || on.startsWith(EVENT_PREFIX)) {
    const n = on.startsWith("host:") ? on.slice(5) : on.slice(EVENT_PREFIX.length);
    const err = checkEventType(`${at}.on`, n);
    if (err) bad(err);
    source = "host"; name = n;
  } else return bad(`${at}.on: \`${on}\` must be app:<event>, schedule or host:<event>`);
  const w = strField(t, "when", at);
  const when = w === undefined ? undefined : parseWhen(w, at);
  let minIntervalSec = MIN_INTERVAL_DEFAULT_SEC;
  if (t.minIntervalSec !== undefined && t.minIntervalSec !== null) {
    const n = t.minIntervalSec;
    if (typeof n === "number" && Number.isInteger(n) && n >= MIN_INTERVAL_FLOOR_SEC && n <= MIN_INTERVAL_MAX_SEC) minIntervalSec = n;
    else bad(`${at}.minIntervalSec must be a whole number from ${MIN_INTERVAL_FLOOR_SEC} to ${MIN_INTERVAL_MAX_SEC}`);
  }
  const p = strField(t, "priority", at);
  if (p !== undefined && !(ACTIVITY_PRIORITIES as readonly string[]).includes(p)) bad(`${at}.priority must be one of ${ACTIVITY_PRIORITIES.join(", ")}`);
  const out: TriggerDecl = { id, source, name, minIntervalSec };
  if (when) out.when = when;
  if (p !== undefined) out.priority = p;
  return out;
}

function checkInputTemplates(v: unknown, at: string): void {
  if (typeof v === "string") checkTemplate(v, at);
  else if (Array.isArray(v)) v.forEach((x) => checkInputTemplates(x, at));
  else if (isObj(v)) Object.values(v).forEach((x) => checkInputTemplates(x, at));
}

/** Parse and check `topbar.activities`. `ownAction` says whether an action id belongs to the app. Errors name the path. */
export function parseActivities(raw: unknown, ownAction: (id: string) => boolean): { ok: true; activities: ActivityDecl[] } | { ok: false; error: string } {
  try {
    if (!Array.isArray(raw)) bad("topbar.activities must be a list");
    const list = raw as unknown[];
    if (list.length > ACTIVITIES_MAX) bad(`topbar.activities: an app may declare at most ${ACTIVITIES_MAX} activities`);
    const out: ActivityDecl[] = [];
    list.forEach((a, i) => {
      const at = `topbar.activities[${i}]`;
      if (!isObj(a)) return bad(`${at} must be an object`);
      const id = strField(a, "id", at) ?? "";
      if (!idOk(id, 40)) bad(`${at}.id must be 1 to 40 characters of a-z, 0-9, . - _`);
      if (out.some((x) => x.id === id)) bad(`${at}.id: \`${id}\` is declared twice`);
      const kind = strField(a, "kind", at) ?? "generic";
      if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) bad(`${at}.kind must be one of ${ACTIVITY_KINDS.join(", ")}`);
      const title = templateText(a, "title", TITLE_MAX, at);
      if (title === undefined) return bad(`${at}.title is required (1 to ${TITLE_MAX} characters)`);
      const subtitle = templateText(a, "subtitle", SUBTITLE_MAX, at);
      const priority = strField(a, "priority", at) ?? "normal";
      if (!(ACTIVITY_PRIORITIES as readonly string[]).includes(priority)) bad(`${at}.priority must be one of ${ACTIVITY_PRIORITIES.join(", ")}`);
      let expiresSec = EXPIRES_DEFAULT_SEC;
      if (a.expiresSec !== undefined && a.expiresSec !== null) {
        const n = a.expiresSec;
        if (typeof n === "number" && Number.isInteger(n) && n >= EXPIRES_MIN_SEC && n <= EXPIRES_MAX_SEC) expiresSec = n;
        else bad(`${at}.expiresSec must be a whole number from ${EXPIRES_MIN_SEC} to ${EXPIRES_MAX_SEC} (eight hours)`);
      }
      const icon = strField(a, "icon", at);
      if (icon !== undefined && !iconOk(icon)) bad(`${at}.icon must be a kit icon name such as bell or check (a-z, 0-9, -)`);
      const tint = strField(a, "tint", at);
      if (tint !== undefined && !(ACTIVITY_TINTS as readonly string[]).includes(tint)) bad(`${at}.tint must be one of ${ACTIVITY_TINTS.join(", ")}`);
      const privacy = strField(a, "privacy", at) ?? "private";
      if (!(ACTIVITY_PRIVACY as readonly string[]).includes(privacy)) bad(`${at}.privacy must be public, private or secret`);
      let compact: Json | undefined;
      if (a.compact !== undefined && a.compact !== null) {
        if (!isObj(a.compact)) return bad(`${at}.compact must be an object {icon?, text?, tint?}`);
        const c = a.compact, m: Json = {};
        const ci = strField(c, "icon", `${at}.compact`);
        if (ci !== undefined) { if (!iconOk(ci)) bad(`${at}.compact.icon must be a kit icon name`); m.icon = ci; }
        const ct = templateText(c, "text", COMPACT_TEXT_MAX, `${at}.compact`);
        if (ct !== undefined) m.text = ct;
        const cn = strField(c, "tint", `${at}.compact`);
        if (cn !== undefined) { if (!(ACTIVITY_TINTS as readonly string[]).includes(cn)) bad(`${at}.compact.tint must be one of ${ACTIVITY_TINTS.join(", ")}`); m.tint = cn; }
        compact = m;
      }
      let expanded: Json | undefined;
      if (a.expanded !== undefined && a.expanded !== null) {
        if (!isObj(a.expanded)) return bad(`${at}.expanded must be an object {body?, rows?}`);
        const e = a.expanded, ea = `${at}.expanded`, m: Json = {};
        const body = templateText(e, "body", BODY_MAX, ea);
        if (body !== undefined) m.body = body;
        if (e.rows !== undefined && e.rows !== null) {
          if (!Array.isArray(e.rows) || e.rows.length > ROWS_MAX) bad(`${ea}.rows must be a list of at most ${ROWS_MAX} {label, value} items`);
          m.rows = (e.rows as unknown[]).map((r, n) => {
            const ra = `${ea}.rows[${n}]`;
            if (!isObj(r)) return bad(`${ra} must be an object {label, value}`);
            const label = templateText(r, "label", ROW_LABEL_MAX, ra);
            if (label === undefined) return bad(`${ra}.label is required`);
            const value = templateText(r, "value", ROW_VALUE_MAX, ra);
            if (value === undefined) return bad(`${ra}.value is required`);
            return { label, value };
          });
        }
        expanded = m;
      }
      const actions: ActionDecl[] = [];
      if (a.actions !== undefined && a.actions !== null) {
        if (!Array.isArray(a.actions) || a.actions.length > ACTIONS_MAX) bad(`${at}.actions must be a list of at most ${ACTIONS_MAX} items`);
        (a.actions as unknown[]).forEach((x, n) => {
          const aa = `${at}.actions[${n}]`;
          if (!isObj(x)) return bad(`${aa} must be an object`);
          const aid = strField(x, "id", aa) ?? "";
          if (!idOk(aid, 64)) bad(`${aa}.id must be 1 to 64 characters of a-z, 0-9, . - _`);
          if (actions.some((y) => y.id === aid)) bad(`${aa}.id: \`${aid}\` is listed twice`);
          const label = trim(strField(x, "label", aa) ?? "");
          if (!label || !textOk(label, LABEL_MAX)) bad(`${aa}.label must be 1 to ${LABEL_MAX} characters`);
          const action = strField(x, "action", aa);
          if (action !== undefined && !ownAction(action)) bad(`${aa}.action names \`${action}\`, which is not one of this app's actions`);
          let input: Json | undefined;
          if (x.input !== undefined && x.input !== null) {
            if (isObj(x.input) && JSON.stringify(x.input).length <= INPUT_MAX_BYTES) { checkInputTemplates(x.input, `${aa}.input`); input = x.input; }
            else bad(`${aa}.input must be an object of at most ${INPUT_MAX_BYTES} bytes`);
          }
          if (input && action === undefined) bad(`${aa}.input needs an \`action\``);
          const d: ActionDecl = { id: aid, label };
          if (action !== undefined) d.action = action;
          if (input) d.input = input;
          actions.push(d);
        });
      }
      if (!Array.isArray(a.triggers) || a.triggers.length < 1 || a.triggers.length > TRIGGERS_MAX) bad(`${at}.triggers must be a list of 1 to ${TRIGGERS_MAX} triggers`);
      const triggers: TriggerDecl[] = [];
      (a.triggers as unknown[]).forEach((t, n) => {
        const trig = parseTrigger(t, n, at);
        if (triggers.some((x) => x.id === trig.id)) bad(`${at}.triggers[${n}].id: \`${trig.id}\` is declared twice`);
        triggers.push(trig);
      });
      const d: ActivityDecl = { id, kind, title, priority, expiresSec, actions, privacy, triggers };
      if (subtitle !== undefined) d.subtitle = subtitle;
      if (icon !== undefined) d.icon = icon;
      if (tint !== undefined) d.tint = tint;
      if (compact) d.compact = compact;
      if (expanded) d.expanded = expanded;
      out.push(d);
    });
    return { ok: true, activities: out };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** The install error for a manifest's `topbar.activities`, or `undefined`. */
export function validateActivities(manifest: unknown): string | undefined {
  const t = isObj(manifest) && isObj(manifest.topbar) ? manifest.topbar : undefined;
  if (!t || t.activities === undefined || t.activities === null) return undefined;
  const actions = isObj(manifest) && Array.isArray(manifest.actions) ? (manifest.actions as unknown[]) : [];
  const own = new Set(actions.filter(isObj).map((a) => a.id));
  const r = parseActivities(t.activities, (id) => own.has(id));
  return r.ok ? undefined : r.error;
}

/** The declared activities of a manifest, or none when the block is absent or malformed. */
export function activitiesOf(manifest: unknown): ActivityDecl[] {
  const t = isObj(manifest) && isObj(manifest.topbar) ? manifest.topbar : undefined;
  if (!t || t.activities === undefined || t.activities === null) return [];
  const actions = isObj(manifest) && Array.isArray(manifest.actions) ? (manifest.actions as unknown[]) : [];
  const own = new Set(actions.filter(isObj).map((a) => a.id));
  const r = parseActivities(t.activities, (id) => own.has(id));
  return r.ok ? r.activities : [];
}

export const triggerKey = (a: Pick<ActivityDecl, "id">, t: Pick<TriggerDecl, "id">) => `${a.id}/${t.id}`;

// ---------------------------------------------------------------- events and templates

/** One event as the engine sees it: where it came from, its name and the small object templates and `when` may read. */
export interface TriggerEvent { source: TriggerSource; name: string; data: Record<string, unknown> }

function scalar(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}
function lookup(data: unknown, path: string): string | undefined {
  let cur: unknown = data;
  for (const p of path.split(".")) {
    if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return scalar(cur);
}

/** Does this trigger fire for this event? */
export function matches(t: TriggerDecl, ev: TriggerEvent): boolean {
  if (t.source !== ev.source) return false;
  const nameOk2 = t.source === "schedule" ? t.name === "*" || t.name === ev.name : t.name === ev.name;
  if (!nameOk2) return false;
  if (!t.when) return true;
  const eq = lookup(ev.data, t.when.field) === t.when.value;
  return t.when.negate ? !eq : eq;
}

const clean = (s: string) => [...s].filter((c) => !CONTROL.test(c)).join("");
function cut(s: string, max: number): string {
  const t = trim(s);
  const chars = [...t];
  return chars.length <= max ? t : chars.slice(0, Math.max(0, max - 1)).join("") + "…";
}

/** `{field}` replaced by the event's value (empty when the event has none), control characters removed. */
export function fill(template: string, data: unknown): string {
  let out = "", rest = template;
  for (;;) {
    const i = rest.indexOf("{");
    if (i < 0) break;
    out += rest.slice(0, i);
    const j = rest.slice(i).indexOf("}");
    if (j < 0) { out += rest.slice(i); rest = ""; break; }
    out += clean(lookup(data, rest.slice(i + 1, i + j)) ?? "");
    rest = rest.slice(i + j + 1);
  }
  return out + rest;
}
function fillValue(v: unknown, data: unknown): unknown {
  if (typeof v === "string") return fill(v, data);
  if (Array.isArray(v)) return v.map((x) => fillValue(x, data));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillValue(x, data)]));
  return v;
}

/** FNV-1a over UTF-8, eight hex digits: the same in Rust and TypeScript, so instance ids agree. */
export function fnv8(s: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** The effective priority: the trigger's ceiling (else the activity's), lowered to `high` unless the app may be urgent. */
export function effectivePriority(a: Pick<ActivityDecl, "priority">, t: Pick<TriggerDecl, "priority">, urgentOk: boolean): string {
  const want = t.priority ?? a.priority;
  return want === "urgent" && !urgentOk ? "high" : want;
}

const identity = (a: Pick<ActivityDecl, "id">, title: string, subtitle: string) => `${a.id}\u0001${title}\u0001${subtitle}`;
/** The instance id the shell's registry keys on (with the app id): `p.<activity>.<hash of what it says>`. */
export const instanceId = (a: Pick<ActivityDecl, "id">, ident: string) => `p.${a.id}.${fnv8(ident)}`;

/** The `island.activity` start payload's `activity` for an event. `priority` is already clamped. */
export function render(a: ActivityDecl, t: TriggerDecl, data: unknown, now: number, priority: string): Json {
  let title = cut(fill(a.title, data), TITLE_MAX);
  if (!title) title = "Alert";
  const sub = a.subtitle !== undefined ? cut(fill(a.subtitle, data), SUBTITLE_MAX) : "";
  const subtitle = sub || undefined;
  const ident = identity(a, title, subtitle ?? "");
  const o: Json = { id: instanceId(a, ident), kind: a.kind, title };
  if (subtitle) o.subtitle = subtitle;
  o.priority = priority;
  if (a.icon !== undefined) o.icon = a.icon;
  if (a.tint !== undefined) o.tint = a.tint;
  if (a.compact) {
    const m: Json = {};
    for (const [k, v] of Object.entries(a.compact)) {
      if (k === "text") { const t2 = cut(fill(typeof v === "string" ? v : "", data), COMPACT_TEXT_MAX); if (t2) m[k] = t2; } else m[k] = v;
    }
    if (Object.keys(m).length) o.compact = m;
  }
  if (a.expanded) {
    const m: Json = {};
    if (typeof a.expanded.body === "string") { const b = cut(fill(a.expanded.body, data), BODY_MAX); if (b) m.body = b; }
    if (Array.isArray(a.expanded.rows)) {
      const rows = (a.expanded.rows as Json[]).flatMap((r) => {
        if (typeof r.label !== "string" || typeof r.value !== "string") return [];
        const label = cut(fill(r.label, data), ROW_LABEL_MAX), value = cut(fill(r.value, data), ROW_VALUE_MAX);
        return label && value ? [{ label, value }] : [];
      });
      if (rows.length) m.rows = rows;
    }
    if (Object.keys(m).length) o.expanded = m;
  }
  if (a.actions.length) {
    o.actions = a.actions.map((x) => {
      const m: Json = { id: x.id, label: x.label };
      if (x.action !== undefined) m.action = x.action;
      if (x.input) m.input = fillValue(x.input, data);
      return m;
    });
  }
  o.startedAt = now;
  o.staleAt = now + a.expiresSec * 500;
  o.expiresAt = now + a.expiresSec * 1000;
  o.proactive = { activity: a.id, trigger: t.id, privacy: a.privacy };
  return o;
}

// ---------------------------------------------------------------- the decision

/** What the host knows about the person's choices and the organisation's, for one start. */
export interface Gate {
  /** Org policy `topbar.proactive: off`. */
  policyOff?: boolean;
  dnd?: boolean;
  /** The person muted this app. */
  muted?: boolean;
  /** The person switched this trigger off. */
  triggerOff?: boolean;
  /** First-party, or the install review's consent line was accepted. */
  consent?: boolean;
  /** First-party, or the person allowed this app urgent alerts. */
  urgentOk?: boolean;
}

export type Verdict =
  | { verdict: "start"; activity: Json }
  | { verdict: "coalesce"; id: string; patch: Json }
  | { verdict: "drop"; reason: DropReason };
export type DropReason = "policy" | "muted" | "trigger_off" | "no_consent" | "dnd" | "interval" | "app_hour" | "app_day" | "all_apps_hour";

interface Rec { app: string; ident: string; at: number; start: boolean }
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;

/** What the engine remembers: starts of the last day, the last start per trigger, what is live, and what was dropped. */
export class Ledger {
  private recs: Rec[] = [];
  private last = new Map<string, number>();
  private live = new Map<string, number>();
  /** app → reason → count. Shown in the app's diagnostics. */
  dropped: Record<string, Record<string, number>> = {};

  /** @internal */ _drop(app: string, reason: DropReason): Verdict {
    const m = (this.dropped[app] ??= {});
    m[reason] = (m[reason] ?? 0) + 1;
    return { verdict: "drop", reason };
  }
  /** @internal */ _prune(now: number) {
    this.recs = this.recs.filter((r) => now - r.at < DAY_MS);
    for (const [k, at] of [...this.last]) if (!(now - at < MIN_INTERVAL_MAX_SEC * 1000)) this.last.delete(k);
  }
  /** Ends what has run its time: the `app/instance` keys that expired (the host sends each an `end`). */
  sweep(now: number): string[] {
    const gone = [...this.live].filter(([, at]) => now >= at).map(([k]) => k);
    for (const k of gone) this.live.delete(k);
    return gone;
  }
  /** An instance ended some other way (the app stopped, the person dismissed it). */
  forget(key: string) { this.live.delete(key); }
  liveKeys(): string[] { return [...this.live.keys()]; }
  /** @internal */ _state() { return { recs: this.recs, last: this.last, live: this.live }; }
}

/** Decide what one matching event does. Order: policy, mute, trigger switch, consent, DND, interval, coalescing, then the limits. */
export function decide(ledger: Ledger, now: number, app: string, a: ActivityDecl, t: TriggerDecl, data: unknown, gate: Gate): Verdict {
  ledger._prune(now);
  if (gate.policyOff) return ledger._drop(app, "policy");
  if (gate.muted) return ledger._drop(app, "muted");
  if (gate.triggerOff) return ledger._drop(app, "trigger_off");
  if (!gate.consent) return ledger._drop(app, "no_consent");
  const priority = effectivePriority(a, t, !!gate.urgentOk);
  if (gate.dnd && priority !== "urgent") return ledger._drop(app, "dnd");
  const { recs, last, live } = ledger._state();
  const tkey = `${app}/${triggerKey(a, t)}`;
  const prev = last.get(tkey);
  if (prev !== undefined && now - prev < t.minIntervalSec * 1000) return ledger._drop(app, "interval");
  const activity = render(a, t, data, now, priority);
  const ident = identity(a, String(activity.title ?? ""), String(activity.subtitle ?? ""));
  const id = String(activity.id);
  const key = `${app}/${id}`;
  const same = (r: Rec) => r.app === app && r.ident === ident && now - r.at < COALESCE_WINDOW_SEC * 1000;
  const starts = recs.filter((r) => same(r) && r.start).length;
  const exp = live.get(key);
  if (starts >= COALESCE_AFTER && exp !== undefined && exp > now) {
    const n = recs.filter(same).length + 1;
    recs.push({ app, ident, at: now, start: false });
    last.set(tkey, now);
    const compact: Json = { ...(isObj(activity.compact) ? activity.compact : {}), text: `×${n}` };
    return { verdict: "coalesce", id, patch: { compact } };
  }
  const inHour = (r: Rec) => r.start && now - r.at < HOUR_MS;
  if (recs.filter((r) => inHour(r) && r.app === app).length >= PER_APP_HOUR) return ledger._drop(app, "app_hour");
  if (recs.filter((r) => r.start && r.app === app && now - r.at < DAY_MS).length >= PER_APP_DAY) return ledger._drop(app, "app_day");
  if (recs.filter(inHour).length >= ALL_APPS_HOUR) return ledger._drop(app, "all_apps_hour");
  recs.push({ app, ident, at: now, start: true });
  last.set(tkey, now);
  live.set(key, Number(activity.expiresAt ?? now));
  return { verdict: "start", activity };
}

// ---------------------------------------------------------------- presentation

/**
 * How an instance is shown to whoever is looking: the shared redaction function decides the level (§ 7.4), this maps the result back
 * onto the activity. `null`: not drawn at all. A card that is not interactive (redacted, glance, or any card while locked) keeps its
 * buttons but marks them `disabled`; a redacted or glance card also says "Details hidden" instead of its title. The band's `compact`
 * text is glance by definition and stays. Buttons lose the action they run and its input: a presenter only draws them.
 */
export function present(activity: Json, ctx: AudienceContext): Json | null {
  const proactive = isObj(activity.proactive) ? activity.proactive : {};
  const privacy = typeof proactive.privacy === "string" ? proactive.privacy : "private";
  const expanded = isObj(activity.expanded) ? activity.expanded : {};
  const compact = isObj(activity.compact) ? activity.compact : {};
  const rows = Array.isArray(expanded.rows) ? (expanded.rows as Json[]).map((r) => ({ title: r.label, value: r.value })) : [];
  const data: Json = { kind: "activity", title: activity.title };
  if (activity.subtitle !== undefined && activity.subtitle !== null) data.subtitle = activity.subtitle;
  if (typeof expanded.body === "string") data.markdown = expanded.body;
  if (rows.length) data.items = rows;
  const glance: Json = {};
  const gt = compact.text; if (typeof gt === "string") glance.text = gt;
  const gi = compact.icon ?? activity.icon; if (typeof gi === "string") glance.icon = gi;
  const gn = compact.tint ?? activity.tint; if (typeof gn === "string") glance.tint = gn;
  data.glance = glance;
  const r = redactWidgetOutput(data, privacy as WidgetPrivacy, ctx);
  const out: Json = { ...activity, level: r.level, interactive: r.interactive };
  if (r.level === "hidden") return null;
  const hide = r.level === "full" ? false : r.level === "redacted" ? privacy !== "public" : true;
  if (hide) { out.title = HIDDEN_TITLE; delete out.subtitle; delete out.expanded; }
  if (Array.isArray(activity.actions)) {
    out.actions = (activity.actions as Json[]).map((x) => {
      const { action: _a, input: _i, ...rest } = x;
      return r.interactive ? rest : { ...rest, disabled: true };
    });
  }
  return out;
}

/** The consent line the install review shows for an app that declares proactive triggers, or `undefined`. */
export function consentLine(manifest: unknown): { id: string; label: string; reason: string } | undefined {
  const acts = activitiesOf(manifest);
  if (!acts.length) return undefined;
  const host = [...new Set(acts.flatMap((a) => a.triggers.filter((t) => t.source === "host").map((t) => t.name)))];
  return { id: CONSENT_ID, label: CONSENT_LABEL, reason: host.length ? `Also starts when these host events happen: ${host.join(", ")}.` : "" };
}
