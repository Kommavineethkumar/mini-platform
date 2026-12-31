import type { CollabScope, Context, Slot } from "@mini/types";
import type { AppKeyMove } from "@mini/types/appKeyMoves";
import { parseCollabScope } from "@mini/types";
import { LOOK_PROPS } from "./themeLook";

/** Everything crossing window.postMessage carries `mini: 1`. */
export const PROTOCOL = 1;

export interface Envelope { mini: 1; type: string; id?: string; re?: string; [k: string]: unknown }

export type Theme = "light" | "dark";
/** The shell's surface material. Only Liquid Glass is named; absent means Classic. */
export type Material = "liquid";

/**
 * What a shell may add to `init` so a view's first frame is already final (a 1-shot `init`). Each field is the payload of
 * the message it stands in for and is checked the same way; a field the shell leaves out changes nothing, so an older shell,
 * which sends none of them and posts each message right behind `init`, works as before. The separate messages stay: they
 * carry every later change.
 */
export interface InitBundle {
  /** The `accent` message's fields: a colour, or null for the system accent. */
  accent?: string | null;
  onAccent?: string | null;
  /** The `contrast` message's `contrast`. */
  contrast?: "more" | null;
  /** The `pack` message's `tokens` and `layout`. `packLayout` is read only beside `packTokens`. */
  packTokens?: Record<string, string> | null;
  packLayout?: { field?: string };
  /** The `pack` message's `look`, raw: `applyPack` validates it with `parseLook`. Read only beside `packTokens`. */
  packLook?: unknown;
  /** The `sidebar` message's `visible`. */
  sidebarVisible?: boolean;
  /** The `audience` message's `audience`. */
  audience?: Record<string, unknown>;
  /** The `visibility` message's `visible`. */
  visible?: boolean;
  /** The `events.status` message's `connected` (read when `eventMux` is on). */
  eventsConnected?: boolean;
  /** The `lifecycle` message's `state`. */
  lifecycle?: "active" | "hidden" | "discarding";
  /** The `motion` message's `motion`. */
  motion?: "system" | "full" | "reduced";
  /** The `motion` message's `off`: with `motion: "reduced"`, nothing animates at all. */
  off?: boolean;
  /** The `appearance` message's `textScale`, `density`, `transparency` and `iconPack`. */
  textScale?: number | null;
  density?: "compact" | null;
  transparency?: "reduced" | "full" | null;
  iconPack?: "classic" | null;
  /** The `layoutEdit.apply` message's `overrides`. */
  layoutOverrides?: unknown;
}

export interface InitInfo {
  hostUrl: string;
  token: string;
  app: { id: string; version: string };
  /**
   * `resume`: `params` were already applied by an earlier document of this view (a reload). Re-apply them as state, but
   * skip one-time effects (moving or opening something). `handoff`: the id of a pop-out handoff carried by `params` that
   * no document has completed yet; apply it idempotently by that id (`mini.onViewParams` reports it done). Both absent
   * from older shells.
   */
  view: { id: string; instance: string; slot: Slot; params?: unknown; resume?: boolean; handoff?: string };
  context: Context;
  theme: Theme;
  /** `"liquid"` while the shell shows Liquid Glass; absent under Classic and from older shells. */
  material?: Material;
  /** The keys of this app the person moved in Settings; absent with none, and from older shells. */
  appKeys?: AppKeyMove[];
  settings: Record<string, unknown>;
  /** True inside a native Mini desktop window; false when the shell runs in an external browser. */
  desktop?: boolean;
  /** Collab scope and the person's role in it. Absent from shells that predate `mini.collab`. */
  collab?: CollabScope;
  /** True when the shell multiplexes host events over the postMessage bridge (`events.sub` / `host.event`). */
  /** The window the frame is in, and which load of it (`host.fs` `watch`). */ window?: { id: string; load: string }; eventMux?: boolean;
}

/**
 * A colour the shell's `accent` message may carry (CONTRACT § 5): `#rgb`, `#rrggbb` or `rgb(r, g, b)` with whole channels
 * from 0 to 255, nothing else (no keywords, `var()`, `url()` or other functions), so nothing arbitrary reaches a stylesheet.
 * The colour, lower-cased, or null.
 */
