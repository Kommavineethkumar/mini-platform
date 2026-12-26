// Run and fix (Labs, `labsRun`): the line in the status bar once something runs, and the results under the text: the errors by file,
// what to do next, and the tick that runs the command again after each save.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Checkbox, Dialog, formatShortcut, Icon, IconButton, listStep, Spinner } from "@mini/kit";
import { sinceWords } from "@mini/sdk/since-pass";
import { fileIcon } from "../fileIcon";
import { useOpened } from "../motion";
import { basename, dirname } from "../paths";
import type { Desk } from "./desk";
import { isGoing, names, type Phase, type RunError, statusLine } from "./model";
import { useDesk, useSeconds } from "./RunStatus";
import type { Run } from "./useRun";

const ICONS: Partial<Record<Phase, string>> = { passed: "check", failed: "danger", stopped: "stop", untold: "term", closed: "term", refused: "warn" };
const Mark = ({ phase }: { phase: Phase }) => (isGoing(phase) ? <Spinner size={10} color="var(--muted)" /> : <Icon name={ICONS[phase] ?? "play"} size={11} />);

/** Stop and Run again are off or gone while the command starts or ends: the keyboard then goes to what `to` finds, once that is on. */
function useStay(phase: Phase, to: () => HTMLElement | null | undefined): () => void {
  const wait = useRef(false);
  useLayoutEffect(() => {
    if (!wait.current || !document.hasFocus()) return;
    const at = document.activeElement;
    if (at && at !== document.body) { if (phase !== "starting" && phase !== "stopping") wait.current = false; return; }
    const el = to();
    if (!el || el.matches(":disabled")) return;
    wait.current = false;
    el.focus();
  }, [phase]);
  return () => { wait.current = true; };
}

/** "Running “test”, 12 s" with Stop, then how it ended. A press opens the results. */
export function RunLine({ run, desk }: { run: Run; desk: Desk }) {
  const s = useDesk(desk);
  useSeconds(s.phase === "running");
  const line = useRef<HTMLButtonElement>(null), stay = useStay(s.phase, () => line.current);
  return <>
    <button ref={line} type="button" class="sb ed-run" data-phase={s.phase} aria-expanded={run.panel} title={s.what ? `${s.what.command}${run.panel ? "" : "\nPress to see the results"}` : undefined} onClick={() => run.setPanel(!run.panel)}><Mark phase={s.phase} />{statusLine(desk.told())}</button>
    {s.phase === "running" && <button type="button" class="sb ed-run ed-run-stop" onClick={() => { stay(); void desk.stop(); }}>Stop</button>}
    {/* The words change by one unseen space when the same thing is said twice, or a reader would keep quiet the second time. */}
    <span class="ed-problem-said" role="status">{s.said.words}{s.said.n % 2 ? "\u00a0" : ""}</span>
  </>;
}

/** Everything under the text: the results, and the question when a file could not be saved first. */
export function RunResults({ run, desk }: { run: Run; desk: Desk }) {
  const s = useDesk(desk);
  return <>
    {run.panel && s.what && <Panel run={run} desk={desk} />}
    {s.ask && (
      <Dialog title={`Run “${s.ask.what.name}” without your latest changes?`} width={420} onClose={() => desk.answer(false)}
        footer={<><Button onClick={() => desk.answer(false)}>Cancel</Button><Button kind="primary" onClick={() => desk.answer(true)}>Run anyway</Button></>}>
        <p class="run-ask">{names(s.ask.files)} could not be saved, so {s.what?.command === s.ask.what.command ? "it" : "the command"} would run on what is on disk. Your text stays open here as it is.</p>
      </Dialog>
    )}
  </>;
}

