import { textScaleNow } from "@mini/kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { drawnUrl } from "../core/appIcon";
import { type FrameMode, MAX_REPORT_CHARS, readSmokePass, runSmoke, SMOKE_FRAME_STYLE, SMOKE_NARROW_STYLE, SMOKE_SANDBOX, type SmokePass, type SmokeResult, smokeDoc } from "../core/app/smoke";
import { type PreviewAnswer, previewAsker } from "../core/app/reach";
import { runJobs } from "../core/app/jobRun";
import { type JobResult, readTests } from "../core/app/jobTests";
import { previewReader, type RealRead } from "../core/app/realPreview";
import { RECORD_PREFIX } from "../core/app/records";
import { looked, seen, type TrialState, type TrialStore } from "../core/keptTrial";
import { buildAppDoc, buildFixtureDoc, buildPreviewDoc, TRIED_CHARS } from "../core/preview";
import type { PreviewConfig } from "../core/previewRuntime";
import type { Draft } from "../core/types";
import type { Fixture } from "../core/workshop";
import { documentsScript } from "./documents";
import { motionNow } from "./motion";
import { drawFrame } from "./repaint";

export interface Call { n: number; kind: string; what: string; detail?: unknown }
export interface RunResult { ok: boolean; output?: unknown; error?: { code: string; message: string } }

const failure = (code: string, message: string): RunResult => ({ ok: false, error: { code, message } });
const closed = failure("closed", "The preview was closed or reloaded.");
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const previewChannel = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

/** What the page in `frame` says over `channel`; undefined for anything else, and for more than `most` allows. */
function heard(event: MessageEvent<unknown>, frame: HTMLIFrameElement, channel: string, most: (payload: string) => number): unknown {
  if (!event.source || event.source !== frame.contentWindow || event.origin !== "null") return undefined;
  const envelope = event.data;
  if (!isRecord(envelope) || envelope.miniPreview !== 1 || envelope.channel !== channel) return undefined;
  if (typeof envelope.payload !== "string" || envelope.payload.length > most(envelope.payload)) return undefined;
  try { return JSON.parse(envelope.payload); } catch { return undefined; }
}

/** One connection per document. The channel distinguishes reloads in the same iframe. */
export function connectPreview(frame: HTMLIFrameElement, channel: string, onEvent?: (event: Record<string, unknown>) => void) {
  const pending = new Map<number, { send(): void; finish(result: RunResult): void }>();
  let ready = false;
  let disposed = false;
  let nextId = 0;

  const onMessage = (event: MessageEvent<unknown>) => {
    // What the app holds (`tried`, core/preview.ts) may be long: rows of a spreadsheet are in it.
    const data = heard(event, frame, channel, (payload) => (payload.startsWith('{"type":"tried"') ? TRIED_CHARS : 1_000_000));
    if (!isRecord(data)) return;
    if (data.type === "ready" && !ready) {
      ready = true;
      for (const request of pending.values()) request.send();
    } else if (data.type === "reply" && ready && typeof data.id === "number") {
      const request = pending.get(data.id);
      if (data.ok === true) request?.finish({ ok: true, output: data.output });
      else if (data.ok === false && isRecord(data.error) && typeof data.error.code === "string" && typeof data.error.message === "string") {
        request?.finish(failure(data.error.code, data.error.message));
      }
    } else {
      onEvent?.(data);
    }
  };
  window.addEventListener("message", onMessage);

  return {
    run(action: string, input: unknown = {}): Promise<RunResult> {
      if (disposed) return Promise.resolve(closed);
      return new Promise((resolve) => {
        const id = ++nextId;
        const finish = (result: RunResult) => {
          clearTimeout(timer);
          pending.delete(id);
          resolve(result);
        };
        const timer = setTimeout(() => finish(failure("timeout", "The preview did not answer.")), 5000);
        const send = () => {
          try {
            frame.contentWindow?.postMessage({ mini_preview_cmd: 1, channel, type: "run", id, action, input }, "*");
          } catch {
            finish(failure("invalid_input", "The preview could not read this input."));
          }
        };
        pending.set(id, { send, finish });
        if (ready) send();
      });
    },
    dispose() {
      disposed = true;
      window.removeEventListener("message", onMessage);
      for (const request of pending.values()) request.finish(closed);
    },
  };
}

