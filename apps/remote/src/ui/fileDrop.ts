// A file dropped on a box that takes only words. A Linux window is told of the file and not given it: its list of addresses reads as
// empty, and left alone the engine writes the file's address into the words. A dragged link can be read, and lands as it always did.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/** Whether a drop is such a file. */
export function fileNotHanded(dt: DataTransfer | null | undefined): boolean {
  const types = Array.from(dt?.types ?? []);
  return !!dt && !dt.files?.length && !types.includes("Files") && types.includes("text/uri-list") && !dt.getData("text/plain") && !dt.getData("text/uri-list");
}
/** Keeps the address out of the box, and says what works instead. A plain listener: not every engine has drops as a property. */
export function useNoFiles(box: RefObject<HTMLElement>, say: (words: string) => void, terminal = false): void {
  const now = useRef({ say, terminal });
  now.current = { say, terminal };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const drop = (e: DragEvent) => {
      if (!fileNotHanded(e.dataTransfer)) return;
      e.preventDefault();
      now.current.say(now.current.terminal ? "A file can't be dropped here. Type where it is instead." : "A file can't be dropped here. Open the Agent, press Add, then Attach files.");
    };
    el.addEventListener("drop", drop);
    return () => el.removeEventListener("drop", drop);
  }, []);
}
