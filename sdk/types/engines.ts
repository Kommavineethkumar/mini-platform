// Browser engines (CONTRACT § 3.6): the manifest `engine` block of an engine pack, the `host.webview` ops and events of a page
// an off-screen engine streams to its app, the engine events, and the rows of `GET /api/v1/engines`. Types only.
//
// Typed from what the host sends and accepts today: crates/mini-host/src/engines/mod.rs (`EngineSpec::parse`, `Engines::list`,
// the `create`, `frameAck` and `input` ops), chromium.rs (`input_command`, the frame stream) and chromium/frame_wire.rs.

// ---------------------------------------------------------------- the manifest `engine` block

/** The one protocol an engine pack speaks today. */
export const ENGINE_PROTOCOL = "mini.webview/1";

export type EngineFamily = "chromium" | "webkit";
export type EngineChannel = "stable" | "beta" | "developer";
/** Keys of `artifacts`: one build per computer. */
export type EnginePlatform = "mac-arm64" | "mac-x64" | "linux64" | "linux-arm64" | "win64";

/** One downloadable build. The host checks `size` and `sha256` before it unpacks anything. */
export interface EngineArtifact {
  /** https only. */
  url: string;
  /** 64 hex digits. */
  sha256: string;
  /** Bytes, more than 0. */
  size: number;
  /** The program inside the unpacked build: a relative path that stays inside it. */
  entry: string;
  /** macOS: the Developer ID team (10 characters) the program must be signed by (ER1). */
  teamId?: string;
  /** Windows: text the Authenticode subject must contain (ER1). */
  publisher?: string;
}

/**
 * An engine pack's `engine` block (`pack.engine`, or the older top-level `engine`; read it with `engineBlock(manifest)`). The
 * host refuses a block it cannot use: another `protocol`, a `family` other than chromium or webkit, a `version` outside
 * 1 to 64 of `A-Z a-z 0-9 . - _`, an artifact that is not https or has a bad digest, size or entry.
 */
export interface EngineBlock {
  /** Absent is taken as `mini.webview/1`. */
  protocol?: typeof ENGINE_PROTOCOL;
  family: EngineFamily;
  version: string;
  /** Default `stable`. Chrome for Testing builds are `developer`. */
  channel?: EngineChannel;
  /** Who built and signed the artifacts, for example `google-cft`. */
  signer?: string;
  /** Where the artifacts come from, for example `chrome-for-testing`. */
  source?: string;
  artifacts: Partial<Record<EnginePlatform, EngineArtifact>>;
  /** `YYYY-MM-DD`: the upstream release the pin follows (ER1). The host warns after 21 days and refuses after 42. */
  minUpstream?: string;
  /** How the engine hands over pixels, for example `["screencast"]` (docs/research/BROWSER_ENGINES.md § 4.1). */
  pixels?: string[];
  /** What the pack says it has. The host passes on `extensions`, `devtools` and `codecs`; `drm` is always probed, never read here. */
  features?: { extensions?: boolean | string | null; devtools?: boolean | string | null; codecs?: string[]; [k: string]: unknown };
  /** Other fields (such as a note on where `minUpstream` comes from) are kept and ignored. */
  [k: string]: unknown;
}

// ---------------------------------------------------------------- `host.webview` on an engine

/** `create` (CONTRACT § 3.1 and § 3.6): the fields every engine takes, and those an engine pack adds. */
export interface WebviewCreateArgs {
  url: string;
  /** Window CSS px. An off-screen page uses `w`/`h` as its viewport. */
  bounds: { x: number; y: number; w: number; h: number };
  private?: boolean;
  agent?: boolean;
  /** A project profile's store key (1 to 32 of `a-z 0-9 -`); not with `private` or `agent`. */
  project?: string;
  /** Over HTTP the host fills it from the app token's view instance. */
  viewInstance?: string;
  /** `"system"` or an engine pack's id; absent means the core setting `browser.engine`. */
  engine?: string;
  /** Off-screen engines: device pixel ratio, 0.5 to 3 (default 1). */
  scale?: number;
  /** Off-screen engines: JPEG quality, 10 to 100. */
  quality?: number;
  /** Off-screen engines: start streaming at once (default true). */
  visible?: boolean;
  thirdPartyCookies?: "allow" | "block";
}

