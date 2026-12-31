// TypeScript mirror of crates/mini-contract. Keep in sync; owned by the integrator.

export const MANIFEST_SCHEMA = "mini.app/v1";

// Offline Agent replay artifact shared by the evaluator and the Portal preview.
export * from "./agent-rehearsal";
// Browser engines (CONTRACT § 3.6): the manifest `engine` block, off-screen page ops and events, `GET /api/v1/engines` rows.
import type { LinkAnswer } from "./links";
import type { EngineBlock, EngineChangedEvent, EngineProgressEvent, WebviewFrameEvent } from "./engines";
export * from "./engines";

// App kinds, the `pack` block and `extends` (docs/design/app-kinds.md; AK1, AK13): derivation and validation in ./kinds.
import type { AppKind, Extends, PackBlock } from "./kinds";
export * from "./kinds";
// Language packs (CR IDE4): the `pack.languagePack` block and its checker, in ./languagePack.
export * from "./languagePack";
export * from "./extensionPoints"; // where an app lets add-ons in, and what they add (D25)
import type { AddOnMenuItem, ExtensionPoint } from "./extensionPoints";
import type { CatalogWidget, WidgetExt } from "./widgets";
import type { WidgetChosen } from "./widgetOptions";
export * from "./widgets";
export * from "./widgetOptions"; // what a person may choose about a placed widget
// Surfaces and `system.read` (AK7, AK7b): the `surfaces` block, per-surface needs, StatusData. Rules in ./surfaces.
import type { SurfaceDef } from "./surfaces";
export * from "./surfaces";
// Fixed top-bar actions (AK17) and presentation levels of widgets (AK9): ./topbar, ./redaction.
import type { TopbarBlock } from "./topbar";
import type { ToolbarState } from "./toolbar";
import type { HandTarget } from "./remoteHand";
import type { AppPinChanged, AppPinsRead, PinWhat } from "./appPins";
import type { AppFieldValue, AppRecordChanged, AppRecordKind, AppRecordsRead } from "./appRecords";
import type { WorkAsk } from "./moveWork";
import type { LookAnswer, PlacesAnswer, TakeAnswer, TakeAsk } from "./places";
export * from "./topbar";
// Commands and screens in the launcher: ./launcher.
import type { LauncherBlock } from "./launcher";
export * from "./launcher";
export * from "./launcherSettings"; // what a person changed about it
export * from "./launcherList"; // a list an app or an agent shows in it
// Background work (AK11) and the host event allowlist (AK11, AK18): ./background, ./eventsAllowlist.
import type { BackgroundBlock } from "./background";
export * from "./background";
export * from "./eventsAllowlist";
import type { AudienceContext, WidgetPrivacy } from "./redaction";
import type { DashWriteHint, SuggestionCard, SuggestionOp } from "./suggestions";
export * from "./redaction";
export * from "./sidebarPrivacy"; // privacy of sidebar rows (AK9 gap, phase 3)
export * from "./suggestions"; // widget suggestions (AK10)
// Collaborative rooms: scope, roles, capabilities, document and wire shapes (docs/design/collaborative-sdk-and-accessibility.md).
export * from "./collab";
// Personal or team: the one rule for which kind of workspace a context is in (docs/design/workspaces.md).
export * from "./workspace";
// Semantic zoom: levels, `condense/text` shapes and kept-word marking shared by the SDK, the kit and apps (./condense).
export * from "./condense";
// Translate a page: `condense/translate` shapes and the fixed list of languages (./translate).
export * from "./translate";
// `host.git` result shapes and a unified-patch parser (crates/mini-caps/src/git.rs).
export * from "./git";
export * from "./database";
// Conversations, messages and mail between people and bots (docs/design/collaboration-framework.md).
export * from "./messages";
// Task assignees, `task.assigned` and the org notification inbox (docs/design/company-and-federation.md).
export * from "./tasks";
// Quoting someone else's words inside a prompt (bot work, Team board's hand-off).
export * from "./untrusted";
// What every app that shows a bot agrees on: a listed look, a bot's picture (docs/CHANGE_REQUESTS.md, the bot experience).
export * from "./bot";
export * from "./botIcon";
import type { CollabRole, CollabScope, WireLocal } from "./collab";
import type { LayoutEditFromApp, LayoutEditToApp, SiteLayoutFromBrowser, SiteLayoutToBrowser } from "./layoutEdit";
export * from "./shellKeys"; // the shell's reserved global shortcuts, forwarded by an app frame as `shell.key`
import type { ProjectEnv } from "./projectEnv";
import type { PlaceAsk, PlaceCopied } from "./placeCopy";
import type { PickItem } from "./projectPick";
import type { AppKeyMove } from "./appKeyMoves";
import type { ChromeAct, DismissBy, GlideAct, RecentAct, RunChord, RunKey, ShellKey, LabKey } from "./shellKeys";
import type { SwipeDir } from "./swipes";
import type { PhonePad } from "./phonePad";
import type { KnownWord } from "./wordMarks";
import type { RecordFields, RecordSet, SharedAsk, SharedInfo, SharedItem, SharedTo, ShownItem } from "./sharedItem";
import type { PickedItem } from "./sharedPick";
import type { Looked, RecordCard, RecordRef } from "./recordCard";
import type { PagesInto, RowsInto } from "./pageDrop";
import type { CarriedFile, FilesInto } from "./fileDrop";
// `view.params` hand-offs to an open view (CONTRACT § 5).
import type { ViewParamsCommand } from "./viewParams";
export * from "./viewParams";
export * from "./startGoals"; // "Start by goal": what a person wants to get done, and the apps that open for it
export * from "./agentIdeas"; // "What the Agent can do": things worth asking the Agent for, and the apps they need
export * from "./workBlueprint"; // Structured workflow & session blueprint shared across Canvas, Creative, Builder, and Agent
export * as layoutEdit from "./layoutEdit"; // the layout editor's model (docs/design/layout-editor/DESIGN.md); a namespace because the names are generic
export * as layoutBundle from "./layoutBundle"; // shareable layouts: the bundle, its codec and the message lane (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md)
export * as topbarActivities from "./topbarActivities"; // proactive top-bar activities (AK18); a namespace because the names are generic

export type ErrorCode =
  | "unauthenticated" | "forbidden" | "not_found" | "invalid_input" | "capability_not_declared"
  | "capability_not_granted" | "denied_by_rule" | "request_expired" | "request_denied" | "conflict"
  | "unsupported_role" | "worker_error" | "timeout" | "upstream_error" | "rate_limited" | "internal";

export interface MiniError { code: ErrorCode; message: string; detail?: unknown }

export type Slot = "full-page" | "pane" | "dock" | "sidebar-panel" | "topbar-island" | "window" | "settings-page";
export type SideEffect = "none" | "local" | "external" | "destructive";
export type Handler = "worker" | "ui";

export interface ViewDef { id: string; title: string; slots: Slot[]; default?: Slot; /** Never discard this view's frame while hidden (CONTRACT § 5, "Frame lifecycle"). */ keepAlive?: boolean; /** A `mini://open` link clicked outside Mini may open this view (CONTRACT § 5, "Links from outside Mini"). Off when absent. */ outsideLinks?: boolean; /** Not offered on its own in the command bar: a view that only makes sense opened by an app with params. It still opens through `openView`, intents and links. Off when absent. */ unlisted?: boolean }
export interface ActionDef {
  id: string; title: string; description?: string;
  input?: unknown; output?: unknown;
  sideEffect: SideEffect; handler: Handler; timeoutMs?: number;
  /** The view that answers a `handler: "ui"` action (a view id; CONTRACT § 5). The shell asks that view's frame first. */
  view?: string;
  /** `"sealed"`: returns the person's sealed content; CLI, MCP and cross-app callers need an approval (D7). */
  reads?: "sealed";
  /**
   * `"every-time"`: the person is asked before every single run Mini's Agent starts, whatever a rule, a mode or an earlier yes says,
   * and only from a chat they are in. Outside agents, other apps and runs with nobody there are refused. The worker's
   * `describeCall` handler says what the run will do (CONTRACT § 4.2).
   */
  asks?: "every-time";
  /** Hints for the approval card (TRUST-SPEC.md 5.8, TRUST-HOST.md Part 2). All optional; the host states the cells. */
  card?: ActionCardHint;
  /** What the action would do, as one sentence with `{key}` placeholders from its input, drawn by the shell from what was typed
   *  (never by running the app). Optional; invalid ones are ignored. See `./actionPreview` and CONTRACT § 3 "Action previews". */
  preview?: ActionPreview;
}
/** An action's hints for its approval card (TRUST-SPEC.md 5.8): the kind, how it is undone, what it costs, extra place keys. */
export interface ActionCardHint {
  kind?: ActionKind;
  undo?: { state: "undoable" | "partly" | "no" | "readonly"; note?: string; windowMs?: number };
  /** `money` names the input keys of the amount, currency and fee; `dataOut` says it sends data off the Mac; `free` that it costs nothing. */
  cost?: { money?: { amountFrom: string; currencyFrom: string; feeFrom?: string }; dataOut?: boolean; free?: boolean };
  /** Extra declared input keys for Where, with the same roles as `url` and `path`. */
  whereFrom?: string[];
}
export interface CapabilityRequest { id: CapabilityId; reason?: string; [constraint: string]: unknown }
export type FsEncoding = "utf8" | "base64";
export interface FsReadRangeOptions { offset: number; length: number; encoding?: FsEncoding }
export interface FsReadRange { size: number; offset: number; length: number; eof: boolean; data: string; encoding: FsEncoding }
export interface FsByteRange { start: number; end: number }
export interface SettingDef { key: string; type: "string" | "number" | "boolean" | "enum" | "secret" | "json"; title: string; description?: string; options?: string[]; default?: unknown; min?: number; max?: number }

import type { CAPABILITY_IDS } from "./capabilities";
export * from "./capabilities"; // the capability list and what each means to a person, shared by the shell and Builder
export * from "./missing"; // what this computer cannot do, in plain words
export * from "./capabilityGuide"; // when and how an agent or a built app uses each capability
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

/** A `date` is `YYYY-MM-DD`, a `time` is milliseconds. */
export type SharedFieldKind = "text" | "number" | "date" | "time" | "flag";
export interface SharedFieldDef { id: string; name: string; kind: SharedFieldKind; /** The field names a record of another app, of this kind: `<app id>/<set id>/<record id>`. */ ref?: string }
/** What each row of a set is, so that other apps find it by `kind`. Its rows then carry the record's id as `_id`, and as `_was` the ids of records joined into it. `name` is the field that names a record; `table` the app's own table, which its view opens a record of. */
export interface SharedRecordDef { kind: string; one: string; name: string; table?: string }
export interface SharedSetDef { id: string; title: string; description: string; fields: SharedFieldDef[]; record?: SharedRecordDef }

export interface Manifest {
  schema: "mini.app/v1";
  id: string; name: string; version: string;
  publisher: { id: string; name: string };
  description?: string; icon?: string;
  /** Layered icon: 1 to 12 `.svg` files inside the package, back to front, for example `["icon/1-back.svg", "icon/2-body.svg"]`. */
  iconLayers?: string[];
  category?: string; audience?: "any" | "person";
  entry: { ui?: string; worker?: string; widgetWorker?: string };
  views: ViewDef[]; actions: ActionDef[]; capabilities: CapabilityRequest[]; settings?: SettingDef[];
  roles?: string[];
  /**
   * The app needs a computer: a large screen and a keyboard. Leave it out (or `false`) unless the app plainly cannot work on a
   * small screen. With the shell at phone widths (`labs.phoneshell`) on, its panes are left out of stepping there, with a line
   * saying why and that a wider window shows them; at other widths, or with the lab off, it changes nothing. CONTRACT § 2.
   */
  needsComputer?: boolean;
  /**
   * The app's own capabilities it cannot do its job without, for example `["host.pty"]` for a terminal. Each one is also listed in
   * `capabilities`. It grants nothing: the Library says before an install that this computer lacks one. List only what the app has
   * no fallback for; use `missingHere(ids, await mini.capabilities())` for the rest.
   * An older Mini refuses a package with a field it does not know, so set `minHost` too. CONTRACT § 2 "Requires".
   */
  requires?: string[];
  /** The oldest Mini this app works with (semver, inclusive). An older Mini refuses the install. */
  minHost?: string;
  /** The newest Mini this app works with (semver, inclusive). A newer Mini refuses the install. */
  maxHost?: string;
  /** The shape of the app's `storage.kv` data this version reads, a whole number (default 0). Raising it makes the host call the
   * worker's `migrateData` export with `{ from, to }` once per workspace before the new version opens; needs `entry.worker`. The
   * data is shared by every place the app is installed, so it is migrated once per app. A version with a lower number than the
   * data is in is refused, and an older install elsewhere does not open until updated. See developer/manifest.md § Moving your
   * data to a new shape. */
  dataVersion?: number;
  /** Supported Mini versions (Rust semver requirement). */
  hostApi?: string;
  /** Settings org admins configure for the app (org → workspace → project); see PORTAL_API § App configuration. */
  orgSettings?: OrgSettingDef[];
  /** Widgets for the Dashboard (CONTRACT § 3.7). */
  widgets?: WidgetDef[];
  /** Intents this app handles (CONTRACT § 3.8). */
  intents?: IntentDef[];
  /** Folder inside the package with the app's skills, `<name>/SKILL.md` each (CONTRACT § 3.9), for example "skills/". */
  skills?: string;
  /** Interfaces this app offers to other apps (docs/INTEGRATION.md). */
  provides?: LinkProvide[];
  /** Interfaces this app can use when another app offers them; optional unless it says `optional: false`. */
  consumes?: LinkConsume[];
  /** Sets of its own data the app offers to other apps (developer/shared-data.md). */
  sharedData?: SharedSetDef[];
  /** How long the app's own `storage.kv` data may be kept, per data class (CONTRACT § 2 "Retention"). */
  retention?: RetentionDecl[];
  /** Optional declared kind. The kind is derived from the rest of the manifest (`deriveKind`); a kind that disagrees is an install error. Old hosts ignore it. */
  kind?: AppKind;
  /** Plugins and packs: the host app extension points this package attaches to. */
  extends?: Extends[];
  /** Apps: where add-ons may add something (`./extensionPoints`). An add-on names one of these points in its own `extends`. */
  extensionPoints?: ExtensionPoint[];
  /** Plugins: what the package adds to each extension point, keyed by point id. The shell checks it against the point. */
  contributes?: Record<string, unknown>;
  /** Extensions: the WebExtension that runs inside a browser engine (shape settled by AK12). */
  webExtension?: Record<string, unknown>;
  /** Packs: `{type, engine | languagePack | theme}`. A pack never has `entry.worker`. */
  pack?: PackBlock;
  /** Services and background work: triggers, budgets, consent (AK11; `./background`). */
  background?: BackgroundBlock;
  /** Where the app shows up (status line, settings page, ...) and what each place may use (AK7; `./surfaces`). */
  surfaces?: SurfaceDef[];
  /** Fixed top-bar actions shown while the app is focused (AK17; `./topbar`). */
  topbar?: TopbarBlock;
  /** Commands this package adds to the launcher (CONTRACT § 2 "Launcher commands"; `./launcher`). */
  launcher?: LauncherBlock;
  /** A short note shown once to each person the first time they open this version (Labs: First look; plain text only). */
  intro?: IntroBlock;
  /** Public Ed25519 keys allowed to patch this install, or ["*"] for everyone. */
  devKeys?: string[];
  /** Engine packs, the older way: the engine block at the top level (CONTRACT § 3.6). New packs use `pack.engine`; read it with `engineBlock(manifest)`. */
  engine?: EngineBlock;
}

