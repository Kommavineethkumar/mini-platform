import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { buildPreviewDoc } from "../core/preview";
import type { Draft } from "../core/types";

export interface Call { n: number; kind: string; what: string; detail?: unknown }
export interface RunResult { ok: boolean; output?: unknown; error?: { code: string; message: string } }

/** Owns the preview iframe's document and talks to it: rebuilds after a short pause in typing, runs actions, keeps the call log. */
export function usePreview(draft: Draft, theme: "light" | "dark", endpointUp: boolean) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [calls, setCalls] = useState<Call[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [toast, setToast] = useState("");
  const [nonce, setNonce] = useState(0);
  const pending = useRef(new Map<number, (r: RunResult) => void>());
  const readyWaiters = useRef<Array<() => void>>([]);
  const isReady = useRef(false);
  const seq = useRef(0);

  const [doc, setDoc] = useState(() => buildPreviewDoc(draft, { theme, endpointUp }));
  const first = useRef(true);
  // What the preview depends on, compared by identity: every edit swaps in a new `files`, `surfaces` or `capabilities`, so a keystroke never
  // serialises the sources. Typing changes it often, so the document is rebuilt after a pause.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      isReady.current = false; setCalls([]); setErrors([]); setTitle("");
      setDoc(buildPreviewDoc(draft, { theme, endpointUp }));
    }, 260);
    return () => clearTimeout(t);
  }, [draft.id, draft.version, draft.surfaces, draft.capabilities, draft.files, theme, endpointUp, nonce]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.miniPreview !== 1 || e.source !== frame.current?.contentWindow) return;
      if (d.type === "ready") { isReady.current = true; readyWaiters.current.splice(0).forEach((f) => f()); }
      else if (d.type === "call") setCalls((c) => [...c.slice(-39), { n: ++seq.current, kind: d.kind, what: d.what, detail: d.detail }]);
      else if (d.type === "error") setErrors((x) => (x.includes(d.message) ? x : [...x.slice(-4), String(d.message)]));
      else if (d.type === "title") setTitle(String(d.title ?? ""));
      else if (d.type === "toast") setToast(String(d.text ?? ""));
      else if (d.type === "reply") { pending.current.get(d.id)?.({ ok: d.ok, output: d.output, error: d.error }); pending.current.delete(d.id); }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const run = useCallback((action: string, input: unknown = {}): Promise<RunResult> => new Promise((resolve) => {
    const go = () => {
      const id = ++seq.current;
      const timer = setTimeout(() => { pending.current.delete(id); resolve({ ok: false, error: { code: "timeout", message: "The preview did not answer." } }); }, 5000);
      pending.current.set(id, (r) => { clearTimeout(timer); resolve(r); });
      frame.current?.contentWindow?.postMessage({ mini_preview_cmd: 1, type: "run", id, action, input }, "*");
    };
    if (isReady.current) go(); else readyWaiters.current.push(go);
  }), []);

  return { frame, doc, calls, errors, title, toast, clearToast: () => setToast(""), run, reload: () => setNonce((n) => n + 1) };
}
