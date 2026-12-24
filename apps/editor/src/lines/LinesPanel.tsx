/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// Lines you can work with (Labs, `labsLines`): the panel More opens over the text, in Quick open's look. Moving through the list
// shows how the first lines would read; Enter does it to the document as one Undo step. Escape changes nothing.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { EmptyPanel, Icon, Kbd, useExit } from "@mini/kit";
import { applyLines, linesAt, wordsFor } from "./apply";
import { doLines, LINE_JOBS, type LineJob } from "./model";

/** How many lines the preview shows, and the longest it draws of each. */
const SHOWN = 8, WIDE = 400;
/** The command chosen last, where the next panel starts: tidying several places is the same command again. */
let last: LineJob = "sort";

export function LinesPanel({ view, onDone, onClose }: { view: EditorView; onDone(words: string): void; onClose(): void }) {
  const [run, setRun] = useState(() => linesAt(view));
  const [i, setI] = useState(() => Math.max(0, LINE_JOBS.findIndex((j) => j.id === last)));
  const list = useRef<HTMLDivElement>(null), done = useRef(false), id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useExit(panel);
  const [home] = useState(() => document.activeElement as HTMLElement | null);
  const job = LINE_JOBS[i] ?? LINE_JOBS[0], result = useMemo(() => (job ? doLines(job.id, run.lines, run.whole) : null), [job, run]);

  useLayoutEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i]);
  const close = () => {
    if (done.current) return;
    done.current = true;
    onClose();
    if (home?.isConnected && home !== document.body && view.dom.contains(home)) home.focus({ preventScroll: true }); else view.focus();
  };
  const pick = (n: number) => {
    const j = LINE_JOBS[n];
    if (!j || done.current) return;
    if (view.state.doc !== run.doc) { setI(n); setRun(linesAt(view)); return; } // the text changed under the panel: show it as it is now
    const r = doLines(j.id, run.lines, run.whole);
    if (r.same) { setI(n); return; } // the preview says why there is nothing to do
    last = j.id;
    applyLines(view, run, r.lines);
    onDone(r.done);
    close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? LINE_JOBS.length - 1 : null;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (to !== null) { e.preventDefault(); setI(Math.max(0, Math.min(LINE_JOBS.length - 1, to))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(i); }
    else if (e.key === "Tab") e.preventDefault(); // the list is the panel's one stop; Escape leaves it
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // The first letter goes to the next command that starts with it, as in a menu.
      const n = [...LINE_JOBS.keys()].map((k) => (i + 1 + k) % LINE_JOBS.length).find((k) => LINE_JOBS[k]?.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (n !== undefined) { e.preventDefault(); setI(n); }
    }
  };
  const words = result ? wordsFor(result) : "", shown = result?.lines.slice(0, SHOWN) ?? [], more = (result?.lines.length ?? 0) - shown.length;

  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={close} />
      <div ref={panel} class="qo lines" role="dialog" aria-label="Sort and tidy lines" onKeyDown={key}>
        <div class="qo-in"><Icon name="list" size={14} /><span class="lines-t">Sort and tidy</span><span class="lines-of">{run.whole ? `The whole file, ${run.lines.length.toLocaleString("en-US")} lines` : run.first === run.last ? `Line ${run.first.toLocaleString("en-US")}` : `Lines ${run.first.toLocaleString("en-US")} to ${run.last.toLocaleString("en-US")}`}</span></div>
        <div class="lines-in">
          <div ref={list} class="qo-list" id={id} role="listbox" aria-label="What to do with the lines" tabIndex={0} aria-activedescendant={`${id}-${i}`} aria-describedby={`${id}-says`}>
            {LINE_JOBS.map((j, n) => (
              <div key={j.id} id={`${id}-${n}`} class={`res${n > 0 && LINE_JOBS[n - 1]?.group !== j.group ? " first" : ""}`} role="option" aria-selected={n === i} onMouseMove={() => { if (n !== i) setI(n); }} onClick={() => pick(n)}><span class="n">{j.label}</span></div>
            ))}
          </div>
          <div class="lines-see">
            <p id={`${id}-says`} class={`lines-says${result?.same ? " same" : ""}`} role="status">{result?.same ? `${result.same}, so nothing would change.` : words}</p>
            {result?.same ? <EmptyPanel size="inline" icon={null} title="Choose another one from the list." /> : <pre class="lines-pre">{shown.map((l, n) => <span key={n} class="l">{l.slice(0, WIDE) || " "}</span>)}{more > 0 && <span class="l more">{`and ${more.toLocaleString("en-US")} more`}</span>}</pre>}
          </div>
        </div>
        <div class="qo-foot"><Kbd>↑↓</Kbd> look <Kbd>↵</Kbd> do it <Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