/** What `create` answers. A pack's page adds `engine` and `offscreen: true`. */
export interface WebviewCreateResult {
  id: string;
  engine?: string;
  offscreen?: boolean;
  /** `native` for a page drawn in place (the built-in engine, the CEF engine). */
  kind?: "native" | "offscreen";
  /** Set with `loading: false` when the first address could not be opened. */
  navigationError?: string;
  loading?: boolean;
}

/** `frameAck {id, seq}`: acks are cumulative; at most 2 frames wait unacknowledged before the engine pauses. */
export interface WebviewFrameAckArgs {
  id: string;
  seq: number;
  /** The frame's `generation`, when it carried one: an ack of an older stream is ignored. */
  generation?: number;
}

/** Modifier bits of an input event: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export type InputModifiers = number;
export type InputButton = "left" | "middle" | "right" | "back" | "forward" | "none" | 0 | 1 | 2 | 3 | 4;

/**
 * One event of `input {id, events}` on an off-screen page (CONTRACT § 3.6; `input_command` in crates/mini-host/src/engines/chromium.rs).
 * No other type exists, so an app cannot reach the engine's own protocol.
 */
export type WebviewInputEvent =
  /** `clickCount` defaults to 1 on down/up and 0 on move (at most 3); a move without `button` presses none. `buttons` is the DOM bit field. */
  | { type: "mouse"; action: "down" | "up" | "move"; x: number; y: number; button?: InputButton; buttons?: number; clickCount?: number; modifiers?: InputModifiers }
  /** Deltas in pixels. */
  | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers?: InputModifiers }
  /**
   * `down` (or no action) of a one-character key without Ctrl or Meta types it, and Enter types `\r`; otherwise it is a raw
   * key down. `key`, `code` and `text` are at most 64 bytes, `keyCode` a Windows virtual key code. `commands` (at most 32 of 64
   * bytes) are the engine's editing commands, such as `selectAll`.
   */
  | { type: "key"; action?: "down" | "up" | "rawDown" | "char"; key: string; code?: string; keyCode?: number; text?: string; commands?: string[]; modifiers?: InputModifiers; repeat?: boolean }
  /** Pasted or committed text, at most 64 KiB. */
  | { type: "text"; text: string }
  /**
   * IME composition, at most 4096 bytes: `commit: true` inserts `text`; otherwise it is the text being composed, with the
   * selection in UTF-16 units (default: the caret at its end). Empty text without `commit` cancels the composition.
   */
  | { type: "ime"; text: string; selectionStart?: number; selectionEnd?: number; commit?: boolean };

/** The name CHANGE_REQUESTS EN5 used. Not the DOM's `InputEvent`. */
export type InputEvent = WebviewInputEvent;

/** `input {id, events}` (at most 128 events, sent in order). `scroll` marks a scroll gesture's start and end. Answers `{sent}`. */
export interface WebviewInputArgs {
  id: string;
  events: WebviewInputEvent[];
  scroll?: "start" | "end";
}
export interface WebviewInputResult { sent: number }

/**
 * `data.clear` (CONTRACT § 3.1.1, PAR10; `crates/mini-contract/src/webview_data.rs`). `storage` is what sites keep themselves
 * (local storage, IndexedDB, service workers, the Cache API, file systems); `cache` is the engine's own HTTP cache.
 */
export type WebviewDataKind = "cookies" | "cache" | "storage";
export const WEBVIEW_DATA_KINDS: readonly WebviewDataKind[] = ["cookies", "cache", "storage"];

/** Browser only, never an agent. One store, in one engine (`engine` absent: the core setting `browser.engine`). */
export interface WebviewDataClearArgs {
  store: "personal" | "agent" | "private" | `project-${string}`;
  /** http(s) origins such as `https://example.com`, at most 100; absent means every site. An empty list is refused. */
  origins?: string[];
  /** Milliseconds since the epoch; absent (or 0) means all time. */
  since?: number;
  /** At least one. */
  kinds: WebviewDataKind[];
  engine?: string;
}

/** `cleared: false` when that engine never held the store (nothing to clear). */
export interface WebviewDataClearResult { cleared: boolean; engine: string; store: string; kinds: WebviewDataKind[] }

/**
 * `detail.reason` of an `unsupported` refusal (`detail.code: "unsupported"`): the engine cannot clear at all yet, cannot clear
 * from a time on, cannot clear one site's part of its cache, or can clear site storage only for named sites.
 */
