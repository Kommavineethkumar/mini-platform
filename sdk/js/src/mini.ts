import type { Actor, AudienceContext, CapabilityAvailability, DesktopCapabilities, Context, RoomContext, RoomPanes, HostStatus, InvokeResponse, MiniEvent, MiniError, OrgPolicyInfo, RedactedWidget, RequestStatus, Slot, TeamLook, TrustStain, WidgetSurface } from "@mini/types";
import { audiencePolicyOf, redactWidgetOutput } from "@mini/types/redaction";
import { nameShiftTab } from "@mini/types/shiftTab";
import { Bridge, type BridgeEnv, windowEnv } from "./bridge";
import { makeWebApi } from "./webApi";
import { makeWebData } from "./webData";
import { makeAccess } from "./access";
import { libraryTargetFor } from "./accessTaken";
import { makeSharedData } from "./sharedData";
import { makeActivity, makeFs, makeKv, makeModel, makeNet, makeNotify, makePortal, makeVault, type CapCaller } from "./caps";
import { makeCondense } from "./condense";
import { EventsSocket, MultiplexedEvents, type EventBus, type WSCtor } from "./events";
import { MiniApiError, toMiniError } from "./errors";
import { type FetchLike, HostClient, errorFrom, isHostPath, readJson } from "./http";
import { makePty } from "./pty";
import { makeGit } from "./git";
import { makeDb } from "./db";
import { type Envelope, type InitInfo, type Material, SLOTS, type Theme, type WireLook, isRecord, parseAccentColor, parseContrast, parseDensity, parseIconPack, parseLook, parsePackFrame, parsePackLayout, parsePackTokens, parseTextScale, parseTransparency } from "./protocol";
import { LOOK_PROPS } from "./themeLook";
import type { ActionMap } from "./worker";
import { sseEvents } from "./sse";
import { makeUi, type MiniUi } from "./ui";
import { makeActionDid } from "./actionDid";
import { makeIsland } from "./island";
import { makeGlass } from "./glass";
import { makePoint, type MiniPoint } from "./pointParts";
import { makeBar, type MiniBar } from "./barPreview";
import { listenHand } from "./hand";
import { makeDuplicate } from "./viewDuplicate";
import { makePages } from "./pages";
import { makeFiles } from "./fileDrop";
import { makePhone } from "./phone";
import { makeWords } from "./words";
import { makeAppPins } from "./appPins";
import { makeAppRecords } from "./appRecords";
import { makePlaces } from "./places";
import { makeShared } from "./shared";
import { sharedKeyOf } from "@mini/types/sharedItem";
import { installSeamLift, makeSeam, type SeamUi } from "./seam";
import { makeSurface } from "./oneSurface";
import { type FrameRect, frameRect, makeWebview } from "./webview";
import { makeSidebar, sidebarCommandOf } from "./sidebar";
import { makeAddOns } from "./addOns";
import { makeLinks } from "./links";
import { intentOf, makeIntents, type IntentDelivery } from "./intents";
import { makeStatus } from "./status";
import { makeActivities } from "./activities";
import { makeLink } from "./link";
import { makeWidgets } from "./widgets";
import { makeCollabLazy } from "./collabLazy";
import { makeMessages } from "./messages";
import { makeChannels } from "./channels";
import { connectLayoutEditLazy } from "./layoutEditLazy";
import type { LayoutEditToApp } from "@mini/types/layoutEdit";
import type { LayoutEditConnection } from "./layoutEdit";
import { notifyLifecycle, setLifecycle } from "./lifecycle";
import { installSelection, selectionPlace } from "./selection";
import { installFirstFocus } from "./firstFocus";
import { installPaneFocus } from "./paneFocus";
import { installHiddenFocus } from "./hiddenFocus";
import { installAppKeys, type AppKeysRuntime } from "./appKeys";
import { APP_KEY_MOVES, isAppKeyMove } from "@mini/types/appKeyMoves";
import { installChromeWatch, installDismissWatch, installGlideKeys, installRecentsListener, installRunKeys, installShellKeys, installLabKeys } from "./shellKeys";
import { isLabKey, isRunChord, isRunKey } from "@mini/types/shellKeys";
import { installSwipeWatch } from "./swipes";
import { installNewWindowLinks } from "@mini/types/newWindowLinks";
import { installInk } from "./ink";
import { installTail, type TailWatch } from "./tail";
import { installFaultReporter } from "./faults";
import { watchThrown } from "./thrown";
import { makeCaptureArea, type CaptureAreaUi } from "./capture";
import { scrollView, VIEW_SCROLL } from "./viewScroll";
import { ACCESS_CHANGED, hearAccess, type AccessChange } from "./accessChange";
import { insertText, noteField, TEXT_INSERT } from "./textInsert";
import { noteTyped, TYPED_WORDS, typedWords } from "./typedWords";
import { placeView, positionView, VIEW_POSITION, VIEW_POSITION_SET } from "./viewPosition";

/** Which actions to list: those with these ids, and every action of these apps. Neither: all of them. */
export interface ActionsWanted { ids?: readonly string[]; apps?: readonly string[] }

export const actionsPath = (only?: ActionsWanted): string =>
  `/api/v1/actions?context=current${(["ids", "apps"] as const).map((k) => (only?.[k]?.length ? `&${k}=${only[k].map(encodeURIComponent).join(",")}` : "")).join("")}`;

export interface MiniEventMap {
  theme: Theme;
  context: Context;
  /** The organisation of this team workspace changed its look, or the view moved to another workspace (CONTRACT § 5 `team`); `mini.team` has the current one. */
  team: TeamLook | null;
  visibility: boolean;
  rect: FrameRect;
  settings: Record<string, unknown>;
  command: { name: string; args?: unknown };
  params: Record<string, unknown>;
  /** A view handler got an intent (CONTRACT § 3.8): at open (`init.view.params`) and on later hand-offs. */
  intent: IntentDelivery;
  /** The person moved this view to another slot (CONTRACT § 5 `slot`); `mini.view.slot` already shows it. */
  slot: Slot;
  /** The shell renewed the app token (CONTRACT § 5 `token`). The SDK already uses it for every later call and WebSocket; listen only to reopen sockets of your own. */
  token: { at: number };
  /** The shell's sidebar was shown or hidden (CONTRACT § 5 `sidebar`); `mini.sidebarVisible` has the current state. */
  sidebar: { visible: boolean };
  /** Who is looking at widgets changed (CONTRACT § 5 `audience`: locked, presenting, ...); `mini.audience` has the current state. */
  audience: AudienceContext;
  /** The Room the window is in changed (CONTRACT § 5 `room`; the Customs lab, Agent only); `mini.room` has the current one. */
  room: RoomContext | null;
  /** The person revoked this app's access on the map, or put it back (CONTRACT § 5 "Told when its access changes"; labs). Capability ids only. */
  access: AccessChange;
  /**
   * A frame of an off-screen page (CONTRACT § 3.6): the binary message as an `ArrayBuffer` (`MWF1` header, then the image)
   * when the host could carry it that way, otherwise the text event with base64 `data`.
   */
  "webview.frame": ArrayBuffer | MiniEvent;
}
/**
 * Which hand-off a `mini.onViewParams` listener is applying. `id`: the shell's id for it (pop-out windows; absent in
 * the main window): the same id may arrive again, so make applying it idempotent by `id`. `initial`: these are
 * `init.view.params`. `resume`: an earlier document already applied them (skip one-time effects). `redelivered`: an
 * earlier document may already have had this hand-off (it went away before answering).
 */
export interface ViewHandoff { id?: string; initial: boolean; resume: boolean; redelivered: boolean }
export type ViewParamsListener = (params: Record<string, unknown>, handoff: ViewHandoff) => void | Promise<void>;

/** How long a call the host refused for its token waits for a new one before it fails as it did. */
const TOKEN_WAIT_MS = 10_000;
const LOCAL_EVENTS = new Set(["theme", "context", "team", "visibility", "rect", "settings", "command", "params", "intent", "slot", "token", "sidebar", "audience", "room", "access"]);

/** Second argument of a `mini.handle` function: who is calling and under which org policy (`policy` is fetched only when the function declares this parameter). */
export interface UiHandlerCtx {
  actor: Actor;
  context: Context;
  /** The agent run, when the call belongs to one. */
  task?: string;
  /** Published org policy for this context (`{}` when none). */
  readonly policy: Readonly<Record<string, Record<string, unknown>>>;
}

export interface InvokeOptions {
  task?: string; waitMs?: number; context?: Context;
  /** The input carries text from these sites (TRUST-HOST.md Part 2): the host always asks, and offers only Allow once and Don't allow. */
  stain?: TrustStain;
  /** Run it only if the action changes nothing (`sideEffect: "none"`). Any other is `denied` with `detail.reason: "only_reads"`. An older host ignores this. */
  onlyReads?: boolean;
}
export interface InvokeOrWaitOptions extends InvokeOptions {
  /** Give up waiting for a person's decision after this long (default 10 minutes). */
  timeoutMs?: number;
  /** Stop waiting for a person's decision: the wait ends at once (not at the next long-poll) and the call throws `timeout`. */
  signal?: AbortSignal;
  /** Called once each time the call waits for a person's decision (a rule asks), with the request's id. */
  onPending?: (request: string) => void;
  /** Called when the person allowed it and the call is made again (after `onPending`). */
  onAllowed?: () => void;
}

export interface ReadyOptions {
  /** How long to wait for the shell's `init` (default 4000 ms). */
  timeoutMs?: number;
  /**
   * Development outside the shell: skip the handshake and use this init info. The host takes the caller's view from
   * the token alone (a token minted for a view, `POST /api/v1/apps/{id}/token {instance}`), so the SDK names a view to
   * the host (`X-Mini-Instance`) only when `view.instance` is given here, and it must then be the token's own view.
   * Without it nothing is claimed: a token minted for a view acts as that view, an unbound token as none (it may not
   * create pages: `host.webview` view-scoped ops need a view's token). `mintStandalone` makes a matching pair.
   */
  standalone?: Partial<InitInfo> & Pick<InitInfo, "hostUrl" | "token">;
}

export interface MintStandaloneOptions {
  /** The host, such as `http://127.0.0.1:7410`. */
  hostUrl: string;
  /**
   * A shell token (in `mini serve --dev`, `GET /api/v1/dev/shell-token` from the host's own origin or a native client).
   * Only a shell token may mint app tokens, so an app page cannot make itself a token for another view. Keep it in the
   * dev tooling (a script, the dev server): never put it into the app's bundle.
   */
  shellToken: string;
  /** The installed (or `mini dev link`ed) app the token is for. */
  appId: string;
  /** The view instance the token acts as (default `"dev"`). */
  instance?: string;
  /** The view id reported as `mini.view.id` (default `"main"`). */
  viewId?: string;
  fetch?: FetchLike;
}

/**
 * Mint an app token bound to one view and return it with the matching init info, ready for
 * `mini.ready({ standalone })`: the view the SDK reports and names to the host is exactly the token's own, so every
 * `host.webview` op (create, list, dialogs, page ops) passes the host's identity check.
 */
export async function mintStandalone(o: MintStandaloneOptions): Promise<NonNullable<ReadyOptions["standalone"]>> {
  const instance = o.instance ?? "dev";
  const f = o.fetch ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const host = new HostClient(o.hostUrl, o.shellToken, f);
  const minted = await host.request<{ token?: unknown }>("POST", `/api/v1/apps/${encodeURIComponent(o.appId)}/token`, { instance });
  if (typeof minted?.token !== "string" || !minted.token) throw new MiniApiError("internal", "The host did not return an app token.");
  return { hostUrl: host.hostUrl, token: minted.token, app: { id: o.appId, version: "0.0.0" }, view: { id: o.viewId ?? "main", instance, slot: "full-page" } };
}