/** Workshop runs worker steps in one temporary document so simulated storage survives between steps. */
export async function runFixtureInFrame(config: PreviewConfig, fixture: Fixture, signal: AbortSignal) {
  signal.throwIfAborted();
  // An html app has no worker steps to drive: its replay is the same smoke run its freeze was checked with.
  if (config.appHtml !== undefined) return (await runSmokeInFrame(config.appHtml, signal)).run;
  if (!fixture.steps.length) return { fixture: fixture.name, passed: false, steps: [] };

  const channel = previewChannel();
  const frame = document.createElement("iframe");
  frame.title = "Workshop fixture";
  frame.hidden = true;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.srcdoc = buildFixtureDoc({ ...config, viewCode: "" }, channel);

  let bootError: string | undefined;
  const client = connectPreview(frame, channel, (event) => {
    if (event.type === "error" && event.where === "worker" && typeof event.message === "string") bootError = event.message;
  });
  let expired = false;
  const close = () => {
    clearTimeout(deadline);
    signal.removeEventListener("abort", close);
    client.dispose();
    frame.remove();
  };
  const deadline = setTimeout(() => { expired = true; close(); }, 15_000);
  signal.addEventListener("abort", close, { once: true });
  try {
    document.body.append(frame);
    const { runFixtureSteps } = await import("../core/workshop");
    const run = await runFixtureSteps(fixture, async (action, input) => {
      const result = await client.run(action, input ?? {});
      signal.throwIfAborted();
      if (result.ok) return result.output;
      if (expired || result.error?.code === "timeout") {
        expired = true;
        close();
        throw new Error("The fixture did not finish in time.");
      }
      throw new Error(bootError ?? result.error?.message ?? "The fixture action failed.");
    });
    signal.throwIfAborted();
    return run;
  } finally {
    close();
  }
}

/**
 * The smoke run of an html app (§1.10): an Empty run, a With sample data run, two looks and the app used as a person
 * uses it (core/app/flows.ts), each in its own hidden frame under the 15 s deadline. Not `runFixtureInFrame`: that drives worker
 * actions through the pretend SDK, which an html app does not use. For the
 * engine's `smoke` callback: `(html, signal) => runSmokeInFrame(html, signal).then((r) => r.problems)`.
 */
export function runSmokeInFrame(html: string, signal: AbortSignal): Promise<SmokeResult> {
  return runSmoke((seed, passSignal, mode) => smokePassInFrame(html, seed, passSignal, mode), { signal, narrow: true, everyday: true, ease: true, clear: html, tests: readTests(html) });
}

/** Only the app's own tests (core/app/jobTests.ts), for a change that was made without the model and so was not run by it. */
export function runTestsInFrame(html: string, signal: AbortSignal): Promise<JobResult[]> {
  return runJobs((seed, passSignal, mode) => smokePassInFrame(html, seed, passSignal, mode), readTests(html), { signal });
}

function smokePassInFrame(html: string, seed: Record<string, string>, signal: AbortSignal, mode?: FrameMode): Promise<SmokePass> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const channel = previewChannel();
    const frame = document.createElement("iframe");
    frame.title = "Smoke run";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", SMOKE_SANDBOX);
    // On screen but unseen, so the browser does not throttle its timers (see SMOKE_FRAME_STYLE).
    frame.style.cssText = mode?.kind === "narrow" ? SMOKE_NARROW_STYLE : SMOKE_FRAME_STYLE;
    const onMessage = (event: MessageEvent<unknown>) => {
      const pass = readSmokePass(heard(event, frame, channel, () => MAX_REPORT_CHARS));
      if (!pass) return;
      close();
      resolve(pass);
    };
    const onAbort = () => {
      close();
      reject(signal.reason);
    };
    const close = () => {
      window.removeEventListener("message", onMessage);
      signal.removeEventListener("abort", onAbort);
      frame.remove();
    };
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", onAbort, { once: true });
    frame.srcdoc = smokeDoc(html, seed, channel, undefined, undefined, mode);
    document.body.append(frame);
  });
}

const LOOKED_MOST = 12;

