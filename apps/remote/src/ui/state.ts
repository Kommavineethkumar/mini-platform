// The Remote controller: one hook that owns the snapshot, the focus preference, pins, pairing and per-control
// feedback, and the stores that persist the person's choices (app storage inside Mini, the browser on a phone).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Mini } from "@mini/sdk";
import { displayedActionContext, type ConnState, type RemoteSource } from "../client";
import type { PairingStatus, RemoteActionSchema, RemoteCommand, RemoteCommandResult, RemoteRequestDecision, RemoteSnapshot } from "../protocol";
import { REMOTE_APP_ID } from "../protocol";
import {
  actionProvided, PINS_KEY, PREFS_KEY, RELAY_PREFS_KEY, SUMMARY_KEY, applyFocusInput, categorizeActions, emptySnapshot, normalizePins, normalizePref, pinsOver, notHere, resolveTarget,
  summarize, togglePin as togglePinModel,
  type ActionLayout, type FocusPref, type FollowSource, type Pins, type RemoteSummary, type Target,
  type FormValues,
} from "../model";
import { livePhones, phonesEnd } from "../phones";
import { pagesStore, type PagesStore } from "../pages/store";
import { presenceCheck, type PresenceCheck } from "../presence";

// ---------------------------------------------------------------- stores

export interface PrefStore {
  load(): Promise<{ pref?: unknown; pins?: unknown }>;
  loadScopePref?(scope: FollowSource): Promise<unknown>;
  savePref(p: FocusPref, scope?: FollowSource): Promise<void>;
  savePins(p: Pins): Promise<void>;
  /** Change the pins on top of what is stored now, and answer them. Rejects, with nothing changed, when that cannot be read. */
  changePins?(fn: (now: Pins) => Pins): Promise<Pins>;
  saveSummary?(s: RemoteSummary): Promise<void>;
  /** The person's own pages of buttons. Only inside Mini: a phone reads them from the computer and changes none. */
  pages?: PagesStore;
}

function local(): Storage | null {
  try { return (globalThis as { localStorage?: Storage }).localStorage ?? null; } catch { return null; }
}
const readLocal = (k: string): unknown => { try { const v = local()?.getItem(k); return v ? JSON.parse(v) : undefined; } catch { return undefined; } };
const writeLocal = (k: string, v: unknown) => { try { local()?.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } };

export type MiniKv = Pick<Mini, "kv">;

/** Inside Mini: the app's `storage.kv` (what the worker reads), mirrored to the browser for a fast start. */
export function miniStore(mini: MiniKv): PrefStore {
  const get = async (k: string) => { try { return await mini.kv.get(k); } catch { return undefined; } };
  const set = async (k: string, v: unknown) => { writeLocal(`mini.remote.${k}`, v); try { await mini.kv.set(k, v); } catch { /* kept locally */ } };
  // One change of the pins after another: two quick presses both stay.
  let pinTurn: Promise<unknown> = Promise.resolve();
  return {
    async load() {
      const [pref, pins] = await Promise.all([get(PREFS_KEY), get(PINS_KEY)]);
      return { pref: pref ?? readLocal(`mini.remote.${PREFS_KEY}`), pins: pins ?? readLocal(`mini.remote.${PINS_KEY}`) };
    },
    async loadScopePref(scope) {
      const key = scope === "relay" ? RELAY_PREFS_KEY : PREFS_KEY;
      return (await get(key)) ?? readLocal(`mini.remote.${key}`);
    },
    savePref: (p, scope = "host") => set(scope === "relay" ? RELAY_PREFS_KEY : PREFS_KEY, p),
    savePins: (p) => set(PINS_KEY, p),
    changePins(fn) {
      const run = pinTurn.then(async () => {
        const raw = (await mini.kv.get<unknown>(PINS_KEY)) ?? readLocal(`mini.remote.${PINS_KEY}`), next = fn(normalizePins(raw));
        await set(PINS_KEY, pinsOver(raw, next));
        return next;
      });
      pinTurn = run.catch(() => {});
      return run;
    },
    pages: pagesStore(mini),
    saveSummary: async (s) => { try { await mini.kv.set(SUMMARY_KEY, s); } catch { /* best effort */ } },
  };
}