/**
 * Labs: First look. One to three notes shown as steps the first time a person opens this version. Plain text, never markup or
 * links: `title` 1 to 60 characters, `body` 1 to 200, `badge` 1 to 12 (for example "New"). `view`: the note shows only while that
 * view is open; without it, on any view of the app.
 */
export interface IntroBlock { badge?: string; notes: IntroNote[] }
export interface IntroNote { title: string; body: string; view?: string }

/** Data classes an app can declare; the same ones the person sets in Settings, Privacy and data. Audit rows belong to the host. */
export type RetentionClass = "transcripts" | "history";
/**
 * The `storage.kv` keys that start with `prefix` hold `class` data. `days` is the longest the app wants to keep them (1 to 3650);
 * the person's setting and the organisation's limits still apply: the sweep uses the shortest of the person's and the app's
 * period, never below an organisation hold and never beyond an organisation cap. Leave `days` out to follow the person's setting.
 */
export interface RetentionDecl { prefix: string; class: RetentionClass; days?: number }

/** `id` is namespaced (`voice.session`), `version` is semver; a minor release only adds. */
export interface LinkProvide { id: string; version: string; features?: string[] }
/** `range` is `*` or space separated comparators with full versions (`^1.0.0`, `>=1.2.0 <2.0.0`). */
export interface LinkConsume { id: string; range: string; optional?: boolean; features?: string[] }

// ---------------------------------------------------------------- widgets (CONTRACT § 3.7)

export type WidgetSize = "s" | "m" | "l" | "xl";
export interface WidgetDef extends WidgetExt {
  id: string; title: string; description?: string;
  /** One of the app's own actions, sideEffect "none", returning WidgetData. May be left out when `source` says where the data comes from (AK19). */
  action?: string;
  sizes?: WidgetSize[]; defaultSize?: WidgetSize;
  /** ≥ 30; also refreshed on focus and on demand. */
  refreshSec?: number;
  /** JSON schema of per-instance settings (the action's input). */
  input?: unknown;
  /** How much shows when Mini is locked, shared or on a team display: `public`, `private` (default) or `secret` (AK9; `./redaction`). */
  privacy?: WidgetPrivacy;
}
/** One entry of `GET /api/v1/widgets?context=current`. */
export interface WidgetInfo extends Required<Pick<WidgetDef, "id" | "title" | "sizes" | "defaultSize" | "refreshSec">> {
  /** "" for a widget that runs from a `source` with no action. */
  action: string;
  key: string; appId: string; appName: string; icon: string; description: string; input: unknown;
  /** Where it may be placed (never empty: `dashboard` by default) and its gallery preview. */
  placements: import("./widgets").WidgetPlacement[]; preview?: WidgetData; detail?: WidgetExt["detail"]; hasDetail?: boolean; needs?: string[];
  sourceKind?: "worker" | "action" | "kv" | "net";
  /** `public`, `private` or `secret` (AK9), as the app declared it. */
  privacy?: string;
  /** What a person may choose about it where they put it. */
  options?: WidgetExt["options"];
}
export type WidgetTint = "accent" | "agent" | "ok" | "warn" | "danger";
export interface WidgetOpen { app: string; view?: string; params?: unknown }
export interface WidgetAction {
  id: string; input?: unknown; label: string;
  /** A kit icon name. On an item, `check` draws the button as a tick box at the start of the row ("Done" for a task). */
  icon?: string;
  /** Said once it worked ("Marked done"), at most 80 characters. With `undo`, the notice also offers Undo. */
  done?: string;
  /** Only in a row's `more`: a few quiet words after the label, at most 24 characters, such as the day "next week" is ("Mon 28 Dec"). */
  hint?: string;
  /** What takes the press back: another action of the same app. */
  undo?: { id: string; input?: unknown };
}
/**
 * A one-line box in the widget: what the person types is sent as `field` of the action's input, with `input` beside it.
 * It is the way to capture something without opening the app ("Add a task").
 */
export interface WidgetAdd {
  id: string; label: string; field: string;
  /**
   * The field of the action's input that takes a day, `YYYY-MM-DD`. A day in the words ("Pay rent tomorrow", "Call Priya 28 Dec") is then
   * read on this device and shown in the box; it goes to this field and the rest of the words to `field`. The person can leave it in the
   * words with a press. An older Mini sends the words as they are.
   */
  day?: string;
  /**
   * The field of the action's input that takes a time and how it repeats, as a `WidgetWhen` (`./widgetWhen`), for a box whose lines all have
   * one ("Call mum at 6", "Water plants every Thursday"). It is read on this device and said in the box before anything is sent; the words
   * without it go to `field`. Words that say no time get the next full hour, which the box says too. Not with `day`. An older Mini sends the
   * words as they are.
   */
  when?: string;
  /** The field of the action's input that takes a length in whole minutes, 1 to 1440 ("Pasta 9 min"), read and said the same way. Not with `day` or `when`. */
  minutes?: string;
  placeholder?: string; input?: Record<string, unknown>; done?: string }
/**
 * A bot's face on a row: the look `agent.bots.list.v1` gives a bot, without a picture (a row cannot carry one). `seed` is
 * 1 to 64 characters, `hue` a whole number from 0 to 359, `glyph` one character as a person sees it,
 * `icon` the name of one of the icons Mini draws for bots.
 */
export interface WidgetAvatar { seed: string; hue?: number; glyph?: string; icon?: string }
/**
 * What a day was, for a strip of marks. `done`: all of it. `partly`: some of it. `missed`: it was asked for and not done. `off`: nothing was
 * asked for. `today`: still open today. Each has a shape of its own, so none is told by its color alone.
 */
export type WidgetDayMark = "done" | "partly" | "missed" | "off" | "today";
/**
 * A few days as a small picture: how it is going, beside how it is now. Give `marks` (2 to 14 days, done or not) or `bars` (2 to 31 days, how
 * much on each, from 0), oldest first. Leave the whole thing out while there is nothing to see yet. An older Mini does not draw it.
 */
export interface WidgetDays {
  /** The picture in one sentence of at most 120 characters: "5 of the last 7 days". It is what a screen reader says, and stands under the picture where there is room. */
  text: string;
  /** The first day, `YYYY-MM-DD`. Mini writes the letters of the weekdays from it. */
  from: string;
  marks?: WidgetDayMark[];
  bars?: number[];
  /** Which one is today, counted from 0. Without it the last one is; for days ahead it is 0. */
  today?: number;
  /**
   * Beside `bars`: each day's value as you write it ("45 min", "€12.50"), one for each bar. Pointing at a day says it ("Tuesday: 45 min").
   * "" says only the day, for one that has not come yet. Without it the bare number is said, and marks are always said by Mini.
   */
  values?: string[];
}
export interface WidgetItem {
  id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number; tint?: WidgetTint;
  /**
   * An IANA time zone ("Asia/Tokyo"): this row is a clock. Mini then keeps the time there in `badge`, how far it is from the reader's own
   * in `subtitle` ("9 h ahead, tomorrow") and a sun or a moon where the row has no `icon`, without running your action again. When the
   * first row is a clock its time is also the `value` (where you gave a text) and the glance. Still write them as of now for an older Mini.
   */
  clock?: string;
  /**
   * When this row comes or ends (ms). Mini then keeps how long until then in `badge` ("12 min", "2 h 5 min", "3 days", "Now") and says the
   * time itself before the `subtitle` ("Tomorrow 9:00 AM"), without running your action again. Still write `badge` as of now for an older Mini.
   */
  endsAt?: number;
  /** Since when this row counts up (ms), like a stopwatch: Mini keeps the time passed in `badge` ("3:05"). Leave it out while paused. */
  since?: number;
  /**
   * Drawn in place of `icon` when present. A reader that does not know it draws the icon, so send both. A row marked
   * `private` loses it when the widget is redacted.
   */
  avatar?: WidgetAvatar;
  /** Click opens a view. */
  open?: WidgetOpen;
  /** Button runs an action (normal rules apply). */
  action?: WidgetAction;
  /** Other things to do with this row, at most four ("Move to tomorrow"): a "More" menu on the row, opened by its button or a right click. */
  more?: WidgetAction[];
  /** The last days of this row, as marks on its second line. The row's `subtitle` keeps its place when both do not fit. */
  days?: WidgetDays;
  /** `true`: this item is replaced by a bar when the widget is redacted. `false`: it may show. Marking any item stops the whole-widget redaction (AK9). */
  private?: boolean;
}
/** What a widget action returns. The Dashboard draws it with Mini's own components. */
export interface WidgetData {
  kind: "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
  title?: string; subtitle?: string; updatedAt?: number;
  /**
   * When what this widget counts down to comes (ms): the end of what is running, or the start of what is next. Mini then keeps the time
   * left in `subtitle`, `value`, `progress` and `glance.text` right by itself, from the clock, without running your action again. Still
   * write them as of now ("12 min left", "8 min to go"): an older Mini shows them as they are. Leave it out while paused.
   */
  endsAt?: number;
  /** metric. On a chart, `value` is the figure above it, like a week's total; without one it is the newest point. On a list, the whole count when `items` holds only the first rows ("+14 more"); with a `unit`, and on a timeline, a figure of its own instead ("12", "days to go" as the subtitle). An empty text ("") shows no figure, for rows that nobody counts (settings): the subtitle stands in its place. */
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;
  /** list, timeline */
  items?: WidgetItem[];
  /** chart */
  series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";
  /** table */
  columns?: string[]; rows?: (string | number)[][];
  /** markdown (no HTML) */
  markdown?: string;
  progress?: { value: number; max: number; label?: string };
  /** The last days (or the next ones) of what the widget is about, any kind. Where the rows on the card have days of their own, those are drawn instead. */
  days?: WidgetDays;
  footer?: { text: string; open?: WidgetOpen };
  /** `icon`: what stands beside the words; without it, the glance's icon. Use `check` only when all is done ("Nothing due today"), never for "Connect an account". */
  empty?: { text: string; icon?: string; action?: WidgetAction };
  /** Buttons for the widget as a whole, any kind, at most three: "Pause", "Lock now". The first is also offered in the menu bar. */
  actions?: WidgetAction[];
  /** A box to type one line into, any kind. */
  add?: WidgetAdd;
  /** For a widget with `options`: what was chosen, in words for its title, or which chosen thing is not there any more. Only ever shown where the widget shows in full. */
  chosen?: WidgetChosen;
  /** `true`: the title, value, rows, series and text of the widget are redacted as a whole. `false`: they may show (AK9). */
  private?: boolean;
  /** What the island, the top bar and a locked or shared screen show: an icon, a tint and at most 24 characters. Required in practice for `secret` widgets (AK9). */
  glance?: { text?: string; icon?: string; tint?: WidgetTint };
}

// ---------------------------------------------------------------- intents (CONTRACT § 3.8)

export type StandardIntent = "share.text" | "share.url" | "share.file" | "open.url" | "open.file" | "create.note" | "create.task" | "create.event" | "ask.agent";
/**
 * The way back to what was sent: view params that open the thing again IN THE SENDING APP. At most 4 KB of JSON, ids only, never
 * content. It names no app on purpose: the app it belongs to is always the host-told `from`. Read one with `parseIntentBack` (`@mini/sdk`).
 */
export interface IntentBack { view: string; params: Record<string, unknown> }
export interface IntentDataMap {
  "share.text": { text: string; title?: string; back?: IntentBack };
  "share.url": { url: string; title?: string; excerpt?: string; back?: IntentBack };
  "share.file": { path: string; mime?: string } | { name: string; mime: string; base64: string; /** What it is called, for a person. */ title?: string; /** The page a picture is on. */ url?: string; back?: IntentBack };
  "open.url": { url: string; /** Kin: the sender's own sidebar entry the link was followed from (`KIN_SOURCE_FIELD`); the Browser's tab reads "Opened from" it. */ kinFrom?: string; /** Ask for a temporary preview over the page the Browser is showing; only `true` counts. Honoured for a personal profile with a live web page in front; otherwise a normal tab opens. */ peek?: boolean; /** Go to the person's own tab that shows this page already, at the words in `quote`; a tab opens only when there is none. Only `true` counts; an older Browser opens a tab. */ again?: boolean; quote?: string };
  "open.file": { path: string; mime?: string; page?: Record<string, unknown>; /** Kin: the sender's own sidebar entry it came from (`KIN_SOURCE_FIELD`). */ kinFrom?: string };
  "create.note": { text: string; title?: string; /** Kin: the sender's own sidebar entry the text was captured from (`KIN_SOURCE_FIELD`), by id only; Notes cites it when the host-stamped sender is the Browser (a tab). */ kinFrom?: string; /** The kind of note asked for (`recipe`, `notebook`, ...); a handler that does not know it ignores it. */ kind?: string; back?: IntentBack };
  "create.task": { title: string; notes?: string; due?: string | number; back?: IntentBack };
  /** `start` and `end`: unix ms, or a local ISO string (`2026-12-28`, `2026-12-28T10:00`). `url` is http(s). */
  "create.event": { title: string; notes?: string; start?: string | number; end?: string | number; url?: string; back?: IntentBack };
  "ask.agent": { prompt: string; attachments?: { kind: string; title: string; text?: string; url?: string }[]; back?: IntentBack };
}
export interface IntentDef {
  intent: StandardIntent | (string & {});
  title: string;
  /** Run this own action headless; `data` is its input (renamed by `map`). */
  action?: string;
  /** Or open this own view with `params: {intent, data}`. */
  view?: string;
  /** Input key → "$.path" into data, a template "{$.title}\n{$.url}", or a literal. */
  map?: Record<string, unknown>;
  /** Only with action: which own view shows what the action made. `params` values are "$.path" or templates into the action's OUTPUT. After a send the shell then offers "Open". */
  result?: { view: string; params?: Record<string, unknown> };
  /** Only for data with a url: the URL schemes taken (["file"]). Empty: any. */
  schemes?: string[];
  types?: string[];
  extensions?: string[];
}
/** One entry of `GET /api/v1/intents` (shell only). */
export interface IntentHandler {
  id: string; intent: string; appId: string; appName: string; title: string; kind: "action" | "view";
  action?: string; view?: string; sideEffect?: SideEffect; schemes?: string[]; types?: string[]; extensions?: string[]; icon: string;
}
/** What `intent.send` answers (`intent.result`). */
export interface IntentResult { ok: boolean; handler: string | null; output?: unknown; error?: MiniError; status?: "ok" | "opened" | "cancelled" | "denied" | "pending" | "error" | "none" }

// ---------------------------------------------------------------- island activities (CONTRACT § 3.11)
// The shapes, validation and registry live in @mini/sdk (`activities.ts`); these are the host event and the bridge messages.

/** Host event `island.activity` (app-scoped): the validated `notify/activity` call. `v` is the shape version; ignore fields you do not know. */
export type IslandActivityEvent = { type: "island.activity"; at: number; appId: string; v: number; id: string } & (
  | { op: "start"; activity: Record<string, unknown> }
  | { op: "update"; patch: Record<string, unknown> }
  | { op: "end"; final: Record<string, unknown>; dismissAfterMs: number }
);

// ---------------------------------------------------------------- top-bar status items (CONTRACT § 5)

