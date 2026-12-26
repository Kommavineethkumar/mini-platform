// "Choose file" also takes a file that is dragged onto it. While one is dragged over the window the row shows where it may land, so
// nobody has to guess; one let go beside it does nothing, where the browser would open it in place of the whole app. A place that takes
// drops itself around the button (`BringFiles`, or anything marked `data-own-drop`) keeps doing so.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

const carriesFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** Drags another of these rows has already answered: a page can hold two, and both say that they take a file. */
const ours = new WeakSet<Event>();

/** Whether a file is one an `accept` list asks for: ".csv", "image/png", "image/*". No list takes everything. */
export function acceptsFile(file: { name: string; type: string }, accept?: string): boolean {
  const asked = (accept ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (!asked.length) return true;
  const name = file.name.toLowerCase(), type = file.type.toLowerCase();
  return asked.some((a) => (a.startsWith(".") ? name.endsWith(a) : a.endsWith("/*") ? type.startsWith(a.slice(0, -1)) : type === a));
}

export function useFileDrop(ref: RefObject<HTMLElement | null>, o: { accept?: string; multiple?: boolean; disabled?: boolean; onFiles: (files: File[]) => void }): { state: "ready" | "over" | undefined; says: string | undefined } {
  const [state, setState] = useState<"ready" | "over" | undefined>(undefined);
  const [refused, setRefused] = useState(false);
  const latest = useRef(o);
  latest.current = o;
  useEffect(() => {
    const el = ref.current;
    if (!el || o.disabled || el.closest(".bring-drop, [data-own-drop]")) return;
    let away: ReturnType<typeof setTimeout> | undefined;
    const end = () => { clearTimeout(away); setState(undefined); };
    const here = (e: DragEvent): boolean => {
      // A little more than the row itself: it is one line tall.
      const r = el.getBoundingClientRect();
      return r.width > 0 && e.clientX >= r.left - 8 && e.clientX <= r.right + 8 && e.clientY >= r.top - 8 && e.clientY <= r.bottom + 8;
    };
    const covered = (): boolean => {
      const all = [...document.querySelectorAll('[aria-modal="true"]')], top = all[all.length - 1];
      return !!top && !top.contains(el);
    };
    const onOver = (e: DragEvent) => {
      if ((e.defaultPrevented && !ours.has(e)) || !carriesFiles(e) || covered()) return;
      const first = !ours.has(e), over = here(e);
      ours.add(e);
      e.preventDefault();
      if (e.dataTransfer && (first || over)) e.dataTransfer.dropEffect = over ? "copy" : "none";
      setRefused(false);
      setState(over ? "over" : "ready");
      // No event says that the file was carried out of the window in every engine: the next "over" just does not come.
      clearTimeout(away);
      away = setTimeout(end, 400);
    };
    const onDrop = (e: DragEvent) => {
      const mine = (!e.defaultPrevented || ours.has(e)) && carriesFiles(e) && !covered();
      end();
      if (!mine) return;
      ours.add(e);
      e.preventDefault();
      if (!here(e)) return;
      const { accept, multiple, onFiles } = latest.current;
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => acceptsFile(f, accept));
      setRefused(!files.length);
      if (files.length) onFiles(multiple ? files : files.slice(0, 1));
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => { clearTimeout(away); window.removeEventListener("dragover", onOver); window.removeEventListener("drop", onDrop); };
  }, [o.disabled]);
  return { state, says: state ? "Drop it here" : refused ? "That kind of file does not work here" : undefined };
}
