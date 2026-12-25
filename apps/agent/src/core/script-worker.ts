// The thread a script runs in (script-thread.ts). It holds the engine and nothing of Mini: a read is a question to the window.
import { runHere, type ScriptEnd } from "./script-engine";

export type ToThread = { run: string; thinkMs: number } | { id: number; value: unknown } | { id: number; error: string };
export type FromThread = { id: number; tool: string; input: unknown } | { end: ScriptEnd };

interface Port { postMessage(m: FromThread): void; onmessage: ((e: { data: ToThread }) => void) | null }

export function serve(port: Port): void {
  const waiting = new Map<number, { yes(v: unknown): void; no(e: Error): void }>();
  let ids = 0;
  port.onmessage = ({ data }) => {
    if ("run" in data) {
      void runHere(data.run, (tool, input) => new Promise((yes, no) => { waiting.set(++ids, { yes, no }); port.postMessage({ id: ids, tool, input }); }), { thinkMs: data.thinkMs })
        .then((end) => port.postMessage({ end }));
      return;
    }
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) w?.no(new Error(data.error));
    else w?.yes(data.value);
  };
}

if (typeof document === "undefined" && typeof (globalThis as { importScripts?: unknown }).importScripts === "function") serve(globalThis as unknown as Port);
