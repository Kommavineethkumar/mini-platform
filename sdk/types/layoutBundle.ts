// Shareable layouts (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md): one self-describing value that carries a
// person's arrangement of Mini, the same whether it travels in a message to one person or sits in a team setting.
//
//   { format: "mini.layout", v: 1, name, madeWith?, from?, base?, parts: { shell?, arrangement?, dashboard? } }
//
//  - `shell`: the layout editor's shell and per-app overrides (`LayoutEditStore.shell` / `.apps`). Never `sites` or `workspaces`.
//  - `arrangement`: a saved pane layout without its id, pin and timestamps. Its shape belongs to the shell (state/savedLayouts.ts),
//    so the reader passes its own parser in (`parseArrangement`); without one the part is left out.
//  - `dashboard`: `{items: [{widget, size?}], customs?}`, up to 40: exactly what the Portal accepts as the Dashboard's team layout.
//    `customs` holds the widgets the person built, with what they typed in them; anything that reads as a sign-in is left out.
//
// Pure: no I/O. The Portal stores the value opaque and never reads inside it. Rules that keep stored layouts working:
// older envelopes are upgraded step by step on read (`MIGRATIONS`), a newer one is refused whole, unknown fields are ignored and
// everything skipped is named in `dropped`. Golden fixtures in sdk/js/test/fixtures/ pin each released version.
import { isSecretKey, looksSecret } from "./callLine";
import { sanitizeOverrides, type Overrides } from "./layoutEdit";
import { carriesSignIn } from "./pageAddress";

export const LAYOUT_FORMAT = "mini.layout";
/** The envelope's version. Each part keeps its own (the arrangement's kind, the overrides' limits). */
export const LAYOUT_BUNDLE_VERSION = 1;
/** What each lane takes, in UTF-8 bytes: a Portal message body (`MAX_BODY_BYTES`) and an app setting (`MAX_VALUE_BYTES`). */
export const LANE_BYTES = { message: 16 * 1024, setting: 64 * 1024 } as const;
export type Lane = keyof typeof LANE_BYTES;
/** A message's subject says what it carries; the body is one readable line, a blank line and the bundle. */
export const SHARE_SUBJECT = "mini.layout: ";
export const PROPOSAL_SUBJECT = "mini.layout.proposal: ";
/** The workspace's or project's open channel that proposals go to. */
export const PROPOSAL_CHANNEL = "Mini layouts";
export const MAX_LAYOUT_NAME = 60;
export const MAX_DASHBOARD_ITEMS = 40;
const MAX_APPS = 200;

export type PartName = "shell" | "arrangement" | "dashboard";
export const PART_NAMES: readonly PartName[] = ["shell", "arrangement", "dashboard"];
export const PART_LABEL: Record<PartName, string> = { shell: "Sidebar and top bar", arrangement: "Panes", dashboard: "Dashboard" };

export type BaseLevel = "org" | "workspace" | "project";
/** Where a clone of a team layout came from: `rev` is `revOf` the team value it started from. */
export interface LayoutBase { level: BaseLevel; id: string; rev: string }
export interface ShellPart { shell: Overrides; apps: Record<string, Overrides> }
export type DashSize = "s" | "m" | "l" | "xl";
export type SharedCustomTemplate = "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
export interface SharedCustomWidget {
  id: string;
  title: string;
  description?: string;
  source: { action: string; input?: Record<string, unknown> };
  template: SharedCustomTemplate;
  map: Record<string, unknown>;
  refreshSec: number;
  appId?: string;
}
export interface DashboardItem { widget: string; size?: DashSize }
export interface DashboardPart { items: DashboardItem[]; customs?: Record<string, SharedCustomWidget> }
export interface LayoutParts<A = unknown> { shell?: ShellPart; arrangement?: A; dashboard?: DashboardPart }
export interface LayoutBundle<A = unknown> {
  format: typeof LAYOUT_FORMAT;
  v: typeof LAYOUT_BUNDLE_VERSION;
  name: string;
  madeWith?: string;
  /** Who made it, as they said. Untrusted: a reader shows the Portal's sender of the message, not this. */
  from?: { user: string; name: string };
  base?: LayoutBase;
  parts: LayoutParts<A>;
}

export type DecodeFail = { ok: false; reason: "not-a-layout" | "newer" | "broken"; message: string };
export type Decoded<A = unknown> = { ok: true; bundle: LayoutBundle<A>; dropped: string[] } | DecodeFail;
export interface DecodeOptions<A> {
  /** The shell's arrangement parser. Null refuses the part (named in `dropped`); `dropped` adds its own notes. */
  parseArrangement?: (v: unknown) => { value: A; dropped?: string[] } | null;
  /** Is this app installed here? Its overrides are skipped when not, and named. */
  installed?: (appId: string) => boolean;
  /** A display name for an app id, for the notes. */
  appName?: (appId: string) => string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() && v.length <= max ? v : undefined);