export function parseAccentColor(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 32) return null;
  const s = v.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
  const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  return m?.slice(1).every((c) => Number(c) <= 255) ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : null;
}

/**
 * The shell's `contrast` message (CONTRACT § 5): `"more"` (Increase contrast chosen in Mini, or for this app) or `null` (follow
 * the system's own setting). Anything else is undefined: the message is ignored and the root keeps what it has.
 */
export function parseContrast(v: unknown): "more" | null | undefined {
  return v === "more" ? "more" : v === null ? null : undefined;
}

/** The range a text size multiplier may take (Mini offers 0.9, 1, 1.15 and 1.3). */
export const TEXT_SCALE_MIN = 0.75;
export const TEXT_SCALE_MAX = 1.6;

/**
 * The `appearance` message's `textScale` (CONTRACT § 5): Text size as chosen in Mini, a finite number from 0.75 to 1.6
 * (rounded to 3 places), or `null` for the design size. Anything else is undefined: that field is ignored.
 */
export function parseTextScale(v: unknown): number | null | undefined {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < TEXT_SCALE_MIN || v > TEXT_SCALE_MAX) return undefined;
  return Math.round(v * 1000) / 1000;
}

/** The `appearance` message's `density`: `"compact"`, or `null` for comfortable. Anything else is undefined (ignored). */
export function parseDensity(v: unknown): "compact" | null | undefined {
  return v === "compact" ? "compact" : v === null ? null : undefined;
}

/**
 * The `appearance` message's `transparency`: `"reduced"`, `"full"` (keep translucency even when the system asks for less),
 * or `null` to follow the system. Anything else is undefined (ignored).
 */
export function parseTransparency(v: unknown): "reduced" | "full" | null | undefined {
  return v === "reduced" || v === "full" ? v : v === null ? null : undefined;
}

/** The `appearance` message's `iconPack`: `"classic"`, or `null` for Mini's own icons. Anything else is undefined (ignored). */
export function parseIconPack(v: unknown): "classic" | null | undefined {
  return v === "classic" ? "classic" : v === null ? null : undefined;
}

/**
 * The kit's tokens a theme pack may set in an app: surfaces and text, the popover, pill and sheet surfaces, the selection,
 * hover, press, fill and focus tints and the hairlines (colours), the radii (lengths), the channels the translucent
 * materials are mixed from (`mat-rgb`), and a pack's own `x-` colours.
 */
const PACK_COLOR = /^(?:ground|raised|raised2|desk|side|wash|field|ink|ink2|muted|faint|pop|pill|sheet|sel|sel-strong|sel-strong-line|hover|press|fill|fill2|focus-line|hair|hair2|hair3|x-[a-z][a-z0-9-]{0,30})$/;
/** Three space-separated 0-255 channels, the colour the kit's translucent materials are mixed from. */
const PACK_CHANNELS = /^(\d{1,3}) (\d{1,3}) (\d{1,3})$/;
const PACK_RADIUS = /^r-(?:xs|sm|md|lg|xl|2xl|3xl)$/;
/** How light or dark the kit draws the accent as text on the pack's surfaces (OKLab lightness bounds, 0 to 1). */
const PACK_LIGHTNESS = /^accent-text-(?:max|min)$/;
export const PACK_TOKENS_MAX = 64;

/**
 * Where a theme pack places an app's main field (the `pack` message's `layout.field`): above the content, under it, or
 * under it as a floating capsule (`island`). The shell no longer sends it; it is read for third-party apps on older shells,
 * and Mini's own apps no longer follow it.
 */
export const PACK_FIELDS = ["top", "bottom", "island"] as const;
export type PackField = (typeof PACK_FIELDS)[number];
/**
 * The `layout` of the shell's `pack` message (CONTRACT § 5): what the pack places inside an app. Only `field`, which the
 * shell no longer sends (kept for third-party apps on older shells). A missing or null `layout`, or a word that is not on
 * the list, places nothing, so the app keeps its own layout.
 */