/** On a phone: this browser only, per paired session. */
export function linkStore(sessionId: string): PrefStore {
  const k = (name: string) => `mini.remote.${sessionId}.${name}`;
  return {
    async load() { return { pref: readLocal(k("prefs")), pins: readLocal(k("pins")) }; },
    async savePref(p) { writeLocal(k("prefs"), p); },
    async savePins(p) { writeLocal(k("pins"), p); },
  };
}

// ---------------------------------------------------------------- controller

export type Feedback = "run" | "ok" | "err";

export interface RemoteSettings {
  followActiveByDefault: boolean; showTopbarActivities: boolean; hapticFeedback: boolean; requestDetails: boolean;
  /** Labs, Pocket Mini (one-thumb ⌘K on the phone remote): off unless set to true. */
  labsPocket: boolean;
}

export function readSettings(v: Record<string, unknown> | null | undefined): RemoteSettings {
  const s = v ?? {};
  return { followActiveByDefault: s.followActiveByDefault !== false, showTopbarActivities: s.showTopbarActivities !== false, hapticFeedback: s.hapticFeedback !== false, requestDetails: s.requestDetails !== false, labsPocket: s.labsPocket === true };
}

/** Something the action sheet asks before running: a form for inputs, or a confirmation. */
export interface SheetRequest {
  appId: string;
  actionId: string;
  title: string;
  action?: RemoteActionSchema;
  preset?: Record<string, unknown>;
  confirm?: string | null;
  key: string;
  /** What was typed when it did not run, to go on from, and what went wrong. */
  again?: { values: FormValues; say: string };
  /** Called once the action ran and it went well, with what it gave back; never while it waits for a yes. */
  onDone?: (output?: unknown) => void;
  /** Ask for these fields only (by form key), whatever `preset` holds. */
  only?: string[];
  /** A step of a person's own button: it is told that the form was sent, and then what came of it, so it says so itself. */
  step?: { sent(): void; ended(result: RemoteCommandResult, input: Record<string, unknown>, values: FormValues): void };
}

export interface Notice { text: string; kind: "ok" | "err" | "info" }

/** How long a notice stays: long enough to be read, and longer when something went wrong, which nobody was looking out for. */
export const noticeMs = (text: string, kind: Notice["kind"]): number => Math.min(10_000, Math.max(kind === "err" ? 6000 : 3500, text.length * 70));

export interface RemoteCtl {
  via: RemoteSource["via"];
  source: RemoteSource;
  snapshot: RemoteSnapshot;
  loaded: boolean;
  commandLifecycle: string;
  conn: ConnState;
  connError?: string;
  pairing: PairingStatus | null;
  pref: FocusPref;
  target: Target;
  pins: Pins;
  layout: ActionLayout;
  settings: RemoteSettings;
  slot: string | null;
  visible: boolean;
  feedback: Record<string, Feedback>;
  notice: Notice | null;
  sheet: SheetRequest | null;
  setSheet(s: SheetRequest | null): void;
  /** Shows the form of an action that did not run once more, unless another one is open by now. */
  sheetAgain(s: SheetRequest): void;
  say(text: string, kind?: Notice["kind"]): void;
  /** Send a command; `key` drives the spinner / check on the control that sent it. */
  send(cmd: RemoteCommand, key?: string, quiet?: boolean): Promise<RemoteCommandResult>;
  /** Run an action of an app with feedback, as a person pressing it. `quiet`: whoever asked says what came of it. */
  run(appId: string, actionId: string, input?: unknown, key?: string, quiet?: boolean): Promise<RemoteCommandResult>;
  /** What was answered to a request from this Remote, if it was answered here. */
  decided(requestId: string): RemoteRequestDecision | undefined;
  setPref(p: FocusPref): void;
  /** Lock onto an app (`null` follows the active app again). */
  focusOn(appId: string | null): FocusPref;
  /** Follow either the host machine's active app ("host") or Mini Relay's active app ("relay"). */
  setFollowSource(source: FollowSource): FocusPref;
  /** Toggle whether Mini Relay automatically opens/switches apps when the host machine changes apps. */
  setRelayFollowHostApps(enabled: boolean): Promise<RemoteCommandResult>;
  applyFocus(input: unknown): FocusPref;
  togglePin(appId: string, actionId: string, pinned?: boolean): void;
  isPinned(appId: string, actionId: string): boolean;
  patchSnapshot(fn: (s: RemoteSnapshot) => RemoteSnapshot): void;
  haptic(): void;
  /** Face ID or a fingerprint before a yes on a phone (TRUST-SPEC.md 5.11); true when the person confirmed it is them. */
  confirmPerson: PresenceCheck;
}