export type WebviewDataClearRefusal = "unsupported" | "since" | "cache_by_site" | "storage_all_sites";

// ---------------------------------------------------------------- events

/**
 * `webview.frame`, app-scoped: one picture of an off-screen page. `width`/`height` are the picture's own pixels and `scale`
 * pixels per CSS pixel as the picture really is, so `width / scale` is the page's CSS width. A quiet page ends on one sharp
 * `image/png` frame. The host may send it in a binary form (`MWF1`, crates/mini-host/src/engines/chromium/frame_wire.rs) that
 * carries the same fields with the image bytes in place of base64.
 */
export interface WebviewFrameEvent {
  id: string;
  seq: number;
  /** Which stream of the page the frame belongs to; echo it in `frameAck`. */
  generation?: number;
  mime: "image/jpeg" | "image/png";
  /** base64 */
  data: string;
  width: number;
  height: number;
  scale: number;
  /** CDP screencast metadata, in CSS px and as a factor; absent when the engine did not say. */
  offsetTop?: number;
  pageScale?: number;
  /** A CSS cursor name, when the binary form carries one. Pages also report it as `webview.event` `cursor {cursor}`. */
  cursor?: string;
}

/**
 * The fields of `webview.event` `navigated` (CONTRACT § 3.1): the page's address changed. `canGoBack`/`canGoForward` come
 * only from an engine that knows its history (the Chromium engines); absent means unknown, so keep Back and Forward usable.
 * `opened` comes from the Chromium pack: `false` while the engine's error page stands in for an address that did not open.
 */
export interface WebviewNavigatedEvent { id: string; event: "navigated"; url?: string; title?: string; loading?: boolean; canGoBack?: boolean; canGoForward?: boolean; opened?: boolean }

/** `webview.event` `cursor`: the CSS cursor over the pointer on an off-screen page changed (`default` for `auto`). */
export interface WebviewCursorEvent { id: string; event: "cursor"; cursor: string }

/**
 * `webview.event` `download` (CONTRACT § 3.1 and § 3.1.1). On a page created with `holdDownloads: true`, `started` says how
 * the engine waits for `answerDownload`: `held: true` when it paused the transfer (nothing written before the answer);
 * `held: false` with `awaitsAnswer: true` when it cannot pause it (Chromium packs: the bytes arrive under a temporary name,
 * no `completed` before the answer, a denial deletes them). Without `awaitsAnswer` the download is already on its way and the
 * app stops it with `cancelDownload` or `stop`. A download that gets no answer within 60 s is denied, and a denied one ends
 * with `failed` and `denied: true`.
 */
export interface WebviewDownloadEvent {
  id: string;
  event: "download";
  state: "started" | "progress" | "completed" | "failed";
  downloadId?: string;
  url?: string;
  path?: string | null;
  filename?: string | null;
  suggestedFilename?: string;
  receivedBytes?: number;
  totalBytes?: number;
  /** `started` only: the engine paused the transfer until `answerDownload`. */
  held?: boolean;
  /** `started` only: the engine waits for `answerDownload` before the file lands. */
  awaitsAnswer?: boolean;
  /** `failed` only: `answerDownload {allow: false}`, a `cancelDownload` of a waiting download, or no answer in time. */
  denied?: boolean;
  /** `completed` only: the host's id for `keepDownload`. The Browser's own pages only, never a private or an agent page's. */
  keepId?: string;
}

/** `answerDownload` (CONTRACT § 3.1.1): only the app that owns the page; an engine that does not wait refuses `unsupported`. */
export interface WebviewAnswerDownloadArgs { id: string; downloadId: string; allow: boolean }

/**
 * `keepDownload` (CONTRACT § 3.1.1): the Browser puts a copy of a finished download in the workspace's folder, on the person's
 * press. `folder` is a path from that folder ("" for the folder itself) and is made when missing; `name` keeps the file's own
 * ending; `workspace` is the one the person pressed in, and another active one by then is refused.
 */
export interface WebviewKeepDownloadArgs { keepId: string; folder: string; name?: string; workspace?: string }
/** `path` is from the workspace's folder, as `host.fs` takes it. `copied: false`: the copy made before, or a file that already lay in there. */
export interface WebviewKeepDownloadResult { path: string; size: number; copied: boolean }

export type EngineDownloadPhase = "downloading" | "verifying" | "unpacking" | "ready" | "error";

