// The thread a pattern looks in (run.ts). It says when each file is done, so the window knows that it is still getting on.
import { compile, type PatternAsk, type PatternFile, patternIn } from "./model";

export type FromThread = { ready: true } | { at: number; found?: PatternFile } | { end: true; cut: boolean };
interface Port { postMessage(m: FromThread): void; onmessage: ((e: { data: PatternAsk }) => void) | null }

export function serve(port: Port): void {
  port.onmessage = ({ data }) => {
    const re = compile(data.source, data.caseSensitive);
    let lines = 0;
    for (const [at, f] of data.files.entries()) {
      if (lines > data.most) { port.postMessage({ end: true, cut: true }); return; }
      const found = patternIn(f.path, f.text, re, data, data.perFile);
      lines += found.lines.length;
      port.postMessage(found.lines.length || found.name ? { at, found } : { at });
    }
    port.postMessage({ end: true, cut: false });
  };
  port.postMessage({ ready: true });
}
if (typeof document === "undefined" && typeof self !== "undefined") serve(self as unknown as Port);