export interface ControllerInit {
  source: RemoteSource;
  store: PrefStore;
  slot?: string | null;
  settings?: Record<string, unknown> | null;
  /** How a yes on a phone is confirmed; the Companion's sheet or a plain confirm by default. */
  presence?: PresenceCheck;
}

export function useRemote({ source, store, slot: initialSlot = null, settings: initialSettings = null, presence }: ControllerInit): RemoteCtl {
  const [snapshot, setSnapshot] = useState<RemoteSnapshot>(emptySnapshot);
  const [commandLifecycle,setCommandLifecycle] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [conn, setConn] = useState<ConnState>("connecting");
  const [connError, setConnError] = useState<string | undefined>();
  const [pairing, setPairing] = useState<PairingStatus | null>(null);
  // A phone goes from the list when its time is over, though the host still names it (phones.ts).
  const phoneEnd = phonesEnd(pairing);
  useEffect(() => {
    if (phoneEnd === null) return;
    const t = setTimeout(() => setPairing((p) => livePhones(p, Date.now())), Math.max(0, phoneEnd - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [phoneEnd]);
  const [rawSettings, setRawSettings] = useState<Record<string, unknown> | null>(initialSettings);
  const [slot, setSlot] = useState<string | null>(initialSlot);
  const [visible, setVisible] = useState(true);
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const actionContext = useMemo(() => displayedActionContext(snapshot), [snapshot]);
  const contextKey = JSON.stringify(actionContext);
  const [draft, setDraft] = useState<{ request: SheetRequest; contextKey: string } | null>(null);
  const sheet = draft?.contextKey === contextKey ? draft.request : null;
  const setSheet = useCallback((request: SheetRequest | null) => {
    setDraft(request ? { request, contextKey } : null);
  }, [contextKey]);
  const sheetAgain = useCallback((request: SheetRequest) => { setDraft((open) => open ?? { request, contextKey }); }, [contextKey]);

  // In Mini the settings come from the shell; on a phone, from Remote's own entry in the snapshot.
  const settings = useMemo(() => readSettings(rawSettings ?? snapshot.apps.find((a) => a.id === REMOTE_APP_ID)?.settingsValues), [rawSettings, snapshot]);
  const [pref, setPrefState] = useState<FocusPref>(() => normalizePref(undefined, settings.followActiveByDefault));
  const [pins, setPins] = useState<Pins>({});
  const prefRef = useRef(pref);
  prefRef.current = pref;
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const pinPress = useRef(0);
  const viewerScope: FollowSource = snapshot.viewer?.scope === "relay" ? "relay" : "host";
  const scopeRef = useRef<FollowSource>(viewerScope);
  scopeRef.current = viewerScope;
  const userTouchedPref = useRef(false);
  const relayPrefHydrated = useRef(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    let live = true;
    userTouchedPref.current = false;
    relayPrefHydrated.current = false;
    void store.load().then(({ pref: p, pins: q }) => {
      if (!live) return;
      if (!userTouchedPref.current && scopeRef.current === "host" && p !== undefined) {
        setPrefState(normalizePref(p, settings.followActiveByDefault));
      }
      setPins(normalizePins(q));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  useEffect(() => {
    if (viewerScope !== "relay" || relayPrefHydrated.current || !store.loadScopePref) return;
    relayPrefHydrated.current = true;
    let live = true;
    void store.loadScopePref("relay").then((rp) => {
      if (!live || userTouchedPref.current) return;
      setPrefState(normalizePref(rp, settings.followActiveByDefault));
    });
    return () => { live = false; };
  }, [store, viewerScope, settings.followActiveByDefault]);

  const noteRef = useRef<(text: string) => void>(() => {});
  useEffect(() => source.start({
    command:setCommandLifecycle,
    note: (text) => noteRef.current(text),
    snapshot: (s) => { setSnapshot(s); setLoaded(true); },
    pairing: (p) => setPairing(livePhones(p, Date.now())),
    state: (c, e) => { setConn(c); setConnError(e); if (c === "unpaired") setLoaded(false); },
    slot: (s) => setSlot(s),
    settings: (s) => setRawSettings(s),
    visibility: (v) => setVisible(v),
  }), [source]);

  useEffect(() => () => { timers.current.forEach((t) => clearTimeout(t)); }, []);

  const say = useCallback((text: string, kind: Notice["kind"] = "info") => {
    setNotice({ text, kind });
    const t = timers.current.get("notice");
    if (t) clearTimeout(t);
    timers.current.set("notice", setTimeout(() => setNotice(null), noticeMs(text, kind)));
  }, []);

  noteRef.current = (text) => say(text, "err");

  useEffect(() => {
    if (draft && !sheet) {
      setDraft((current) => current === draft ? null : current);
      say("The desktop workspace or project changed. Open the action again.", "err");
    }
  }, [draft, sheet, say]);

  const mark = useCallback((key: string | undefined, f: Feedback | null) => {
    if (!key) return;
    setFeedback((m) => { const n = { ...m }; if (f) n[key] = f; else delete n[key]; return n; });
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    if (f === "ok" || f === "err") timers.current.set(key, setTimeout(() => mark(key, null), f === "ok" ? 1400 : 2600));
  }, []);

  const confirmPerson = useMemo(() => presence ?? presenceCheck(), [presence]);

  const haptic = useCallback(() => {
    if (!settings.hapticFeedback) return;
    try { (globalThis.navigator as Navigator & { vibrate?: (n: number) => boolean })?.vibrate?.(10); } catch { /* unsupported */ }
  }, [settings.hapticFeedback]);

  const answers = useRef(new Map<string, RemoteRequestDecision>());
  const send = useCallback(async (cmd: RemoteCommand, key?: string, quiet = false) => {
    setCommandLifecycle("sending");
    mark(key, "run");
    const r: RemoteCommandResult = cmd.op === "invoke_action" && !actionProvided(snapshot, cmd.action)
      ? { ok: false, error: { code: "not_found", message: notHere(cmd.action, source.via === "mini") } }
      : await source.send(cmd, actionContext);
    setCommandLifecycle(r.ok ? "completed" : "failed");
    if (r.ok) {
      if (cmd.op === "decide_request") answers.current.set(cmd.requestId, cmd.decision);
      mark(key, "ok");
      if (r.status === "pending" && !quiet) say("Waiting for approval. It is in Needs you.", "info");
    } else {
      mark(key, "err");
      if (!quiet) say(r.error?.message ?? "That did not work.", "err");
      if (cmd.op === "invoke_action" && r.error?.code === "conflict") void source.refresh();
    }
    return r;
  }, [source, mark, say, actionContext, snapshot]);

  const run = useCallback((_appId: string, actionId: string, input?: unknown, key?: string, quiet?: boolean) => {
    haptic();
    return send({ op: "invoke_action", action: actionId, input: input ?? {} }, key ?? `act:${actionId}`, quiet);
  }, [send, haptic]);

  const setPref = useCallback((p: FocusPref) => {
    userTouchedPref.current = true;
    setPrefState(p);
    void store.savePref(p, scopeRef.current);
  }, [store]);

  const applyFocus = useCallback((input: unknown) => {
    const next = applyFocusInput(prefRef.current, input);
    setPref(next);
    return next;
  }, [setPref]);

  const focusOn = useCallback((appId: string | null) => applyFocus(appId ? { appId } : { followActive: true }), [applyFocus]);

  const setFollowSource = useCallback((followSource: FollowSource) => applyFocus({ followActive: true, followSource }), [applyFocus]);

  const setRelayFollowHostApps = useCallback(async (enabled: boolean) => {
    haptic();
    const relaySession = snapshot.relayShell?.relaySession;
    const prev = snapshot.relayShell?.followHostApps ?? false;
    if (snapshot.relayShell) {
      setSnapshot((s) => (s.relayShell ? { ...s, relayShell: { ...s.relayShell, followHostApps: enabled } } : s));
    }
    const r = await send(
      { op: "set_relay_follow", enabled, ...(relaySession ? { relaySession } : {}) },
      "relay:follow",
    );
    if (!r.ok && snapshot.relayShell) {
      setSnapshot((s) => (s.relayShell ? { ...s, relayShell: { ...s.relayShell, followHostApps: prev } } : s));
    }
    return r;
  }, [haptic, send, snapshot.relayShell]);

  const togglePin = useCallback((appId: string, actionId: string, pinned?: boolean) => {
    try {
      const was = pinsRef.current, want = pinned ?? !was[appId]?.includes(actionId), next = togglePinModel(was, appId, actionId, want);
      setPins(next);
      if (!store.changePins) { void store.savePins(next); return; }
      const turn = ++pinPress.current;
      void store.changePins((now) => togglePinModel(now, appId, actionId, want)).then((saved) => { if (pinPress.current === turn) setPins(saved); }, (e) => {
        setPins(was);
        say(e instanceof Error ? e.message : String(e), "err");
      });
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), "err");
    }
  }, [store, say]);

  const target = useMemo(() => resolveTarget(snapshot, pref), [snapshot, pref]);
  const layout = useMemo(() => categorizeActions(target.app, pins), [target.app, pins]);

  // Tell the worker what to say in the status line and widget (inside host Mini only; skipped on Relay or when unchanged).
  const lastSummary = useRef("");
  useEffect(() => {
    if (!store.saveSummary || !loaded || viewerScope === "relay") return;
    const t = setTimeout(() => {
      const s = summarize(snapshot, target, pins, pairing);
      const sig = JSON.stringify({ ...s, at: 0 });
      if (sig === lastSummary.current) return;
      lastSummary.current = sig;
      void store.saveSummary!(s);
    }, 800);
    return () => clearTimeout(t);
  }, [store, loaded, viewerScope, snapshot, target, pins, pairing]);

  return {
    via: source.via, source, snapshot, loaded, commandLifecycle, conn, connError, pairing, pref, target, pins, layout, settings, slot, visible, feedback, notice,
    sheet, setSheet, sheetAgain, say, send, run, setPref, focusOn, setFollowSource, setRelayFollowHostApps, applyFocus, togglePin,
    decided: (id) => answers.current.get(id),
    isPinned: (appId, actionId) => (pins[appId] ?? []).includes(actionId),
    patchSnapshot: (fn) => setSnapshot((s) => fn(s)),
    haptic,
    confirmPerson,
  };
}
