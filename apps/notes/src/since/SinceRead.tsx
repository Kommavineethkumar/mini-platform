// The quiet line over a shared note that a teammate changed since this person last read it, and, when asked, the changed lines.
// It only shows: the note under it stays open to write in, and writing puts this away.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, ago } from "@mini/kit";
import { useMakesRoom } from "../ui/motion";
import { sinceRows } from "./model";
import type { SinceLine } from "./useSinceRead";
import "./since.css";

const SAID = { added: "Added: ", removed: "Removed: ", same: "" } as const;

/** `onClose`: with whether the keyboard was in here, so it can go on to the note. */
export function SinceRead({ line, draft, onClose }: { line: SinceLine; draft: string; onClose: (hadFocus: boolean) => void }) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const drawn = useMemo(() => sinceRows(line.before, draft), [line.before, draft]);
  const shown = open && drawn;
  const room = useRef<HTMLDivElement>(null);
  useMakesRoom(room, shown ? "changes" : "", (el) => [...el.children] as HTMLElement[]);
  // Changed, and changed back while it was open: there is nothing to say any more.
  if (line.before === draft) return null;
  return (
    <section ref={box} class="since-read" aria-label="Changed since you read it">
      <div class="since-line">
        <span class="since-words">{line.words}</span>
        <span class="since-when" title={new Date(line.at).toLocaleString()}>{ago(line.at)}</span>
        {drawn && <Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide changes" : "Show changes"}</Button>}
        <IconButton icon="x" size={13} label="Close" onClick={() => onClose(!!box.current?.contains(document.activeElement))} />
      </div>
      <div ref={room} class="since-room">
        {shown && (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the drawing scrolls, so keyboard users need to be able to reach it
          <div class="since-rows" role="document" aria-label={`What changed: ${shown.words}`} tabIndex={0}>
            {shown.rows.map((r, i) => r.kind === "fold"
              ? <span key={i} class="since-fold">{r.count} unchanged {r.count === 1 ? "line" : "lines"}</span>
              : (
                <span key={i} class={`since-row ${r.kind}`}>
                  <span class="since-sign" aria-hidden="true">{r.kind === "added" ? "+" : r.kind === "removed" ? "−" : ""}</span>
                  <span class="since-text">{SAID[r.kind] && <span class="sr-only">{SAID[r.kind]}</span>}{r.kind === "removed" ? <del>{r.text || "\u00a0"}</del> : r.text || "\u00a0"}</span>
                </span>
              ))}
          </div>
        )}
      </div>
    </section>
  );
}
