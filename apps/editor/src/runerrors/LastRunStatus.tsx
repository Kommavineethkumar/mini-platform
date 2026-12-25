// "Last run: 2 errors" in the status bar (Labs, `labsRunErrors`): a press goes to the next one, and the arrow beside it lists them
// by file, with the command to run again and the way to the Agent. A run that passes says so for a moment and is gone.
import { useEffect, useState } from "preact/hooks";
import { formatShortcut, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { CHANGED, goesOn, listNote, runWords } from "./model";
import type { RunErrors } from "./useRunErrors";

/** Rows of the list before "Show more". */
const ROWS = 8;

const LIST = (run: { server?: true }) => (run.server ? "List what your server printed" : "List what your last run found");

/** `onPick`: Run and fix is on too, and gives up its place in the bar meanwhile: its list of commands opens from here. */
export function LastRunStatus({ runs, onPick }: { runs: RunErrors; onPick?: () => void }) {
  const { run, errors, shown } = runs;
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const passed = !!run && !run.running && run.exit === 0 && !run.errors;
  useEffect(() => { if (passed || !run) setList(null); }, [passed, !run]);
  const { words, tone } = run ? runWords(run) : { words: "", tone: "quiet" as const };
  const show = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).closest(".ed-lastrun")?.getBoundingClientRect(); if (r) setList({ x: r.left, y: r.top - 6 }); };
  return <>
    {shown && run && (passed ? <span class="sb ed-lastrun" data-tone="ok"><Icon name="check" size={12} />{words}</span> : (
      <span class="sb ed-lastrun" data-tone={tone}>
        <button type="button" class="ed-lastrun-next" title={errors.length ? `Go to the next one (${formatShortcut("F8")})` : "See what ran"} onClick={(e) => { if (!errors.length || !runs.step(1)) show(e); }}>
          <Icon name={run.running ? "clock" : tone === "danger" ? "danger" : "warn"} size={12} />{words}
        </button>
        <button type="button" class="ed-lastrun-more" aria-label={LIST(run)} title={LIST(run)} aria-haspopup="menu" aria-expanded={!!list} onClick={show}><Icon name="up" size={12} /></button>
      </span>
    ))}
    {/* Said once a run ends, not while the person types; the words at the place itself are drawn where a screen reader is not told of them. */}
    <span class="ed-problem-said" role="status">{shown && !run?.running ? words : ""}</span>
    {runs.said && <span class="ed-problem-said">{runs.said}</span>}
    {list && shown && !passed && <RunList runs={runs} at={list} onPick={onPick} onClose={() => setList(null)} />}
  </>;
}

function RunList({ runs, at, onPick, onClose }: { runs: RunErrors; at: { x: number; y: number }; onPick?: () => void; onClose(): void }) {
  const { run, errors, gone } = runs;
  const [all, setAll] = useState(false);
  if (!run) return null;
  const rows = all || errors.length <= ROWS + 1 ? errors : errors.slice(0, ROWS), note = listNote(run, errors);
  const act = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} up width={Math.min(420, window.innerWidth - 16)} label={run.server ? "What your server printed" : "What your last run found"} onClose={onClose}>
      <div class="ed-lastrun-head"><span class="mono" title={run.command ?? undefined}>{run.command ?? "A command that was not kept"}</span></div>
      {note && <p class="ed-lastrun-note">{note}</p>}
      {rows.map((e, i) => <>
        {e.file !== rows[i - 1]?.file && <div class="ed-lastrun-file" title={e.file}><bdi>{e.file}</bdi></div>}
        <MenuItem key={i} icon={e.warning ? "warn" : "danger"} sub={gone.has(i) ? CHANGED : `Line ${e.line}`} onClick={act(() => runs.goTo(i))}>{e.words}</MenuItem>
      </>)}
      {rows.length < errors.length && <MenuItem icon="down" onClick={() => setAll(true)}>Show {errors.length - rows.length} more</MenuItem>}
      <MenuSep />
      {run.watching ? <p class="ed-lastrun-note">{goesOn(run)}</p>
        : runs.canRun && run.command !== null && <MenuItem icon="refresh" sub="Put at the prompt in Terminal, for you to start" onClick={act(() => void runs.again())}>Run again</MenuItem>}
      {onPick && <MenuItem icon="play" onClick={act(onPick)}>Run something else…</MenuItem>}
      <MenuItem icon="agent" agent sub="With the errors and the code around them" onClick={act(() => void runs.ask())}>Ask the Agent</MenuItem>
      {run.server && <MenuItem icon="x" onClick={act(runs.dismiss)}>Dismiss</MenuItem>}
    </Popover>
  );
}