/** What the app holds while it is tried here, for Saved data. */
export interface TriedData {
  /** Goes up with each change, by the app or by hand. */
  version: number;
  get: () => Record<string, unknown>;
  /** Changed by hand: the app opens again with it, and it stays until the person starts over. */
  put: (kv: Record<string, unknown>) => void;
  /** Whether it is there again when Builder is opened the next time. Absent: Builder has nowhere to keep it. */
  kept?: TrialState;
  /** Lets go of everything that was put in here. */
  restart: () => void;
}

/**
 * Owns the preview iframe's document and talks to it: rebuilds after a short pause in typing, runs actions, keeps the call log.
 * `kv` is what an html app's storage holds at start (the "With sample data" stage); a change to it rebuilds at once. What the person
 * puts in while trying it stays through a rebuild, until `reload`.
 */
export function usePreview(draft: Draft, theme: "light" | "dark", endpointUp: boolean, active = true, saves = 0, kv?: Record<string, string>,
  pointer?: { onEvent?: (event: Record<string, unknown>) => void; point?: boolean; hand?: boolean; words?: boolean; look?: boolean; where?: boolean; spots?: boolean; together?: { id: string; name: string }; watch?: boolean; pointAt?: boolean; views?: boolean; answer?: PreviewAnswer;
    /** What the data to start with is called ("empty", "sample"): each has its own things put in by hand. */
    seat?: string;
    /** Where it is kept when Builder closes (core/keptTrial.ts). */
    trial?: TrialStore;
    /** The person's own data (Labs, core/app/realPreview.ts): only these actions, read by Builder for the page. The page gets none of the other parts but `views`. */
    real?: { ids: readonly string[]; read: RealRead }; noted?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const connection = useRef<ReturnType<typeof connectPreview> | null>(null);
  const [calls, setCalls] = useState<Call[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [toast, setToast] = useState("");
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  // How long the last rebuild took to show: from the moment the document was swapped to the frame's load.
  const swappedAt = useRef(0);
  const [reloadMs, setReloadMs] = useState<number | null>(null);
  // The rebuild a save (⌘S) asked for: which save it was and how long it took, so the editor's Saved pill can say both.
  const swapSaves = useRef<number | null>(null);
  const [saveReload, setSaveReload] = useState<{ saves: number; ms: number } | null>(null);
  const loaded = useCallback(() => {
    drawFrame(frame.current);
    if (!swappedAt.current) return;
    const ms = Math.max(1, Math.round(performance.now() - swappedAt.current));
    setReloadMs(ms);
    if (swapSaves.current !== null) setSaveReload({ saves: swapSaves.current, ms });
    swappedAt.current = 0;
    swapSaves.current = null;
  }, []);
  const swap = (bySave: number | null = null) => { swappedAt.current = performance.now(); swapSaves.current = bySave; setDoc(buildDoc()); setPutIn(tried.current !== null); };
  const lastSaves = useRef(saves);
  // An html app's `mini.ask` is answered by Builder's own model when the stage lends it (`answer`); bounded in previewAsker.
  const answers = Boolean(pointer?.answer);
  const onAnswer = useRef(pointer?.answer);
  onAnswer.current = pointer?.answer;
  const kvKey = `${kv ? JSON.stringify(kv) : ""}${pointer && pointer.point !== false ? "|point" : ""}${pointer?.hand ? "|hand" : ""}${pointer?.words ? "|words" : ""}${pointer?.look ? "|look" : ""}${pointer?.where ? "|where" : ""}${pointer?.spots ? "|spots" : ""}${pointer?.together ? `|together ${pointer.together.id}` : ""}${pointer?.watch ? "|watch" : ""}${pointer?.pointAt ? "|pointat" : ""}${pointer?.views ? "|views" : ""}${answers ? "|answers" : ""}${pointer?.noted ? "|noted" : ""}${pointer?.real ? `|real ${pointer.real.ids.join(" ")}` : ""}${pointer?.seat ? `|${pointer.seat}` : ""}`;
  const onPointer = useRef(pointer?.onEvent);
  onPointer.current = pointer?.onEvent;
  const lastKv = useRef(kvKey);
  const onRead = useRef(pointer?.real?.read);
  onRead.current = pointer?.real?.read;
  // What the person put into the app while trying it, as it was at its last save: the next version opens with it, as the app itself
  // does once it is in use. Other data to start with (`base`) or a restart lets it go.
  // A record is told by its key and when it was made: rows of a spreadsheet are the same ones after the app got another field.
  const base = kv ? JSON.stringify(Object.entries(kv).map(([k, v]) => (k.startsWith(RECORD_PREFIX) && isRecord(v) ? [k, v.createdAt] : [k, v]))) : "";
  // `mine`: it was looked after in Saved data. Then it is the person's, and other data to start with does not take its place.
  const place = `${draft.projectId ?? draft.id}|${pointer?.seat ?? ""}`;
  const placeRef = useRef(place);
  const tried = useRef<{ base: string; kv: Record<string, unknown>; mine?: true } | null>(null);
  /** What was put in with other data to start with: it is there again when the person goes back to that. */
  const others = useRef(new Map<string, { base: string; kv: Record<string, unknown> } | null>());
  const placed = useRef(false);
  if (!placed.current || placeRef.current !== place) {
    if (placed.current) others.current.set(placeRef.current, tried.current);
    placed.current = true;
    placeRef.current = place;
    const had = looked.get(place);
    tried.current = had ? { base: "", kv: had, mine: true } : others.current.get(place) ?? null;
  }
  const [dataAt, setDataAt] = useState(0);
  const store = draft.projectId && pointer?.seat ? pointer.trial : undefined;
  const [kept, setKept] = useState<TrialState>("kept");
  const storeRef = useRef(store);
  storeRef.current = store;
  /** Kept things are only written once what was kept before was read: they are never written over unseen. */
  const readyAt = useRef("");
  const save = () => { if (store && readyAt.current === placeRef.current && tried.current) { const [project = "", seat = ""] = placeRef.current.split("|"), at = placeRef.current; store.keep(project, seat, tried.current.kv, (s) => { if (placeRef.current === at) setKept(s); }); } };
  const opening = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(opening.current), []);
  const hold = (kv: Record<string, unknown>) => {
    tried.current = { base: baseRef.current, kv, mine: true };
    looked.delete(placeRef.current);
    looked.set(placeRef.current, kv);
    if (looked.size > LOOKED_MOST) looked.delete(looked.keys().next().value as string);
    save();
  };
  /** The person put something in: the stage says that it is for trying. */
  const [putIn, setPutIn] = useState(false);
  const baseRef = useRef(base);
  baseRef.current = base;
  const buildDoc = (): { channel: string; html: string; real?: readonly string[] } => {
    const channel = previewChannel();
    // With the person's own data in it the page is locked, and has none of the parts that tell Builder what is on it.
    if (draft.app && pointer?.real) {
      return { channel, real: pointer.real.ids, html: buildAppDoc(draft.app.html, { theme, icon: drawnUrl(draft), textScale: textScaleNow(), motion: motionNow(), real: true, ...(kv ? { kv } : {}), ...(pointer.views ? { views: true } : {}) }, channel) };
    }
    if (tried.current?.base !== base && !tried.current?.mine) tried.current = null;
    const held = tried.current?.kv ?? kv;
    const html = draft.app
      ? buildAppDoc(draft.app.html, { theme, icon: drawnUrl(draft), textScale: textScaleNow(), motion: motionNow(), tried: true, documents: true, ...(held ? { kv: held } : {}), ...(pointer && pointer.point !== false ? { point: true } : {}), ...(pointer?.hand ? { hand: true } : {}), ...(pointer?.words ? { words: true } : {}), ...(pointer?.look ? { look: true } : {}), ...(pointer?.where ? { where: true } : {}), ...(pointer?.spots ? { spots: true } : {}), ...(pointer?.together ? { together: pointer.together } : {}), ...(pointer?.watch ? { watch: true } : {}), ...(pointer?.pointAt ? { pointAt: true } : {}), ...(pointer?.views ? { views: true } : {}), ...(answers ? { answers: true } : {}), ...(pointer?.noted ? { noted: true } : {}) }, channel)
      : buildPreviewDoc(draft, { theme, endpointUp }, channel);
    return { channel, html };
  };
  const [doc, setDoc] = useState((): ReturnType<typeof buildDoc> => (active ? buildDoc() : { channel: "", html: "" }));
  const first = useRef(true);
  const dirty = useRef(!active);
  const liveHot = useRef({ theme, endpointUp, styles: draft.files.styles });
  // Full srcdoc rebuild only when code (an html app's page included), manifest, capabilities, visual blocks, blueprint, or explicit save/reload change.
  // Theme, CSS styles, and endpointUp hot-update the warm iframe instantaneously via postMessage (<1ms, zero flash).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (active) return;
      dirty.current = true;
      return;
    }
    if (!active) {
      dirty.current = true;
      return;
    }
    // Save (⌘S) does not wait for the pause in typing.
    const saved = saves !== lastSaves.current;
    lastSaves.current = saves;
    // Switching the sample data is a click, not typing: show it now.
    const reseeded = kvKey !== lastKv.current;
    lastKv.current = kvKey;
    if (dirty.current || saved || reseeded) {
      dirty.current = false;
      liveHot.current = { theme, endpointUp, styles: draft.files.styles };
      setCalls([]); setErrors([]); setTitle(""); setToast("");
      swap(saved ? saves : null);
      return;
    }
    const t = setTimeout(() => {
      liveHot.current = { theme, endpointUp, styles: draft.files.styles };
      setCalls([]); setErrors([]); setTitle(""); setToast("");
      swap();
    }, 180);
    return () => clearTimeout(t);
  }, [draft.id, draft.version, draft.surfaces, draft.capabilities, draft.blueprint, draft.tailor, draft.visual, draft.files.view, draft.files.worker, draft.app?.html, nonce, active, saves, kvKey]);

  // Instant <1ms postMessage hot-updates for theme, CSS styles, and endpoint toggle on the already-warm preview iframe.
  useEffect(() => {
    const win = frame.current?.contentWindow;
    if (!active || !doc.channel || !win) return;
    const prev = liveHot.current;
    if (prev.theme !== theme) {
      prev.theme = theme;
      win.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "theme", theme }, "*");
    }
    if (prev.styles !== draft.files.styles) {
      prev.styles = draft.files.styles;
      win.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "styles", styles: draft.files.styles }, "*");
    }
    if (prev.endpointUp !== endpointUp) {
      prev.endpointUp = endpointUp;
      win.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "endpoint", endpointUp }, "*");
    }
  }, [theme, draft.files.styles, endpointUp, active, doc.channel]);
  // The preview follows Settings, General, Text size and Motion as the installed app does, without starting again.
  useEffect(() => {
    if (!doc.channel || typeof MutationObserver !== "function") return;
    let was = textScaleNow(), moved = motionNow();
    const seen = new MutationObserver(() => {
      const scale = textScaleNow(), motion = motionNow();
      if (motion !== moved) {
        moved = motion;
        frame.current?.contentWindow?.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "motion", motion }, "*");
      }
      if (scale === was) return;
      was = scale;
      frame.current?.contentWindow?.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "text-size", scale }, "*");
    });
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-motion"] });
    return () => seen.disconnect();
  }, [doc.channel]);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || !doc.channel) return;
    const channel = doc.channel;
    if (doc.real) {
      // The page holds the person's own data: Builder hears its reads and which screen is open, and nothing else it says.
      const reader = previewReader(doc.real,
        (action, input) => onRead.current?.(action, input) ?? Promise.reject(new Error("Mini could not read it.")),
        (body) => { try { element.contentWindow?.postMessage({ mini_preview_cmd: 1, channel, type: "use-result", ...body }, "*"); } catch { /* the frame is gone */ } });
      const client = connectPreview(element, channel, (event) => {
        if (event.type === "use") reader.onEvent(event);
        else if (event.type === "views") onPointer.current?.(event);
      });
      connection.current = client;
      return () => { connection.current = null; client.dispose(); reader.dispose(); };
    }
    const asker = previewAsker(
      (prompt, system, signal) => onAnswer.current?.(prompt, system, signal) ?? Promise.reject(new Error("The AI model could not answer.")),
      (body) => { try { element.contentWindow?.postMessage({ mini_preview_cmd: 1, channel, type: "ask-result", ...body }, "*"); } catch { /* the frame is gone */ } },
    );
    const client = connectPreview(element, doc.channel, ({ type, kind, what, detail, message, title, text, ...rest }) => {
      if (type === "ask") asker.onEvent({ type, ...rest });
      else if (type === "documents") void documentsScript().then((script) => { try { element.contentWindow?.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type: "documents", script }, "*"); } catch { /* the frame is gone */ } });
      else if (type === "call" && typeof kind === "string" && typeof what === "string") {
        const call = { n: ++seq.current, kind, what, detail };
        setCalls((c) => [...c.slice(-39), call]);
      } else if (type === "error" && typeof message === "string") {
        setErrors((x) => (x.includes(message) ? x : [...x.slice(-4), message]));
      } else if (type === "title" && typeof title === "string") setTitle(title);
      else if (type === "tried") {
        // With a place to keep it, all that is put in is the person's.
        if (tried.current?.mine || storeRef.current) { if (isRecord(rest.kv)) hold(rest.kv); else setKept("big"); } else tried.current = isRecord(rest.kv) ? { base: baseRef.current, kv: rest.kv } : null;
        setPutIn(true);
        setDataAt((n) => n + 1);
      }
      else if (type === "toast" && typeof text === "string") setToast(text);
      else if (type === "pointed" || type === "located" || type === "point-off" || type === "hand-key" || type === "retext" || type === "words-off" || type === "marks" || type === "toured" || type === "spot" || type === "try-open" || type === "try-put" || type === "try-drop" || type === "watch-leave" || type === "views") onPointer.current?.({ type, kind, what, detail, message, title, text, ...rest });
    });
    connection.current = client;
    return () => { connection.current = null; client.dispose(); asker.dispose(); };
  }, [doc.channel]);

  const run = useCallback((action: string, input?: unknown) => connection.current?.run(action, input) ?? Promise.resolve(closed), []);

  // A command to the frame's own document (the pointer's `point`, `pins` and `glow`); dropped while there is none.
  const command = useCallback((type: string, body: Record<string, unknown> = {}) => {
    const win = frame.current?.contentWindow;
    if (!win || !doc.channel) return;
    win.postMessage({ mini_preview_cmd: 1, channel: doc.channel, type, ...body }, "*");
  }, [doc.channel]);

  const swapRef = useRef(swap);
  swapRef.current = swap;
  const pointerRef = useRef(pointer);
  pointerRef.current = pointer;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    if (!store) return;
    const at = place, [project = "", seat = ""] = place.split("|");
    let live = true;
    readyAt.current = "";
    setKept("kept");
    // Read before while Builder was open: what is here is newer.
    if (seen.has(at)) { readyAt.current = at; save(); if (tried.current) setPutIn(true); return; }
    store.read(project, seat).then((kv) => {
      if (!live || placeRef.current !== at || readyAt.current === at) return;
      readyAt.current = at;
      seen.add(at);
      const now = tried.current;
      if (!kv) { save(); return; }
      // Something was put in before it was read: both stay, and the newest wins.
      const both = now ? { ...kv, ...now.kv } : kv;
      if (now) hold(both);
      else { tried.current = { base: baseRef.current, kv: both, mine: true }; looked.set(at, both); }
      setPutIn(true);
      setDataAt((n) => n + 1);
      if (activeRef.current && !pointerRef.current?.real) swapRef.current(); else dirty.current = true;
    }, () => { if (live && placeRef.current === at) setKept("failed"); });
    return () => { live = false; };
  }, [store, place]);
  const restart = () => { if (store) { const [project = "", seat = ""] = placeRef.current.split("|"); void store.drop(project, seat).catch(() => {}); readyAt.current = placeRef.current; seen.add(placeRef.current); setKept("kept"); } tried.current = null; looked.delete(placeRef.current); setPutIn(false); setDataAt((n) => n + 1); setNonce((n) => n + 1); };
  const data: TriedData = {
    version: dataAt,
    get: () => (tried.current && (tried.current.mine || tried.current.base === base) ? tried.current.kv : (kv ?? {})),
    put: (next) => {
      hold(next);
      setPutIn(true);
      setDataAt((n) => n + 1);
      // Several changes one after the other open the app once.
      clearTimeout(opening.current);
      opening.current = setTimeout(() => { if (activeRef.current) swapRef.current(); else dirty.current = true; }, 120);
    },
    restart,
    ...(store ? { kept } : {}),
  };

  return { frame, data, putIn, doc: doc.html, real: doc.real !== undefined, command, reloadMs, saveReload, loaded, calls, errors, title, toast, clearToast: () => setToast(""), run, reload: () => {
    // Data looked after by hand goes only with "Start over" there; a reload opens the app again with it.
    if (tried.current?.mine || store) setNonce((n) => n + 1); else restart();
  } };
}
