// "Last run: 2 errors" in the status bar (Labs, `labsRunErrors`): a press goes to the next one, and the arrow beside it lists them
// by file, with the command to run again and the way to the Agent. A run that passes says so for a moment and is gone.
import { useEffect, useState } from "preact/hooks";
import { formatShortcut, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { CHANGED, listNote, runWords } from "./model";
import type { RunErrors } from "./useRunErrors";

/** How long "Last run passed" stays. */
export const PASSED_MS = 6000;
/** Rows of the list before "Show more". */
const ROWS = 8;

export function LastRunStatus({ runs }: { runs: RunErrors }) {
  const { run, errors } = runs;
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState("");
  const passed = !!run && !run.running && run.exit === 0 && !run.errors;
  useEffect(() => {
    if (!run || !passed) return;
    const t = setTimeout(() => setOver(run.id), PASSED_MS);
    return () => clearTimeout(t);
  }, [run?.id, passed]);
  useEffect(() => { if (passed || !run) setList(null); }, [passed, !run]);
  const { words, tone } = run ? runWords(run) : { words: "", tone: "quiet" as const };
  const shown = runs.on && !!run && over !== run.id;
  const show = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).closest(".ed-lastrun")?.getBoundingClientRect(); if (r) setList({ x: r.left, y: r.top - 6 }); };
  return <>
    {shown && (passed ? <span class="sb ed-lastrun" data-tone="ok"><Icon name="check" size={11} />{words}</span> : (
      <span class="sb ed-lastrun" data-tone={tone}>
        <button type="button" class="ed-lastrun-next" title={errors.length ? `Go to the next one (${formatShortcut("F8")})` : "See what ran"} onClick={(e) => { if (!errors.length || !runs.step(1)) show(e); }}>
          <Icon name={run.running ? "clock" : tone === "danger" ? "danger" : "warn"} size={11} />{words}
        </button>
        <button type="button" class="ed-lastrun-more" aria-label="List what your last run found" title="List what your last run found" aria-haspopup="menu" aria-expanded={!!list} onClick={show}><Icon name="up" size={11} /></button>
      </span>
    ))}
    {/* Said once a run ends, not while the person types; the words at the place itself are drawn where a screen reader is not told of them. */}
    <span class="ed-problem-said" role="status">{shown && !run.running ? words : ""}</span>
    {runs.said && <span class="ed-problem-said">{runs.said}</span>}
    {list && shown && !passed && <RunList runs={runs} at={list} onClose={() => setList(null)} />}
  </>;
}

function RunList({ runs, at, onClose }: { runs: RunErrors; at: { x: number; y: number }; onClose(): void }) {
  const { run, errors, gone } = runs;
  const [all, setAll] = useState(false);
  if (!run) return null;
  const rows = all || errors.length <= ROWS + 1 ? errors : errors.slice(0, ROWS), note = listNote(run, errors);
  const act = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} up width={Math.min(420, window.innerWidth - 16)} label="What your last run found" onClose={onClose}>
      <div class="ed-lastrun-head"><span class="mono" title={run.command ?? undefined}>{run.command ?? "A command that was not kept"}</span></div>
      {note && <p class="ed-lastrun-note">{note}</p>}
      {rows.map((e, i) => <>
        {e.file !== rows[i - 1]?.file && <div class="ed-lastrun-file" title={e.file}><bdi>{e.file}</bdi></div>}
        <MenuItem key={i} icon={e.warning ? "warn" : "danger"} sub={gone.has(i) ? CHANGED : `Line ${e.line}`} onClick={act(() => runs.goTo(i))}>{e.words}</MenuItem>
      </>)}
      {rows.length < errors.length && <MenuItem icon="down" onClick={() => setAll(true)}>Show {errors.length - rows.length} more</MenuItem>}
      <MenuSep />
      {run.watching ? <p class="ed-lastrun-note">It checks again by itself when a file is saved.</p>
        : runs.canRun && run.command !== null && <MenuItem icon="term" sub="Put at the prompt in Terminal, for you to start" onClick={act(() => void runs.again())}>Run it again</MenuItem>}
      <MenuItem icon="agent" agent sub="With the errors and the code around them" onClick={act(() => void runs.ask())}>Ask the Agent</MenuItem>
    </Popover>
  );
}