export interface StatusItem {
  /** A kit icon name (`download`, `mic` …) or a data: image ≤ 8 KB. */
  icon: string;
  /** ≤ 40 characters. */
  text?: string; tooltip?: string;
  /** 0..1 */
  progress?: number;
  tint?: WidgetTint;
  /** A menu instead of a plain click: picking one sends `command status.menu {id}`. */
  menu?: { id: string; label: string }[];
}

export interface OrgSettingDef {
  key: string;
  type: "string" | "text" | "number" | "integer" | "boolean" | "enum" | "json";
  title: string; description?: string;
  options?: (string | { value: string; label?: string })[];
  default?: unknown; min?: number; max?: number; maxLength?: number;
  levels?: ("org" | "workspace" | "project")[];
}

export type ScopeKind = "user" | "project" | "workspace" | "org" | "public";
export interface Scope { kind: ScopeKind; id?: string }

export interface Context { account?: string; org?: string; workspace: string; project?: string }

/**
 * The Room (sidebar Rooms) the shell's window is in, as the Customs lab tells the Agent (`room` bridge message). In the
 * hallway (the lab on and the window in no Room) the shell sends `{ id: "", name: "", hallway: true }`: the Agent then
 * reads only what belongs to no Room. An SDK or app that does not know `hallway` sees an empty id, which is no Room.
 */
export interface RoomContext {
  id: string;
  name: string;
  hallway?: true;
  /**
   * Customs, walls on panes (CONTRACT § 5): what the person put in each Room of the workspace (its panes' tabs, its pile and
   * its members), by app and entry id only, so the Agent can wall a run off from what sits in another Room. Absent when no
   * Room holds anything. Never a title, an address or any content.
   */
  panes?: RoomPanes[];
}
/** One Room's items for Customs: the Room's id and name, and each item as `{app, id}` (an app id and its sidebar entry id). */
export interface RoomPanes { id: string; name: string; items: { app: string; id: string }[] }
/**
 * Customs, the crossing (`room.ask`, CONTRACT § 5): why the shell did not take a question to another Room. `declined`: the
 * person pressed Cancel on the shell's card. `refused`: the shell will not ask (not the Agent, the lab off, a hidden view,
 * no such Room, the Room the window is already in, an empty question). `busy`: another such card is already showing.
 * `failed`: the person agreed but the Room could not be opened here.
 */
export type RoomAskRefusal = "declined" | "refused" | "busy" | "failed";
/** The longest question `room.ask` carries (characters), and the longest Room id. */
export const ROOM_ASK_TEXT_MAX = 4000;
export const ROOM_ASK_ID_MAX = 64;
/**
 * Customs, a paste from another Room's pane (`room.paste`, CONTRACT § 5): what the shell says about words pasted into the
 * Agent's message box. `here`: they match text the person selected in this window's Room or in the hallway, so they are
 * here already. `room`: they match text selected in a pane while the window was in that other Room (its id and the shell's
 * name for it now). Neither: the shell knows nothing about them. Never any of the selected words.
 */
export interface RoomPasteAnswer { here?: true; room?: { id: string; name: string } }
/** The most of a paste `room.paste` carries (characters). */
export const ROOM_PASTE_TEXT_MAX = 20_000;

export type Actor =
  | { kind: "user" }
  | { kind: "app"; appId: string }
  | { kind: "agent"; runId: string; appId: string }
  | { kind: "external"; agentId: string; name: string }
  | { kind: "system" };

export interface InstalledApp {
  id: string; version: string; manifest: Manifest; scope: Scope; enabled: boolean; required: boolean;
  source: string; sha256: string; installedAt: number; dir: string;
  /** One entry per install scope in this context (`GET /apps` since host 0.1: absent from older hosts). `active` = the one that runs here. */
  installs?: { scope: Scope; version: string; enabled: boolean; required: boolean; source?: string; active?: boolean }[];
  /** The kind derived from the manifest (`GET /apps`; absent from hosts before kinds existed, read it as `app`). */
  kind?: AppKind;
}

export interface InvokeRequest {
  action: string; input?: unknown; context?: Context; task?: string; waitMs?: number;
  /** The input carries text from these sites that would reach `to` (TRUST-HOST.md Part 2): the call always asks, once only. */
  stain?: TrustStain;
  /**
   * Retry identity, 1 to 200 printable characters. The same caller repeating the same key never runs a side-effecting action
   * twice: the repeat is `denied` with `error.code: "conflict"` and `error.detail.reason` (`already_ran`, `in_progress`,
   * `outcome_unknown` or `idempotency_key_reused`). A host older than this field ignores it and runs the call.
   */
  idempotencyKey?: string;
  /** Run it only if the action changes nothing: any other is `denied` with `error.detail.reason: "only_reads"`. An older host ignores this. */
  onlyReads?: boolean;
  /** The person is in the chat this call comes from. Counted only for Mini's own Agent calling from its open view (CONTRACT § 4.2). */
  attended?: boolean;
}
/** `from`: 1 to 8 lower-case hosts the stained text came from; `to`: the site it would reach. Also on a request as `detail.stain`. */
/**
 * A stained call (Labs: Stain): its input carries text from the sites `from` that would reach `to`. `washed` (Mini's Agent
 * only) counts the marked values the person washed earlier in the run; the host's card says so, and offers no more.
 */
/**
 * A stained call (TRUST-HOST.md Part 2): text from the sites `from` that would reach `to`. `washed` and `vouched` are words on
 * the host's card from Mini's Agent (a vouch or a wash also leaves a one-day "Vouched by you" or "Washed by you" ledger
 * record once the person allows the send once); neither changes what the card offers.
 */
export interface TrustStain {
  from: string[]; to?: string; washed?: { count: number; of: number }; vouched?: { count: number; of: number };
  /** On a request's `detail.stain` only: "host" when the host found the stain by itself (Labs Stain's origin index). Never sent by a caller. */
  foundBy?: "host";
  /**
   * On a host-found stain only (`foundBy: "host"`): the values in the call's input the host matched to a page the run read, at
   * most 8 in input order, so a surface with no list of its own (a guest's card) can say which came from a page. Absent on
   * requests made before the host listed them. Never sent by a caller.
   */
  values?: TrustStainValue[];
  /** How many more matched values there were than `values` lists (absent when it lists them all). */
  more?: number;
}
/**
 * One value a host-found stain names: its kind, the token as the host keeps it (an amount as `EUR 22.00`, an IBAN and a phone
 * number as stored, a payment card number by its last four digits only, `•••• 4242`, a bank routing number masked,
 * `•••••• 021` or `••-34-56`; at most 120 characters), the input path it is at (`to`, `body`, `recipients[1]`), and the site or
 * sites whose page gave it.
 */
export interface TrustStainValue {
  kind: "address" | "link" | "amount" | "iban" | "phone" | "card" | "routing"; value: string; at: string; from: string[];
}
export type InvokeResponse =
  | { status: "ok"; output: unknown; invocation: string }
  | { status: "pending"; request: string; expiresAt: number; invocation: string }
  | { status: "denied"; error: MiniError; invocation: string };

export interface ActionInfo extends ActionDef {
  appId: string;
  appName: string;
  /** What the person lets agents do with this app, when they limited it (Settings › Agent): only read it, or nothing. The host enforces it. */
  agentUse?: "read" | "off";
}

export type RuleDecision = "allow" | "ask" | "deny";
export interface Grant { id: string; appId: string; capability: string; constraints: unknown; scope: Scope; decision: RuleDecision; grantedBy: string; createdAt: number; expiresAt?: number }
export interface Rule {
  id: string; actorKind: "user" | "agent" | "external" | "any"; actionPattern: string; where: string; decision: RuleDecision; scope?: Scope; source: string; createdAt: number;
  /** When the rule ends (ms epoch). Absent: no end (a legacy local rule or an org rule). TRUST-HOST.md "Types". */
  expiresAt?: number;
  /** The request and decide surface it was made from (`via: "settings"` for the rules API). */
  createdFrom?: { requestId?: string; via?: string };
  /** The kind the host worked out when the rule was made from a request. */
  kind?: ActionKind;
  /** The risk the line was made at (a line made in the ledger: the person's reading, never below the kind's floor). */
  risk?: Risk;
  /** What a line made in the ledger is limited to (a pay line's `amountMax`). TRUST-HOST.md Part 2. */
  constraints?: RuleConstraints;
}
/** What a rule made in the ledger is limited to, beyond its action and place (kept in `rules.meta_json`). */
export interface RuleConstraints {
  amountMax?: { value: number; currency: string };
  /** A guest's pane scope is for this one external agent only (TRUST-HOST.md Part 5). */
  agent?: string;
}

/** The kind of action a request is, as the approval card and the ledger name it (TRUST-SPEC.md 5.2, TRUST-HOST.md). */
export type ActionKind =
  | "send" | "pay" | "delete" | "edit" | "run" | "site" | "share" | "install" | "guest"
  | "credential" | "connect" | "update" | "other";

/** The harness an agent runs in, on a harness line and a harness card (TRUST-HOST.md Part 3). */
export type HarnessKind = "claude" | "codex" | "acp";

/** One line of `GET /api/v1/trust` (TRUST-HOST.md "The read model"): a lasting or task yes, or a block, with its end. */
export interface TrustLine {
  /**
   * `"rule:<id>"`, `"req:<id>"`, `"grant:<id>"`, `"harness:<agentId>:<n>"` or `"agent:<agentId>"` (a guest's connection,
   * TRUST-HOST.md Part 5): the id revoke and restore take.
   */
  id: string;
  ref: { store: "rule" | "request" | "grant" | "harness" | "agent" | "vouch"; id: string };
  /** `harness`: an agent's "Allow for this conversation", kept until its process ends (TRUST-HOST.md Part 3). */
  source: "you" | "task" | "guest" | "org" | "app" | "harness" | "vouch";
  decision: RuleDecision;
  /** `harness` names the agent ("Claude Code") and which harness runs it. */
  who: { kind: "agent" | "external" | "any" | "user" | "app" | "harness"; name: string; id?: string; harness?: HarnessKind };
  kind: ActionKind;
  /** `"mail.send.v1"`, `"notes.*"`, `"cap:vault.fill"`. */
  action: string;
  /** `"*"` or the place. */
  where: string;
  /** The place, or `"Anywhere"`. */
  whereLabel: string;
  /** `session`: a harness line, "This conversation". `once`: a vouch record, "This send only". */
  scope: { kind: "everywhere" | "workspace" | "project" | "task" | "session" | "once"; id?: string; label: string };
  risk: Risk;
  givenAt: number;
  givenVia?: string;
  /** `null`: no end date (legacy local rules, org lines, and harness lines, which end with the conversation). */
  expiresAt: number | null;
  /** `disconnect`: a guest's connection, which lasts until the person disconnects it (TRUST-HOST.md Part 5). */
  endsWith?: "task" | "time" | "session" | "disconnect" | "revoke";
  /** `mcp`: a guest's line (its connection, a pane scope, a yes for an MCP session). */
  via?: "mcp";
  /** The MCP session a guest's line was given in, and when Mini first saw it (TRUST-HOST.md Part 5). */
  session?: TrustLineSession;
  /** A local allow rule made before yeses had an end. */
  legacy?: boolean;
  /** `end-session`: striking it ends the agent (after this turn or now), and it can't be restored. */
  revocable: "now" | "admin-only" | "end-session";
  locked?: { orgId: string };
  /**
   * `expiring`: ends within 3 days. `ended`: reached its end within the last 30 days, listed only with `?include=ended`
   * (TRUST-HOST.md Part 6); its `expiresAt` is the end it reached and `endedAt` when it ended.
   */
  status: "active" | "expiring" | "revoked" | "ended";
  revokedAt?: number;
  /** On an `ended` line: when it ended. */
  endedAt?: number;
  createdFrom?: { requestId?: string; via?: string };
  uses?: number;
  lastUsedAt?: number;
  /** What a line made in the ledger is limited to (a pay line's `amountMax`). */
  constraints?: RuleConstraints;
  /** The earned leash of a local rule line (TRUST-HOST.md Part 4); absent on deny lines and on other sources. */
  leash?: LeashMeta;
  /**
   * Agent IDs (Labs `labs.agentids`): on a line over MCP servers configured with `wag` (one, or several for `mcp.*`), the IDs Mini issued recently for the
   * line's agent and that server. Read-only; never a grant.
   */
  agentIds?: TrustLineAgentIds;
  /**
   * A vouch record (`source: "vouch"`, Labs Stain): "Vouched by you from <from>" (or "Washed by you", or both) for one send to
   * `to`, kept for a day. `count`/`of` are the vouch, left out when the person only washed; `washed` the wash, left out when
   * there was none. A record, never a yes: it covers no call, and striking it forgets it (it cannot be restored).
   */
  vouch?: { from: string[]; to?: string; count?: number; of?: number; washed?: { count: number; of: number } };
}

/** One Agent ID Mini issued: `agent/<name>`, its scope and workspace, and when (never the grant or its id). */
export interface TrustLineAgentId { agent: string; nickname?: string; scope?: string; workspace?: string; /** The server, on a line over several. */ server?: string; at: number }

/**
 * The Agent IDs of a ledger line: how many in the last 24 hours (of the 50 most recent), the last one, and the newest few.
 * `server` is the server, or the servers in words ("tickets and docs") on a line over several (`mcp.*`), listed in `servers`.
 */
export interface TrustLineAgentIds { server: string; servers?: string[]; count24h: number; lastIssuedAt?: number; recent?: TrustLineAgentId[] }

/** The MCP session of a guest's line: its id, when Mini first saw it (absent once the host restarted) and when the yes ends. */
export interface TrustLineSession { id: string; startedAt?: number; endsAt?: number }

/** The counters of a line's leash history (`LeashCounters` in `ui/shell/src/state/leash.ts`). */
export interface LeashMetaCounters {
  uses: number;
  rewinds: number;
  forgiven: number;
  cleanStreak: number;
  streakSince: number | null;
  forgivenInStreak: number;
  coolUntilClean: number;
  lastUseFlagged: boolean;
}

/** A proposal to widen a line by one level (`LeashProposal` in the shell): accepted only in the main window or Settings. */
export interface LeashMetaProposal {
  from: 1 | 2;
  to: 2 | 3;
  title: string;
  because: string;
  what: { text: string; sub?: string };
  where: { text: string; sub?: string };
  cost: { text: string; sub?: string };
  undo: { text: string; sub?: string };
  acceptLabel: string;
  offeredAt: number;
  /** When the widening would end if accepted now: never more than 30 days on. */
  endsAt: number;
  counters: LeashMetaCounters;
}

/**
 * A line's leash on `GET /api/v1/trust` (TRUST-HOST.md Part 4). Level 3 is an allow line, level 2 an ask line widened to ask
 * once per task (it always has an end), level 1 an ask line that asks every time. `proposal` only while `labs.leash` is on.
 */
export interface LeashMeta {
  level: 1 | 2 | 3;
  /** When the line reached this level. */
  since: number;
  /** The line's `expiresAt` at levels 2 and 3; `null` at level 1. */
  endsAt: number | null;
  /** Uses since `since`. */
  uses: number;
  rewinds: number;
  forgiven: number;
  cleanStreak: number;
  /** Clean uses still needed after a "Not now" or a rewind before Mini proposes again; absent when 0. */
  coolUntilClean?: number;
  /** The last use was in a run the guard flagged; absent when false. */
  lastUseFlagged?: boolean;
  /** The most this line could ever earn. */
  max: 1 | 2 | 3;
  /** The newest sentence saying why the line is as it is. */
  because?: string;
  proposal?: LeashMetaProposal;
  /** The newest rewinds of a step the line approved (at most 5, oldest first): red ticks, rings once forgiven. Absent when none. */
  ticks?: LeashTick[];
}