/** Environment seams (replaced in tests; defaults come from `window`). */
export interface MiniEnv {
  bridge: BridgeEnv;
  fetch: FetchLike;
  WebSocket?: WSCtor;
  /**
   * Element receiving the `dark` class, the `data-material` attribute, the shell's accent and `data-contrast`, and from a
   * 1-shot `init` the kit's `data-motion` and `data-frame-hidden` (default `document.documentElement`).
   */
  root?: {
    classList: { toggle(c: string, on?: boolean): unknown };
    dataset?: Record<string, string | undefined>;
    style?: { setProperty(k: string, v: string): void; removeProperty(k: string): unknown; colorScheme?: string };
    setAttribute?(k: string, v: string): void;
    removeAttribute?(k: string): void;
  } | null;
  document?: Document;
  /** `matchMedia`, for `(prefers-contrast: more)` (default `window.matchMedia`, else the document's view). */
  matchMedia?: (query: string) => { matches: boolean; addEventListener?(type: "change", listener: () => void): void };
}

function defaultEnv(): MiniEnv {
  const g = globalThis as any;
  return {
    bridge: windowEnv(g.window),
    fetch: (u, i) => g.fetch(u, i),
    WebSocket: g.WebSocket,
    root: g.document?.documentElement ?? null,
    document: g.document,
    matchMedia: typeof g.matchMedia === "function" ? (q: string) => g.matchMedia(q) : undefined,
  };
}

/** At most this many Rooms, and items per Room, are read from a `room` message's `panes` (Customs). */
const MAX_ROOM_PANES = 50;
const MAX_ROOM_ITEMS = 400;
const ROOM_ITEM = /^[\x21-\x7e]{1,200}$/;
/** An item's entry id: no control characters and no space at either end (an Editor row's id is a path, which may hold spaces). */
const ROOM_ITEM_ID = /^(?!\s)[^\p{Cc}]{1,200}(?<!\s)$/u;

/** A `room` message's `panes`, kept only where well formed: undefined when nothing is left. */
function roomPanesOf(raw: unknown): RoomPanes[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RoomPanes[] = [];
  for (const p of raw.slice(0, MAX_ROOM_PANES)) {
    if (!p || typeof p !== "object") continue;
    const q = p as { id?: unknown; name?: unknown; items?: unknown };
    if (typeof q.id !== "string" || !q.id || q.id.length > 64 || !Array.isArray(q.items)) continue;
    const items = q.items.slice(0, MAX_ROOM_ITEMS).flatMap((x) => {
      const it = x as { app?: unknown; id?: unknown } | null;
      return it && typeof it === "object" && typeof it.app === "string" && typeof it.id === "string" && ROOM_ITEM.test(it.app) && ROOM_ITEM_ID.test(it.id) ? [{ app: it.app, id: it.id }] : [];
    });
    if (items.length) out.push({ id: q.id, name: typeof q.name === "string" ? q.name.slice(0, 200) : "", items });
  }
  return out.length ? out : undefined;
}