export const cleanLayoutName = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, MAX_LAYOUT_NAME) : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- parts
const APP_KEY = (k: string) => k.length > 0 && k.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k);

/** The shell part, validated with the layout editor's own rules (`sanitizeOverrides`). Null when nothing is left. */
export function cleanShellPart(v: unknown, opts: Pick<DecodeOptions<unknown>, "installed" | "appName"> = {}, dropped: string[] = []): ShellPart | null {
  if (!isObj(v)) return null;
  const rawShell = isObj(v.shell) ? v.shell : {};
  const shell = Object.fromEntries(Object.entries(sanitizeOverrides(rawShell)).filter(([id]) => id.startsWith("shell.")));
  const lostShell = Object.keys(rawShell).length - Object.keys(shell).length;
  if (lostShell > 0) dropped.push(`${plural(lostShell, "sidebar or top bar region")} skipped: not known to this Mini`);
  const apps: Record<string, Overrides> = {};
  let n = 0;
  for (const [id, raw] of Object.entries(isObj(v.apps) ? v.apps : {})) {
    if (!APP_KEY(id) || n >= MAX_APPS) continue;
    const o = Object.fromEntries(Object.entries(sanitizeOverrides(raw)).filter(([r]) => !r.startsWith("shell.")));
    if (!Object.keys(o).length) continue;
    if (opts.installed && !opts.installed(id)) { dropped.push(`${opts.appName?.(id) ?? id} is not installed: its regions skipped`); continue; }
    apps[id] = o;
    n++;
  }
  return Object.keys(shell).length || Object.keys(apps).length ? { shell, apps } : null;
}

const WIDGET_KEY = /^(builtin:[a-z0-9-]{1,40}|(app|action):[A-Za-z0-9][A-Za-z0-9._-]{0,119}:[^\s:][^\s]{0,119})$/;
const CUSTOM_WIDGET_KEY = /^custom:([\w-]{1,100})$/;
const CUSTOM_TEMPLATES: readonly SharedCustomTemplate[] = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
const MAX_SHARED_CUSTOMS = 20;
const SECRET_INPUT_KEY = /token|secret|pass|auth|cookie|apikey|api_key|credential|bearer|private/i;
const SIZES: readonly DashSize[] = ["s", "m", "l", "xl"];
/** A secret said with its name ("password: …"), a key block, a header's value, or an address with a password in it. */
const SAYS_SECRET = /\b(?:pass(?:word|wd|code|phrase)?|pwd|secret|token|otp|api[ _-]?key|access[ _-]?key)["']?\s*[:=]\s*\S|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:Bearer|Basic)\s+[\w+/=.~-]{12,}|\b[a-z][\w+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i;
const CARD = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
/** Whether something typed in a widget reads as a password, a key, a card number or a link that lets someone in. */
function typedSecret(v: unknown): boolean {
  if (typeof v !== "string") return looksSecret(v);
  return SAYS_SECRET.test(v) || (v.match(CARD) ?? []).some(looksSecret) || v.split(/[\s"'`,;()<>{}[\]]+/).some((w) => carriesSignIn(w) || looksSecret(w));
}

function cleanCustomInput(v: unknown): Record<string, unknown> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, val] of Object.entries(v)) {
    if (n >= 16 || !k || k.length > 60 || SECRET_INPUT_KEY.test(k) || isSecretKey(k) || (Array.isArray(val) ? val : [val]).some(typedSecret)) continue;
    if (typeof val === "string") { out[k] = val.slice(0, 500); n++; }
    else if (typeof val === "number" && Number.isFinite(val)) { out[k] = val; n++; }
    else if (typeof val === "boolean") { out[k] = val; n++; }
    else if (Array.isArray(val)) {
      const items = val.slice(0, 20).filter((x): x is string | number | boolean => typeof x === "string" || (typeof x === "number" && Number.isFinite(x)) || typeof x === "boolean").map((x) => (typeof x === "string" ? x.slice(0, 200) : x));
      out[k] = items;
      n++;
    }
  }
  return n > 0 ? out : undefined;
}