/** One rewind of a step a line approved (TRUST-HOST.md Part 6). `at` is what the forgive endpoint takes. */
export interface LeashTick { at: number; forgiven: boolean; run?: string }

/** The body of `POST /api/v1/trust/{lineId}/leash/forgive`: the rewind (a tick's `at`, the newest unforgiven when absent). */
export interface LeashForgiveBody { at?: number; via?: "main" | "settings" | "ledger" | "requests" }

/** The body of `POST /api/v1/trust/{lineId}/leash/accept` and `/leash/decline`. Returns `{ line: TrustLine }`. */
export interface LeashAnswerBody {
  /** Accept only: the level the person saw proposed; refused with `proposal_changed` when it no longer matches. */
  to?: 2 | 3;
  /** Where the person answered; anything but these is refused with `surface_not_allowed`. */
  via?: "main" | "settings" | "ledger" | "requests";
}

/** The body of `POST /api/v1/trust/leash/rewound` and of the capability op `actions.invoke/rewound`. */
export interface LeashRewoundBody {
  task: string;
  /** Only steps of these actions; all of the run's steps when absent. */
  actions?: string[];
}

/** What a rewind came to: lines it shortened, and lines whose streak it only ended. */
export interface LeashRewound { shortened: string[]; touched: string[] }

/** The body of `POST /api/v1/trust/{harness line}/revoke`: when to end the agent (default `after_turn`). TRUST-HOST.md Part 3. */
export interface TrustRevokeBody { when: "after_turn" | "now" }

/**
 * A line the person makes in the ledger (`POST /api/v1/trust/lines/preview`, TRUST-HOST.md Part 2 "Making a line"). The action
 * is exact (no `*`) for send, pay, delete, share and install; the place is required (not `*`) for those kinds and at high risk;
 * `expiresInMs` is required except for a low-risk `never`; `amountMax` is required for pay and only for pay.
 */
export interface TrustLineDraft {
  who: "agent" | "external";
  action: string;
  where: string;
  kind: ActionKind;
  /** The person's own reading; the host takes the higher of it and the kind's floor. */
  risk: Risk;
  expiresInMs?: number;
  never?: boolean;
  amountMax?: { value: number; currency: string };
}
/** `POST /api/v1/trust/lines`: the draft and the sentence the person typed back, which must equal the host's. */
export interface TrustLineCreate extends TrustLineDraft { confirm: string }
/**
 * `POST /api/v1/trust/lines/preview`: the sentence to type back, when the line would end (`null`: never), and the risk and kind
 * the host will make it at (the risk never below the kind's floor). Hosts before Part 2 left out `risk` and `kind`.
 */
export interface TrustLinePreview { sentence: string; expiresAt: number | null; risk?: Risk; kind?: ActionKind }

/**
 * `POST /api/v1/trust/{lineId}/renew` (TRUST-HOST.md Part 6): the same line, its id, limits and use count kept, with a new end
 * clamped by its risk. `confirm` is the preview's sentence typed back, needed when `needsConfirm` (send, pay, delete, share,
 * install, high risk or a capped pay line). Returns `{ line }`.
 */
export interface TrustRenewBody { expiresInMs?: number; confirm?: string }
/** `POST /api/v1/trust/{lineId}/renew/preview`: the new end, and the sentence to type back when it is needed. */
export interface TrustRenewPreview { sentence: string; needsConfirm: boolean; expiresAt: number; risk: Risk; kind: ActionKind }
/** `POST /api/v1/trust/keep`: give yeses with no end an end in place (1 to 30 days, 30 by default). */
export interface TrustKeepBody { ids: string[]; days?: number }
export interface TrustKeepResult { kept: TrustLine[]; skipped: { id: string; reason: "not_found" | "org_line" | "not_a_yes" | "has_end" }[] }
/** `GET /api/v1/trust/export` (spec 6.10): every line, request ids left out. */
export interface TrustExport { format: "mini-trust.v1"; exportedAt: number; device: { name: string; os: string }; lines: TrustLine[] }
/**
 * `GET /api/v1/trust/stain-stats` (Labs "Stain", shell only): Stain's own health check over the last `days` days, kept only on
 * this device. Counts and durations only. `stained` counts the stained cards the person was asked; `allowed` and `denied` their
 * own Allow once and Don't allow on them; `vouched` the allowed ones that carried a vouch. `vouchShare` is `vouched / (allowed +
 * denied)` (null when nothing was decided) and `medianVouchMs` the median time from a card being made to the first vouch on it
 * (null with no vouch). `theatre` is the spec's kill criterion: at least 10 decided and more than 3 in 10 vouched, or at least 5
 * vouches and a median under 2 seconds.
 */
export interface StainStats { days: number; stained: number; allowed: number; denied: number; vouched: number; vouchShare: number | null; medianVouchMs: number | null; theatre: boolean }
/**
 * One entry of `GET /api/v1/trust/stain-origins` (Labs "Stain", shell only): something the host's origin index keeps from a web
 * page an agent run or a guest read, one entry per token and site whatever runs read it. `id` is opaque (made with a key the
 * host keeps in memory only) and is what `POST /api/v1/trust/stain-origins/forget {id}` takes. `display` is the token as a
 * stain lists it (an email address, a link, `EUR 22.00`, an IBAN, a phone number); a card number is `••••` and a routing
 * number `••••••`, since the host keeps only their hash. `display` is null for a site's overflow: its content held more of
 * `kind` than the index keeps (an overflow of addresses is `address` and covers links too), so any value of that kind the run
 * sends is stained from it. `seenAt` is when a run last saw it there; `overflowed` says the site held more of its kind than is
 * kept.
 */
export interface StainKept { id: string; kind: TrustStainValue["kind"]; display: string | null; site: string; seenAt: number; overflowed: boolean }
/** `GET /api/v1/trust/stain-origins`: at most 2000 entries, sorted by site and then the latest seen first; `more` counts the rest. */
export interface StainKeptList { entries: StainKept[]; more: number }

export type RequestKind = "action" | "capability" | "credential" | "agent_connect" | "install" | "update" | "question";
export type RequestStatus = "pending" | "allowed" | "denied" | "expired";
/** `allow_task_where`: a task yes bound to the request's place (`detail.bind`); `allow_task_site` binds only to a site. */
export type Decision = "allow_once" | "allow_task" | "allow_task_site" | "allow_task_where" | "allow_always" | "deny" | "answer";
/** Where a task yes can be bound, on a request that asks (`detail.bind`, TRUST-HOST.md). */
export interface RequestBind { kind: "site" | "path" | "recipient" | "command"; value: string }
/** Effective org policy (`GET /api/v1/policy`, CONTRACT § 4 "Org policy"). */
export interface OrgPolicyInfo {
  org: string | null; account: string | null; role: string | null; fetchedAt: number | null; stale: boolean;
  policy: Record<string, Record<string, unknown>>;
  enforcement: Record<string, "host" | "app" | "portal" | "warn" | "none">;
  /** Entries that are not understood and so do nothing, by key (today `agent.domains`). An older host leaves it out. */
  unread?: Record<string, string[]>;
  warnings: { key: string; message: string }[];
}
/** What a `question` request stores under `detail` (CONTRACT § 4 "Question details"). */
export interface QuestionDetail {
  prompt: string; choices?: { id: string; label: string }[]; allowText?: boolean;
  waitFor?: { kind: "sign-in" | "mfa" | "captcha" | "other"; appId?: string; tabId?: string } | null;
  answer?: { choiceId?: string; text?: string; done?: boolean };
}
/** The body of `POST /api/v1/requests/{id}/decide` for decision `answer`. */
export interface QuestionAnswer { choiceId?: string; text?: string; done?: boolean }
export type Risk = "low" | "medium" | "high";
export interface ApprovalRequest {
  id: string; kind: RequestKind; actor: Actor; appId?: string; action?: string; capability?: string;
  summary: string; detail: any; risk: Risk; status: RequestStatus; decision?: Decision; limits: any; task?: string;
  createdAt: number; expiresAt: number; decidedBy?: string; decidedAt?: number; routedTo: string;
  /** A `question` request's stored answer (also at `detail.answer`). */
  answer?: QuestionAnswer;
  /** How the call reached the host outside the shell: `cli`, `mcp` or `integration` (data protection, D7). */
  via?: "cli" | "mcp" | "integration";
}

/** Who made a browsing-history visit (D7). A private tab is never recorded, so there is no `private` value. */
export interface HistoryActor { kind: "person" | "agent"; run?: string; app?: string }
export interface HostHistoryEntry {
  id: string; url: string; title: string; visitedAt: number; actor: HistoryActor;
  /** The workspace the visit was made in, when the Browser said it (Labs: History by workspace). Answered to the shell and the Browser only, never to an agent. */
  workspace?: string;
}

export interface ActivityEvent {
  id: string; at: number; actor: Actor; appId?: string; kind: string; action?: string; summary: string;
  result: "ok" | "denied" | "pending" | "error"; detail: any; task?: string; context?: Context;
}

/** What one kind of actor did in one app in a stretch of time (`GET /activity/stats?windows=`), and in one hour of the day with `by=hour`. */
export interface ActivityTally {
  actor: Actor["kind"]; appId?: string; /** 0 to 23, on the clock `tz` gave. */ hour?: number;
  /** Every event, the ones below included. */
  count: number;
  /** Reads made in the person's own name that went through. */
  lookUps: number;
  /** Actions that went through and are declared to change something. */
  changes: number; denied: number; failed: number;
  /** Requests answered, and how many of them with a no. */
  decided: number; refused: number;
  /** When the first and the last were (unix ms); look-ups count only where there is nothing else. */
  first: number; last: number;
}
export interface ActivityWindow { since: number; until: number; rows: ActivityTally[] }
export interface ActivityStats {
  days: { date: string; count: number }[]; totals: Record<string, number>;
  /** With `tz`: the days are the person's own, not UTC days. */
  local?: boolean;
  /** With `windows`: each stretch asked for, in that order, and when the oldest event in the log was. */
  windows?: ActivityWindow[]; oldest?: number | null;
}

export interface MiniEvent { type: string; at: number; appId?: string; [k: string]: unknown }

/** Runtime support for a host capability, independent of an app's permission grant. */
export interface CapabilityAvailability { available: boolean; reason?: string }

/** Live backend support on the serving desktop. Operations still require their normal grants. */
export interface DesktopCapabilities {
  display: "x11" | "wayland" | "appKit" | "win32" | "unknown";
  /** Null until the global shortcut service answers. */
  globalShortcuts: boolean | null;
  notifications: "unknown" | "authorized" | "denied" | "unavailable";
  tray: boolean;
  screenCapture: boolean;
  browser: {
    engine: "webKitGtk" | "wkWebView" | "webView2";
    fullPageCapture: boolean;
    jpegCapture: boolean;
    siteBlocking: boolean;
    projectStores: boolean;
    clearProjectStore: boolean;
  };
}

export interface HostStatus {
  version: string; role: string; profile: string; uptimeMs: number;
  capabilityAvailability: Record<string, CapabilityAvailability>;
  [k: string]: unknown;
}

/** Payloads of host events an app can subscribe to with `mini.on(type, cb)` (CONTRACT § 7; the shell and CLI see more). */
export interface HostEventMap {
  "apps.changed": { appId: string; change: "installed" | "uninstalled" | "enabled" | "disabled" | "stopped" };
  "sessions.changed": { appId?: string };
  "sidebar.changed": { appId: string; workspace?: string };
  "schedule.fired": { id: string; status: string; at: number };
  "schedule.paused": { id: string; reason: string; failures: number };
  "service.exited": { appId: string; id: string; code: number | null; signal: string | null; expected: boolean };
  "pty.exit": { id: string; exitCode: number | null };
  /**
   * With shell integration, a command the shell in terminal `id` finished: its line (null when the shell's own history left
   * it out, such as a line typed with a leading space), exit code and the folder it started in. Terminal text: keep it only
   * where the person asked for it.
   */
  "pty.command": { id: string; command: string | null; exitCode: number | null; cwd: string };
  /** A terminal's coding agent started, changed status or ended (`agent: null`). Same shape as `info().agent`. */
  "pty.agent": {
    id: string;
    agent: {
      id: string; label: string;
      status: "working" | "waiting" | "done" | "failed" | "cancelled";
      reason: "permission" | "question" | "input" | null;
      title: string | null; tool: string | null; detail: string | null; error: string | null;
      rich: boolean; since: number; startedAt: number;
    } | null;
  };
  "mcp.changed": { server: string };
  "models.changed": { provider: string; deleted?: boolean };
  "rules.changed": { rule: string };
  /** A trust line appeared, ended, was struck or restored (also sent alongside every `rules.changed`). */
  "trust.changed": { line?: string; ended?: string[] };
  "vault.status": { locked: boolean };
  "install.review": { review: Record<string, unknown> };
  /** A picture of one of the app's own off-screen pages (CONTRACT § 3.6); ack it with `frameAck`. */
  "webview.frame": WebviewFrameEvent;
  "engine.progress": EngineProgressEvent;
  "engine.changed": EngineChangedEvent;
}
/** A host event with its typed payload: `HostEvent<"service.exited">`. */
export type HostEvent<K extends keyof HostEventMap = keyof HostEventMap> = MiniEvent & { type: K } & HostEventMap[K];

// Contexts tree (GET /api/v1/contexts)
export interface ProjectNode { id: string; name: string; role: string; /** The workspace that owns it, when this one only takes part in it (added 2026-12-28). */ sharedFrom?: string; /** The workspaces that take part in it (added 2026-12-28). */ sharedWith?: string[] }
export interface WorkspaceNode { id: string; /** Raw Portal ID from the Host; never inferred from a display name or slug. */ portalId?: string; name: string; slug?: string; role: string; projects: ProjectNode[]; /** The folder it has on this computer (D104). Only this host knows it. */ folder?: string }
export interface OrgNode {
  id: string; name: string; slug?: string; role: string; workspaces: WorkspaceNode[];
  /** The organisation's own look, when it chose one: `#rrggbb`, and an SVG to show as a picture only (never put into a page as markup). */
  color?: string; logoSvg?: string;
}
/**
 * The organisation a team workspace belongs to, as an app may show it (CONTRACT § 5 `team`): on a report, a slide, a page it
 * shares. It marks what is the team's; the person's accent stays the colour of buttons and selections (DECISIONS D150).
 */
export interface TeamLook {
  name: string;
  /** `#rrggbb`. */
  color?: string;
  /** An SVG. Show it as a picture (`<img>` with a `data:` address), never as markup. */
  logoSvg?: string;
}
export interface AccountNode { id: string; portalUrl: string; user: { id: string; email: string; name: string }; orgs: OrgNode[]; status?: string }
export interface ContextsTree { local: { id: string; name: string; folder?: string }[]; accounts: AccountNode[]; active: Context }

export interface CatalogEntry {
  slots?: Slot[]; sha256?: string; size?: number;
  packageId: string; version: string; name: string; publisher: string; description: string; icon?: string; category: string;
  scopeKind: ScopeKind; scopeId?: string; availability: "available" | "required"; installed: boolean; updateAvailable: boolean;
  source: string; capabilities?: CapabilityRequest[];
  /** The kind derived from the entry's manifest (absent from hosts before kinds existed, read it as `app`). */
  kind?: AppKind;
  /** The widgets the package offers, with previews, so the Widget Gallery can show them before install (AK8). */
  widgets?: CatalogWidget[];
  /** It is shared with chosen people of its workspace or project, not with everyone there. */
  forPeople?: true;
}