export function createMini(envOverride?: Partial<MiniEnv>) {
  if (!envOverride && typeof window !== "undefined") watchThrown(window); // before the app's code: what it throws later can be said
  nameShiftTab(); // an app without the kit, too: Shift+Tab is "Tab" for every key listener it adds after this
  let env: MiniEnv | null = envOverride && envOverride.bridge && envOverride.fetch ? (envOverride as MiniEnv) : null;
  const getEnv = (): MiniEnv => (env ??= { ...defaultEnv(), ...envOverride } as MiniEnv);
  /** Living seams: `mini.seam`, and the drops the SDK reports by itself (`watchDrops`, installed with the handshake). */
  const seam = makeSeam((payload) => bridge?.post("seam.crossed", payload), Date.now, () => getEnv().document, (payload) => bridge?.post("seam.changed", payload));

  let bridge: Bridge | null = null;
  let client: HostClient | null = null;
  let state: InitInfo | null = null;
  /**
   * The view this document names to the host (`X-Mini-Instance`, and `viewInstance` on `webview.create`): the shell's
   * `init.view.instance`, or in standalone mode only an instance the caller gave (the token's own view). Never a
   * placeholder: the host refuses a header that disagrees with the token's view.
   */
  let claimedInstance: string | undefined;
  /** The window this document is in, as the shell said it (`host.fs` `watch`). */
  let shownIn: { id: string; load: string } | undefined;
  let readyPromise: Promise<InitInfo> | null = null;
  /** The layout editor wired to this document's bridge (none in standalone mode or without a DOM). */
  let layoutEdit: LayoutEditConnection | null = null;
  let stopSelection: (() => void) | null = null;
  let stopSeamLift: (() => void) | null = null;
  let stopSeamDrops: (() => void) | null = null;
  let stopShellKeys: (() => void) | null = null;
  let stopLinks: (() => void) | null = null;
  let firstFocusOn = false;
  let stopGlideKeys: (() => void) | null = null;
  let stopDismissWatch: (() => void) | null = null;
  let stopChromeWatch: (() => void) | null = null;
  let stopLabKeys: (() => void) | null = null;
  let stopRunKeys: (() => void) | null = null;
  let appKeys: AppKeysRuntime | null = null;
  let stopSwipes: (() => void) | null = null;
  let stopInk: (() => void) | null = null;
  let tail: TailWatch | null = null;
  let stopFaults: (() => void) | null = null;
  /** Settles the first time `ready()` succeeds: what waits for the host without starting the handshake itself. */
  let markReady!: () => void;
  const readied = new Promise<void>((r) => { markReady = r; });
  let events: EventBus | null = null;
  let muxEvents: MultiplexedEvents | null = null;
  let settingsRevision = 0;
  const local = new Map<string, Set<(v: any) => void>>();
  const handlers = new Map<string, (input: unknown, ctx: UiHandlerCtx) => unknown | Promise<unknown>>();
  let handlerStartup: Promise<void> | undefined;
  /** The init params' intent goes to the first `intent` listener only once. */
  let initialIntentSeen = false;
  /** `init.view.params` as the shell sent them (`mini.view.params` moves on with each hand-off, even a held one). */
  let initParams: unknown;

  const notReady = () => new MiniApiError("not_ready", "mini is not ready yet: `await mini.ready()` before using it.");
  const need = (): InitInfo => { if (!state) throw notReady(); return state; };
  const http = (): HostClient => { if (!client) throw notReady(); return client; };
  /** Is the shell's sidebar on screen? Unknown (assumed shown) until the shell says. */
  let sidebarVisible = true;
  /** The Room the window is in (the Customs lab); null until the shell says, and always for apps it does not tell. */
  let room: RoomContext | null = null;
  /** The organisation this team workspace belongs to; null in a personal one, and with a shell that does not say. */
  let team: TeamLook | null = null;
  /** Who is looking at widgets (locked, presenting, ...). Not locked, not presenting until the shell says. */
  let audience: AudienceContext = {};
  /** Is this view on screen, as the shell last said (assumed so until it does). */
  let shown = true;
  /** Hears each change of `shown` (hiddenFocus.ts). */
  let tellFocus: (shown: boolean) => void = () => {};
  const emit = <K extends keyof MiniEventMap>(k: K, v: MiniEventMap[K]) => local.get(k)?.forEach((cb) => { try { cb(v); } catch (e) { console.error("[mini] listener failed", e); } });

  /** Liquid Glass sets `data-material="liquid"` on the root so an app's own CSS can follow; Classic removes it. */
  function applyTheme(t: Theme, material: Material | undefined) {
    const root = getEnv().root;
    root?.classList.toggle("mini", true);
    root?.classList.toggle("dark", t === "dark");
    // The boot script wrote it on the root for the first frame (vite.ts), where the kit's own rule can't change it. Left as it was, a
    // page whose theme changed keeps the old scheme: its see-through parts and native controls stay light in the dark.
    if (root?.style?.colorScheme) root.style.colorScheme = t;
    if (!root?.dataset) return;
    if (material) root.dataset.material = material; else delete root.dataset.material;
  }

  /**
   * The accent chosen in the shell (CONTRACT § 5 `accent`): a validated colour for the current theme, or null for the system
   * accent. Written as custom properties on the root, so the kit's buttons, selection and focus rings follow; null (or a
   * shell that never sends it) removes them and the kit's own accent stands. Anything that is not a plain colour is ignored.
   */
  const ACCENT_PROPS = ["--sys-accent", "--accent", "--focus-ring"] as const;
  function applyAccent(m: Envelope) {
    const style = getEnv().root?.style;
    if (!style || typeof style.setProperty !== "function") return;
    if (m.accent === null) { for (const p of [...ACCENT_PROPS, "--on-accent", "--accent-fill"]) style.removeProperty(p); return; }
    const c = parseAccentColor(m.accent);
    if (!c) return;
    for (const p of ACCENT_PROPS) style.setProperty(p, c);
    // An accent sent with its ink is a pair the shell checked (4.5:1), so text sits on that accent as it is. Without one,
    // the kit works out both: white ink on the accent deepened as far as white needs (tokens.css --accent-fill).
    const on = parseAccentColor(m.onAccent);
    if (on) { style.setProperty("--on-accent", on); style.setProperty("--accent-fill", c); }
    else { style.removeProperty("--on-accent"); style.removeProperty("--accent-fill"); }
  }

  /**
   * Increase contrast chosen in the shell (CONTRACT § 5 `contrast`): `"more"` sets `data-contrast="more"` on the root, so the
   * kit's `html[data-contrast="more"]` block applies whatever the system says; null removes it and the kit's
   * `prefers-contrast` media query decides again. Any other value is ignored.
   */
  function applyContrast(m: Envelope, deferPaint = false) {
    const root = getEnv().root;
    const c = parseContrast(m.contrast);
    if (!root || c === undefined || typeof root.setAttribute !== "function" || typeof root.removeAttribute !== "function") return;
    if (c === "more") root.setAttribute("data-contrast", "more"); else root.removeAttribute("data-contrast");
    if (!deferPaint) paintLook();
  }

  /**
   * `shell.chords`: which held chords the shell keeps for itself. `glide: true` (the shell's Glide lab is on) starts
   * forwarding Control+Tab from this frame; anything else stops it and takes the listener off, so with the lab off, or
   * in a shell that never sends this, Ctrl+Tab is the app's own key and nothing listens for it.
   *
   * `dismiss: true` (the shell shows a note that goes on Escape or any press) starts saying `shell.dismiss` for an Escape
   * or a pointer press here, the kind only; `false` stops it and takes those listeners off, and a message
   * without the field (Glide's own, when its lab turns) leaves it as it was.
   */
  function applyShellChords(m: Envelope) {
    const doc = getEnv().document;
    const can = !!bridge && !!doc?.defaultView;
    if (m.glide === true && bridge && doc && can) stopGlideKeys ??= installGlideKeys(bridge, doc);
    else { stopGlideKeys?.(); stopGlideKeys = null; }
    if (typeof m.dismiss !== "boolean") return;
    if (m.dismiss && bridge && doc && can) stopDismissWatch ??= installDismissWatch(bridge, doc);
    else { stopDismissWatch?.(); stopDismissWatch = null; }
  }

  /**
   * `shell.keys`: the lab keys the shell keeps in this frame right now (the cue sheet's ⌘⇧G, the Commons' ⌘⇧H, the desk's ⌘⇧D, each only
   * while its lab is on and this app does not use the key itself). The listener is replaced by one for exactly that list; an empty or
   * malformed list takes it off, so with those labs off, or in a shell that never sends this, the keys are the app's own.
   */
  function applyShellKeys(m: Envelope) {
    const doc = getEnv().document;
    stopLabKeys?.(); stopLabKeys = null;
    const keys = Array.isArray(m.keys) ? [...new Set(m.keys.filter(isLabKey))] : [];
    if (!keys.length || !bridge || !doc?.defaultView) return;
    stopLabKeys = installLabKeys(bridge, doc, keys);
  }

  /**
   * `shell.runkeys`: the shell's run keys (workspace jumps, Make a stack, full screen) it keeps in this frame right now. As with
   * `shell.keys`, the listener is replaced by one for exactly that list and an empty or malformed list takes it off.
   */
  function applyShellRunKeys(m: Envelope) {
    const doc = getEnv().document;
    stopRunKeys?.(); stopRunKeys = null;
    const keys = Array.isArray(m.keys) ? [...new Set(m.keys.filter(isRunKey))] : [];
    // A key the person moved comes as a chord; at most as many as the shell has run keys, so a long list is malformed and ignored.
    const chords = Array.isArray(m.chords) && m.chords.length <= 32 ? m.chords.filter(isRunChord) : [];
    if ((!keys.length && !chords.length) || !bridge || !doc?.defaultView) return;
    stopRunKeys = installRunKeys(bridge, doc, keys, { chords });
  }

  /**
   * `shell.appkeys`: the keys of this app a person moved in Settings, all of them each time (./appKeys.ts). A malformed list is none, so
   * the app's own keys work.
   */
  function applyShellAppKeys(moves: unknown) {
    const list = Array.isArray(moves) && moves.length <= APP_KEY_MOVES ? moves : [];
    appKeys?.set(list.every(isAppKeyMove) ? list : []);
  }

  /** `shell.recents {act}`: the Browser's Ctrl+Tab list heard from the shell (the keyboard is in the shell or on a native page). */
  function applyShellRecents(m: Envelope) {
    const doc = getEnv().document;
    if (doc?.defaultView) installRecentsListener(doc).run(m.act);
  }

  /**
   * `shell.chrome`: Chrome on demand (the shell's lab `labs.chromeond`). `watch: true` starts telling the shell, kinds only,
   * when the person types or reads in this frame (`shell.busy`); anything else stops it and takes the listeners off, so with
   * the lab off, or in a shell that never sends this, nothing here listens.
   */
  function applyShellChrome(m: Envelope) {
    const doc = getEnv().document;
    if (m.watch !== true || !bridge || !doc?.defaultView) { stopChromeWatch?.(); stopChromeWatch = null; return; }
    stopChromeWatch ??= installChromeWatch(bridge, doc);
  }

  /**
   * `shell.swipes`: the shell's phone or tablet shell (labs.phoneshell, labs.tabletrooms) is on at those widths and wants to hear
   * of a pane or room swipe that starts over this page. `watch: true` starts following touches here (`installSwipeWatch`, which
   * leaves alone any touch the app took for itself and says only the direction, `shell.swipe`); anything else stops it and takes
   * the listeners off, so with both labs off, at other widths, or in a shell that never sends this, nothing here listens.
   */
  function applyShellSwipes(m: Envelope) {
    const doc = getEnv().document;
    if (m.watch !== true || !bridge || !doc?.defaultView) { stopSwipes?.(); stopSwipes = null; return; }
    stopSwipes ??= installSwipeWatch(bridge, doc);
  }

  /**
   * `ink.watch`: Circle it (the shell's lab `labs.circleit`). `on: true` starts forwarding pen strokes from this frame as
   * points only (`ink.stroke`, @mini/types/ink); anything else stops it and takes the listeners off, so with the lab off, or
   * in a shell that never sends this, the pen is the app's as it always was.
   */
  function applyInkWatch(m: Envelope) {
    const doc = getEnv().document;
    if (m.on !== true || !bridge || !doc?.defaultView) { stopInk?.(); stopInk = null; return; }
    stopInk ??= installInk(bridge, doc);
  }

  /** Pointer tail (the shell's lab `labs.pointertail`, ./tail): positions forwarded only while the shell asks. */
  function applyTailWatch(m: Envelope) {
    const doc = getEnv().document;
    if (m.on !== true || !bridge || !doc?.defaultView) { tail?.stop(); tail = null; return; }
    tail ??= installTail(bridge, doc);
    tail.quiet(m.quiet === true);
  }

  /**
   * Text size, density and Reduce transparency chosen in the shell (CONTRACT § 5 `appearance`): `textScale` is written as
   * `--text-scale` on the root (the kit's type tokens are multiples of it), `density: "compact"` as `data-density="compact"`
   * and `transparency: "reduced"` or `"full"` as `data-transparency` and `iconPack: "classic"` as `data-icon-pack`, the attributes the kit reads; null removes each, so the
   * design size, comfortable density and the system's own transparency setting stand. A field that is absent or not one of
   * those values leaves what the root has.
   */
  function applyAppearance(m: Envelope) {
    const root = getEnv().root;
    if (!root) return;
    const style = root.style;
    const scale = parseTextScale(m.textScale);
    if (scale !== undefined && style && typeof style.setProperty === "function") {
      if (scale === null || scale === 1) style.removeProperty("--text-scale"); else style.setProperty("--text-scale", String(scale));
    }
    if (typeof root.setAttribute !== "function" || typeof root.removeAttribute !== "function") return;
    const d = parseDensity(m.density);
    if (d === "compact") root.setAttribute("data-density", "compact"); else if (d === null) root.removeAttribute("data-density");
    const t = parseTransparency(m.transparency);
    if (t === "reduced" || t === "full") root.setAttribute("data-transparency", t); else if (t === null) root.removeAttribute("data-transparency");
    const icons = parseIconPack(m.iconPack);
    if (icons === "classic") root.setAttribute("data-icon-pack", "classic"); else if (icons === null) root.removeAttribute("data-icon-pack");
  }

  /**
   * The theme pack chosen in the shell (CONTRACT § 5 `pack`): the pack's colours and radii for the current theme, written as
   * custom properties on the root so the kit follows. Each message replaces the last: a property the new one does not name
   * is removed, and null removes them all. The accent is not part of it; it comes in `accent` as before. Where a pack
   * places the app's main field is written as `data-pack-field` on the root (`top`, `bottom` or `island`), for the app's own
   * stylesheet to follow, and removed when the pack places nothing. The shell no longer sends `layout`: this is kept for third-party
   * apps on older shells, and Mini's own apps no longer read `data-pack-field`. Which frame is on is written as
   * `data-pack-frame` (a lowercase word), removed for no pack, the classic frame or a word that is not one.
   */
  let packProps: string[] = [];
  function applyPack(m: Envelope, deferPaint = false) {
    const style = getEnv().root?.style;
    const tokens = parsePackTokens(m.tokens);
    if (!style || tokens === undefined || typeof style.setProperty !== "function") return;
    const next = Object.keys(tokens ?? {}).map((k) => `--${k}`);
    for (const p of packProps) if (!next.includes(p)) style.removeProperty(p);
    for (const [k, v] of Object.entries(tokens ?? {})) style.setProperty(`--${k}`, v);
    packProps = next;
    const root = getEnv().root;
    if (root?.dataset) { const { field } = parsePackLayout(m.layout); if (field) root.dataset.packField = field; else delete root.dataset.packField; }
    if (root?.dataset) { const frame = parsePackFrame(m.frame); if (frame) root.dataset.packFrame = frame; else delete root.dataset.packFrame; }
    applyLook(m.look, deferPaint);
  }

  /**
   * The compiled look of the pack in force (the `pack` message's `look`, validated by `parseLook` when that message or bundle
   * arrives, `null` for none). Kept while high contrast is on, so leaving it restores the look without a new `pack` message.
   */
  let lastLook: WireLook | null = null;
  let lookWatched = false;
  let lookPropsSet: Set<string> | null = null;
  let lookHasAttr = false;
  const HIGH_CONTRAST = "(prefers-contrast: more)";
  function highContrastQuery() {
    const e = getEnv();
    const view = e.document?.defaultView;
    const mm = e.matchMedia ?? (typeof view?.matchMedia === "function" ? (q: string) => view.matchMedia(q) : undefined);
    return typeof mm === "function" ? mm(HIGH_CONTRAST) : undefined;
  }

  /** A new `pack` message or bundle: remember its look (stored even when null), then paint it. A `look` that is absent clears. */
  function applyLook(raw: unknown, deferPaint = false) {
    lastLook = parseLook(raw);
    if (!lookWatched) {
      const q = highContrastQuery();
      if (q && typeof q.addEventListener === "function") { q.addEventListener("change", paintLook); lookWatched = true; }
    }
    if (!deferPaint) paintLook();
  }

  /**
   * Steps 1 to 4 of the look on the stored `lastLook`, without parsing again: clear every `--c-*` the look can set (the names in
   * `LOOK_PROPS`, so an app's own `--c-foo` survives) and `data-look`; under high contrast (`data-contrast="more"` or the media
   * query) stop there, because an inline value on the root would beat the kit's own contrast rules; else set the variables and
   * `data-look` (the marks joined by a space, empty when there are none). Also run when `contrast` changes or the media query does.
   */
  function paintLook() {
    const root = getEnv().root;
    const style = root?.style;
    if (!root || !style || typeof style.removeProperty !== "function") return;
    // Detect whether mini-boot.js or prior code wrote a look onto root before our first paintLook().
    // Real browser CSSStyleDeclaration always has getPropertyValue; if a mock lacks it, clear once conservatively.
    const getProp = (style as unknown as { getPropertyValue?: (k: string) => string }).getPropertyValue;
    const prePainted = lookPropsSet === null
      && (typeof getProp !== "function"
        || (typeof (root as unknown as { hasAttribute?: (k: string) => boolean }).hasAttribute === "function"
          && (root as unknown as { hasAttribute: (k: string) => boolean }).hasAttribute("data-look"))
        || (typeof (root as unknown as { getAttribute?: (k: string) => string | null }).getAttribute === "function"
          && (root as unknown as { getAttribute: (k: string) => string | null }).getAttribute("data-look") !== null)
        || LOOK_PROPS.some((p) => getProp.call(style, p) !== ""));
    const highContrast = root.dataset?.contrast === "more" || !!highContrastQuery()?.matches;
    const look = highContrast ? null : lastLook;
    if (!look) {
      if (prePainted) {
        for (const p of LOOK_PROPS) style.removeProperty(p);
      } else if (lookPropsSet && lookPropsSet.size > 0) {
        for (const p of lookPropsSet) style.removeProperty(p);
        lookPropsSet.clear();
      }
      if (prePainted || lookHasAttr) {
        if (typeof root.removeAttribute === "function") root.removeAttribute("data-look");
        lookHasAttr = false;
      }
      lookPropsSet ??= new Set();
      return;
    }
    const nextKeys = new Set<string>();
    for (const k of Object.keys(look.c)) nextKeys.add(`--c-${k}`);
    if (prePainted) {
      for (const p of LOOK_PROPS) if (!nextKeys.has(p)) style.removeProperty(p);
    } else if (lookPropsSet) {
      for (const p of lookPropsSet) if (!nextKeys.has(p)) style.removeProperty(p);
    }
    if (typeof style.setProperty === "function") {
      for (const [k, v] of Object.entries(look.c)) style.setProperty(`--c-${k}`, v);
    }
    lookPropsSet = nextKeys;
    if (typeof root.setAttribute === "function") {
      root.setAttribute("data-look", look.m.join(" "));
      lookHasAttr = true;
    }
  }

  /** Takes the `audience` message's payload. Returns false, and changes nothing, for anything that is not an object or unchanged. */
  let lastAudienceWire = "";
  function setAudience(a: unknown): boolean {
    if (!isRecord(a)) return false;
    const next: AudienceContext = {
      locked: a.locked === true, presenting: a.presenting === true,
      widgetsWhenLocked: a.widgetsWhenLocked === "hide" || a.widgetsWhenLocked === "show" ? a.widgetsWhenLocked : "redact",
      policy: audiencePolicyOf(a.policy),
    };
    const wire = JSON.stringify(next);
    if (wire === lastAudienceWire) return false;
    lastAudienceWire = wire;
    audience = next;
    return true;
  }

  /**
   * Takes a `room` payload: a Room with an id, the hallway (`hallway: true`, the lab on and no Room), or null. Returns
   * false, and changes nothing, when it is the same as before.
   */
  function setTeam(t: unknown): boolean {
    const next: TeamLook | null = !isRecord(t) || typeof t.name !== "string" || !t.name ? null : {
      name: t.name,
      ...(typeof t.color === "string" && /^#[0-9a-f]{6}$/i.test(t.color) ? { color: t.color } : {}),
      ...(typeof t.logoSvg === "string" && /^\s*<(svg|\?xml)[\s/>]/.test(t.logoSvg) ? { logoSvg: t.logoSvg } : {}),
    };
    if (next?.name === team?.name && next?.color === team?.color && next?.logoSvg === team?.logoSvg) return false;
    team = next;
    return true;
  }

  function setRoom(r: unknown): boolean {
    const base: RoomContext | null = !isRecord(r) ? null
      : typeof r.id === "string" && r.id ? { id: r.id, name: typeof r.name === "string" ? r.name : "" }
      : r.hallway === true ? { id: "", name: "", hallway: true }
      : null;
    // Customs, walls on panes: what each Room holds, by app and entry id. Anything malformed is left out.
    const panes = base && isRecord(r) ? roomPanesOf(r.panes) : undefined;
    const next: RoomContext | null = base && panes ? { ...base, panes } : base;
    const wire = (x: RoomContext | null) => (x ? JSON.stringify([x.id, x.name, !!x.hallway, x.panes ?? null]) : "");
    if (wire(next) === wire(room)) return false;
    room = next;
    return true;
  }

  /**
   * A 1-shot `init` (protocol `InitBundle`): what the shell would otherwise post right behind `init`, read from `init` itself,
   * so the first frame is final. Each field goes through the code its own message does, and a field that is absent changes
   * nothing. State is set here, before `ready()` resolves. The events those messages raise (`visibility`, `sidebar`,
   * `audience`, `lifecycle`) go out one task later, which is when the separate messages used to arrive: a listener added
   * right after `await mini.ready()` hears them as before.
   */
  function applyInitBundle(m: Envelope) {
    if ("accent" in m) applyAccent(m);
    const hasContrast = "contrast" in m;
    const hasPack = "packTokens" in m;
    if (hasContrast) applyContrast(m, hasPack);
    if ("textScale" in m || "density" in m || "transparency" in m || "iconPack" in m) applyAppearance(m);
    if (hasPack) applyPack({ ...m, tokens: m.packTokens, layout: m.packLayout, look: m.packLook }, false);
    // The kit reads these two attributes (`data-motion`, `data-frame-hidden`); it sets and clears them itself from `motion` and `visibility` messages.
    const root = getEnv().root;
    if (root && typeof root.setAttribute === "function" && typeof root.removeAttribute === "function") {
      if (m.motion === "full" || m.motion === "reduced") root.setAttribute("data-motion", m.motion);
      else if (m.motion === "system") root.removeAttribute("data-motion");
      if (m.motion === "reduced" && m.off === true) root.setAttribute("data-motion-off", "");
      else if (m.motion !== undefined) root.removeAttribute("data-motion-off");
      if (m.visible === false) root.setAttribute("data-frame-hidden", "");
    }
    if (m.layoutOverrides !== undefined) layoutEdit?.runtime.handle({ type: "layoutEdit.apply", overrides: m.layoutOverrides } as LayoutEditToApp);
    if (typeof m.eventsConnected === "boolean") muxEvents?.setConnected(m.eventsConnected);
    const tell: (() => void)[] = [];
    if (typeof m.sidebarVisible === "boolean" && m.sidebarVisible !== sidebarVisible) {
      sidebarVisible = m.sidebarVisible;
      tell.push(() => emit("sidebar", { visible: sidebarVisible }));
    }
    if (setAudience(m.audience)) tell.push(() => emit("audience", audience));
    if ("team" in m && setTeam(m.team)) tell.push(() => emit("team", team));
    if ("room" in m && setRoom(m.room)) tell.push(() => emit("room", room));
    if (typeof m.visible === "boolean" && m.visible !== shown) { shown = m.visible; tellFocus(shown); tell.push(() => emit("visibility", shown)); }
    if (setLifecycle(m.lifecycle)) tell.push(notifyLifecycle);
    // Each one reads the state as it stands then, so a change the shell posts in between is not undone.
    if (tell.length > 0) setTimeout(() => { for (const f of tell) f(); }, 0);
  }

  /** Bridge listeners registered before the bridge exists (`mini.collab`); attached in `wire`. */
  const bridgeSubs: [string, (m: Envelope) => void][] = [];

  /** "Change it by pointing": the app's named parts (`mini.point`), and what ⌘, pressed here tells the shell about them. */
  const pointRt = makePoint({
    onBridge: (type, cb) => { bridgeSubs.push([type, cb]); if (state && bridge) bridge.on(type, cb); },
    post: (type, payload) => bridge?.post(type, payload),
    // Naming parts watches the document; where there is no window yet (a test outside a DOM) there is none to watch.
    getDocument: () => (env || typeof window !== "undefined" ? getEnv().document : undefined),
  });
  // The bar knows the pane: dry runs of this app's actions, drawn in its own pane while the command bar is open over it.
  const barRt = makeBar({
    onBridge: (type, cb) => { bridgeSubs.push([type, cb]); if (state && bridge) bridge.on(type, cb); },
    post: (type, payload) => bridge?.post(type, payload),
  });

  function wire(b: Bridge) {
    for (const [type, cb] of bridgeSubs) b.on(type, cb);
    // Phone as a remote hand (labs): every frame answers the shell's `hand.at` / `hand.press` by itself (./hand, CONTRACT § 5).
    listenHand({ onBridge: (type, cb) => b.on(type, cb), post: (type, payload) => b.post(type, payload), getDocument: () => getEnv().document });
    b.on("theme", (m) => {
      if (m.theme !== "light" && m.theme !== "dark") return;
      const s = need();
      s.theme = m.theme;
      if (m.material === "liquid") s.material = "liquid"; else delete s.material;
      applyTheme(m.theme, s.material);
      emit("theme", m.theme);
    });
    b.on("context", (m) => {
      if (!isRecord(m.context)) return;
      const next = m.context as unknown as Context;
      const cur = need().context;
      if (
        cur &&
        cur.workspace === next.workspace &&
        cur.account === next.account &&
        cur.org === next.org &&
        cur.project === next.project
      ) return;
      need().context = next;
      kvApi.invalidate?.();
      emit("context", next);
    });
    b.on("visibility", (m) => {
      const next = !!m.visible;
      if (next === shown) return;
      shown = next;
      tellFocus(shown);
      if (shown) kvApi.invalidate?.();
      emit("visibility", shown);
    });
    b.on("sidebar", (m) => {
      if (typeof m.visible !== "boolean" || m.visible === sidebarVisible) return;
      sidebarVisible = m.visible;
      emit("sidebar", { visible: m.visible });
    });
    b.on("audience", (m) => { if (setAudience(m.audience)) emit("audience", audience); });
    b.on("appRecords.changed", (m) => { appRecords.changed(m as { app?: unknown; table?: unknown }); appPins.changed(); });
    b.on("team", (m) => { if (setTeam(m.team)) emit("team", team); });
    b.on("room", (m) => { if (setRoom(m.room)) emit("room", room); });
    b.on("rect", (m) => emit("rect", frameRect(m)));
    b.on("shared.info", (m) => shared.heard(m));
    b.on("shared.changed", (m) => shared.changed(m));
    b.on("phone.press", (m) => phone.heard(m));
    b.on("words", (m) => words.heard(m));
    b.on("settings", (m) => { if (isRecord(m.settings)) { settingsRevision++; need().settings = m.settings; emit("settings", m.settings); } });
    b.on("command", (m) => void onCommand(b, m));
    b.on("slot", (m) => {
      if (typeof m.slot !== "string" || !SLOTS.has(m.slot)) return;
      const slot = m.slot as Slot;
      if (need().view.slot === slot) return;
      need().view = { ...need().view, slot };
      emit("slot", slot);
    });
    // Tokens last 24 h and the shell pushes a new one about an hour before the old one expires, or as soon as the computer is awake. A view that stays open
    // keeps its host access only if the new token replaces the old one for fetch and for every later WebSocket, and the
    // live events socket (opened with the old token) moves over.
    b.on("token", (m) => {
      if (typeof m.token !== "string" || m.token.length < 8 || !client) return;
      client.setToken(m.token);
      need().token = m.token;
      kvApi.invalidate?.();
      events?.reconnect();
      emit("token", { at: Date.now() });
    });
    b.on("host.event", (m) => {
      const ev = m.event as { type?: unknown; key?: unknown } | undefined;
      if (ev?.type === "storage.changed") kvApi.invalidate?.(typeof ev.key === "string" ? ev.key : undefined);
      muxEvents?.deliver(m.event);
    });
    b.on("host.frame", (m) => { muxEvents?.deliverFrame(m.data); });
    b.on("events.status", (m) => { muxEvents?.setConnected(m.connected === true); });
  }

  /** Run context for a `handler: "ui"` action (CONTRACT § 4 "Run context in handlers"). The shell may pass `actor`,
   *  `context` and `task` beside `args`; without `actor` it is the agent when there is a `task`, otherwise the person. */
  async function handlerCtx(m: Envelope, wantPolicy: boolean): Promise<UiHandlerCtx> {
    const task = typeof m.task === "string" && m.task ? m.task : undefined;
    const actor: Actor = isRecord(m.actor) && typeof m.actor.kind === "string"
      ? (m.actor as unknown as Actor)
      : task ? { kind: "agent", runId: task, appId: "" } : { kind: "user" };
    const context = isRecord(m.context) ? (m.context as unknown as Context) : (state?.context ?? { workspace: "" });
    let policy: Record<string, Record<string, unknown>> = {};
    if (wantPolicy && client) {
      const query = new URLSearchParams({ workspace: context.workspace });
      for (const key of ["account", "org", "project"] as const) {
        if (context[key]) query.set(key, context[key]);
      }
      try { policy = (await client.request<OrgPolicyInfo>("GET", `/api/v1/policy?${query}`)).policy ?? {}; } catch { /* no policy: nothing is restricted */ }
    }
    return { actor, context, ...(task ? { task } : {}), policy: Object.freeze(policy) as UiHandlerCtx["policy"] };
  }

  // ---- `view.params` waits for its consumer
  // A hand-off can reach a view between its `init` and the moment the app installs its listener (a pop-out window posts
  // its queued hand-offs right after `init`). Emitting it then would reach no one, and answering it would tell the shell
  // it was received. So a `view.params` that no one consumes yet (no `params` listener, no `intent` listener for an
  // intent, no `mini.handle("view.params")`) is held, unanswered and not applied to `mini.view.params`, and dispatched in
  // order when a consumer subscribes. A view that never subscribes never answers: the shell calls that unconfirmed.
  const MAX_HELD_PARAMS = 64;
  const heldParams: { b: Bridge; m: Envelope; seq: number }[] = [];
  // `mini.view.params` follows arrival order: each `view.params` gets a number when it arrives, and the property only
  // ever moves forward. A held one (already on the property) dispatched later must not set it back to older params.
  let paramsArrived = 0;
  let paramsShown = 0;
  const showParams = (params: Record<string, unknown>, seq: number) => {
    if (seq < paramsShown) return;
    paramsShown = seq;
    need().view.params = params;
  };
  const paramsOf = (m: Envelope) => (isRecord(m.args) ? m.args.params : undefined);
  // `mini.onViewParams` listeners: they *apply* a hand-off, and the answer waits for them (explicit completion).
  const applyListeners = new Set<ViewParamsListener>();
  const HANDOFF_ID = /^[A-Za-z0-9_-]{1,64}$/;
  // One hand-off at a time, in arrival order (the init's first): a listener never sees a later hand-off while it is
  // still applying an earlier one, so it cannot decide on a state the earlier one is about to change.
  let applyChain: Promise<unknown> = Promise.resolve();
  function applyHandoff(params: Record<string, unknown>, handoff: ViewHandoff, to: Iterable<ViewParamsListener>): Promise<string | undefined> {
    const fns = [...to];
    const run = applyChain.then(async () => {
      const results = await Promise.allSettled(fns.map(async (fn) => fn(params, handoff)));
      const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (!failed) return undefined;
      console.error("[mini] view.params listener failed", failed.reason);
      return failed.reason instanceof Error ? failed.reason.message : String(failed.reason);
    });
    applyChain = run.catch(() => {});
    return run;
  }
  // `init.view.params` go to every listener that subscribes. Listeners that subscribe in one turn (before `ready`
  // resolved, or together after it) are applied as one batch, and the init's hand-off is reported done (`handoff.done`)
  // only once every batch started before that report has settled: one consumer finishing must not complete the
  // hand-off for another that is still applying it. Any failure makes the report `ok: false`. A listener that
  // subscribes after the report still gets the params, but cannot hold back a hand-off that is already complete.
  let initDoneSent = false;
  let initFailed = false;
  const initPending = new Set<ViewParamsListener>();
  const initRuns = new Set<Promise<string | undefined>>();
  let initFlushQueued = false;
  function deliverInit(fn: ViewParamsListener) {
    initPending.add(fn);
    if (initFlushQueued) return;
    initFlushQueued = true;
    queueMicrotask(flushInit);
  }
  function flushInit() {
    initFlushQueued = false;
    const fns = [...initPending].filter((fn) => applyListeners.has(fn));
    initPending.clear();
    const s = state;
    if (!s || !fns.length) return;
    const handoff = s.view.handoff;
    const params = initParams;
    const run = isRecord(params)
      ? applyHandoff(params, { ...(handoff ? { id: handoff } : {}), initial: true, resume: s.view.resume === true, redelivered: false }, fns)
      : Promise.resolve(undefined);
    initRuns.add(run);
    void run.then((error) => {
      initRuns.delete(run);
      if (error !== undefined) initFailed = true;
      if (initRuns.size || initDoneSent || !handoff || state !== s) return;
      initDoneSent = true;
      bridge?.post("handoff.done", { handoff, ok: !initFailed });
    });
  }
  const awaitingInit: ViewParamsListener[] = [];
  /**
   * Whether the shell was told this document completes handoffs (`hello.handoff`, then `handoff.mode`). It must match
   * whether there is a `mini.onViewParams` listener: an app without one only *receives* a handoff (its answer is a
   * receipt), and advertising completion for it would make the shell redeliver an init it never completes and count
   * receipts of moves as applied.
   */
  let advertised = false;
  function announceMode() {
    const complete = applyListeners.size > 0;
    if (!state || !bridge || complete === advertised) return;
    advertised = complete;
    bridge.post("handoff.mode", { complete });
  }

  function consumesParams(m: Envelope): boolean {
    if (handlers.has("view.params") || (local.get("params")?.size ?? 0) > 0 || applyListeners.size > 0) return true;
    return !!intentOf(paramsOf(m)) && (local.get("intent")?.size ?? 0) > 0;
  }
  let heldFlush = false;
  function flushHeldParams() {
    if (heldFlush || !heldParams.length) return;
    heldFlush = true;
    queueMicrotask(() => {
      heldFlush = false;
      while (heldParams.length && consumesParams(heldParams[0].m)) {
        const { b, m, seq } = heldParams.shift()!;
        void dispatchCommand(b, m, "view.params", seq);
      }
    });
  }

  async function onCommand(b: Bridge, m: Envelope) {
    const name = String(m.name ?? "");
    // Mini opens a shared item: `mini.shared.onOpen` hears it, and no other listener, which was not written for a teammate's word.
    const sharedKey = name === "view.params" ? sharedKeyOf(paramsOf(m)) : null;
    if (sharedKey !== null) {
      shared.open(sharedKey);
      if (m.id) b.reply(m.id, "commandResult", { output: { received: true, applied: true } });
      return;
    }
    emit("command", { name, args: m.args });
    const seq = name === "view.params" ? ++paramsArrived : 0;
    if (name === "view.params" && (heldParams.length || !consumesParams(m))) {
      // `mini.view.params` is the latest params at once, as before this hold existed (apps that read the property after
      // a `command` event); only the events and the answer wait for a consumer.
      const params = paramsOf(m);
      if (isRecord(params) && state) showParams(params, seq);
      // Behind earlier held ones too, so hand-offs keep their order.
      heldParams.push({ b, m, seq });
      if (heldParams.length > MAX_HELD_PARAMS) heldParams.shift(); // the oldest goes unanswered (the shell times it out)
      flushHeldParams();
      return;
    }
    await dispatchCommand(b, m, name, seq);
  }

  async function dispatchCommand(b: Bridge, m: Envelope, name: string, seq = 0) {
    if (name === "view.params") {
      const params = paramsOf(m);
      if (isRecord(params)) { showParams(params, seq); emit("params", params); }
      const it = intentOf(params);
      if (it) { initialIntentSeen = true; emit("intent", it); }
      if (!handlers.has(name)) {
        // With `mini.onViewParams` listeners the answer waits until they finished (`applied`: the shell may then stop
        // redelivering it). Without, a listener got it: that is all a receipt says, not that the app applied it.
        if (applyListeners.size && isRecord(params)) {
          const args = m.args as Record<string, unknown>;
          const id = typeof args.handoffId === "string" && HANDOFF_ID.test(args.handoffId) ? args.handoffId : undefined;
          const error = await applyHandoff(params, { ...(id ? { id } : {}), initial: false, resume: false, redelivered: args.redelivered === true }, applyListeners);
          if (m.id) b.reply(m.id, "commandResult", { output: { received: true, applied: error === undefined, ...(error ? { error: error.slice(0, 300) } : {}) } });
          return;
        }
        if (m.id) b.reply(m.id, "commandResult", { output: { received: true } });
        return;
      }
    }
    // Cold frames may install handlers in a first-render effect after the bridge handshake.
    // Share one startup deadline across misses so a frame fallback never waits per action.
    if (m.id && !handlers.has(name) && handlerStartup) await handlerStartup;
    const h = handlers.get(name);
    if (!h && name === VIEW_SCROLL) {
      // Passing paper's view-only lend: the SDK scrolls by itself, for every app (./viewScroll.ts).
      if (m.id) b.reply(m.id, "commandResult", { output: scrollView(getEnv().document, m.args) });
      return;
    }
    if (!h && name === ACCESS_CHANGED) {
      // What it can touch: the person revoked an area of this app, or put one back. The SDK hears it for every app (./accessChange.ts).
      const output = hearAccess(m.args, (change) => emit("access", change));
      if (m.id) b.reply(m.id, "commandResult", { output });
      return;
    }
    if (!h && name === TEXT_INSERT) {
      // A snippet or symbol picked in the command palette, put at the caret of this view's focused field (./textInsert.ts).
      // Only the shell's own ask: a run's call (an invocation, a task or an actor) is never typed into the page.
      const fromRun = m.invocation !== undefined || m.task !== undefined || m.actor !== undefined;
      if (m.id) b.reply(m.id, "commandResult", { output: fromRun ? { inserted: false } : insertText(getEnv().document, m.args) });
      return;
    }
    if (!h && name === TYPED_WORDS) {
      // The workspace of this view is gone: the person gets back what they had typed (./typedWords.ts). Never for a run's call.
      const fromRun = m.invocation !== undefined || m.task !== undefined || m.actor !== undefined;
      if (m.id) b.reply(m.id, "commandResult", { output: fromRun ? { text: "" } : typedWords(getEnv().document) });
      return;
    }
    if (!h && name === VIEW_POSITION) {
      // Passing paper: where the pane was being read goes with it. The SDK reads it by itself, for every app (./viewPosition.ts).
      if (m.id) b.reply(m.id, "commandResult", { output: positionView(getEnv().document) });
      return;
    }
    if (!h && name === VIEW_POSITION_SET) {
      // ...and the passed pane opens there, the first time another window shows it.
      const output = await placeView(getEnv().document, m.args);
      if (m.id) b.reply(m.id, "commandResult", { output });
      return;
    }
    if (!h) {
      if (m.id) b.reply(m.id, "commandResult", { error: { code: "not_found", message: `This view does not handle "${name}".` } satisfies MiniError });
      return;
    }
    let output: unknown, error: MiniError | undefined;
    try { output = (await h(m.args, await handlerCtx(m, h.length > 1))) ?? null; } catch (e) { error = toMiniError(e); }
    // A registered handler's error is final, even when it has the same code as an unhandled command.
    if (m.id) b.reply(m.id, "commandResult", error ? { error, handled: true } : { output });
    const invocation = typeof m.invocation === "string" ? m.invocation : undefined;
    if (invocation && client) {
      try { await client.request("POST", "/api/v1/actions/ui-result", { invocation, ...(error ? { error } : { output }) }); } catch (e) { console.error("[mini] could not report ui action result", e); }
    }
  }

  function ready(opts: ReadyOptions = {}): Promise<InitInfo> {
    if (readyPromise) return readyPromise;
    const e = getEnv();
    const p = (async () => {
      bridge = new Bridge(e.bridge);
      // On before the handshake: a shell that does not bundle them into `init` posts `accent`, `contrast` and `pack` right behind it, and they need nothing from `init`.
      bridge.on("accent", applyAccent);
      bridge.on("contrast", applyContrast);
      bridge.on("appearance", applyAppearance);
      bridge.on("pack", applyPack);
      // Glide's chord (the shell's lab `labs.glide`): listened for only while the shell says it keeps Control+Tab.
      bridge.on("shell.chords", applyShellChords);
      // The cue sheet's, the Commons' and the desk's keys (labs.cuesheet, labs.commons, labs.zoomout): forwarded only those the shell says it keeps here.
      bridge.on("shell.keys", applyShellKeys);
      // The shell's run keys and the recent-tabs list's steps (./shellKeys `RUN_KEYS`, `RECENT_ACTS`).
      bridge.on("shell.runkeys", applyShellRunKeys);
      bridge.on("shell.recents", applyShellRecents);
      // The app's own keys as the person has them: the listener is on before the app's, and idle until one is moved (./appKeys.ts).
      if (!opts.standalone && e.document?.defaultView && !appKeys) appKeys = installAppKeys(e.document);
      bridge.on("shell.appkeys", (m) => applyShellAppKeys(m.moves));
      // Chrome on demand (the shell's lab `labs.chromeond`): activity kinds told only while the shell asks.
      bridge.on("shell.chrome", applyShellChrome);
      // Pane and room swipes over this page (labs.phoneshell, labs.tabletrooms): followed only while the shell asks, direction only.
      bridge.on("shell.swipes", applyShellSwipes);
      // Circle it (the shell's lab `labs.circleit`): pen strokes forwarded, points only, only while the shell asks.
      bridge.on("ink.watch", applyInkWatch);
      // Pointer tail (the shell's lab `labs.pointertail`): where the pointer and the caret are, positions only, only while the shell asks.
      bridge.on("tail.watch", applyTailWatch);
      // The layout editor's runtime (docs/design/layout-editor/DESIGN.md): every SDK app supports it, no opt-in. Its handlers go
      // on before the handshake so an `apply` right behind `init` is never dropped; `layoutEdit.ready` goes out after `init`.
      if (!opts.standalone && e.document?.defaultView && !layoutEdit) {
        try { layoutEdit = connectLayoutEditLazy(bridge, { doc: e.document, owner: () => state?.app.id ?? "app" }); } catch (err) { console.error("[mini] layout editor unavailable", err); }
      }
      // The Lasso panel (docs/superpowers/specs/2026-11-26-lasso-design.md) needs to know what is selected in any app frame.
      if (!opts.standalone && e.document?.defaultView && !stopSelection) {
        const stopReport = installSelection(bridge, e.document), stopNoting = noteField(e.document), stopTyped = noteTyped(e.document);
        stopSelection = () => { stopReport(); stopNoting(); stopTyped(); };
        // Living seams: selected text says where it was made (the app's `mini.seam.place`, ids only), so a quote of it leads back there.
        selectionPlace(bridge, () => seam.placeNow());
      }
      // Living seams: the shell needs to know when this frame copies or starts a drag, to tell a paste from another pane from one from outside Mini.
      if (!opts.standalone && e.document?.defaultView && !stopSeamLift) stopSeamLift = installSeamLift(bridge, e.document, () => seam.placeNow(), (how) => seam.sourceNow(how));
      // Living seams: a drop the app takes is reported by kind (drags between panes), unless the app's own `mini.seam.watch` decides.
      if (!opts.standalone && e.document?.defaultView && !stopSeamDrops) stopSeamDrops = seam.watchDrops(e.document);
      // The first key pressed in this frame reaches the field the app focused as it opened (WebKit refuses that call until then).
      if (!opts.standalone && e.document?.defaultView && !firstFocusOn) { firstFocusOn = true; tellFocus = installHiddenFocus(e.document); tellFocus(shown); installFirstFocus(e.document); installPaneFocus(() => bridge?.post("focus"), e.document); }
      // The shell's global shortcuts (⌘K and friends) still work while keyboard focus is in this frame.
      if (!opts.standalone && e.document?.defaultView && !stopShellKeys) stopShellKeys = installShellKeys(bridge, e.document, { pointHere: () => pointRt.here() });
      // A link that opens outside Mini opens on macOS too, where the window's navigation rule cancels it as a plain link.
      if (!opts.standalone && e.document?.defaultView && !stopLinks) stopLinks = installNewWindowLinks(e.document);
      // "Change it by pointing" on touch: a two-finger hold here tells the shell, which sees no touches inside a frame (once per document).
      if (!opts.standalone && e.document?.defaultView) pointRt.watchHold(e.document);
      // An uncaught error in the page after it loaded is reported to the shell, which can then offer a reload.
      if (!opts.standalone && e.document?.defaultView && !stopFaults) stopFaults = installFaultReporter(bridge, e.document);
      let init: InitInfo;
      if (opts.standalone) {
        const s = opts.standalone;
        init = { hostUrl: s.hostUrl.replace(/\/+$/, ""), token: s.token, app: s.app ?? { id: "dev.local", version: "0.0.0" }, view: s.view ?? { id: "main", instance: "dev", slot: "full-page" }, context: s.context ?? { workspace: "local:dev" }, theme: s.theme ?? "light", settings: s.settings ?? {} };
      } else {
        // `handoff: 1` only when the app has a completion consumer (`mini.onViewParams`) now: the shell then gives the
        // init's handoff an id and expects `handoff.done`, and treats later answers as completions. A consumer that
        // subscribes later is announced with `handoff.mode` (`announceMode`).
        init = await bridge.handshake(opts.timeoutMs ?? 4000, () => {
          advertised = applyListeners.size > 0;
          return advertised ? { handoff: 1, bundle: 1 } : { bundle: 1 };
        });
      }
      state = init;
      if (init.appKeys) applyShellAppKeys(init.appKeys);
      const sharedKey = sharedKeyOf(init.view.params);
      if (sharedKey !== null) { shared.open(sharedKey); init.view.params = undefined; }
      initParams = init.view.params;
      shownIn = opts.standalone ? undefined : init.window;
      claimedInstance = opts.standalone ? opts.standalone.view?.instance : init.view?.instance;
      // A token can be over although the shell renews it in time: the computer slept. The shell sends the new one as `token` (`wire`) before it answers.
      const shell = opts.standalone ? null : bridge;
      client = new HostClient(init.hostUrl, init.token, e.fetch, claimedInstance, shell ? () => shell.request("token.refused", {}, TOKEN_WAIT_MS) : undefined);
      if (init.eventMux === true && bridge && !opts.standalone) {
        muxEvents = new MultiplexedEvents(bridge, init.app.id, () => http().wsUrl("/api/v1/events"), e.WebSocket);
        events = muxEvents;
      } else {
        muxEvents = null;
        events = new EventsSocket(() => http().wsUrl("/api/v1/events"), e.WebSocket);
      }
      applyTheme(init.theme, init.material);
      if (!opts.standalone) {
        handlerStartup = new Promise<void>((resolve) => setTimeout(() => {
          handlerStartup = undefined;
          resolve();
        }, 100));
      }
      wire(bridge);
      if (!opts.standalone && bridge.initMessage) applyInitBundle(bridge.initMessage);
      layoutEdit?.announce();
      shared.connected();
      appRecords.connected();
      appPins.changed();
      pages.connected();
      files.connected();
      phone.connected();
      words.connected();
      announceMode(); // a consumer that subscribed or left while the handshake was in flight
      for (const fn of awaitingInit.splice(0)) if (applyListeners.has(fn)) deliverInit(fn);
      markReady();
      return init;
    })();
    readyPromise = p;
    p.catch(() => { readyPromise = null; layoutEdit?.dispose(); layoutEdit = null; stopSelection?.(); stopSelection = null; stopSeamLift?.(); stopSeamLift = null; stopSeamDrops?.(); stopSeamDrops = null; stopShellKeys?.(); stopShellKeys = null; stopLinks?.(); stopLinks = null; stopGlideKeys?.(); stopGlideKeys = null; stopDismissWatch?.(); stopDismissWatch = null; stopLabKeys?.(); stopLabKeys = null; stopRunKeys?.(); stopRunKeys = null; appKeys?.stop(); appKeys = null; stopChromeWatch?.(); stopChromeWatch = null; stopSwipes?.(); stopSwipes = null; stopInk?.(); stopInk = null; tail?.stop(); tail = null; stopFaults?.(); stopFaults = null; bridge?.dispose(); bridge = null; });
    return p;
  }

  // ---------------------------------------------------------------- host calls
  async function cap<T = any>(capability: string, op: string, args: unknown = {}): Promise<T> {
    return http().request<T>("POST", `/api/v1/cap/${capability}/${op}`, args ?? {});
  }

  async function* capStream<T = any>(capability: string, op: string, args: unknown = {}, options: { signal?: AbortSignal } = {}): AsyncGenerator<T> {
    const r = await http().raw("POST", `/api/v1/cap/${capability}/${op}`, args ?? {}, { headers: { Accept: "text/event-stream" }, signal: options.signal });
    if (!r.ok) throw errorFrom(r.status, r.statusText, await r.text().then((t) => { try { return JSON.parse(t); } catch { return t; } }));
    const ct = r.headers.get("content-type") ?? "";
    if (!ct.includes("text/event-stream") || !r.body) {
      // A capability that answered with plain JSON: hand it over as a single chunk.
      yield (await readJson(r)) as T;
      return;
    }
    for await (const ev of sseEvents(r.body, options.signal)) {
      if (ev.data === "[DONE]") return;
      let v: any;
      try { v = JSON.parse(ev.data); } catch { v = ev.data; }
      if (ev.event === "error") throw new MiniApiError(isRecord(v) && isRecord(v.error) ? String((v.error as any).code ?? "upstream_error") as any : "upstream_error", isRecord(v) ? String((isRecord(v.error) ? (v.error as any).message : v.message) ?? "Stream failed") : String(v));
      if (isRecord(v) && v.type === undefined && ev.event !== "message") v = { type: ev.event, ...v };
      yield v as T;
    }
  }

  async function invoke(action: string, input?: unknown, opts: InvokeOptions = {}): Promise<InvokeResponse> {
    const body: Record<string, unknown> = { action, input: input ?? {} };
    if (opts.task) body.task = opts.task;
    if (opts.waitMs !== undefined) body.waitMs = opts.waitMs;
    if (opts.context) body.context = opts.context;
    if (opts.stain) body.stain = opts.stain;
    if (opts.onlyReads) body.onlyReads = true;
    // 200 ok / 202 pending / 403 denied all carry an InvokeResponse body: only other failures throw.
    const { status, statusText, data } = await http().requestJsonStatus("POST", "/api/v1/actions/invoke", body);
    if (isRecord(data) && (data.status === "ok" || data.status === "pending" || data.status === "denied")) return data as unknown as InvokeResponse;
    throw errorFrom(status, statusText, data);
  }

  async function invokeOrWait(action: string, input?: unknown, opts: InvokeOrWaitOptions = {}): Promise<InvokeResponse> {
    const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
    let context = opts.context;
    const same = { task: opts.task, ...(opts.stain ? { stain: opts.stain } : {}), ...(opts.onlyReads ? { onlyReads: true } : {}) };
    let res = await invoke(action, input, { ...same, context, waitMs: opts.waitMs ?? 0 });
    const cancelled = () => new MiniApiError("timeout", "Cancelled while waiting for a decision.");
    let told = "";
    while (res.status === "pending") {
      if (opts.signal?.aborted) throw cancelled();
      if (told !== res.request) { told = res.request; opts.onPending?.(res.request); }
      const left = deadline - Date.now();
      if (left <= 0) throw new MiniApiError("timeout", "Timed out waiting for a person to decide on this request.");
      // The long-poll carries the caller's signal, so a Stop ends the wait now instead of at the poll's end (up to 25 s).
      let req: { status: RequestStatus; detail?: { context?: Context } };
      try {
        req = await http().request<{ status: RequestStatus; detail?: { context?: Context } }>("GET", `/api/v1/requests/${encodeURIComponent(res.request)}/wait?timeoutMs=${Math.min(left, 25_000)}`, undefined, opts.signal ? { signal: opts.signal } : undefined);
      } catch (e) {
        if (opts.signal?.aborted) throw cancelled();
        throw e;
      }
      if (req.status === "pending") continue;
      if (req.status === "denied") return { status: "denied", error: { code: "request_denied", message: "The request was denied." }, invocation: res.invocation };
      if (req.status === "expired") return { status: "denied", error: { code: "request_expired", message: "The request expired before anyone decided." }, invocation: res.invocation };
      // The host records the resolved context on action approvals, including calls that omitted it.
      context = req.detail?.context ?? context;
      opts.onAllowed?.();
      res = await invoke(action, input, { ...same, context, waitMs: 0 });
    }
    return res;
  }

  /** Invoke and return just the output; throws MiniApiError when denied or failed. Waits for approvals. */
  async function call<O = unknown>(action: string, input?: unknown, opts?: InvokeOrWaitOptions): Promise<O> {
    const r = await invokeOrWait(action, input, opts);
    if (r.status === "ok") return r.output as O;
    if (r.status === "denied") throw new MiniApiError(r.error.code, r.error.message, 403, r.error.detail);
    throw new MiniApiError("timeout", "The request is still waiting for a decision.");
  }

  /** Typed view over your own action map: `const notes = mini.typed<NotesActions>(); await notes.call("notes.create.v1", { text })`. */
  function typed<M extends ActionMap>() {
    return {
      invoke: <K extends keyof M & string>(action: K, input: M[K]["input"], opts?: InvokeOptions) => invoke(action, input, opts),
      call: <K extends keyof M & string>(action: K, input: M[K]["input"], opts?: InvokeOrWaitOptions): Promise<M[K]["output"]> => call<M[K]["output"]>(action, input, opts),
      handle: <K extends keyof M & string>(action: K, fn: (input: M[K]["input"], ctx: UiHandlerCtx) => M[K]["output"] | Promise<M[K]["output"]>) => mini.handle(action, fn),
    };
  }

  // ---------------------------------------------------------------- events
  function on<K extends keyof MiniEventMap>(event: K, cb: (v: MiniEventMap[K]) => void): () => void;
  function on(event: string, cb: (e: MiniEvent) => void): () => void;
  function on(event: string, cb: (v: any) => void): () => void {
    const sc = sidebarCommandOf(event);
    if (sc) return sidebar.on(sc, cb);
    if (LOCAL_EVENTS.has(event)) {
      let set = local.get(event);
      if (!set) local.set(event, (set = new Set()));
      set.add(cb);
      if (event === "intent" && !initialIntentSeen && state) {
        const it = intentOf(initParams);
        if (it) { initialIntentSeen = true; queueMicrotask(() => { try { cb(it); } catch (e) { console.error("[mini] listener failed", e); } }); }
      }
      if (event === "params" || event === "intent") flushHeldParams();
      return () => { set!.delete(cb); };
    }
    if (!events) throw notReady();
    return events.subscribe(event, cb);
  }

  /**
   * `cb()` when events may have been missed: the host dropped some (`events.lagged`) or the socket reconnected (a `hello` after the
   * first). The first `hello` is only the connection opening, so it is skipped. Refetch what you cache here. Returns the stop function.
   */
  function onResync(cb: () => void): () => void {
    // The shell's mux replays a hello to each new hello listener; a direct socket that is already open has sent its hello.
    let greeted = !muxEvents && !!events?.connected;
    const fire = () => { try { cb(); } catch (e) { console.error("[mini] listener failed", e); } };
    const offLagged = on("events.lagged", (e: MiniEvent) => { if (!(e as { reconnected?: boolean }).reconnected) fire(); }); // the `hello` below says that one
    const offHello = on("hello", () => { if (greeted) fire(); else greeted = true; });
    return () => { offLagged(); offHello(); };
  }

  const callerBase: CapCaller = { cap, capStream, request: (m, p, b) => http().request(m, p, b), fetch: (p, init) => http().fetch(p, init) };
  // The SDK's own listeners hear `hello` too, so a reconnect's `events.lagged` would make them read everything twice.
  const hostEvent = (t: string, cb: (e: MiniEvent) => void) => { if (!events) throw notReady(); return events.subscribe(t, t === "events.lagged" ? (e) => { if (!(e as { reconnected?: boolean }).reconnected) cb(e); } : cb); };
  let cachedUi: { bridge: Bridge; doc: Document | undefined; ui: MiniUi } | null = null;
  const ui = () => {
    const b = bridge ?? (() => { throw notReady(); })();
    const doc = getEnv().document;
    if (cachedUi && cachedUi.bridge === b && cachedUi.doc === doc) return cachedUi.ui;
    const next = makeUi(b, doc);
    cachedUi = { bridge: b, doc, ui: next };
    return next;
  };
  const captureArea = makeCaptureArea((name, fn) => mini.handle(name, fn));
  const uiProxy: MiniUi & CaptureAreaUi = new Proxy({} as MiniUi & CaptureAreaUi, { get: (_t, k) => (k === "onCaptureArea" ? captureArea.onCaptureArea : (ui() as unknown as Record<PropertyKey, unknown>)[k]) });
  const sidebar = makeSidebar(callerBase, (name, fn) => mini.handle(name, fn), (id) => bridge?.post("sidebar.shows", { id }), () => state?.view.instance);
  const status = makeStatus(callerBase, (name, fn) => mini.handle(name, fn));
  const activities = makeActivities(callerBase, (name, fn) => mini.handle(name, fn));
  const duplicate = makeDuplicate((name, fn) => mini.handle(name, fn));
  const shared = makeShared({ post: (type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; }, request: (type, payload, timeoutMs) => requestShell(type, payload, timeoutMs) });
  const pages = makePages({ post: (type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; }, handle: (name, fn) => mini.handle(name, fn) });
  const phone = makePhone({ post: (type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; } });
  const words = makeWords({ post: (type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; } });
  const actionDid = makeActionDid((type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; });
  const surface = makeSurface((type, payload) => bridge?.post(type, payload), (name, fn) => mini.handle(name, fn));
  const link = makeLink(() => bridge ?? (() => { throw notReady(); })(), (name, fn) => mini.handle(name, fn));
  const requestShell = async (type: string, payload: Record<string, unknown>, timeoutMs: number) => {
    const b = bridge ?? (() => { throw notReady(); })();
    return (await b.request(type, payload, timeoutMs)) as Record<string, unknown>;
  };
  const files = makeFiles({ post: (type, payload) => { if (!bridge || !state) return false; bridge.post(type, payload); return true; }, request: requestShell, handle: (name, fn) => mini.handle(name, fn) });
  const intents = makeIntents(requestShell, () => state?.view.params, () => seam.placeNow());
  const links = makeLinks(requestShell, (payload) => bridge?.post("links.open", payload));
  const addOns = makeAddOns(requestShell);
  const appRecords = makeAppRecords(requestShell);
  const appPins = makeAppPins(requestShell);
  const places = makePlaces(requestShell);

  const collab = makeCollabLazy(callerBase, {
    init: need,
    onBridge: (type, cb) => { bridgeSubs.push([type, cb]); if (state && bridge) bridge.on(type, cb); },
    post: (type, payload) => (bridge ?? (() => { throw notReady(); })()).post(type, payload),
    request: async (type, payload, timeoutMs) => (await (bridge ?? (() => { throw notReady(); })()).request(type, payload, timeoutMs)) as Record<string, unknown>,
    hostEvent,
    onVisibility: (cb) => on("visibility", cb),
  });

  // Made on first use: it reads its queue from kv as it starts, which an app that never sends messages should not pay for.
  let messagesApi: ReturnType<typeof makeMessages> | null = null;
  const messages = () => (messagesApi ??= makeMessages({
    kv: makeKv(callerBase),
    request: (m, p, b) => http().request(m, p, b),
    target: () => { const i = need(); return { account: i.context.account, org: i.context.org, self: i.collab?.self?.id }; },
    hostEvent,
    ready: () => readied,
    waits: (count) => bridge?.post("collab.keeps", { room: "mini.messages", waiting: count }),
  }));

  // A parked iframe never sees `document.hidden` flip, so the frame is active only when the shell shows it too.
  const isActive = () => shown && !getEnv().document?.hidden;
  /** `cb(active)` at once and then on every change only (shell visibility or `visibilitychange`). Returns the stop function. */
  function onActive(cb: (active: boolean) => void): () => void {
    const doc = getEnv().document;
    let last: boolean | null = null;
    const fire = () => {
      const a = isActive();
      if (a === last) return;
      last = a;
      cb(a);
    };
    const off = on("visibility", fire);
    doc?.addEventListener("visibilitychange", fire);
    fire();
    return () => { off(); doc?.removeEventListener("visibilitychange", fire); };
  }
  /**
   * Runs `fn` every `ms` while the frame is active and keeps no timer while it is not. `immediate`: also run once at once
   * if active at the call. On becoming active again `resume` decides: `"overdue"` (default) runs once at once if `ms` has
   * passed since the last run, `"always"` runs, `"never"` waits a full `ms`. Returns the stop function.
   */
  function activeInterval(fn: () => void, ms: number, opts: { immediate?: boolean; resume?: "overdue" | "always" | "never" } = {}): () => void {
    const resume = opts.resume ?? "overdue";
    let t: ReturnType<typeof setInterval> | undefined;
    let lastRun = 0;
    let first = true;
    const run = () => { lastRun = Date.now(); fn(); };
    const stop = () => { if (t !== undefined) { clearInterval(t); t = undefined; } };
    const off = onActive((a) => {
      const wasFirst = first;
      first = false;
      if (!a) { stop(); return; }
      if (t === undefined) t = setInterval(run, ms);
      if (wasFirst ? opts.immediate : resume === "always" || (resume === "overdue" && Date.now() - lastRun >= ms)) run();
      else if (wasFirst) lastRun = Date.now();
    });
    return () => { stop(); off(); };
  }

  const kvApi = makeKv({ ...callerBase });
  const mini = {
    ready,
    /** `true` once `ready()` has resolved. */
    get isReady() { return !!state; },
    get context(): Context { return need().context; },
    /**
     * The organisation this team workspace belongs to: its name, and its colour and logo when it chose them. Null in a personal
     * workspace. For things that are the team's, like a report or slides; buttons and selections keep the person's accent.
     */
    get team(): TeamLook | null { return team; },
    get app() { return need().app; },
    get view() { return need().view; },
    get theme(): Theme { return need().theme; },
    get sidebarVisible(): boolean { return sidebarVisible; },
    /** On screen: the shell shows this frame and the document is not hidden. `onActive` reports its changes. */
    get visible(): boolean { return isActive(); },
    onActive,
    activeInterval,
    /** Who is looking at widgets right now (AK9). Pass widget output through `mini.redactWidget` before drawing it. */
    get audience(): AudienceContext { return audience; },
    /** The Room the shell's window is in, told only to the Agent while the Customs lab is on (`hallway: true` with an empty id outside every Room); null otherwise. */
    get room(): RoomContext | null { return room; },
    /** The one call every widget output goes through before it is drawn: `redactWidgetOutput` with the shell's current audience. */
    redactWidget: (data: unknown, privacy: string | undefined, surface: WidgetSurface = "dashboard"): RedactedWidget => redactWidgetOutput(data, privacy, { ...audience, surface }),
    get settings(): Record<string, unknown> { return need().settings; },
    get hostUrl() { return need().hostUrl; },
    /** Whether the host event WebSocket is currently open. */
    get eventsConnected() { return events?.connected ?? false; },
    /** Send an off-screen frame ack directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. */
    ackFrame: (id: string, seq: number, generation?: number): boolean => events?.sendFrameAck?.(id, seq, generation) ?? false,
    /** Send off-screen interactive input directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. */
    sendFrameInput: (id: string, inputEvents: unknown[], scroll?: string, viewInstance?: string): boolean => events?.sendFrameInput?.(id, inputEvents, scroll, viewInstance) ?? false,
    /** Send off-screen viewport resize directly on the open frame WebSocket, bypassing HTTP/RPC; returns false if unavailable. */
    sendFrameBounds: (id: string, w: number, h: number, scale?: number, viewInstance?: string): boolean => events?.sendFrameBounds?.(id, w, h, scale, viewInstance) ?? false,
    setFramePages: (ids: readonly string[]): boolean => events?.setFramePages?.(ids) ?? false,

    cap, capStream, invoke, invokeOrWait, call, typed, on, onResync,

    /**
     * Call the host API with the app token: `await mini.request("GET", "/api/v1/status")`. JSON in, JSON out; a `FormData`,
     * `Blob` or bytes body is sent as it is (multipart uploads). Non-2xx answers throw `MiniApiError`. `path` starts with "/".
     */
    request: <T = unknown>(method: string, path: string, body?: unknown, init?: RequestInit) => http().request<T>(method, path, body, init),
    /** Current desktop backend support. Null for headless hosts and before a desktop attaches. */
    desktopCapabilities: () => http().request<DesktopCapabilities | null>("GET", "/api/v1/desktop/capabilities"),
    /** Capability support on this host runtime (independent of this app's grants). */
    capabilities: async (): Promise<Record<string, CapabilityAvailability>> => {
      const status = await http().request<HostStatus>("GET", "/api/v1/status");
      return status.capabilityAvailability ?? {};
    },
    /** Whether a capability can run on this host runtime. App permission grants are checked separately when it is called. */
    hasCapability: async (id: string): Promise<boolean> => (await mini.capabilities())[id]?.available === true,
    /** Like `fetch`, against the host, with the app token added. For answers that are not JSON (downloads, streams). `path` starts with "/". */
    hostFetch: (path: string, init?: RequestInit): Promise<Response> => http().fetch(path, init),
    /**
     * A `ws://` URL for a host WebSocket (`/api/v1/ws/pty/{id}`, `/api/v1/service/{app}/{id}/…`), carrying the current app
     * token. Call it again when you reconnect: after a `token` renewal it holds the new token.
     */
    wsUrl: (path: string, query?: Record<string, string | number | undefined>): string => {
      if (!isHostPath(path)) throw new MiniApiError("invalid_input", `"${String(path).slice(0, 60)}" is not a host path: use a path that starts with "/".`);
      return http().wsUrl(path, query);
    },

    /**
     * Apply this view's params: `init.view.params` (handed to the listener once it subscribes) and every later hand-off
     * (`view.params`). Return a promise to say when it is applied: the SDK answers the shell only then, and reports the
     * init's hand-off done (`handoff.done`), so a pop-out window can redeliver a hand-off whose document went away first
     * instead of losing it. Hand-offs carry an `id`: apply each id at most once (it can come again). A rejection is
     * reported (`applied: false`, `handoff.done {ok:false}`) and does not complete the hand-off: a pop-out window gives
     * it to its next document again. Hand-offs are applied one at a time, in order. Returns an unsubscribe function.
     */
    onViewParams(fn: ViewParamsListener): () => void {
      applyListeners.add(fn);
      announceMode();
      if (state) deliverInit(fn);
      else awaitingInit.push(fn);
      flushHeldParams();
      return () => { applyListeners.delete(fn); announceMode(); };
    },

    /** Answer a `handler: "ui"` action. Returns an unsubscribe function. */
    handle<I = any, O = any>(actionId: string, fn: (input: I, ctx: UiHandlerCtx) => O | Promise<O>): () => void {
      handlers.set(actionId, fn as any);
      if (actionId === "view.params") flushHeldParams();
      return () => { if (handlers.get(actionId) === fn) handlers.delete(actionId); };
    },

    /** Save app settings (validated by the host against manifest `settings`). */
    async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
      const path = `/api/v1/apps/${encodeURIComponent(need().app.id)}/settings`;
      let revision = settingsRevision;
      let result = await http().request<Record<string, unknown> | null>("PUT", path, patch);
      let reconciled = false;
      // Events and HTTP responses have no shared ordering. Read again after a collision.
      while (revision !== settingsRevision) {
        revision = settingsRevision;
        reconciled = true;
        // ponytail: a failed refresh cannot undo an acknowledged PUT; the snapshot may be stale.
        try { result = await http().request<Record<string, unknown>>("GET", path); }
        catch { break; }
      }
      need().settings = isRecord(result) ? result : { ...need().settings, ...patch };
      if (reconciled) emit("settings", need().settings);
      return need().settings;
    },

    /** The effective org policy for the current context (`GET /api/v1/policy`). */
    policy: () => http().request<OrgPolicyInfo>("GET", "/api/v1/policy?context=current"),
    /**
     * Invocable actions visible to this app (`GET /api/v1/actions`), and `did`: tell a recipe being recorded that the person
     * just ran one of this app's own actions from its screen (`mini.actions.did(name, input)`). CONTRACT § 5, "Actions done in
     * an app's own screen". The whole list is a couple of megabytes: to know whether an action or an app is there, name it in
     * `only`, and just those come back (an older host sends them all, so look for the one you want either way).
     */
    actions: { list: (only?: ActionsWanted) => http().request<any[]>("GET", actionsPath(only)), ...actionDid },

    kv: kvApi,
    fs: makeFs({ ...callerBase }, (type, cb) => on(type, cb), onResync, () => shownIn),
    /** `host.git`: status, diffs, history, blame, branches, worktrees, staging, commits, conflicts and remotes inside the granted folders. */
    git: makeGit({ ...callerBase }),
    /** `host.fs` looking inside a SQLite file, read only: tables, rows, a SELECT, and what changed since a mark. CONTRACT § 3.12.1. */
    db: makeDb({ ...callerBase }),
    net: makeNet({ ...callerBase }),
    /** How an access of this app stands, asking the person for it with a reason, and going on after a no: `mini.access.use(capability, reason, run)`. CONTRACT § 3.22. */
    access: makeAccess({ ...callerBase }, { host: (cb) => on("app.event", cb), shell: (cb) => on("access", cb) }, () => { uiProxy.openView(libraryTargetFor(need().app.id)); }),
    /** Rows from a website without its page being open: `mini.webData.read(source)`, `watch(source, onRows)`. Needs `web.data`; the person is asked once for each source. CONTRACT § 3.19. */
    webData: makeWebData({ ...callerBase }, (type, cb) => on(type, cb)),
    /** Websites the person turned into APIs: `mini.webApi.call(api, call, input)`, with their sign-in there. Needs `web.api`; they are asked once to read with one, and each time before something is changed. CONTRACT § 3.20. */
    webApi: makeWebApi({ ...callerBase }),
    /** Data other apps share, live: `mini.sharedData.watch(sharedSet({ app, set, fields }), onRows)`. Needs `shared.data`; the person is asked once for each set. CONTRACT § 3.21. */
    sharedData: makeSharedData({ ...callerBase }, (type, cb) => on(type, cb)),
    model: makeModel({ ...callerBase }),
    /** Shorten text the app shows, for semantic zoom: `mini.condense.text({ text, level: "short" })`, or translate it: `mini.condense.translate({ texts, to: "en" })`. Needs `condense`. HOST_API "condense". */
    condense: makeCondense({ ...callerBase }),
    vault: makeVault({ ...callerBase }),
    portal: makePortal({ ...callerBase }),
    activity: makeActivity({ ...callerBase }),
    pty: makePty({ ...callerBase, wsUrl: (p) => http().wsUrl(p), openSocket: (u) => { const W = getEnv().WebSocket; if (!W) throw new MiniApiError("unsupported_role", "WebSocket is not available in this environment."); return new W(u); } }),
    webview: makeWebview({ ...callerBase, hostEvent, rect: () => uiProxy.rect(), onRect: (cb) => on("rect", cb), getDocument: () => getEnv().document, viewInstance: () => claimedInstance }),
    /** `notify` without writing the call by hand: `mini.notify.toast({ text, undo })`, `island`, `badge`. Status items and activities have `mini.status` and `mini.activities`. */
    notify: makeNotify({ ...callerBase }),
    ui: uiProxy,
    /** Liquid Glass under the app's `[data-glass]` elements: `mini.glass.track()`. CONTRACT § 5, "Liquid Glass". */
    glass: makeGlass({ post: (panels) => bridge?.post("glass.panels", { panels }), getDocument: () => getEnv().document }),
    /** Name the app's parts for "Change it by pointing": `mini.point.parts({ "note-list": { label, section, row } })`. Optional. CONTRACT § 5, "Pointing at an app's parts". */
    point: { parts: (map) => pointRt.parts(map) } satisfies MiniPoint,
    /** Draw a dry run of this app's own action in its pane while the command bar is open over it: `mini.bar.onPreview(({ action, input }) => end)`, and fill
     *  the bar's empty form fields from what the pane shows: `mini.bar.onFill(({ action, fields }) => values)`. Optional. CONTRACT § 5, "A dry run in the pane"
     *  and "Filled in from the pane". */
    bar: { onPreview: (h) => barRt.onPreview(h), onFill: (h) => barRt.onFill(h) } satisfies MiniBar,
    /** Answer the shell's Copy with a real duplicate: `mini.duplicate.handle(() => ({ params, title }))`. Optional. CONTRACT § 5, "Duplicating what a pane shows". */
    duplicate,
    /** Which item this view shows, so the team can see who has it open, discuss it and hand it over: `mini.shared.show({ key, title })`, with `ownPresence: true` while the app draws who has it open itself. CONTRACT § 5, "Shared items". */
    shared: shared.api,
    /** Browser tabs dropped on this view: `mini.pages.into("note")` says what is shown takes them, `mini.pages.onTake(({ pages, at }) => …)` puts them there; with `{ rows: "any" }` or some apps' ids it takes the sidebar's other rows too. CONTRACT § 5, "Pages dropped on a view". */
    pages: pages.api,
    /** Files the person drags out of Files onto this view (Labs): `mini.files.take({ says: "note", accept, onFiles })`. CONTRACT § 5, "Files dropped on a view". */
    files: files.api,
    /** A few buttons, and words only the person sees, on their paired phone while this view presents: `mini.phone.show({ title, step, back, next, notes })`. CONTRACT § 5, "A pad on the phone". */
    phone: phone.api,
    /** The words the team uses and what each means, to mark them where this app shows what people wrote: `useTeamWords(mini.words)` of `@mini/kit`. Empty outside a team workspace. CONTRACT § 5, "The team's words". */
    words: words.api,
    /** This app's own shared room in the person's other workspaces and projects, read once by their press: `mini.places.read("sessions")`. Only for the apps Mini lists. CONTRACT § 5, "This app's own room in the person's other places". */
    appRecords: appRecords.api,
    appPins: appPins.api,
    places,
    /** One surface (labs): this app's item as the same object as another app's item: `mini.surface.put(place, text, to)`. Optional. CONTRACT § 5, "One surface". */
    surface,
    /** Take over the top bar or the voice stage: `mini.island.setMode("bar")`. CONTRACT § 5, "Island takeover". */
    island: makeIsland(),
    /** Living seams: say that something was pasted or dropped in from outside, kinds only: `mini.seam.crossed({ kind: "link" })`, or `mini.seam.watch()` for every paste and drop the app takes. CONTRACT § 5, "Seam crossings". */
    seam: seam as SeamUi,
    sidebar,
    /** Hand content to other apps: `mini.intents.send({intent: "share.url", data: {url}})`. CONTRACT § 3.8. */
    intents,
    /** Where this app's own items went with "Send to…" (labs): `mini.links.of(back)`, each with `open()`. Empty in an older Mini or with the lab off. CONTRACT § 3.8, "Went to". */
    links,
    /** The rows add-ons add to a menu of this app (`extensionPoints`), and running one: `mini.addOns.menu("editor.command")`. CONTRACT § 5. */
    addOns,
    /** One small item in the top band: `mini.status.set({icon: "download", text: "2"})`. CONTRACT § 5. */
    status,
    /** Live-Activity-style entries in the top band: `mini.activities.start({id, kind, title})`. CONTRACT § 3.11. */
    activities,
    /** Provide or consume a versioned interface of another app, through the shell: `mini.link.consume("voice.session", {range: "^1.0.0"})`. docs/INTEGRATION.md. */
    link,
    /** Collaborative rooms with personal/team isolation and role-based access: `await mini.collab.room("board")`. docs/design/collaborative-sdk-and-accessibility.md. */
    collab,
    /** Team chat, @mentions and mail between people and bots, queued while offline: `mini.messages.open(id).send({body})`. Needs `collab.messages`. docs/design/collaboration-framework.md. */
    get messages() { return messages(); },
    /** The owner's connected chat channels (Telegram, Discord, Slack, WhatsApp and iMessage): `mini.channels.send("Your export is ready")`, `mini.channels.list()`. Needs `channels.send` / `channels.read`. */
    channels: makeChannels({ request: (m, p, b) => http().request(m, p, b) }),
    /** Installed apps' widgets and their data. CONTRACT § 3.7. */
    widgets: makeWidgets(callerBase, (action, input) => call(action, input), async (type, payload, timeoutMs) => {
      const b = bridge ?? (() => { throw notReady(); })();
      return (await b.request(type, payload, timeoutMs)) as Record<string, unknown>;
    }),
  };
  return mini;
}

export type Mini = ReturnType<typeof createMini>;