function cleanCustomMap(v: unknown): Record<string, unknown> {
  if (!isObj(v)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = val.slice(0, 300);
    else if ((k === "item" || k === "series") && isObj(val)) {
      out[k] = Object.fromEntries(Object.entries(val).filter(([, x]) => typeof x === "string").map(([kk, x]) => [kk, (x as string).slice(0, 300)]));
    } else if (k === "columns" && Array.isArray(val)) {
      out[k] = val.filter(isObj).slice(0, 12).map((c) => ({
        title: typeof c.title === "string" ? c.title.slice(0, 60) : "",
        path: typeof c.path === "string" ? c.path.slice(0, 300) : "",
      }));
    }
  }
  return out;
}

export function cleanSharedCustom(id: string, v: unknown): SharedCustomWidget | null {
  if (!/^[\w-]{1,100}$/.test(id) || !isObj(v) || !isObj(v.source)) return null;
  const action = typeof v.source.action === "string" && v.source.action.trim() && v.source.action.length <= 200 && !/\s/.test(v.source.action) ? v.source.action.trim() : null;
  const template = CUSTOM_TEMPLATES.includes(v.template as SharedCustomTemplate) ? (v.template as SharedCustomTemplate) : null;
  if (!action || !template) return null;
  const title = typeof v.title === "string" && v.title.trim() ? v.title.trim().slice(0, 80) : "Widget";
  const refreshSec = typeof v.refreshSec === "number" && Number.isFinite(v.refreshSec) ? (v.refreshSec <= 0 ? 0 : Math.max(30, Math.min(86400, Math.round(v.refreshSec)))) : 300;
  const input = cleanCustomInput(v.source.input);
  const w: SharedCustomWidget = {
    id,
    title,
    source: { action, ...(input ? { input } : {}) },
    template,
    map: cleanCustomMap(v.map),
    refreshSec,
  };
  if (typeof v.description === "string" && v.description.trim()) w.description = v.description.trim().slice(0, 200);
  if (typeof v.appId === "string" && v.appId.trim() && v.appId.length <= 200) w.appId = v.appId.trim();
  return w;
}

/** The Dashboard part, in the shape the Portal accepts for the team layout. A bare string is shorthand for `{widget}`. */
export function cleanDashboardPart(v: unknown, dropped: string[] = []): DashboardPart | null {
  if (!isObj(v) || !Array.isArray(v.items)) return null;
  const list = v.items;
  const rawCustoms = isObj(v.customs) ? v.customs : {};
  const validCustoms: Record<string, SharedCustomWidget> = {};
  for (const [cid, raw] of Object.entries(rawCustoms).slice(0, MAX_SHARED_CUSTOMS)) {
    const clean = cleanSharedCustom(cid, raw);
    if (clean) validCustoms[cid] = clean;
  }
  const items: DashboardItem[] = [];
  const usedCustoms: Record<string, SharedCustomWidget> = {};
  const seen = new Set<string>();
  let lost = 0;
  for (const raw of list) {
    const o: Record<string, unknown> = isObj(raw) ? raw : { widget: raw };
    const w = typeof o.widget === "string" ? o.widget : "";
    let widget: string | null = null;
    if (WIDGET_KEY.test(w)) {
      widget = w;
    } else {
      const m = CUSTOM_WIDGET_KEY.exec(w);
      if (m && m[1] && validCustoms[m[1]]) {
        widget = w;
        usedCustoms[m[1]] = validCustoms[m[1]];
      }
    }
    if (!widget || seen.has(widget) || items.length >= MAX_DASHBOARD_ITEMS) { lost++; continue; }
    seen.add(widget);
    items.push(SIZES.includes(o.size as DashSize) ? { widget, size: o.size as DashSize } : { widget });
  }
  if (lost) dropped.push(`${plural(lost, "Dashboard widget")} skipped`);
  if (!items.length) return null;
  return Object.keys(usedCustoms).length ? { items, customs: usedCustoms } : { items };
}

export function cleanBase(v: unknown): LayoutBase | undefined {
  if (!isObj(v)) return undefined;
  const level = v.level === "org" || v.level === "workspace" || v.level === "project" ? v.level : null;
  const id = str(v.id, 200), rev = str(v.rev, 64);
  return level && id && rev ? { level, id, rev } : undefined;
}

// ---------------------------------------------------------------- migrations
/**
 * Envelope upgrades, keyed by the version they read: `MIGRATIONS[1]` turns a v1 value into v2, and so on. Stored values are not
 * rewritten; a reader upgrades on every read. v1 is the first version, so there is nothing to upgrade yet.
 */
export const MIGRATIONS: Readonly<Record<number, (v: Record<string, unknown>) => Record<string, unknown>>> = {};

