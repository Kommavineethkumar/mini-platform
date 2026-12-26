// "Save files from this page": the one line that says how the saving goes, in the pane's flow under the page (a native page would cover
// anything drawn over it). It speaks for all the files, offers Stop while they come, and at the end what failed and a way to try again.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, ProgressLine } from "@mini/kit";
import { WHY_LINE, batchLine, countOf } from "../core/fileBatch";
import { closeSaving, oddOnes, saveAgain, saving, stopSaving } from "../pageFiles";
import { Scrolls } from "./Scrolls";
import "./PageFiles.css";

/** When everything was saved, the line leaves by itself after this long, unless the pointer or the keyboard is on it. */
export const LEAVE_MS = 20_000;

export function SavingFiles({ onDownloads }: { onDownloads: () => void }) {
  const s = saving.value;
  const strip = useRef<HTMLElement>(null);
  const [held, setHeld] = useState(false);
  const [which, setWhich] = useState(false);
  const c = s ? countOf(s.items) : null, odd = s ? oddOnes(s.items) : [];
  const done = s?.phase === "done", clean = !!done && !!c && c.saved === c.all && !odd.length;

  useEffect(() => { setWhich(false); }, [s?.id]);
  useEffect(() => {
    if (!clean || held) return;
    const t = setTimeout(closeSaving, LEAVE_MS);
    return () => clearTimeout(t);
  }, [clean, held, s?.id]);
  // The button that was pressed can go (Stop, Try again): focus stays on the line instead of falling to the page.
  const inside = useRef(false);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) { inside.current = false; return; }
    if (inside.current && !el.contains(document.activeElement)) el.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true });
  }, [s?.phase, s?.id]);
  if (!s || !c) return null;

  const failed = s.items.filter((i) => i.state === "failed");
  const line = batchLine(s.items, s.phase);
  return (
    <section ref={strip} class="pf-strip" aria-label="Saving files" data-mini-region="saving-files" data-mini-region-label="Saving files"
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocusCapture={() => { inside.current = true; setHeld(true); }}
      onBlurCapture={(e) => { if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) { inside.current = false; setHeld(false); } }}>
      <div class="pf-row">
        <Icon name={done ? (clean ? "check" : "warn") : "download"} size={14} />
        <span class="pf-line">{line}</span>
        {done ? <>
          {failed.length > 0 && <Button size="sm" kind="ghost" expanded={which} onClick={() => setWhich(!which)}>{failed.length === 1 ? "Which one" : "Which ones"}</Button>}
          {failed.length > 0
            ? <Button size="sm" onClick={() => saveAgain("failed")}>{failed.length === 1 ? "Try that one again" : `Try the ${failed.length} that failed again`}</Button>
            : c.stopped > 0 && <Button size="sm" onClick={() => saveAgain("stopped")}>{!c.saved ? "Start again" : c.stopped === 1 ? "Save the other one" : `Save the other ${c.stopped}`}</Button>}
          {c.saved > 0 && <Button size="sm" kind="ghost" onClick={onDownloads}>Show downloads</Button>}
          <IconButton icon="x" label="Close" size={13} onClick={closeSaving} />
        </> : <Button size="sm" kind="ghost" disabled={s.phase === "stopping"} onClick={stopSaving}>Stop</Button>}
      </div>
      {!done && <ProgressLine value={(c.saved + c.failed) / c.all} label="Files saved" />}
      {/* Said when it begins, when it is stopped and when it ends, not for each file. */}
      <span class="sr-only" role="status">{s.phase === "saving" ? (c.all === 1 ? "Saving 1 file" : `Saving ${c.all} files`) : line}</span>
      {done && which && <Scrolls as="ul" class="pf-failed" label="Files that failed" of={failed.length}>{failed.map((i) => <li key={i.file.id}><span class="pf-name">{i.file.words || i.file.name}</span> <span class="pf-why">{WHY_LINE[i.why ?? "failed"]}</span></li>)}</Scrolls>}
      {done && odd.length > 0 && <p class="pf-note">{`${odd.slice(0, 3).join(", ")}${odd.length > 3 ? ` and ${odd.length - 3} more` : ""} ${odd.length === 1 ? "is a program" : "are programs"}, not what the page named. Don't open ${odd.length === 1 ? "it" : "them"} unless you trust the site.`}</p>}
    </section>
  );
}