export function parsePackLayout(v: unknown): { field?: PackField } {
  if (!isRecord(v)) return {};
  return (PACK_FIELDS as readonly unknown[]).includes(v.field) ? { field: v.field as PackField } : {};
}

/**
 * The frame a theme pack draws the shell in (the `pack` message's `frame`): a lowercase word, and only that, so nothing
 * arbitrary reaches an attribute. Null for no frame, for `"classic"` (the plain one) and for anything that is not a word.
 */
export function parsePackFrame(v: unknown): string | null {
  return typeof v === "string" && v !== "classic" && /^[a-z][a-z0-9-]{0,30}$/.test(v) ? v : null;
}

/**
 * The shell's `pack` message (CONTRACT § 5): `tokens` is `null` (no theme pack: the kit's own colours) or a map from a kit
 * token name to its value. A colour is what `parseAccentColor` takes, or `#rrggbbaa`; a radius is a length in px from 0 to
 * 99.99; an accent-text bound is a plain number from 0 to 1; `mat-rgb` is three space-separated 0-255 channels. A name that is not on the list or a value that is not of its kind is left out, so nothing arbitrary reaches a
 * stylesheet. Anything that is not null or a map is undefined: the message is ignored and the root keeps what it has.
 */
export function parsePackTokens(v: unknown): Record<string, string> | null | undefined {
  if (v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n >= PACK_TOKENS_MAX) break;
    if (typeof raw !== "string" || raw.length > 32) continue;
    const s = raw.trim().toLowerCase();
    const value = PACK_RADIUS.test(k) ? (/^\d{1,2}(?:\.\d{1,2})?px$/.test(s) ? s : null)
      : PACK_COLOR.test(k) ? (/^#[0-9a-f]{8}$/.test(s) ? s : parseAccentColor(s))
      : PACK_LIGHTNESS.test(k) ? (/^(?:0?\.\d{1,3}|0|1)$/.test(s) ? s : null)
      : k === "mat-rgb" ? (PACK_CHANNELS.exec(s)?.slice(1).every((c) => Number(c) <= 255) ? s : null)
      : null;
    if (value === null) continue;
    out[k] = value;
    n++;
  }
  return out;
}

/** What a theme's look compiles to for an app: `c` maps a `--c-` variable name (without the prefix) to a value, `m` lists marks. */
export interface WireLook { c: Record<string, string>; m: string[] }

const LOOK_NAMES: ReadonlySet<string> = new Set(LOOK_PROPS.map((p) => p.slice("--c-".length)));
const LOOK_MARK = /^[a-z][a-z0-9-]{0,20}$/;
const LOOK_LAYER = /^(?:inset )?-?\d{1,2}px -?\d{1,2}px \d{1,3}px -?\d{1,2}px #[0-9a-f]{6}(?:[0-9a-f]{2})?$/;
const LOOK_C_MAX = 64;
const LOOK_M_MAX = 12;
const LOOK_SH_MAX = 79;

/** True when `value` is acceptable for the variable `name`, by the suffix of the name (spec 4.2). */
function lookValueOk(name: string, value: string): boolean {
  if (name.endsWith("-c")) return /^#[0-9a-f]{6}$/.test(value);
  if (name.endsWith("-r")) return /^(?:(?:[0-9]|[1-3][0-9]|40)px|999px|50%)$/.test(value);
  if (name.endsWith("-wt")) return /^(?:400|450|500|550|600|650|700)$/.test(value);
  if (name.endsWith("-sh")) {
    if (value === "none") return true;
    if (value.length > LOOK_SH_MAX) return false;
    const layers = value.split(", ");
    return layers.length <= 3 && layers.every((l) => LOOK_LAYER.test(l));
  }
  return false;
}

/**
 * The shell's compiled look (the `pack` message's `look`): an object with `c` an object and `m` an array, else null. Entries are
 * checked one by one and a bad one is dropped alone; a name outside `LOOK_PROPS` is dropped however well formed it is. Nothing kept
 * can contain `url(`, `var(`, `(`, `;`, `}` or a quote. Null when nothing survives.
 */