function upgrade(v: Record<string, unknown>): Record<string, unknown> | DecodeFail {
  let cur = v;
  let ver = cur.v;
  if (typeof ver !== "number" || !Number.isInteger(ver) || ver < 1) return { ok: false, reason: "broken", message: "This layout has no version Mini can read." };
  if (ver > LAYOUT_BUNDLE_VERSION) return { ok: false, reason: "newer", message: "This layout was made with a newer Mini. Update Mini to use it." };
  while (ver < LAYOUT_BUNDLE_VERSION) {
    const step = MIGRATIONS[ver];
    if (!step) return { ok: false, reason: "broken", message: `Mini cannot upgrade a version ${ver} layout.` };
    cur = step(cur);
    ver += 1;
  }
  return cur;
}

// ---------------------------------------------------------------- codec
export interface EncodeInput<A> { name: string; parts: LayoutParts<A>; madeWith?: string; from?: { user: string; name: string }; base?: LayoutBase }

/** One bundle from its parts. Empty parts are left out; the shell and Dashboard parts are cleaned with the readers' own rules. */
export function encodeBundle<A>(i: EncodeInput<A>): LayoutBundle<A> {
  const parts: LayoutParts<A> = {};
  const shell = i.parts.shell ? cleanShellPart(i.parts.shell) : null;
  if (shell) parts.shell = shell;
  if (i.parts.arrangement !== undefined && i.parts.arrangement !== null) parts.arrangement = i.parts.arrangement;
  const dash = i.parts.dashboard ? cleanDashboardPart(i.parts.dashboard) : null;
  if (dash) parts.dashboard = dash;
  const out: LayoutBundle<A> = { format: LAYOUT_FORMAT, v: LAYOUT_BUNDLE_VERSION, name: cleanLayoutName(i.name) || "Shared layout", parts };
  if (i.madeWith) out.madeWith = i.madeWith.slice(0, 40);
  if (i.from) out.from = { user: i.from.user.slice(0, 200), name: cleanLayoutName(i.from.name) };
  const base = cleanBase(i.base);
  if (base) out.base = base;
  return out;
}

/**
 * Read a stored or received bundle. Refuses whole when it is not a layout, is broken, or is newer than this Mini; otherwise keeps
 * every part it can read and names what it skipped. A bundle with no usable part is refused ("nothing here this Mini can use").
 */
export function decodeBundle<A = unknown>(raw: unknown, opts: DecodeOptions<A> = {}): Decoded<A> {
  if (!isObj(raw) || raw.format !== LAYOUT_FORMAT) return { ok: false, reason: "not-a-layout", message: "This is not a Mini layout." };
  const up = upgrade(raw);
  if ("ok" in up && up.ok === false) return up as DecodeFail;
  const v = up as Record<string, unknown>;
  const dropped: string[] = [];
  const p = isObj(v.parts) ? v.parts : {};
  const parts: LayoutParts<A> = {};
  const shell = cleanShellPart(p.shell, opts, dropped);
  if (shell) parts.shell = shell;
  if (p.arrangement !== undefined) {
    const a = opts.parseArrangement?.(p.arrangement) ?? null;
    if (a) { parts.arrangement = a.value; dropped.push(...(a.dropped ?? [])); } else dropped.push("The pane arrangement could not be read");
  }
  const dash = cleanDashboardPart(p.dashboard, dropped);
  if (dash) parts.dashboard = dash;
  if (!Object.keys(parts).length) return { ok: false, reason: "broken", message: "This layout has nothing this Mini can use." };
  const bundle: LayoutBundle<A> = { format: LAYOUT_FORMAT, v: LAYOUT_BUNDLE_VERSION, name: cleanLayoutName(v.name) || "Shared layout", parts };
  const madeWith = str(v.madeWith, 40);
  if (madeWith) bundle.madeWith = madeWith;
  if (isObj(v.from) && str(v.from.user, 200)) bundle.from = { user: v.from.user as string, name: cleanLayoutName(v.from.name) };
  const base = cleanBase(v.base);
  if (base) bundle.base = base;
  return { ok: true, bundle, dropped };
}

/** The same bundle with only these parts (what a person picked to share). */
export function pickParts<A>(b: LayoutBundle<A>, keep: readonly PartName[]): LayoutBundle<A> {
  const parts: LayoutParts<A> = {};
  for (const k of keep) if (b.parts[k] !== undefined) (parts as Record<string, unknown>)[k] = b.parts[k];
  return { ...b, parts };
}
export const partsOf = (b: LayoutBundle<unknown>): PartName[] => PART_NAMES.filter((k) => b.parts[k] !== undefined);

