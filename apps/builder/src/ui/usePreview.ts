import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { buildFixtureDoc, buildPreviewDoc } from "../core/preview";
import type { PreviewConfig } from "../core/previewRuntime";
import type { Draft } from "../core/types";
import type { Fixture } from "../core/workshop";

export interface Call { n: number; kind: string; what: string; detail?: unknown }
export interface RunResult { ok: boolean; output?: unknown; error?: { code: string; message: string } }

const failure = (code: string, message: string): RunResult => ({ ok: false, error: { code, message } });
const closed = failure("closed", "The preview was closed or reloaded.");
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const previewChannel = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

/** One connection per document. The channel distinguishes reloads in the same iframe. */
export function connectPreview(frame: HTMLIFrameElement, channel: string, onEvent?: (event: Record<string, unknown>) => void) {
  const pending = new Map<number, { send(): void; finish(result: RunResult): void }>();
  let ready = false;
  let disposed = false;
  let nextId = 0;

  const onMessage = (event: MessageEvent<unknown>) => {
    if (!event.source || event.source !== frame.contentWindow || event.origin !== "null") return;
    const envelope = event.data;
    if (!isRecord(envelope) || envelope.miniPreview !== 1 || envelope.channel !== channel) return;
    if (typeof envelope.payload !== "string" || envelope.payload.length > 1_000_000) return;
    let data: unknown;
    try { data = JSON.parse(envelope.payload); } catch { return; }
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
    } else if (ready || data.type !== "suggestion-escape") {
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

/** Owns the preview iframe's document and talks to it: rebuilds after a short pause in typing, runs actions, keeps the call log. */
export function usePreview(draft: Draft, theme: "light" | "dark", endpointUp: boolean, active = true, saves = 0, onSuggestionEscape?: () => void, onDraftPreviewEscape?: () => void) {
  const frame = useRef<HTMLIFrameElement>(null);
  const connection = useRef<ReturnType<typeof connectPreview> | null>(null);
  const suggestionEscape = !!onSuggestionEscape;
  const generatedButtonEscape = !!onDraftPreviewEscape;
  const returnFromModal = useRef(onSuggestionEscape ?? onDraftPreviewEscape);
  returnFromModal.current = active ? onSuggestionEscape ?? onDraftPreviewEscape : undefined;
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
    if (!swappedAt.current) return;
    const ms = Math.max(1, Math.round(performance.now() - swappedAt.current));
    setReloadMs(ms);
    if (swapSaves.current !== null) setSaveReload({ saves: swapSaves.current, ms });
    swappedAt.current = 0;
    swapSaves.current = null;
  }, []);
  const swap = (bySave: number | null = null) => { swappedAt.current = performance.now(); swapSaves.current = bySave; setDoc(buildDoc()); };
  const lastSaves = useRef(saves);
  const buildDoc = () => {
    const channel = previewChannel();
    return { channel, html: buildPreviewDoc(draft, { theme, endpointUp, suggestionEscape, generatedButtonEscape }, channel) };
  };
  const [doc, setDoc] = useState(() => (active ? buildDoc() : { channel: "", html: "" }));
  const first = useRef(true);
  const dirty = useRef(!active);
  const liveHot = useRef({ theme, endpointUp, styles: draft.files.styles });
  // Full srcdoc rebuild only when code, manifest, capabilities, visual blocks, blueprint, or explicit save/reload change.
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
    if (dirty.current || saved) {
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
  }, [draft.id, draft.version, draft.surfaces, draft.capabilities, draft.blueprint, draft.tailor, draft.visual, draft.files.view, draft.files.worker, nonce, active, saves, suggestionEscape, generatedButtonEscape]);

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

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || !doc.channel) return;
    const client = connectPreview(element, doc.channel, ({ type, kind, what, detail, message, title, text }) => {
      // An iframe can request Back only while it still owns focus. Never treat it as a host command.
      if (type === "suggestion-escape" && element.ownerDocument.activeElement === element) returnFromModal.current?.();
      else if (type === "call" && typeof kind === "string" && typeof what === "string") {
        const call = { n: ++seq.current, kind, what, detail };
        setCalls((c) => [...c.slice(-39), call]);
      } else if (type === "error" && typeof message === "string") {
        setErrors((x) => (x.includes(message) ? x : [...x.slice(-4), message]));
      } else if (type === "title" && typeof title === "string") setTitle(title);
      else if (type === "toast" && typeof text === "string") setToast(text);
    });
    connection.current = client;
    return () => { connection.current = null; client.dispose(); };
  }, [doc.channel]);

  const run = useCallback((action: string, input?: unknown) => connection.current?.run(action, input) ?? Promise.resolve(closed), []);

  return { frame, doc: doc.html, reloadMs, saveReload, loaded, calls, errors, title, toast, clearToast: () => setToast(""), run, reload: () => setNonce((n) => n + 1) };
}