export interface Layout {
  mode: "1" | "2" | "3";
  panes: { id: string; appId: string; viewId: string; slot: Slot; size?: number; params?: unknown }[];
  dock?: { appId: string; viewId: string; size?: number } | null;
  sidebarPanel?: { appId: string; viewId: string } | null;
}

/** A rectangle in window CSS pixels. */
export interface BridgeRect { x: number; y: number; w: number; h: number }

// Bridge messages (app iframe <-> shell)
/** The Lasso card's built-in text shortcuts the Browser's right-click menu offers too (flow BRW-21). */
export const LASSO_RUN_ACTIONS = ["summarize", "translate", "explain"] as const;
export type LassoRunAction = (typeof LASSO_RUN_ACTIONS)[number];

/** How many rectangles one `overlay.rects` report may carry; a longer list is refused whole (CONTRACT § 5). */
export const OVERLAY_RECTS_MAX = 16;
/** The largest coordinate, width or height (CSS px) an `overlay.rects` rectangle may carry. */
export const OVERLAY_COORD_MAX = 100_000;
/** The largest corner radius (CSS px) an `overlay.rects` rectangle may carry. */
export const OVERLAY_RADIUS_MAX = 1000;
/** One box of an open menu or pop-up, in the app viewport's CSS pixels; `r` is its corner radius. */
export interface OverlayRect { x: number; y: number; w: number; h: number; r?: number }
/** App → shell: where the app's own menu or pop-up is while it is open (`mini.ui.overlayRects`, CONTRACT § 5). `modal`: the app takes every press while it is open. An empty `rects` clears. */
export interface OverlayRectsMessage { mini: 1; type: "overlay.rects"; rects: OverlayRect[]; modal?: boolean }
/** Shell → app: whether a page can stay live under the app's own menus now. `init.liveOverlays` says it at the start; this says it again only when it turns false (a window that cannot lift a page) or true (`mini.ui.onLiveOverlays`, CONTRACT § 5). */
export interface OverlayLiveMessage { mini: 1; type: "overlay.live"; on: boolean }

/** The one thing a view says it has open (`beside.item`): a source of `@mini/sdk` (source.ts) as its kind, its ids and its title, never its words. */
export type BesideItem =
  | { kind: "task" | "app" | "session"; id: string; title?: string }
  | { kind: "event"; id: string; day: string; title?: string }
  | { kind: "file"; path: string; line?: number; title?: string }
  | { kind: "document"; path: string; page?: number; title?: string }
  | { kind: "board"; id?: string; go?: string; title?: string };