/** A widget its owner built, as a layout carries it. `about`: its description, when it has one. `typed`: what it was set to look up, in one short line; empty when nothing was. */
export interface BuiltWidget { id: string; title: string; about?: string; typed: string }
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
export function builtWidgets(b: LayoutBundle<unknown>): BuiltWidget[] {
  return Object.values(b.parts.dashboard?.customs ?? {}).map((c) => ({
    id: c.id, title: c.title, ...(c.description ? { about: c.description } : {}),
    typed: cut(Object.entries(c.source.input ?? {}).map(([k, v]) => `${k}: ${cut((Array.isArray(v) ? v.join(", ") : String(v)).replace(/\s+/g, " ").trim() || "empty", 60)}`).join(" · "), 200),
  }));
}
/** The same bundle without these built widgets. A Dashboard with nothing left in it goes too. */
export function withoutBuilt<A>(b: LayoutBundle<A>, ids: ReadonlySet<string>): LayoutBundle<A> {
  const { dashboard: d, ...rest } = b.parts;
  if (!d?.customs || !ids.size) return b;
  const dash = cleanDashboardPart({ items: d.items.filter((i) => !ids.has(i.widget.replace(/^custom:/, ""))), customs: d.customs });
  return { ...b, parts: { ...rest, ...(dash ? { dashboard: dash } : {}) } as LayoutParts<A> };
}

// ---------------------------------------------------------------- size
export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;
export interface Fit { ok: boolean; bytes: number; max: number; /** The largest part, when it does not fit: the one to drop or trim. */ largest?: PartName; message?: string }

/** Does it fit the lane? The message lane counts the whole body as sent. Over the cap is refused, never truncated. */
export function fits(b: LayoutBundle<unknown>, lane: Lane, kind: LayoutMessageKind = "share"): Fit {
  const max = LANE_BYTES[lane];
  const bytes = utf8Bytes(lane === "message" ? layoutMessageBody(b, kind) : JSON.stringify(b));
  if (bytes <= max) return { ok: true, bytes, max };
  let largest: PartName | undefined, size = -1;
  for (const k of partsOf(b)) { const n = utf8Bytes(JSON.stringify(b.parts[k])); if (n > size) { size = n; largest = k; } }
  const kb = (n: number) => `${Math.ceil(n / 1024)} KB`;
  return {
    ok: false, bytes, max, largest,
    message: `This layout is ${kb(bytes)}; ${lane === "message" ? "a message" : "a team layout"} takes ${kb(max)}.${largest ? ` ${PART_LABEL[largest]} is the largest part (${kb(size)}): leave it out or reset some of it.` : ""}`,
  };
}

// ---------------------------------------------------------------- messages
export type LayoutMessageKind = "share" | "proposal";
const describe = (b: LayoutBundle<unknown>) => partsOf(b).map((k) => PART_LABEL[k].toLowerCase()).join(", ");

/** The subject of a message that carries a layout. One line, the name cleaned. */
export const layoutSubject = (b: LayoutBundle<unknown>, kind: LayoutMessageKind = "share") => `${kind === "share" ? SHARE_SUBJECT : PROPOSAL_SUBJECT}${b.name}`;
/** The body: a line a person can read in any message list, a blank line, then the bundle. */
export function layoutMessageBody(b: LayoutBundle<unknown>, kind: LayoutMessageKind = "share"): string {
  const line = kind === "share" ? `A Mini layout, "${b.name}" (${describe(b)}). Open the layout picker in Mini to use it.` : `A proposed change to the team layout: "${b.name}" (${describe(b)}). Managers see it in Mini's layout picker.`;
  return `${line}\n\n${JSON.stringify(b)}`;
}
/** A message's layout, or null when it carries none. The subject decides the kind; the bundle is the body after its first blank line. */
export function parseLayoutMessage(m: { subject?: unknown; body?: unknown }): { kind: LayoutMessageKind; raw: unknown } | null {
  const subject = typeof m.subject === "string" ? m.subject : "";
  const kind: LayoutMessageKind | null = subject.startsWith(PROPOSAL_SUBJECT) ? "proposal" : subject.startsWith(SHARE_SUBJECT) ? "share" : null;
  if (!kind || typeof m.body !== "string") return null;
  const at = m.body.indexOf("\n\n");
  if (at < 0) return null;
  try { return { kind, raw: JSON.parse(m.body.slice(at + 2)) }; } catch { return null; }
}

// ---------------------------------------------------------------- rev
/** JSON with sorted keys, so a value that the Portal re-serialised hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
/** A short hash of a team value (cyrb53 over its canonical JSON): what a clone started from. */
export function revOf(v: unknown): string {
  const s = canonicalJson(v);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
