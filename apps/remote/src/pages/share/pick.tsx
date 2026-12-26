// Choosing a file, and handing one over: the browser's own chooser and its own download, as in Mini's other apps. No permission is needed.
import { useCallback, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { FILE_MAX } from "./file";

/** `text` is null when it could not be read, or was too large to be looked at. */
export interface PickedFile { name: string; text: string | null; large: boolean; /** Another one each time, also for the same file. */ n: number }
let count = 0;

/** A hidden chooser, to be put in the page once, and what opens it. */
export function useFilePick(onFile: (f: PickedFile) => void): { input: ComponentChildren; pick: () => void } {
  const ref = useRef<HTMLInputElement>(null);
  const take = async (f: File | undefined) => {
    if (!f) return;
    const large = f.size > FILE_MAX;
    onFile({ name: f.name, large, n: ++count, text: large ? null : await f.text().catch(() => null) });
  };
  return {
    input: <input ref={ref} type="file" accept=".json,application/json" hidden tabIndex={-1} aria-hidden="true" data-pages-file onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void take(f); }} />,
    pick: useCallback(() => ref.current?.click(), []),
  };
}

/** Starts the download. False when this window refuses it. */
export function download(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" })), a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch { return false; }
}