export type BridgeMessage =
  // The layout editor (docs/design/layout-editor/DESIGN.md): `./layoutEdit` has the shapes, both directions.
  | ({ mini: 1 } & LayoutEditToApp)
  | ({ mini: 1 } & LayoutEditFromApp)
  | ({ mini: 1 } & SiteLayoutToBrowser)
  | ({ mini: 1 } & SiteLayoutFromBrowser)
  // A frame reports the rectangles of its own open menus and pop-ups, and the shell says whether the page is live (CONTRACT.md § 5, "Pop-ups over native pages").
  | OverlayRectsMessage
  | OverlayLiveMessage
  // An app with a native page (the Browser) says where the page sits inside its frame (CSS px of the frame, `radius` its corner), so the
  // desktop window can move the page in step with the shell's own layout; `clear` when no native page is shown. Sent on the desktop only.
  | { mini: 1; type: "webview.bounds"; pageId: string; fillWidth?: boolean; bounds: { x: number; y: number; w: number; h: number }; radius?: number }
  | { mini: 1; type: "webview.bounds.clear"; pageId?: string }
  // What sits beside the Agent view: app → shell `beside.list` asks what is on screen next to it; shell → app
  // `beside.list.result` answers (ids, titles and a host, no text). A Notes view says its open note with `beside.note` (null when none),
  // any other app the one thing it has open with `beside.item` (a source of `@mini/sdk`: kind, ids and title). Optional.
  | { mini: 1; type: "beside.list"; id: string }
  | { mini: 1; type: "beside.list.result"; re: string; views: ({ kind: "page"; itemId: string; tabId: string; title: string; host: string } | { kind: "note"; itemId: string; noteId: string; title: string } | { kind: "item"; itemId: string; title: string; item: BesideItem })[] }
  | { mini: 1; type: "beside.note"; note: { id: string; title: string } | null }
  | { mini: 1; type: "beside.item"; item: BesideItem | null }
  // The Browser only (Labs `labs.pieces`, docs/design/live-pieces.md): its live pieces, how many the sidebar has and how tall, an address for a tab, or that a piece's window can close.
  | { mini: 1; type: "pieces"; side?: number; height?: number; open?: { url: string; profile?: string }; close?: true }
  // The records apps made in Builder share with the workspace (`mini.appRecords`, CONTRACT § 5): app → shell `appRecords.kinds` asks which
  // there are (`null`: could not be asked), `appRecords.read` for those of one kind, `appRecords.change` changes some fields of one; shell → app
  // the answers, and `appRecords.changed` when to ask again: for one kind, or without one for which apps share what. Only for the apps the shell lists.
  | { mini: 1; type: "appRecords.kinds"; id: string }
  | { mini: 1; type: "appRecords.kinds.result"; re: string; kinds: readonly AppRecordKind[] | null }
  | { mini: 1; type: "appRecords.read"; id: string; app: string; table: string }
  | { mini: 1; type: "appRecords.read.result"; re: string; read: AppRecordsRead }
  | { mini: 1; type: "appRecords.change"; id: string; app: string; table: string; record: string; fields: Record<string, AppFieldValue>; expect?: Record<string, AppFieldValue> }
  | { mini: 1; type: "appRecords.change.result"; re: string; answer: AppRecordChanged }
  | { mini: 1; type: "appRecords.changed"; app?: string; table?: string }
  // A list or a number from one of those apps on the page of the project in `context` (`mini.appPins`, CONTRACT § 5): app → shell
  // `appPins.read` and `appPins.change`, which adds one or takes one off; shell → app the answers. `appRecords.changed` says when to read again.
  | { mini: 1; type: "appPins.read"; id: string; context: Context }
  | { mini: 1; type: "appPins.read.result"; re: string; read: AppPinsRead }
  | { mini: 1; type: "appPins.change"; id: string; context: Context; add?: PinWhat; remove?: { app: string; id: string } }
  | { mini: 1; type: "appPins.change.result"; re: string; answer: AppPinChanged }
  // An app's own shared room in the person's other workspaces and projects (`mini.places`, CONTRACT § 5): app → shell `places.count` asks
  // how many there are, `places.read` reads `room` in them, on the person's press; shell → app the answers. Only for the apps the shell lists.
  | { mini: 1; type: "places.count"; id: string }
  | { mini: 1; type: "places.count.result"; re: string; count: number }
  | { mini: 1; type: "places.read"; id: string; room: string }
  | { mini: 1; type: "places.read.result"; re: string; answer: PlacesAnswer }
  // `places.look` reads one room of the app in one of those places, on the person's press.
  | { mini: 1; type: "places.look"; id: string; context: Context; room: string }
  | { mini: 1; type: "places.look.result"; re: string; answer: LookAnswer }
  // `places.take` has the person choose one of those places in the shell's own dialog and opens the app's `view` there.
  | ({ mini: 1; type: "places.take"; id: string } & TakeAsk)
  | { mini: 1; type: "places.take.result"; re: string; answer: TakeAnswer }
  // `work.move` (`mini.places.canMove`, `move` and `follow`): one thing of the app's to another workspace, in the shell's own window.
  | ({ mini: 1; type: "work.move"; id: string } & WorkAsk)
  | { mini: 1; type: "work.move.result"; re: string; ok: boolean }
  // `doc`: this document's token (the same in every repeat); `handoff: 1`: the app has a completion consumer, so pop-out
  // handoffs are completed explicitly (sent only then; a consumer that subscribes later is announced with `handoff.mode`).
  | { mini: 1; type: "hello"; id?: string; doc?: string; handoff?: 1 }
  // The shell heard `hello` and `init` is on its way: the app waits longer than for a shell that is not there.
  | { mini: 1; type: "hello.wait" }
  // `view.resume`: the params were already applied by an earlier document of this view; `view.handoff`: the id of a
  // pop-out handoff in `params` that no document has completed yet (answer it with `handoff.done` once applied).
  | { mini: 1; type: "init"; hostUrl: string; token: string; app: { id: string; version: string }; view: { id: string; instance: string; slot: Slot; params?: unknown; resume?: boolean; handoff?: string }; context: Context; team?: TeamLook; theme: "light" | "dark"; appKeys?: AppKeyMove[]; settings: Record<string, unknown>; eventMux?: boolean; liveOverlays?: boolean; /** The window the frame is in, and which load of it: with a new load the one before is gone, also when it crashed. */ window?: { id: string; load: string }; /** This Mini tells people of due shared records of made apps itself. An older one says nothing here. */ remindsDue?: boolean; re?: string }
  // Shell-multiplexed host events (100+ apps sharing the shell's single `/api/v1/events` WebSocket).
  | { mini: 1; type: "events.sub"; types: string[] }
  | { mini: 1; type: "host.event"; event: MiniEvent }
  | { mini: 1; type: "events.status"; connected: boolean }
  | { mini: 1; type: "handoff.done"; handoff: string; ok: boolean }
  // Whether this document now has a handoff completion consumer (`mini.onViewParams`), when that changed after `hello`.
  | { mini: 1; type: "handoff.mode"; complete: boolean }
  | { mini: 1; type: "setTitle"; title: string; subtitle?: string }
  /** The sidebar row this view shows now, or null (CONTRACT § 5): two views of one app publish one list, so its `active` cannot say which. */
  | { mini: 1; type: "sidebar.shows"; id: string | null }
  | { mini: 1; type: "island"; state: string; text: string; progress?: number }
  // `context` opens the view in another workspace the person has (the shell switches to it first; CONTRACT § 5).
  // `undoName` (this app's own views and Mini's pages): the shell says "Opened “name” in a pane", with Undo while the panes
  // are as that open left them (a new pane only); 1 to 200 characters, no control characters.
  // `arrive: "glow"`: a pane this adds arrives with a line of light across it; anything else, or a view already open, opens as usual.
  | { mini: 1; type: "openView"; app?: string; view: string; slot?: Slot; params?: unknown; context?: Context; undoName?: string; ifOpen?: boolean; arrive?: "glow"; /** With a `context` that is not the window's: in a pane beside, and the window stays. */ beside?: boolean }
  /** The app asks the shell to close its own view (`mini.ui.close()`); the shell decides. */
  | { mini: 1; type: "closeView" }
  // `secondAction`: a second button after `action` (only with one); a press of either sends `command toast.action {action}`.
  | { mini: 1; type: "toast"; text: string; action?: string; secondAction?: string }
  | { mini: 1; type: "focus" }
  // One of the shell's reserved global shortcuts (./shellKeys), pressed while this frame had keyboard focus and not taken by the app.
  // With "Mod+," an app that named its parts adds `point` (./pointParts `ShellKeyPoint`): whether the pointer points here, and the named part under it.
  | { mini: 1; type: "shell.key"; combo: ShellKey; point?: { here: boolean; part: { id: string; label: string; section: "settings" | "widgets" | "surfaces" | "updates" | "granted" | "data"; row?: string; rect: { x: number; y: number; w: number; h: number } } | null } }
  // A Hyper chord (./shellKeys `hyperCodeOf`) pressed while this frame had keyboard focus: the physical key's code only.
  | { mini: 1; type: "shell.hyper"; code: string }
  // Shell → app: which held chords the shell keeps for itself right now. `glide` is Control+Tab (the lab `labs.glide`); sent
  // only once that is on, and again when it goes off. While it is on the frame forwards the chord as `shell.glide`.
  // `dismiss` is true only while the shell shows a note that goes on Escape or a press anywhere (./shellKeys `DismissBy`);
  // while it is, the frame says `shell.dismiss`. Left out, it stays as it was (off, in a frame never told).
  | { mini: 1; type: "shell.chords"; glide: boolean; dismiss?: boolean }
  // Escape pressed in this frame, or its page pressed, while the shell asked (`shell.chords {dismiss: true}`): the kind only.
  | { mini: 1; type: "shell.dismiss"; by: DismissBy }
  // Copy as call (labs.copycall), the Dashboard → shell: the show-calls chord or Escape pressed with the keyboard in its frame, so
  // the window's one show-calls toggle follows (`show` is the state asked for). Read from the Dashboard only, with the lab on.
  | { mini: 1; type: "calls.show"; show: boolean }
  // Copy as call (labs.copycall), the Agent → shell: "Open in the bar" pressed on a `mini call` line it shows. The shell puts the
  // line in ⌘K's bar as if pasted, only while that frame has the keyboard; its confirm step's own press is what runs it.
  | { mini: 1; type: "calls.open"; line: string }
  // Copy as call (labs.copycall), the Dashboard → shell: where a pinned tile the shell marked for a pasted line is now, in the
  // frame's viewport, or that it went (null), so the shell's note and Mini's hand follow it. Read only from the frame that named it.
  | { mini: 1; type: "calls.tile"; tile: string; rect: { x: number; y: number; w: number; h: number } | null }
  // Shell → app: which lab keys (./shellKeys `LAB_KEYS`) the shell keeps in this frame right now: those whose lab is on, less any
  // this app uses for itself. Sent with `init` when there are any, and again whenever the list changes (an empty list: none).
  | { mini: 1; type: "shell.keys"; keys: LabKey[] }
  // One of those lab keys (./shellKeys `labKeyOf`) pressed while this frame had keyboard focus and not taken by the app: its name only.
  | { mini: 1; type: "shell.labkey"; combo: LabKey }
  // Shell → app: which run keys (./shellKeys `RUN_KEYS`: a workspace jump, Make a stack, full screen) the shell keeps in this frame right
  // now, less any this app uses itself. Sent after `init` and whenever the list changes (an empty list: none). `keys` are the default
  // names still on their default chord; `chords` are the ones the person moved (Settings › Shortcuts), each as what its press looks like.
  | { mini: 1; type: "shell.runkeys"; keys: RunKey[]; chords?: RunChord[] }
  // Shell → app: the keys of this app the person moved in Settings (./appKeyMoves), all of them each time (an empty list: none).
  // Sent whenever they change; `init` carries them as `appKeys` when there are any.
  | { mini: 1; type: "shell.appkeys"; moves: AppKeyMove[] }
  // One of those run keys (./shellKeys `runKeyOf`, or the `key` of a chord above) pressed while this frame had keyboard focus and not
  // taken by the app: its name only. The shell runs it only if it is on the list it sent this frame and the frame has the keyboard.
  | { mini: 1; type: "shell.run"; key: string }
  // Shell → the Browser: a step of its Ctrl+Tab list pressed where the Browser's own window does not hear it (the shell, a native page).
  | { mini: 1; type: "shell.recents"; act: RecentAct }
  // The Glide chord (./shellKeys `isGlideChord`) while this frame had keyboard focus: a Tab, a Shift+Tab, or Control let go.
  | { mini: 1; type: "shell.glide"; act: GlideAct }
  // Shell → app: Chrome on demand (the lab `labs.chromeond`) wants to hear when the person types or reads in this frame;
  // sent once that is on, and again (`watch: false`) when it goes off. While it is on the frame says `shell.busy`.
  | { mini: 1; type: "shell.chrome"; watch: boolean }
  // Typing or reading in this frame, at most once a second per kind, or a way back to the band (F6, a tap of Alt) pressed
  // here (./shellKeys `ChromeAct`): the kind only, never a key or anything on the page.
  | { mini: 1; type: "shell.busy"; act: ChromeAct }
  // Shell → app: the shell at phone widths (the lab `labs.phoneshell`) or Rooms on a tablet (`labs.tabletrooms`) is on at its
  // widths and wants to hear of a pane or room swipe that starts over this frame; sent once that holds (and to each frame at
  // `init` while it does), and again (`watch: false`) when it stops. While it holds the frame says `shell.swipe`.
  | { mini: 1; type: "shell.swipes"; watch: boolean }
  // A two-finger swipe, or one along the bottom edge (./swipes `classifySwipe`), over this frame that the app did not take for
  // itself: the direction only, never a position or anything on the page.
  | { mini: 1; type: "shell.swipe"; dir: SwipeDir }
  // Shell → app: Circle it (the lab `labs.circleit`, ./ink) wants this frame's pen strokes; sent once that is on, and again
  // (`on: false`) when it goes off. While it is on the frame forwards each pen stroke as `ink.stroke`.
  | { mini: 1; type: "ink.watch"; on: boolean }
  // A pen stroke in this frame while Circle it is on (./ink `parseInkStroke`): points in the frame's viewport, nothing else.
  | { mini: 1; type: "ink.stroke"; phase: "start" | "move" | "end" | "cancel"; pts: [number, number][] }
  // Shell → app: Pointer tail (the lab `labs.pointertail`, ./tail) wants to know where the pointer and the caret are in this
  // frame; sent once that is on, and again (`on: false`) when it goes off. While it is on the frame says `tail.at`.
  // `quiet`: nothing runs, so there is no tail to place, and only Shift+Escape is passed on.
  | { mini: 1; type: "tail.watch"; on: boolean; quiet?: true }
  // Where the pointer is in this frame, the caret's box while the person types in a text field here, the pointer leaving the
  // frame, or Shift+Escape pressed here (./tail `parseTailAt`: exactly one of them). Positions in the frame's viewport only.
  | { mini: 1; type: "tail.at"; x?: number; y?: number; caret?: { x: number; y: number; w: number; h: number }; out?: true; unfurl?: true }
  | { mini: 1; type: "requestRect"; id?: string }
  | { mini: 1; type: "theme"; theme: "light" | "dark" }
  // shell → app frames (never native pages): the accent chosen in Mini for the current theme, `#rgb`/`#rrggbb`/`rgb(r, g, b)`
  // only, or null for the system accent; sent after `init` when not null and on every change. The SDK writes it as
  // `--sys-accent`, `--accent`, `--focus-ring` (and `onAccent` as `--on-accent`) on the root. Older shells never send it.
  | { mini: 1; type: "accent"; accent: string | null; onAccent?: string }
  // shell → app frames (never native pages): Increase contrast for this app, "more" or null (follow the system). Sent after
  // `init` when "more" and on every change; the SDK sets or removes `data-contrast="more"` on the root. Older shells never send it.
  | { mini: 1; type: "contrast"; contrast: "more" | null }
  // shell → app frames (never native pages): Text size as a multiplier (0.75-1.6, null for the design size), Compact density
  // and Reduce transparency (null for comfortable and for following the system; "full" keeps translucency even when the
  // system asks for less, and SDKs from before it ignore that value). Sent after `init` when any is not the
  // default and on every change; the SDK writes `--text-scale`, `data-density` and `data-transparency` on the root.
  | { mini: 1; type: "appearance"; textScale: number | null; density: "compact" | null; transparency: "reduced" | "full" | null }
  // shell → app frames (never native pages): the tokens of the theme pack chosen in Mini, for the current theme, or null for
  // Mini's own colours. Sent after `init` when a pack is on and on every change; each message replaces the last. The SDK keeps
  // only kit surface, text and radius names and a pack's own `x-` names, with plain colours and px lengths. Older shells never send it.
  // `look` is there only for a theme file of format 2 that says something (and never under Increase contrast): the shell's
  // compiled `--c-*` custom properties (`c`, names without the `--c-` prefix) and its marks (`m`). The SDK validates it and
  // keeps only known names with safe values.
  | { mini: 1; type: "pack"; tokens: Record<string, string> | null; layout?: { field?: "top" | "bottom" | "island" } | null; frame?: string | null; look?: { c: Record<string, string>; m: string[] } }
  | { mini: 1; type: "context"; context: Context }
  // The organisation of this team workspace changed its name, colour or logo, or the frame moved to another workspace: `null` in a
  // personal one. `init` carries `team` when there is one. `mini.team` and `mini.on("team")`.
  | { mini: 1; type: "team"; team: TeamLook | null }
  | { mini: 1; type: "visibility"; visible: boolean }
  // Shared items (CONTRACT § 5, "Shared items"): app → shell, which item this view shows (`null`: none) and "open its discussion" or
  // "hand it to a teammate"; shell → app, what the team has on it. `mini.shared`. `shared.open` (app → shell) opens an item in the app it belongs to. `shared.did` (app → shell) says the person changed the item on show, or the `item` it names, with a few words or none; `whole`: that item is the whole workspace's, also when the view works in a project. `shared.gone` (app → shell) says the person took back an item of theirs: it is no longer shared; `under`: so are all its items whose keys start with that. An older shell ignores what an app sends.
  | { mini: 1; type: "shared.show"; item: ShownItem | null }
  | { mini: 1; type: "shared.ask"; act: SharedAsk; to?: SharedTo; /** What the hand-over's note starts with: the person reads and changes it. */ note?: string }
  | { mini: 1; type: "shared.open"; app: string; key: string; context?: Context }
  // app → shell: open Mini's own window for who can do what with the records this app shares under its sharing key; shell → app: it is open. An older shell ignores it.
  | { mini: 1; type: "shared.roles"; key: string }
  | { mini: 1; type: "shared.rolesOpen"; key: string }
  /** The person handed this item to a teammate (`to`: their id), or took it back (null). */
  | { mini: 1; type: "shared.handed"; key: string; to: string | null }
  | { mini: 1; type: "shared.did"; words?: string; item?: SharedItem; whole?: true }
  // app → shell: the person is typing in it, or stopped: an app that was updated waits for that.
  | { mini: 1; type: "typing"; on: boolean }
  | { mini: 1; type: "shared.gone"; key: string }
  | { mini: 1; type: "shared.gone"; under: string }
  // app → shell, the item this view shows that can be linked to items of other apps (docs/design/item-links.md), or `null`. An older shell ignores it.
  | { mini: 1; type: "shared.linkable"; item: SharedItem | null }
  // `mini.shared.showLinked` (app → shell): open "Linked items" for the item `shared.linkable` named. The app hears nothing back.
  | { mini: 1; type: "shared.linked"; add?: true }
  | ({ mini: 1; type: "shared.info"; key: string } & SharedInfo)
  // `mini.shared.pick` (app → shell, right after a press in that frame): the person chooses one of the team's items in Mini's own list. The
  // answer has the one they chose, or `null`: closed, not asked by a press, or another list is open. An older shell does not answer.
  | { mini: 1; type: "shared.pick"; id: string; title?: string }
  | { mini: 1; type: "shared.picked"; re: string; item: PickedItem | null }
  // `mini.shared.set` (one of Mini's own apps → shell): change fields of a record that a made app shares with the workspace. The shell writes
  // it as the person, and refuses any other app. `expect`: only while the record still says this. `was`: what to set to take it back.
  | { mini: 1; type: "shared.set"; id: string; app: string; key: string; fields: RecordFields; expect?: RecordFields }
  | ({ mini: 1; type: "shared.set.result"; re: string } & RecordSet)
  // `mini.shared.look` and `find` (one of Mini's own apps → shell): how records that made apps share are now, as a card shows them, or the ones
  // that a few words find. The shell reads them as the person; `looked: null` for any other app. `shared.changed` (shell → app): someone wrote in
  // a table this view asked about; without `app`, any of them may be another one now.
  | { mini: 1; type: "shared.look"; id: string; items: RecordRef[] }
  | { mini: 1; type: "shared.looked"; re: string; looked: Looked[] | null }
  | { mini: 1; type: "shared.find"; id: string; query: string; limit: number }
  | { mini: 1; type: "shared.found"; re: string; found: { records: RecordCard[]; missed: boolean } | null }
  | { mini: 1; type: "shared.changed"; app?: string; keys?: string[] }
  // Pages dropped on a view (CONTRACT § 5): app → shell, what this view shows takes pages, as a board, a note or a chat (`null`: nothing
  // does). The pages come back as `command pages.take` on the person's drop. `mini.pages`. An older shell ignores it.
  // `rows` (additive, sent only when it is so): it takes other rows of Mini's sidebar too, any app's or those of the apps named.
  | { mini: 1; type: "pages.into"; into: PagesInto | null; rows?: RowsInto }
  // Files dropped on a view (CONTRACT § 5; Labs, `labs.filedrag`): app → shell, what this view shows takes files, and which. From Files
  // alone: what the person drags now (`null`: they let go), and which open panes would take some files, with a menu of them at `at`.
  // The files come back as `command files.take` on the person's drop or press. `mini.files`. An older shell ignores all three.
  | { mini: 1; type: "files.into"; into: FilesInto | null; accept?: string[] }
  | { mini: 1; type: "files.carry"; files: CarriedFile[] | null }
  | { mini: 1; type: "files.offer"; id: string; files: CarriedFile[]; at?: { x: number; y: number } }
  | { mini: 1; type: "files.offer.result"; re: string; any: boolean }
  // A pad on the paired phone (CONTRACT § 5, "A pad on the phone"): app → shell, what the phone shows while this view presents (`null`:
  // nothing); shell → app, the button that was pressed. `mini.phone`. An older shell ignores the first.
  | { mini: 1; type: "phone.show"; pad: PhonePad | null }
  | { mini: 1; type: "phone.press"; press: string }
  // The team's own words (CONTRACT § 5, "The team's words"): app → shell, this view marks them, and one was pressed; shell → app, the
  // explained words of the workspace the view works in (none: an empty list). `mini.words`. An older shell ignores the first two.
  | { mini: 1; type: "words.want" }
  | { mini: 1; type: "words.open"; word: string }
  | { mini: 1; type: "words"; words: KnownWord[] }
  | { mini: 1; type: "rect"; x: number; y: number; w: number; h: number; re?: string }
  | { mini: 1; type: "settings"; settings: Record<string, unknown> }
  // shell → app. A frame that is hidden is `lifecycle: hidden`; `discarding` gives it about 300 ms to save.
  | { mini: 1; type: "lifecycle"; state: "active" | "hidden" | "discarding" }
  // The view moved to another slot (the iframe is not reloaded) / the app token was renewed (24 h lifetime): use it for later calls and WebSockets.
  | { mini: 1; type: "slot"; slot: Slot }
  | { mini: 1; type: "token"; token: string }
  // app → shell: the host refused this view's token (401 with `detail.reason: "token_refused"`), as after a night asleep. The shell asks the
  // host for a new one, sends it as `token`, and then answers whether it did. The SDK sends it. An older shell does not answer.
  | { mini: 1; type: "token.refused"; id: string }
  | { mini: 1; type: "token.refused.result"; re: string; ok: boolean }
  // The shell sidebar was shown or hidden (`visible: false` also in a narrow window where it is a sheet).
  | { mini: 1; type: "sidebar"; visible: boolean }
  // Settings › General › Motion; `@mini/kit` applies it to the frame.
  | { mini: 1; type: "motion"; motion: "system" | "full" | "reduced" }
  // Who is looking at widgets: locked, presenting (screen sharing), `privacy.widgetsWhenLocked` and the organisation's ceilings. Pass widget output through `redactWidgetOutput` with it (AK9).
  | { mini: 1; type: "audience"; audience: AudienceContext }
  // Customs (labs, core setting `labs.customs`): the Room the window is in, `null` once it leaves one or the lab goes off. Sent only
  // to the Agent, only while the lab is on; `init` carries `room` when there is one. `mini.room` and `mini.on("room")`.
  | { mini: 1; type: "room"; room: RoomContext | null }
  // Customs, the crossing: the Agent asks the shell to take the person's edited question to another Room. The shell never switches
  // by itself: it shows its own card ("Go to <room> and ask" / "Cancel"); only the person's press switches the window's Room and
  // hands the question to the Agent there as an unsent draft (`view.params {prefill, source: "customs"}`). Any other app is refused.
  | { mini: 1; type: "room.ask"; id: string; room: string; text: string }
  | { mini: 1; type: "room.ask.result"; re: string; ok: boolean; reason?: RoomAskRefusal }
  // Customs, a paste from another Room's pane: the Agent asks whether words pasted into its message box match text the person
  // selected in a pane while the window was in another Room. The answer names that Room only, never the words. Any other app
  // gets an empty answer.
  | { mini: 1; type: "room.paste"; id: string; text: string }
  | { mini: 1; type: "room.paste.result"; re: string; here?: true; room?: { id: string; name: string } }
  // Kin (labs, core setting `labs.kin`): a press on a "Found in" or "Cited in" line of the Browser's Highlights rail. The tab and a
  // token the shell gave that Browser frame for it with `command labs.kin.page {tabId, rows}`, never a row id; the shell opens
  // the row as pressing it in the sidebar does, only from that Browser frame, for its tab still in front, with the lab on.
  | { mini: 1; type: "kin.open"; tabId: string; ref: string }
  // Projects (labs, core setting `labs.projects`): the person pressed on an environment the Agent proposed in its answer. The shell reads
  // it only from an Agent frame with the lab on, and only opens that project's environment filled in with it: saving is the person's.
  | ({ mini: 1; type: "project.environment"; project: string } & ProjectEnv)
  // Projects (labs, core setting `labs.projects`): the Agent asks for the names of the person's projects, or of the things in the one named
  // `project`. Heard only from an Agent frame with the lab on, and answered with `command labs.projects.names {re, answer}`: names only
  // (`@mini/types/projectNames`), and a refusal while someone else may be looking.
  | { mini: 1; type: "project.names"; id: string; project?: string; workspace?: string }
  // Projects (labs, core setting `labs.projectdesk`): the person picked a project, or none, at the front of the Editor's or Terminal's tabs.
  // Heard only from those two with the lab on, and it only turns the sidebar to a project of the active workspace. The projects themselves
  // reach them as `command labs.projectDesk {workspace, here, projects}` (`@mini/kit` projectDesk.ts), each with that app's own ids only.
  | { mini: 1; type: "project.go"; project: string | null }
  // Projects (labs, `labs.projectdesk`): which project each running session of Terminal is of, session id to project id (at most 200), the
  // whole of it each time it changes. Heard only from a Terminal frame of the workspace in front, kept in memory, and used only for the
  // sidebar's rows. What the person does there comes back as `command labs.projectDesk.put {workspace, project, sessions, in}`.
  | { mini: 1; type: "project.sessions"; sessions: Record<string, string> }
  // Projects (labs, `labs.projectdesk`): Terminal asks the shell to set the project's variables in a session it just started and said is
  // of that project. The shell types the line that sets them, as its own "New terminal" does, and answers `command labs.projectDesk.vars
  // {session, set}`. Terminal is told that a project has variables (`vars: true` in `labs.projectDesk`), never which.
  | { mini: 1; type: "project.vars"; session: string; project: string }
  // Projects (labs): the Agent asks whether the chat `chat`, in one project, may ask the project named `project`, and with `allow`, sent only
  // after the person pressed Allow in that chat, remembers their yes for the two. Heard only from an Agent frame with the lab on, and
  // answered with `command labs.projects.ask {re, answer}` (`@mini/types/projectNames`).
  | { mini: 1; type: "project.ask"; id: string; chat: string; project: string; workspace?: string; allow?: true }
  // Projects (labs, core setting `labs.projects`): an app made one of its own things (`id`, as its sidebar row has it) for a project: the one
  // named, or without it the one the window is in. The shell puts it in once it is listed, only for the sender's own app, in the workspace in
  // front, and says nothing back.
  | { mini: 1; type: "project.keep"; id: string; project?: string }
  // Projects (labs, core setting `labs.projects`): the person pressed "Add to project…" in an app. The app names its own things by their
  // sidebar ids; the shell takes the app from the frame, opens its own picker, and tells the app nothing of it. Offered only while the
  // shell says `command labs.projects.pick {on: true}`, which it says to the apps on its list (`@mini/types/projectPick`).
  // With `here` they go in the project the window is in, without the picker and with the shell's Undo; heard only from Schedule.
  | { mini: 1; type: "project.pick"; items: PickItem[]; at?: { x: number; y: number }; here?: true }
  // "Choose from People" beside a box for names (`@mini/types/contactPick`). The shell opens its own list of the person's contacts, and
  // hands over the name of the one they press with `command contact.picked {id, name}`. Heard only from the apps the shell told
  // `command contact.pick.may {on: true}`, right after a press in that frame. A list closed without a press is not told.
  | { mini: 1; type: "contact.pick"; id: string; at?: { x: number; y: number } }
  // Projects (labs): what a drag from such an app's list stands for, so a project in the sidebar can take it. The drag itself carries a mark
  // only. No items: the drag is over.
  | { mini: 1; type: "project.carry"; items: PickItem[] }
  // Your events from other workspaces (labs, core setting `labs.otherSchedules`): Schedule names the days it shows (at most 42), and the shell
  // answers that view alone with `command labs.otherSchedules.places {places}`, titles and times of the person's own events elsewhere, or `{}`
  // while someone else may be looking. `open` opens one where it lives, only in a place that view was told about. Heard only from Schedule.
  | { mini: 1; type: "schedule.others"; from: string; to: string }
  | { mini: 1; type: "schedule.others.open"; place: string; id: string; day: string }
  // Copy to another workspace (labs, the Files setting `labsOtherWorkspace`): Files names what the person means and the shell asks which
  // workspace in its own panel. Heard only from the Files frame the person is using, offered while the shell says `command
  // labs.places.copy {on: true}`, and answered with `command labs.places.picked {id, to?, name?}`: one destination, after the press.
  | ({ mini: 1; type: "place.pick" } & PlaceAsk)
  // Copy to another workspace (labs): what Files made there, what an Undo took back, and a press on Show. Heard only for a destination the
  // shell handed that frame.
  | ({ mini: 1; type: "place.copied" } & PlaceCopied)
  | { mini: 1; type: "place.undone"; id: string; paths: string[] }
  | { mini: 1; type: "place.show"; id: string }
  // Stain (labs, the Agent's `labsStain`): a press on a mark in a Notes or Editor Preview. The value and site exactly as the shell
  // told that frame with `command labs.stain {on, values}`; the shell only opens its "What Stain kept" sheet focused on that value,
  // only from Notes or the Editor, with the lab on, for a value it told that frame. The press itself forgets nothing.
  | { mini: 1; type: "stain.show"; value: string; origin: string }
  // Stain (labs, round one hundred and one): the Agent's memory sheet forgot a value it put into Mini. It carries nothing; the
  // shell hears it only from an Agent frame, and its Notes and Editor relays then ask the Agent again (no permission).
  | { mini: 1; type: "stain.forgot" }
  // Kin (labs, core setting `labs.kin`, round eighty-three): the person renamed a file or folder in Files' own Rename dialog. The
  // two workspace paths only; the shell reads it only from Files with the lab on, takes the workspace from the Files frame, and
  // says `command kin.moved {workspace, from, to}` to one Editor frame of that workspace, so its makers and Copy links follow.
  | { mini: 1; type: "files.moved"; from: string; to: string }
  // Widget suggestions (AK10, CONTRACT § 3.7): an app → shell `widgets.suggest` (answered with `widgets.suggest.result {re, accepted, reason?}`);
  // shell → the Dashboard `suggestions {cards}` (names and a reason, never data), and the Dashboard → shell `suggestion.act` and `suggestions.watch`.
  | { mini: 1; type: "widgets.suggest"; id: string; widget: string; reason: string; until?: number; level?: "glance" }
  | { mini: 1; type: "widgets.suggest.result"; re: string; accepted: boolean; reason?: string }
  | { mini: 1; type: "suggestions"; cards: SuggestionCard[]; /** The goals started in this workspace (startGoals.ts), oldest first. */ goals?: string[] }
  | { mini: 1; type: "suggestion.act"; card: string; op: SuggestionOp }
  | { mini: 1; type: "suggestions.watch"; visible: boolean }
  // Dashboard that writes itself (labs.dashwrite): shell → the Dashboard `dashwrite {on, hints}` (what Mini noticed on this device, per
  // app: a because line and its evidence; `on` false while the lab is off or suggestions are blocked), and the Dashboard → shell
  // `dashwrite.clear` (the person pressed "Forget what it noticed": the shell deletes its record of app opens).
  | { mini: 1; type: "dashwrite"; on: boolean; hints: DashWriteHint[] }
  | { mini: 1; type: "dashwrite.clear" }
  // The Dashboard's widget catalog: shell → the Dashboard `widgets.library {widgets}` (the Library's widgets: names, sizes, placements,
  // static previews), the Dashboard → shell `widget.place {target: "sidebar" | "gallery", app, widget, size}`.
  | { mini: 1; type: "widgets.library"; widgets: Record<string, unknown>[] }
  | { mini: 1; type: "widget.place"; target: "sidebar" | "gallery"; app: string; widget: string; size: "s" | "m" | "l" | "xl" }
  // `command`: UI-handled actions (`name` = action id, `args` = input, answered with `commandResult`), `toast.action`, `view.params`
  // (`args.params` = the full params, an object's fields are also spread into `args`), `palette.ask`, `status.click`, `status.menu`,
  // `sidebar.*`, `voice.*`, `island.collapse`, link commands. A frame with no handler for a command that carries an `id` answers `not_found`.
  | { mini: 1; type: "command"; name: string; args?: unknown; id?: string; task?: string; invocation?: string; actor?: Actor; context?: Context }
  // `view.params` typed on its own (`./viewParams`); narrow a received message with `isViewParamsCommand`.
  | ViewParamsCommand
  | { mini: 1; type: "commandResult"; re: string; output?: unknown; error?: MiniError }
  // App → shell: pop-up room over native pages (CONTRACT § 5, "Pop-ups over native pages").
  | { mini: 1; type: "occlude"; on: boolean }
  /** App → shell: where the person types and its buttons, in the app viewport's CSS pixels, so the shell's toasts stay off them (`mini.ui.keepClear`, CONTRACT § 5). At most 4; an empty list lets go. */
  | { mini: 1; type: "keepClear"; rects: { x: number; y: number; w: number; h: number }[] }
  // App → shell: the text selected in the app and where it is, in the app viewport's CSS pixels (`mini.ui.reportSelection`, CONTRACT § 5). Empty text: cleared; `private`: never carries text.
  | { mini: 1; type: "selection"; text: string; rect?: { x: number; y: number; w: number; h: number }; editable?: boolean; url?: string; title?: string; private?: boolean }
  // App → shell, first-party Browser only (flow BRW-21): its right-click menu ran a Lasso shortcut on the selected text, as a press on the
  // Lasso card's same row would. `rect` is where the menu was, in the app viewport's CSS pixels. Any other app's is ignored.
  | { mini: 1; type: "lasso.run"; action: LassoRunAction; text: string; rect?: { x: number; y: number; w: number; h: number }; url?: string; title?: string }
  // App → shell: something was pasted or dropped into the app from outside it (`mini.seam.crossed`, `./seam`, CONTRACT § 5 "Seam crossings").
  // Kinds only, never the content; at most one a second per frame; ignored unless the Living seams lab is on. The shell answers nothing.
  // `landing` (a token, ids only) names where the app put it, when the app can take it back out on the shell's `seam.undo`.
  | { mini: 1; type: "seam.crossed"; kind: "text" | "link" | "file" | "image"; via?: "paste" | "drop"; landing?: string }
  // App → shell: this frame copied something or started (or ended) a drag (`./seam` `parseSeamLifted`, CONTRACT § 5 "Seam crossings").
  // Nothing about what (`place`, ids only, is where in the app, set with `mini.seam.place`); the SDK sends it by itself. The shell uses it to tell a paste or drop from another pane from one from outside Mini.
  | { mini: 1; type: "seam.lifted"; via: "copy" | "drag"; ended?: true; place?: Record<string, string | number | boolean>; source?: string }
  // App → shell: the passage a lift named with `source` (a token, ids only, `mini.seam.source`) changed in the app since (`mini.seam.changed`,
  // `./seam` `parseSeamChanged`). Nothing about how. The seam's ledger may then offer "Take the change"; only the person's press runs it.
  | { mini: 1; type: "seam.changed"; source: string }
  // App → shell: Recipes by doing (labs `recdo`; `./actionDid`, CONTRACT § 5 "Actions done in an app's own screen"). The person just ran one
  // of this app's own declared actions from its own screen: the action's id and its input only (`mini.actions.did`). The shell runs nothing;
  // it keeps it as a recipe step only while a recording is on, only for an action the sending app declares and input its schema takes.
  | { mini: 1; type: "action.did"; action: string; input: Record<string, unknown> }
  // App → shell: One surface (labs `surface`; `./oneSurface`, CONTRACT § 5 "One surface"). An item here is the same object as an item in
  // another app; the shell keeps the links on this device and answers with the commands `surface.state` and `surface.take`. Ignored with the lab off.
  | { mini: 1; type: "surface.hello" }
  | { mini: 1; type: "surface.put"; place: { scope: string; item: string; where: string; params: Record<string, string> }; text: string; to: string }
  | { mini: 1; type: "surface.edit"; id: string; text: string }
  | { mini: 1; type: "surface.seen"; id: string; rev: number }
  | { mini: 1; type: "surface.unlink"; id: string; why: "copy" | "deleted" }
  | { mini: 1; type: "surface.open"; id: string; app: string }
  | { mini: 1; type: "surface.restore"; id: string; place: { scope: string; item: string; where: string; params: Record<string, string> } }
  | { mini: 1; type: "surface.long"; id: string; long: boolean }
  | { mini: 1; type: "surface.choose"; id: string; rev: number; pick: number }
  // Shell → app while the person points at parts of Mini (`./pointParts`, CONTRACT § 5 "Pointing at an app's parts"): look at (x, y) in the
  // frame's viewport; `point.end` when pointing stops. App → shell: the named part there and its settings section, or `part: null`. Optional.
  | { mini: 1; type: "point.at"; x: number; y: number; seq: number }
  | { mini: 1; type: "point.end" }
  | { mini: 1; type: "point.part"; seq: number; part: { id: string; label: string; section: "settings" | "widgets" | "surfaces" | "updates" | "granted" | "data"; row?: string; rect: { x: number; y: number; w: number; h: number } } | null }
  // Keyboard reach: shell → app `point.list` asks for every named part on screen; app → shell `point.parts` lists them (at most 32). Optional.
  | { mini: 1; type: "point.list"; seq: number }
  // The two-finger hold over an app (touch): app → shell `point.hold` says two fingers rested still here and names the part between
  // them (or null); shell → app `point.held` says the shell opened a panel for it, so the frame keeps the lifting fingers' click. Optional.
  | { mini: 1; type: "point.hold"; seq: number; part: { id: string; label: string; section: "settings" | "widgets" | "surfaces" | "updates" | "granted" | "data"; row?: string; rect: { x: number; y: number; w: number; h: number } } | null }
  | { mini: 1; type: "point.held"; seq: number }
  // "Change this…" (the keyboard's way to a part's panel): shell → app `point.focus` asks which named part holds focus; app → shell
  // `point.focused` names it (or null). Optional.
  | { mini: 1; type: "point.focus"; seq: number }
  | { mini: 1; type: "point.focused"; seq: number; part: { id: string; label: string; section: "settings" | "widgets" | "surfaces" | "updates" | "granted" | "data"; row?: string; rect: { x: number; y: number; w: number; h: number } } | null }
  // Phone as a remote hand (labs `remotehand`; `./remoteHand`, CONTRACT § 5 "The remote hand"): shell → app `hand.at` asks what a remote
  // click at (x, y) in the frame's viewport would reach, app → shell `hand.target` says (or `target: null`); the shell decides, then
  // `hand.press` (with the target's signature) presses there only if the same target is still there and may be pressed; `hand.done` says
  // what happened. The SDK answers by itself. The remote hand never presses an approval, a send, a payment, a delete or a submit.
  | { mini: 1; type: "hand.at"; x: number; y: number; seq: number }
  | { mini: 1; type: "hand.press"; x: number; y: number; seq: number; expect: string }
  | { mini: 1; type: "hand.target"; seq: number; target: HandTarget | null }
  | { mini: 1; type: "hand.done"; seq: number; done: boolean; act?: "click" | "caret" | "none"; why?: "none" | "changed" | "refused"; say?: string }
  | { mini: 1; type: "point.parts"; seq: number; parts: { id: string; label: string; section: "settings" | "widgets" | "surfaces" | "updates" | "granted" | "data"; row?: string; rect: { x: number; y: number; w: number; h: number } }[] }
  // The bar knows the pane, a dry run in the pane (labs `bar`; `./barPreview`, CONTRACT § 5 "A dry run in the pane"): shell → app
  // `bar.preview` asks the frame to draw what one of its own actions would do with the input typed so far, `bar.preview.end` takes it
  // away; app → shell `bar.preview.shown` says whether it drew it. Nothing is stored, sent or changed for it. Optional both ways.
  | { mini: 1; type: "bar.preview"; seq: number; action: string; input: Record<string, string | number | boolean> }
  | { mini: 1; type: "bar.preview.end"; seq: number }
  | { mini: 1; type: "bar.preview.shown"; seq: number; shown: boolean; label?: string }
  // The bar knows the pane, filled in from the pane (labs `bar`; `./barFill`, CONTRACT § 5 "Filled in from the pane"): shell → app
  // `bar.fill` asks which of the bar's empty form fields the pane can fill; app → shell `bar.fill.shown` answers with values the
  // person then sees in the form. Nothing runs, is stored or is sent for it. Optional both ways.
  | { mini: 1; type: "bar.fill"; seq: number; action: string; fields: string[] }
  | { mini: 1; type: "bar.fill.shown"; seq: number; values: Record<string, string | number>; labels?: Record<string, string> }
  // App → shell: Liquid Glass, the app's `data-glass` elements in its viewport's CSS pixels (`mini.glass.track`, CONTRACT § 5). At most 32;
  // ids `[A-Za-z0-9][A-Za-z0-9._-]{0,47}`, unique; `depth` the drop shadow, an integer 0..=2 (absent: 1); `group` an id of
  // the same pattern, panels sharing it blend natively (per app). List order is draw order. The shell answers nothing.
  | { mini: 1; type: "glass.panels"; panels: { id: string; x: number; y: number; w: number; h: number; radius?: number; depth?: number; style?: "regular" | "clear"; group?: string }[] }
  // App → shell: the app's own navigation bar for the top band (`./toolbar`, docs/design/browser-chrome-in-topbar.md). `state: null` takes it back;
  // `toolbar.omnibox` asks the band to open its address field. The shell answers nothing; it sends `command`s named `toolbar.*` for presses.
  | { mini: 1; type: "toolbar.state"; state: ToolbarState | null }
  // `toolbar.page` (`focus`): a menu, a dialog or Find closed, so the page this view shows gets the keyboard back; `button`: the band
  // button that was pressed by key to open it does. `shown`: a page came up, which gets it only when no control has it.
  // `leave`: a menu of the app opens over the page (a right-click in it), so the app gets the keyboard from the page.
  | { mini: 1; type: "toolbar.omnibox"; op: "focus" }
  | { mini: 1; type: "toolbar.page"; op: "focus" | "button" | "shown" | "leave" }
  // App → shell: a context menu at `x`,`y` (iframe coordinates, default 24,24). With an `id` the shell answers `commandResult {re: id, output: {selected: <item id> | null}}`.
  | { mini: 1; type: "contextMenu"; id?: string; items: { id?: string; label?: string; icon?: string; danger?: boolean; disabled?: boolean; separator?: boolean }[]; x?: number; y?: number }
  // Intents (CONTRACT § 3.8): the shell shows its chooser and answers with intent.result. `place` (Living seams, labs) is where in
  // the app the send was made, read from `mini.seam.place` (ids only, `./seam` `parseSeamPlace`), for the seam's ledger to lead back to.
  | { mini: 1; type: "intent.send"; id: string; intent: string; data: unknown; choose?: boolean; place?: Record<string, string | number | boolean>; arrive?: "glow" }
  | { mini: 1; type: "intent.result"; re: string; ok: boolean; handler: string | null; output?: unknown; error?: MiniError; status?: string }
  // Add-ons (CONTRACT § 5 "Add-ons in an app's menu"): the rows add-ons add to one of the app's own points, and running one of them.
  | { mini: 1; type: "links.of"; id: string; ids: string[] }
  | { mini: 1; type: "links.result"; re: string; links: LinkAnswer[] }
  | { mini: 1; type: "links.open"; handle: string }
  | { mini: 1; type: "addons.menu"; id: string; point: string }
  | { mini: 1; type: "addons.menu.result"; re: string; items: AddOnMenuItem[] }
  | { mini: 1; type: "addons.run"; id: string; point: string; item: string; input: unknown }
  | { mini: 1; type: "addons.run.result"; re: string; ok: boolean; output?: unknown; error?: MiniError }
  // Microphone bridge (CONTRACT § 5): apps declaring `device.microphone` (and holding an allow grant) record through the shell.
  | { mini: 1; type: "mic.start"; id: string; deviceId?: string; maxMs?: number; levelHz?: number; /** Hand the recording over in parts of about this length, each as `mic.part`. A shell that says no `partMs` in `mic.started` gives all of it at the end. */ partMs?: number }
  | { mini: 1; type: "mic.stop"; id: string }
  | { mini: 1; type: "mic.cancel"; id: string }
  | { mini: 1; type: "mic.devices"; id: string }
  // Island takeover and dock (CONTRACT § 5): the Island app asks for a mode or a size; the shell answers with the same type.
  | { mini: 1; type: "island.mode"; id: string; mode: "rest" | "bar" | "stage" }
  | { mini: 1; type: "island.dock"; w: number; h: number }
  | { mini: 1; type: "island.start" }
  // The Island app's pill pressed and held (CONTRACT § 5 "Island hold"; the shell's lab `labs.islandcc`): a gesture only, sent while
  // the last `island.state` said `hold: true`; `held` opens the shell's island control centre.
  | { mini: 1; type: "island.hold"; phase: "start" | "held" | "end" }
  // Developer mode (Browser Inspect Element): the app asks, the shell answers with whether it is on now.
  | { mini: 1; type: "developerMode.ask"; id: string }
  // The Browser, for a site that can't be shown inside Mini: its page in a tab of the browser Mini is shown in, right after a press.
  | { mini: 1; type: "open.outside"; id: string; url: string }
  | { mini: 1; type: "open.outside.result"; re: string; ok: boolean }
  // An app's own thread (the Agent's cards): `request.review` opens the shell's review dialog over the pane; `question.answer`
  // answers or cancels a `question` request that same app asked (never anything else; Canvas also one the Agent asked, on its Live board), answered with `question.answer.result`.
  | { mini: 1; type: "request.review"; requestId: string }
  | { mini: 1; type: "question.answer"; id?: string; requestId: string; decision: "answer" | "deny"; choiceId?: string; text?: string; done?: boolean }
  | { mini: 1; type: "question.answer.result"; re: string; ok: boolean; error?: string }
  // shell → Island app: the answer to `island.mode` (`phase` start | end | refused), the ordered activities to draw, and an app → shell press on an entry.
  | { mini: 1; type: "island.mode"; re?: string; mode: "rest" | "bar" | "stage"; from?: string; phase: "start" | "end" | "refused"; reason?: string; durationMs?: number; reduceMotion?: boolean; bar?: BridgeRect; stage?: BridgeRect; safeLeft?: number; safeRight?: number; chip?: { right: number; width: number } }
  | { mini: 1; type: "island.state"; v: number; now: number; items: Record<string, unknown>[]; reduceMotion: boolean; hold?: boolean; timers?: boolean }
  | { mini: 1; type: "island.act"; op: "action" | "open" | "dismiss"; key: string; action?: string }
  // Collaborative rooms (`mini.collab`): shell → app `collab.scope` (a push, or the answer to `collab.scope.get` with `re`);
  // `collab.local` both ways (the shell relays it to the app's other frames and windows); app → shell status, mode, and `collab.who`: show who can see and change what is here.
  | { mini: 1; type: "collab.scope"; re?: string; scope: CollabScope; teamScope?: CollabScope }
  | { mini: 1; type: "collab.scope.get"; id: string }
  | { mini: 1; type: "collab.local"; room: string; scopeKey: string; payload: WireLocal }
  | { mini: 1; type: "collab.status"; room: string; status: "loading" | "live" | "offline" | "closed"; readOnly: boolean; /** Changes kept on this device until the Portal takes them; left out when there are none. */ waiting?: number; peers: { id: string; name: string; role: CollabRole; hue: number; editing?: string }[] }
  | { mini: 1; type: "collab.keeps"; /** What the app calls it, up to 64 characters. */ room: string; /** Team changes the app keeps by itself, outside a room, until the Portal takes them; 0 when there are none. */ waiting: number }
  | { mini: 1; type: "collab.mode"; mode: "personal" | "team" }
  | { mini: 1; type: "collab.who"; item?: string; ask?: boolean }
  // app → shell: open Mini's own "Going away" with these days, words and cover filled in. Nothing is said until the person presses its button.
  | { mini: 1; type: "collab.away"; from: string; to: string; words?: string; cover?: { id: string; name: string } }
  // app → shell: speak through the shell's screen-reader live region (at most 200 characters, one per 500 ms per frame).
  | { mini: 1; type: "announce"; text: string; priority?: "polite" | "assertive" }
  // app → shell: the page threw after it loaded (an uncaught error or an unhandled rejection, runtime-sent, at most three a document).
  // `blank`: the page has nothing left on it. The shell offers a Reload, or its error state when blank.
  | { mini: 1; type: "app.error"; kind: "error" | "rejection"; blank: boolean; message: string }
  // app → shell: the page of an app made in Builder holds changes that Mini has not stored (`on`), or everything is stored again.
  | { mini: 1; type: "unsaved"; on: boolean }
  // App links (docs/INTEGRATION.md): provider/consumer handshake, state and signal stream, calls. Always through the shell.
  | { mini: 1; type: "link.hello"; link: string; role: "provider"; version: string; features?: string[] }
  | { mini: 1; type: "link.hello"; link: string; role: "consumer"; range: string; features?: string[] }
  | { mini: 1; type: "link.bye" | "link.ping"; link: string; role: "provider" | "consumer" }
  | { mini: 1; type: "link.publish"; link: string; kind: "state"; data: unknown }
  | { mini: 1; type: "link.publish"; link: string; kind: "signal"; data: number[] }
  | { mini: 1; type: "link.call"; id: string; link: string; name: string; args?: unknown }
  | { mini: 1; type: "link.result"; re: string; ok: boolean; output?: unknown; error?: MiniError }
  | { mini: 1; type: "link.status"; link: string; state: "up" | "down"; reason?: string; peer?: { appId: string; version: string; features: string[] } }
  | { mini: 1; type: "link.data"; link: string; kind: "state" | "signal"; data: unknown }
  | { mini: 1; type: "developerMode.result"; re: string; enabled: boolean; reason?: "declined" | "locked" | "error"; message?: string }
  | { mini: 1; type: "mic.pending"; re: string }
  | { mini: 1; type: "mic.started"; re: string; mime: string; partMs?: number }
  | { mini: 1; type: "mic.level"; value: number }
  /** A finished part of a recording that goes on, counted from 0. The last one comes as `mic.clip`. */
  | { mini: 1; type: "mic.part"; re: string; n: number; mime: string; audio: string; durationMs: number; peak: number }
  | { mini: 1; type: "mic.clip"; re: string; mime: string; audio: string; durationMs: number; peak: number; reason?: "stop" | "max" | "hidden" | "user" }
  | { mini: 1; type: "mic.devices"; re: string; devices: { id: string; label: string }[] }
  | { mini: 1; type: "mic.error"; re: string; name: string; message: string };