export function parseLook(raw: unknown): WireLook | null {
  if (!isRecord(raw) || !isRecord(raw.c) || !Array.isArray(raw.m)) return null;
  const c: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of Object.entries(raw.c)) {
    if (n >= LOOK_C_MAX) break;
    if (!LOOK_NAMES.has(k) || typeof v !== "string" || !lookValueOk(k, v)) continue;
    c[k] = v;
    n++;
  }
  const m: string[] = [];
  for (const mark of raw.m) {
    if (m.length >= LOOK_M_MAX) break;
    if (typeof mark === "string" && LOOK_MARK.test(mark) && !m.includes(mark)) m.push(mark);
  }
  return n === 0 && m.length === 0 ? null : { c, m };
}

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The same data, whatever order its fields come in. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  if (!isRecord(a) || !isRecord(b) || Array.isArray(a) || Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => sameData(a[k], b[k]));
}

/** True for a well-formed bridge envelope. Everything else on the message channel is ignored. */
export function isEnvelope(x: unknown): x is Envelope {
  return isRecord(x) && x.mini === PROTOCOL && typeof x.type === "string" && (x.id === undefined || typeof x.id === "string") && (x.re === undefined || typeof x.re === "string");
}

export const SLOTS: ReadonlySet<string> = new Set(["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window", "settings-page"]);

/** Validate the shell's `init` message. Returns the typed info or a human-readable problem. */
export function parseInit(m: Envelope): { ok: true; init: InitInfo } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (typeof m.hostUrl !== "string" || !/^https?:\/\/[^\s]+$/.test(m.hostUrl)) return bad("init.hostUrl must be an http(s) URL");
  if (typeof m.token !== "string" || m.token.length < 8) return bad("init.token is missing");
  const app = m.app;
  if (!isRecord(app) || typeof app.id !== "string" || typeof app.version !== "string") return bad("init.app must be {id, version}");
  const view = m.view;
  if (!isRecord(view) || typeof view.id !== "string" || typeof view.instance !== "string") return bad("init.view must be {id, instance, slot}");
  if (typeof view.slot !== "string" || !SLOTS.has(view.slot)) return bad(`init.view.slot "${String(view.slot)}" is not a known slot`);
  if (!isRecord(m.context) || typeof m.context.workspace !== "string") return bad("init.context must contain a workspace");
  if (m.theme !== "light" && m.theme !== "dark") return bad('init.theme must be "light" or "dark"');
  const settings = m.settings === undefined ? {} : m.settings;
  if (!isRecord(settings)) return bad("init.settings must be an object");
  if (m.desktop !== undefined && typeof m.desktop !== "boolean") return bad("init.desktop must be a boolean");
  let collab: CollabScope | undefined;
  if (m.collab !== undefined) {
    const c = parseCollabScope(m.collab);
    if (!c.ok) return bad(`init.${c.problem}`);
    collab = c.scope;
  }
  const w = m.window;
  return {
    ok: true,
    init: {
      hostUrl: m.hostUrl.replace(/\/+$/, ""),
      token: m.token,
      app: { id: app.id, version: app.version },
      view: { id: view.id, instance: view.instance, slot: view.slot as Slot, params: view.params, ...(view.resume === true ? { resume: true } : {}), ...(typeof view.handoff === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(view.handoff) ? { handoff: view.handoff } : {}) },
      context: m.context as unknown as Context,
      theme: m.theme,
      ...(m.material === "liquid" ? { material: "liquid" as const } : {}),
      settings,
      ...(m.desktop !== undefined ? { desktop: m.desktop } : {}),
      ...(collab ? { collab } : {}),
      ...(isRecord(w) && typeof w.id === "string" && typeof w.load === "string" ? { window: { id: w.id, load: w.load } } : {}),
      ...(m.eventMux === true ? { eventMux: true } : {}),
      ...(Array.isArray(m.appKeys) ? { appKeys: m.appKeys as AppKeyMove[] } : {}), // each is checked where it is used (mini.ts)
    },
  };
}