/** `engine.progress`: a download of an engine's artifact. `error: "cancelled"` comes at once when a download is cancelled. */
export interface EngineProgressEvent { id: string; phase: EngineDownloadPhase; received: number; total: number; error?: string | null }

/** `engine.changed`: the core setting `browser.engine` moved (a switch, a settings change, a deleted pack). */
export interface EngineChangedEvent { from: string; to: string }

// ---------------------------------------------------------------- `GET /api/v1/engines`

/** `features.automation` of an engine row (CONTRACT § 3.1.1). */
export interface EngineAutomationFeatures {
  snapshot: boolean;
  trustedInput: boolean;
  frames: boolean;
  console: boolean;
  network: "full" | "timing" | false;
  dialogs: boolean;
  permissions: boolean;
  auth: boolean;
  fileChooser: boolean;
  inspect: boolean;
  isolatedWorld: boolean;
  /** The host can show the system open dialog for `answerFileChooser {pick: true}`. */
  filePicker?: boolean;
}

/** `features.page`: only an explicit `false` says the engine cannot do it; an absent flag says nothing. */
export interface EnginePageFeatures {
  evalReturnsValues?: boolean;
  find?: boolean;
  contextMenu?: boolean;
  download?: boolean;
  fullscreen?: boolean;
  print?: boolean;
  popupWidgets?: boolean;
  capture?: boolean;
  [k: string]: boolean | undefined;
}

export interface EngineFeatures {
  extensions?: boolean | string | null;
  devtools?: boolean | string | null;
  codecs?: string[];
  /** Key systems, from a probe of the running browser (never the manifest). */
  drm?: string[];
  /** Whether `drm` comes from a probe yet. */
  drmProbed?: boolean;
  automation?: EngineAutomationFeatures;
  page?: EnginePageFeatures;
  /** `false`: one shared profile, so private, agent and project pages open in the built-in engine instead. */
  profiles?: boolean;
}

/** One running browser of a pack: per store, with its pages and process numbers (as `host.service`). */
export interface EngineRunning { store: string; pid?: number | null; product?: string; startedAt?: number; pages: number; hibernated?: number; stats?: unknown }

/** One row of `GET /api/v1/engines`. `id` is `"system"`, `"cef"` or the pack's app id. */
export interface EngineEntry {
  id: string;
  /** `null` for a pack whose engine block is not valid. */
  family: EngineFamily | null;
  label: string;
  builtIn: boolean;
  /** `false` for an engine pack the bundled catalog offers but this Mini has not installed (EUX7): picking it installs the pack. */
  installed: boolean;
  downloaded: boolean;
  available: boolean;
  /** Why it is not available, in a sentence. */
  reason?: string | null;
  version?: string | null;
  downloadBytes?: number | null;
  diskBytes?: number;
  features: EngineFeatures;
  /** This computer, as an `EnginePlatform` (or another name on a platform no pack builds for). */
  platform: string;
  selected: boolean;
  /** Pages are streamed to the app (`webview.frame`) rather than placed as a native view. */
  offscreen: boolean;
  /** `native` for the CEF engine, which draws in place. */
  kind?: "native" | "offscreen";
  enabled?: boolean;
  /** A `MINI_ENGINE_LOCAL_<ID>` override is in use. */
  local?: boolean;
  channel?: EngineChannel;
  signer?: string | null;
  source?: string | null;
  /** The last download of this run. */
  download?: { phase: EngineDownloadPhase; received: number; total: number; error?: string | null } | null;
  running?: EngineRunning[];
  /** Why it last failed to start, until it next starts. */
  startError?: { message: string; cause: string; at: number } | null;
  minUpstream?: string;
  /** `YYYY-MM-DD`: the last day the host starts this version (`minUpstream` and 42 days). */
  startsUntil?: string;
  staleDays?: number;
  stale?: "ok" | "warn" | "refused";
  warning?: string | null;
  [k: string]: unknown;
}

/** The answer of `GET /api/v1/engines`. */
export interface EnginesList {
  engines: EngineEntry[];
  /** The engine new pages open in (core setting `browser.engine`). */
  current: string;
  platform: string;
  developerMode: boolean;
  developerModeAllowed: boolean;
  /** `true`: `engines` already has an `installed: false` row for each engine pack the catalog offers (EUX7). Absent from an older host. */
  catalogPacks?: boolean;
}