// model/complete wire format (HOST_API § model/complete)
export type ModelBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string | ModelBlock[]; isError?: boolean };
export interface ModelMessage { role: "user" | "assistant"; content: string | ModelBlock[] }
export interface ModelTool { name: string; description: string; inputSchema: unknown }
export interface ModelRequest { provider?: string; model?: string; system?: string; messages: ModelMessage[]; tools?: ModelTool[]; maxTokens?: number; temperature?: number; stream?: boolean }
export type ModelChunk =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "done"; stopReason: string; usage: { inputTokens: number; outputTokens: number } }
  | { type: "error"; message: string };

// ---------------------------------------------------------------- host.metrics (CONTRACT § 3.13)
// Mini's own resource use. Read-only; about Mini only (never other programs). CPU is percent of one core (100 = one core).
export type MetricsGroupKind = "host" | "webview" | "engine" | "service" | "terminal" | "other";
export interface MetricsProcess { pid: number | null; name: string; role: string; cpu: number; rssBytes: number; count?: number }
export interface MetricsGroup {
  /** Stable across samples: `host`, `webview`, `webview:<appId>`, `engine:<packId>`, `service:<appId>/<id>`, `terminal`, `other`. */
  id: string; kind: MetricsGroupKind; label: string; appId: string | null;
  processes: number; cpu: number; rssBytes: number; procs: MetricsProcess[];
}
export interface MetricsDiskCategory { id: "data" | "browser" | "caches" | "engines" | "apps" | "services" | "logs"; label: string; bytes: number; files: number; clearable: boolean; clearableBytes: number;
  /** The plain kinds inside it that hold anything, for a category that has kinds. Not from an older host. */ parts?: MetricsDiskPart[];
  /** Its size at `MetricsDisk.beforeAt`. */ beforeBytes?: number }
