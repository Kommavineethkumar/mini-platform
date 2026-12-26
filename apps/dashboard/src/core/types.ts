// Shapes shared by the Dashboard's logic and views. WidgetData is CONTRACT § 3.7; the rest is the Dashboard's own.
import type { WidgetChosen, WidgetDays, WidgetOption, WidgetStyle } from "@mini/types";

export type Size = "s" | "m" | "l" | "xl";
export const SIZES: Size[] = ["s", "m", "l", "xl"];
export type Kind = "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
export const KINDS: Kind[] = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
export type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
export const TINTS: Tint[] = ["accent", "agent", "ok", "warn", "danger"];

export interface OpenTarget { app: string; view?: string; params?: unknown }
export interface ActionRef { id: string; input?: unknown; label: string; icon?: string; done?: string; hint?: string; undo?: { id: string; input?: unknown } }
export interface AddRef { id: string; label: string; field: string; placeholder?: string; input?: Record<string, unknown>; done?: string; /** The field that takes a day read out of the words, `YYYY-MM-DD`. */ day?: string; /** The same for a time with its repeat, and for a length in minutes. */ when?: string; minutes?: string }
export interface WidgetItem {
  id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number; tint?: Tint;
  /** An IANA zone: the row is a clock there, kept right by the kit. */
  clock?: string;
  /** When it comes, or since when it runs: its badge is kept from the clock, by the kit. */
  endsAt?: number; since?: number;
  /** A bot's face drawn in place of the icon. No picture: a row cannot carry the bytes. */
  avatar?: { seed: string; hue?: number; glyph?: string; icon?: string };
  open?: OpenTarget; action?: ActionRef;
  /** The row's "More" menu: other things to do with it, at most four. */
  more?: ActionRef[];
  /** The last days of the row, as marks. */
  days?: WidgetDays;
  /** AK9: this item is private (a bar in Presenting mode and on the lock screen). */
  private?: boolean;
}
export interface WidgetData {
  kind: Kind;
  title?: string; subtitle?: string; updatedAt?: number; /** What it counts down to (ms); the kit draws the time left. */ endsAt?: number;
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;
  items?: WidgetItem[];
  series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";
  columns?: string[]; rows?: (string | number)[][];
  markdown?: string;
  progress?: { value: number; max: number; label?: string };
  /** The last days, or the next ones, as a small picture. */ days?: WidgetDays;
  footer?: { text: string; open?: OpenTarget };
  empty?: { text: string; icon?: string; action?: ActionRef };
  actions?: ActionRef[]; add?: AddRef;
  /** AK9: marks and glance, kept as the app sent them; `redactWidgetOutput` decides what is drawn. */
  private?: boolean;
  glance?: { text?: string; icon?: string; tint?: Tint };
  /** What the person chose it to show (`WidgetDecl.options`), or that it is gone or still to choose. */
  chosen?: WidgetChosen;
}

export interface JsonSchema {
  type?: string | string[]; properties?: Record<string, JsonSchema>; required?: string[]; description?: string; title?: string;
  enum?: unknown[]; default?: unknown; minimum?: number; maximum?: number; items?: JsonSchema; format?: string;
  oneOf?: JsonSchema[]; anyOf?: JsonSchema[]; const?: unknown; additionalProperties?: unknown; maxLength?: number;
}

/** A widget an app declares (`GET /api/v1/widgets`, or the `widgets` field of a manifest). */
export interface WidgetDecl {
  appId: string; appName: string; icon?: string;
  id: string; title: string; description?: string;
  /** "" for a widget that runs from a `source` (AK19) and has no action of its own. */
  action: string; sizes: Size[]; defaultSize: Size; refreshSec: number; input?: JsonSchema;
  /** AK8: where it may be placed. Absent from an older host: the Dashboard only. */
  placements?: string[];
  /** AK9: `public`, `private` (the default) or `secret`. */
  privacy?: string;
  /** What a person may choose about it ("Choose what it shows…"). The answers are the tile's `input`. */
  options?: WidgetOption[];
  /** Static sample data for the catalog (normalized; never fetched). */
  preview?: WidgetData;
  /** A widget of a Library app that is not installed here (sent by the shell): shown in the catalog, not placed until installed. */
  library?: boolean;
}

export interface ActionDef {
  id: string; appId: string; title: string; description?: string;
  input?: JsonSchema; output?: JsonSchema; sideEffect: "none" | "local" | "external" | "destructive"; handler?: string;
}

export interface AppInfo { id: string; name: string; icon?: string; version?: string }

// ---- the map of a custom widget: JSONPath-like strings ("$.a.b[0]"), or literal text; "{{$.a}} of {{$.b}}" interpolates.
export interface MapSpec {
  title?: string; subtitle?: string; caption?: string; footer?: string; updatedAt?: string;
  value?: string; unit?: string; delta?: string; goodWhen?: "up" | "down";
  max?: string; label?: string;
  items?: string;
  item?: { id?: string; title?: string; subtitle?: string; icon?: string; badge?: string; time?: string; tint?: string; openApp?: string; openView?: string; openParams?: string };
  series?: { path: string; x: string; y: string; name?: string };
  chart?: "line" | "bar" | "area";
  rows?: string; columns?: { title: string; path: string }[];
  markdown?: string;
  emptyText?: string;
}

export interface CustomWidget {
  id: string; title: string; description?: string;
  source: { action: string; input?: Record<string, unknown> };
  template: Kind; map: MapSpec; refreshSec: number;
  /** App that owns the source action, for the gallery's "by app" filter. */
  appId?: string;
}

/** `action`: a pinned action (AK8). It runs when pressed, as whoever is looking at this Dashboard; it has no data of its own. */
export interface ActionTile { t: "action"; app: string; action: string; label: string; input?: Record<string, unknown> }
export type WidgetRef = { t: "builtin"; id: string } | { t: "app"; app: string; widget: string } | { t: "custom"; id: string } | ActionTile;
/** `style`: how this tile looks (widget themes, `WidgetStyle` in `@mini/types`). Absent = the default (glass, auto). Never trusted: read it with `normalizeWidgetStyle`. */
/** `stack`: the tiles with the same value share one spot (core/stacks.ts). `stackPin`: this one stays in front. `stackWhen`: the part of the day it comes forward in. */
export interface Instance { id: string; ref: WidgetRef; size: Size; input?: Record<string, unknown>; title?: string; style?: WidgetStyle; stack?: string; stackPin?: boolean; stackWhen?: "morning" | "day" | "evening" }

export interface Doc {
  v: 1;
  items: Instance[];
  customs: Record<string, CustomWidget>;
  /** False until the person changes something: only then do newly installed apps' default widgets join on their own. */
  edited: boolean;
  /** Keys ("app:widget") already offered by default, so removing one does not bring it back. */
  seeded: string[];
  /** Inbox IDs already applied, including tiles subsequently removed. */
  inboxSeen?: string[];
}

export const MIN_REFRESH = 30;
