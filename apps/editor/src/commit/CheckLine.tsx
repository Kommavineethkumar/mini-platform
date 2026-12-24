// Review and commit (Labs, `labsCommit`) while "Run and fix" (`labsRun`) is on too: one quiet line over the button that runs the
// project's own check before the commit, and says here how it went. It never stands in the way: the button commits all the same.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { lazyModule } from "../lazy";
import { fsx } from "../files";
import { basename } from "../paths";
import type { Desk } from "../run/desk";
import { errorWords, isGoing, type Runnable, sameRun, took } from "../run/model";
import { useDesk, useSeconds } from "../run/RunStatus";
import type { Run } from "../run/useRun";
import { checkKey, checkName, guessCheck, keptCheck, MOST_LOOKED, readCheck } from "./checks";
import type { Change } from "./model";
import type { ViewMemory } from "./useCommit";

const LazyPicker = lazyModule(() => import("../run/RunPicker").then((m) => m.RunPicker));
/** Errors listed here; the rest are one press away. */
const LISTED = 5;

interface Props { run: Run; memory: ViewMemory; changes: readonly Change[]; onLibrary(): void; /** On to all the results, under the text. */ onResults(): void }

export function CheckLine(p: Props) {
  const { run } = p, [desk, setDesk] = useState<Desk | null>(run.desk);
  useEffect(() => { let here = true; void run.ready().then((d) => { if (here) setDesk(d); }); return () => { here = false; }; }, [run.desk]);
  return desk && <Line {...p} desk={desk} />;
}

function Line({ run, desk, memory, changes, onLibrary, onResults }: Props & { desk: Desk }) {
  const s = useDesk(desk), ws = mini.context.workspace;
  /** Undefined until it is known; null: nothing was chosen, and the project offers nothing that looks like a check. */
  const [what, setWhat] = useState<Runnable | null | undefined>(undefined);
  const [choosing, setChoosing] = useState(false), root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let here = true;
    void (async () => {
      const own = readCheck(await mini.kv?.get(checkKey(ws), ws).catch(() => null)) ?? guessCheck(await desk.project().catch(() => []));
      if (here) setWhat(own);
    })();
    return () => { here = false; };
  }, [desk, ws]);
  const mine = !!what && sameRun(s.what, what) && s.phase !== "idle" && s.startedAt !== memory.checked, going = mine && isGoing(s.phase);
  useSeconds(mine && s.phase === "running");

  // A result is about the files as they were when it began: one that was written since may read otherwise.
  const [moved, setMoved] = useState(false);
  const over = mine && (s.phase === "passed" || s.phase === "failed");
  useEffect(() => {
    if (!over) { setMoved(false); return; }
    let here = true;
    const paths = changes.filter((c) => c.kind !== "deleted" && c.kind !== "repo").slice(0, MOST_LOOKED).map((c) => c.path);
    void Promise.all(paths.map((path) => fsx.stat(path).then((st) => st.exists !== false && st.mtime > s.startedAt, () => false))).then((all) => { if (here) setMoved(all.includes(true)); });
    return () => { here = false; };
  }, [over, s.startedAt, changes]);

  // The button that was pressed gives its place to another one, sometimes only a moment later: the keyboard waits here for it,
  // unless the person took it elsewhere.
  const here = useRef(false);
  useEffect(() => {
    const at = document.activeElement;
    if (!here.current || root.current?.contains(at)) return;
    if (at && at !== document.body) { here.current = false; return; }
    root.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [s.phase]);
  const start = (it: Runnable) => { here.current = true; run.check(it); };
  const choose = (it: Runnable) => { setChoosing(false); setWhat(it); const kept = keptCheck(it, Date.now()); if (kept) void mini.kv?.set(checkKey(ws), kept, ws).catch(() => {}); start(it); };
  if (what === undefined) return null;

  const again = <Button size="sm" kind="ghost" onClick={() => what && start(what)}>Run again</Button>;
  const other = <IconButton icon="more" size={14} label="Pick another command to run first" haspopup="dialog" onClick={() => setChoosing(true)} />;
  const found = s.result?.found, errors = found?.files.flatMap((f) => f.errors.map((e) => ({ e, inside: f.inside }))) ?? [], first = errors.slice(0, LISTED);
  const name = what ? checkName(what) : "", since = moved ? ", but files changed since" : "";
  const words = s.phase === "starting" ? `Starting ${name}…` : s.phase === "running" ? `Running ${name}, ${took(Date.now() - s.startedAt)}` : s.phase === "stopping" ? `Stopping ${name}…`
    : s.phase === "passed" ? `${name} passed${since || `, ${took(s.ms)}`}` : s.phase === "failed" ? `${name} failed${found ? `: ${errorWords(found)}` : ""}${since}`
    : s.phase === "stopped" ? `${name} was stopped` : s.note || (s.phase === "untold" ? `${name} is in Terminal` : `${name} was not run`);
  return (
    <div ref={root} class="gc-check" data-phase={mine ? s.phase : undefined} onFocusCapture={() => { here.current = true; }}>
      <div class="gc-send">
        {!mine ? <>
          <Button size="sm" kind="ghost" icon="play" class="gc-first" title={what ? `${what.command}${what.folder ? `\nin ${what.folder}` : ""}` : "Pick your tests, or another command that checks your work"} onClick={() => (what ? start(what) : setChoosing(true))}>{what ? `Run ${name} first` : "Run a check first…"}</Button>
          {what && other}
        </> : <>
          <span class="gc-went" role={going ? undefined : "status"} title={what?.command}>{going ? <Spinner size={12} label="" color="var(--muted)" /> : <Icon name={s.phase === "passed" ? "check" : s.phase === "failed" ? "danger" : "info"} size={13} />}<span>{words}</span></span>
          {going ? s.phase === "running" && <Button size="sm" kind="ghost" onClick={() => void desk.stop()}>Stop</Button> : <>
            {s.phase === "untold" && s.session && <Button size="sm" kind="ghost" onClick={() => void desk.show()}>Show in Terminal</Button>}{again}{other}
          </>}
        </>}
      </div>
      {mine && s.phase === "failed" && <>
        {first.length > 0 && <ul class="gc-errors" aria-label="What failed">
          {first.map(({ e, inside }) => <li key={e.id}><button type="button" disabled={!inside} title={`${e.path}:${e.line}\n${e.message}`} onClick={() => void run.goTo(e)}><span class="w">{basename(e.path)}:{e.line}</span><span class="m">{e.message}</span></button></li>)}
        </ul>}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box of text that scrolls has to be reached with the keyboard */}
        {s.tail.length > 0 && <section class="gc-out" tabIndex={0} aria-label="What it printed last"><pre>{s.tail.join("\n")}</pre></section>}
        {(errors.length > first.length || found?.more) && <Button size="sm" kind="ghost" onClick={onResults}>See all of them</Button>}
      </>}
      {choosing && <LazyPicker run={{ ...run, pick: choose, closePicker: () => { setChoosing(false); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("button")?.focus()); } }} desk={desk} label="Run before you commit" onLibrary={onLibrary} />}
    </div>
  );
}