/** One plain kind of thing inside a category: a size, never a name of a file. `id` is told apart within its category only. */
export interface MetricsDiskPart { id: string; label: string; bytes: number; files: number; clearableBytes: number; beforeBytes?: number }
export interface MetricsDisk { scanning: boolean; scannedAt: number | null; partial: boolean; totalBytes: number; /** When the first whole count since Mini started was made, once a later one can be compared with it. */ beforeAt?: number; categories: MetricsDiskCategory[] }
export interface MetricsSnapshot {
  t: number; cached: boolean; intervalMs: number; minIntervalMs: number; uptimeMs: number;
  totals: { cpu: number; rssBytes: number; processes: number };
  groups: MetricsGroup[];
  host: { version: string; os: string; arch: string; osVersion: string | null; kernel: string | null; cores: number; totalMemoryBytes: number; role: string; pid: number };
  health: { eventLoopLagMs: number; eventLoopLagMaxMs: number; websockets: { events: number; terminals: number; helpers: number }; inflightRequests: number; pendingApprovals: number };
  disk: MetricsDisk;
  notes: string[];
}
export interface MetricsHistory { intervalMs: number; capacity: number; samples: { t: number; cpu: number; rssBytes: number; g: Record<string, [number, number]> }[] }

// ---------------------------------------------------------------- host.desktop
// Reading a window of another program and pressing a control in it, through the system's accessibility interface.
// macOS only, off until the person turns on its Labs switch, only for the programs the app declared, asked before each use.
export interface DesktopStatus { platform: string; accessibility: "granted" | "notGranted"; locked: boolean }
export interface DesktopApp { name: string; bundleId: string; pid: number }
export interface DesktopWindow { app: DesktopApp; index: number; title: string; minimized: boolean }
export interface DesktopSnapshot {
  /** Names this reading in `describe`, `press` and `setValue`. Good for two minutes, or until it is used to press or type. */
  id: string;
  app: DesktopApp;
  window: { index: number; title: string; width: number; height: number };
  /** One element per line: tabs for depth, then `<index> <role> "<label>"` and what applies of `value="…"`, `disabled`, `focused`, `[press]`, `[setValue]`. */
  tree: string;
  elementCount: number;
  focusedElement: number | null;
  /** True when the window had more than the snapshot holds. */
  truncated: boolean;
}
export interface DesktopElement { app: { name: string; bundleId: string }; window: string; role: string; label: string; actions: ("press" | "setValue")[] }
export interface DesktopActionResult {
  ok: true; path: "accessibility";
  /** `setValue` only: whether the element reported the new value when read back. */
  verified?: boolean;
}

export type { SidebarEntry, SidebarEntryKind } from "./sidebar";
export type { SnoozeRepeat } from "./snoozeRepeat";
import type { ActionPreview } from "./actionPreview";
export { PREVIEW_MAX_KEYS, PREVIEW_TEMPLATE_MAX, PREVIEW_VALUE_MAX, actionPreviewOf, checkActionPreview, fillPreview, previewValue, type ActionPreview, type ActionPreviewCheck, type ActionPreviewText, type FilledPreview, type PreviewPart } from "./actionPreview"; // an action's preview hint (LABS-BUILT.md "The bar knows the pane")
export { KIN_RELS, KIN_SOURCE_FIELD, MAX_KIN_LINKS, MAX_KIN_PAGE, checkEntryKin, kinCitedPage, kinSourceOf, stampKinSource, type KinCheck, type KinLink, type KinRel } from "./sidebar"; // Kin: where an entry came from (ROOMS-SPEC.md 3.8)
export type { EngineActionRequest, EngineActionResult, BrowserTabDrag, TabDragState } from "./ui";

/** host.process run/start: arguments are passed directly, without a shell. */
export interface ProcessInput {
  command: string; args?: string[]; cwd?: string; stdin?: string; timeoutMs?: number;
  context?: { workspace?: string; project?: string };
}
export interface ProcessTaskStatus {
  state: "running" | "exited" | "killed" | "timed_out";
  exitCode?: number | null; startedAt: number; endedAt?: number | null;
}
/** cursor counts raw bytes including [stdout]/[stderr] chunk tags; data decodes UTF-8 lossily. */
export interface ProcessTaskOutput { data: string; cursor: number; truncatedBefore: boolean }