function Panel({ run, desk }: { run: Run; desk: Desk }) {
  const s = useDesk(desk), list = useRef<HTMLDivElement>(null), root = useRef<HTMLElement>(null);
  useOpened(root);
  const what = s.what, found = s.result?.found, going = isGoing(s.phase);
  useSeconds(s.phase === "running");
  const acts = useRef<HTMLSpanElement>(null), stay = useStay(s.phase, () => acts.current?.querySelector<HTMLElement>("button"));
  useEffect(() => { list.current?.scrollTo?.({ top: 0 }); }, [s.result?.id]);
  if (!what) return null;

  const key = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); run.setPanel(false); return; }
    const row = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-run-row]") : null;
    if (!row || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-run-row]:not([disabled])") ?? [])], next = listStep(e.key, rows.indexOf(row), rows.length);
    if (next === null) return;
    e.preventDefault();
    rows[next]?.focus();
  };
  const say = s.phase === "passed" ? "Nothing to fix." : s.note;

  return (
    <section ref={root} class="run-panel" aria-label="Run results" data-phase={s.phase} onKeyDown={key} data-mini-region="run-results" data-mini-region-label="Run results">
      <div class="run-head">
        <h2><Mark phase={s.phase} /><span>{statusLine(desk.told())}</span></h2>
        <span class="run-cmd" title={`${what.command}${what.folder ? `\nin ${what.folder}` : ""}`}><code>{what.command}</code>{what.folder && <> in {what.folder}</>}</span>
        <span class="run-acts" ref={acts}>
          {s.phase === "running" ? <Button size="sm" icon="stop" onClick={() => { stay(); void desk.stop(); }}>Stop</Button>
            : <Button size="sm" icon="refresh" disabled={going} title={`Run it again (${formatShortcut("F9")})`} onClick={() => { stay(); run.again(); }}>Run again</Button>}
          {s.session && <Button size="sm" kind="ghost" icon="term" label="Show in Terminal" title="Show in Terminal" onClick={() => void desk.show()}><span class="run-wide">Show in Terminal</span></Button>}
          <IconButton icon="x" size={14} label="Close the results" onClick={() => run.setPanel(false)} />
        </span>
      </div>
      <div class="run-list" ref={list} aria-busy={going}>
        {say && <p class="run-note">{say}</p>}
        {s.before && s.phase === "failed" && <p class="run-note" role="status">{sinceWords(s.before.passedAt, Date.now(), s.before.changed)}{s.before.since && <> <Button size="sm" title="Just those files, each beside how it was when this passed" onClick={() => void run.seeSince()}>See what changed</Button></>}</p>}
        {found?.files.map((f) => (
          <section key={f.path} aria-label={f.path}>
            <h3 title={f.path}><Icon name={fileIcon(basename(f.path))} size={12} /><span class="n">{basename(f.path)}</span>{dirname(f.path) && <span class="d">{dirname(f.path)}</span>}{!f.inside && <span class="d">not in this workspace</span>}</h3>
            <ul>{f.errors.map((e) => <Row key={e.id} error={e} inside={f.inside} run={run} />)}</ul>
          </section>
        ))}
        {found?.more && <p class="run-note">Only the first {found.errors + found.warnings} are listed.</p>}
        {s.tail.length > 0 && <>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long part scrolls here, and must be reachable to scroll from the keyboard */}
          <pre class="run-tail" tabIndex={0}>{s.tail.join("\n")}</pre>
        </>}
        {s.cut && s.phase === "failed" && <p class="run-note">It printed a lot, so only the end was read. The rest is in Terminal.</p>}
      </div>
      <div class="run-foot">
        {s.session && s.phase !== "untold" && <Checkbox checked={s.onSave} onChange={desk.setOnSave} label="Run again each time I save" />}
        <span class="grow" />
        {found?.files.some((f) => f.inside) && <span class="run-keys">{formatShortcut("F8")} next error</span>}
        <Button size="sm" kind="ghost" title={`Pick another command (${formatShortcut("Shift+F9")})`} onClick={run.openPicker}>Run something else…</Button>
      </div>
    </section>
  );
}

function Row({ error: e, inside, run }: { error: RunError; inside: boolean; run: Run }) {
  const bad = e.kind === "error";
  return (
    <li>
      <button type="button" class="run-row" data-run-row="" disabled={!inside} title={e.message} onClick={() => void run.goTo(e)}>
        <span class="k" data-kind={e.kind} role="img" aria-label={bad ? "Error" : "Warning"}><Icon name={bad ? "danger" : "warn"} size={13} /></span>
        <span class="m">{e.message}</span>
        <span class="l">Line {e.line}</span>
      </button>
      {inside && <IconButton icon="agent" size={13} color="var(--agent-ink)" label={`Ask the Agent to fix line ${e.line}`} onClick={() => void run.askFix(e)} />}
    </li>
  );
}
