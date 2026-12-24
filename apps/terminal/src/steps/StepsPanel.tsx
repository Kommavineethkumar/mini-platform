// Labs: Work through a note's commands, drawn: choosing a note, then its steps on a rail. Everything here is what stepsRun.ts holds; a
// press puts a command at the prompt, and nothing in this file can run one. One step has buttons at a time.
import { Button, EmptyPanel, Icon, IconButton, ListRow, MenuItem, Popover, Spinner, useKeepFocus } from "@mini/kit";
import { stepParts, type NoteStep } from "@mini/kit/src/noteSteps";
import { useEffect, useRef, useState } from "preact/hooks";
import { coverText } from "../commandShare";
import { maskedText } from "../secretCover";
import { SidePanel, since } from "../SidePanel";
import { overWords, stateWords, tally, wasStopped, type StepNow } from "./progress";
import type { NoteRow, OpenNote, StepsRun } from "./stepsRun";
import "./steps.css";

/** A search field is worth its space from this many notes on. */
const SEARCH_FROM = 7;
/** A command that has run this long may be one that never ends (a server). */
const LONG_MS = 5_000;

export interface StepsPanelProps {
  run: StepsRun;
  over: boolean;
  focus: { current: boolean };
  /** The pane with the keyboard: steps go there. */
  front: string | null;
  onClose(): void;
  onNote(id: string): void;
  onNotes(): void;
  onSave(): void;
  /** A command is at the prompt. */
  onPut(): void;
  ask: ((id: string) => void) | undefined;
}

/** Draw again when the steps change, and every second while one runs. */
function useRun(run: StepsRun): number {
  const [, draw] = useState(0);
  useEffect(() => run.on(() => draw((n) => n + 1)), [run]);
  const [now, setNow] = useState(() => Date.now());
  const running = !!run.open?.p.steps.some((s) => s.state === "running");
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), running ? 1000 : 20_000); return () => clearInterval(t); }, [running]);
  return Math.max(now, Date.now());
}

const doneOf = (note: OpenNote): string => { const t = tally(note.p); return `${t.done} of ${t.total} done`; };

/** In a narrow pane, while the panel is out of the way: how far the note is, and the way back to it. */
export function StepsButton({ run, onClick }: { run: StepsRun; onClick(): void }) {
  useRun(run);
  const note = run.open;
  if (!note) return null;
  const s = note.p.steps[note.p.current], failed = s?.state === "failed" && !wasStopped(s);
  return <Button size="sm" kind="ghost" icon={failed ? "danger" : "note"} title={note.title} label={`${failed ? "A step failed. " : ""}Steps of ${note.title}, ${doneOf(note)}. Show them`} onClick={onClick}>{doneOf(note)}</Button>;
}

export function StepsPanel(p: StepsPanelProps) {
  const now = useRun(p.run), { run } = p, note = run.open;
  // Opened by the person: the keyboard comes along, once, and it stays in the panel from the notes to the steps and back.
  const focus = useRef(p.focus.current), takeFocus = focus.current || !!document.activeElement?.closest(".spanel");
  useEffect(() => { p.focus.current = focus.current = false; }, []);
  useEffect(() => {
    // Back from Notes, where the note may have been changed.
    const back = () => { if (document.visibilityState === "visible") void run.again(); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [run]);
  return note ? <Steps key={note.id} {...p} note={note} now={now} takeFocus={takeFocus} /> : <Notes {...p} now={now} takeFocus={takeFocus} />;
}

type Inner = StepsPanelProps & { now: number; takeFocus: boolean };

// ---- choosing a note

function Notes(p: Inner) {
  const { run } = p, { list } = run;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<string | null>(null);
  const all = Array.isArray(list) ? list : [], terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = all.filter((n) => terms.every((t) => n.title.toLowerCase().includes(t)));
  const tabRow = rows.some((n) => n.id === at) ? at : rows[0]?.id;
  // The keyboard was on the panel while there was nothing in it yet.
  const first = useRef<HTMLUListElement>(null);
  useEffect(() => { if (document.activeElement?.matches(".spanel")) first.current?.querySelector<HTMLElement>("[data-prow][tabindex='0']")?.focus({ preventScroll: true }); }, [list === "loading"]);
  const sub = (n: NoteRow) => [
    n.kept && !n.kept.over ? `Go on: ${n.kept.done} of ${n.kept.total} done` : `${n.count}${n.more ? "+" : ""} ${n.count === 1 ? "command" : "commands"}`,
    n.updatedAt ? since(n.updatedAt, p.now) : "",
  ].filter(Boolean).join(" · ");
  return (
    <SidePanel key={run.problem ? "problem" : "notes"} title="Work through a note" over={p.over} focus={p.takeFocus} onClose={p.onClose}
      bar={!run.problem && all.length >= SEARCH_FROM && <div class="spanel-bar"><input class="inp" type="text" value={query} aria-label="Search notes with commands" placeholder="Search notes" spellcheck={false} autocomplete="off" onInput={(e) => setQuery(e.currentTarget.value)} /></div>}>
      {run.problem ? <EmptyPanel icon="note" size="compact" announce title="This note can't be opened" body={run.problem} action={{ label: "All notes", onClick: () => void run.load() }} />
        : list === "loading" ? <EmptyPanel kind="loading" size="compact" title="Looking for notes with commands" />
        : !Array.isArray(list) ? <EmptyPanel icon="note" size="compact" announce title="Your notes could not be read" body={list.failed} action={{ label: "Try again", onClick: () => void run.load() }} />
        : !all.length ? <EmptyPanel icon="note" size="compact" title="No notes with commands yet" body="Put commands in a code block in a note, and they show here as steps." action={{ label: "Open Notes", onClick: p.onNotes }} />
        : !rows.length ? <div class="spanel-none" role="status">No notes match.</div>
        : <ul class="spanel-rows" ref={first}>{rows.map((n) => (
          <li key={n.id}><ListRow data-prow="" tabIndex={n.id === tabRow ? 0 : -1} onFocus={() => setAt(n.id)} onClick={() => void run.show(n.id)} tip={n.title} title={n.title} sub={sub(n)}
            lead={<Icon name={n.kept && !n.kept.over ? "history" : "note"} size={14} />} /></li>
        ))}</ul>}
    </SidePanel>
  );
}

// ---- the steps

function Steps(p: Inner & { note: OpenNote }) {
  const { run, note, now } = p, t = tally(note.p), { current } = note.p;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const body = useRef<HTMLDivElement>(null), list = useRef<HTMLOListElement>(null);
  useKeepFocus(body); // the buttons go with the step they belong to
  // The step in turn is in sight, with its buttons.
  useEffect(() => { list.current?.children[current]?.scrollIntoView?.({ block: "nearest" }); }, [current, note.p.steps[current]?.state]);
  const act = (f: () => void) => () => { setMenu(null); f(); };
  const canTick = !!note.p.steps[current] && note.p.steps[current]?.state !== "done";
  const begun = t.done + t.skipped + t.failed + t.running > 0;
  return (
    <SidePanel title={note.title} over={p.over} focus={p.takeFocus} onClose={p.onClose}
      actions={<>
        <IconButton icon="left" label="All notes with commands" onClick={() => void run.load()} />
        <IconButton icon="more" label="More for these steps" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4 }); }} />
      </>}
      bar={note.steps.length > 0 && (
        <div class="spanel-bar nsteps-bar">
          <span class="nsteps-segs" aria-hidden="true">{note.p.steps.map((s, i) => <i key={i} data-state={s.state} data-now={i === current ? "" : undefined} />)}</span>
          <span class="nsteps-count" role="status">{doneOf(note)}{t.failed > 0 && `, ${t.failed} failed`}</span>
        </div>
      )}
      footer={t.over && <>
        <span class="spanel-note nsteps-over" role="status">{overWords(t)}</span>
        {note.saved ? <span class="nsteps-saved"><Icon name="check" size={13} />Saved to the note</span> : <Button size="sm" kind="primary" busy={run.saving} disabled={run.saving} onClick={p.onSave}>Save the results to the note</Button>}
      </>}>
      <div ref={body}>
        {!note.steps.length && <EmptyPanel icon="note" size="compact" title="No commands in this note" body="Put commands in a code block in it, and they show here as steps." action={{ label: "Show the note", onClick: () => p.onNote(note.id) }} />}
        <ol class="nsteps" ref={list}>{note.steps.map((s, i) => (
          <Step key={i} {...p} i={i} step={s} is={note.p.steps[i] ?? { state: "todo" }} current={i === current} tab={i === Math.max(0, current)} last={i === note.steps.length - 1} now={now} />
        ))}</ol>
        {note.more && <div class="spanel-none">Only the first {note.steps.length} commands of this note are shown.</div>}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label="Steps">
          <MenuItem icon="note" onClick={act(() => p.onNote(note.id))}>Show the note</MenuItem>
          {canTick && <MenuItem icon="check" onClick={act(() => run.tick(current))}>Mark this step as done</MenuItem>}
          {begun && !t.over && !note.saved && <MenuItem icon="download" onClick={act(p.onSave)}>Save the results so far</MenuItem>}
          {begun && <MenuItem icon="refresh" onClick={act(() => run.startOver())}>Start over</MenuItem>}
        </Popover>
      )}
    </SidePanel>
  );
}

const MARK: Partial<Record<StepNow["state"], string>> = { done: "check", failed: "x", skipped: "minus" };

function Step(p: Inner & { note: OpenNote; i: number; step: NoteStep; is: StepNow; current: boolean; tab: boolean; last: boolean }) {
  const { is, step, i } = p, says = stateWords(is, p.now);
  const stopped = wasStopped(is), command = p.run.covering() ? maskedText(step.command) : step.command;
  return (
    <li class="nstep" data-state={stopped ? "skipped" : is.state} data-now={p.current ? "" : undefined} aria-current={p.current ? "step" : undefined}>
      <span class="nstep-mark" aria-hidden="true">{is.state === "running" ? <Spinner size={14} color="var(--progress)" label="" /> : <i>{MARK[is.state] && <Icon name={stopped ? "minus" : MARK[is.state] ?? ""} size={10} />}</i>}</span>
      <button type="button" class="nstep-row" data-prow="" tabIndex={p.tab ? 0 : -1} title={command} onClick={() => p.run.pick(i)}>
        {step.words && <span class="nstep-words" dir="auto">{step.words}</span>}
        {says && <span class="nstep-says" data-kind={says.kind}>{says.word}</span>}
        <code class="cmd nstep-cmd">{stepParts(command, {}).map((x, k) => (x.empty ? <span key={k} class="nstep-blank">{x.text}</span> : x.text))}</code>
      </button>
      {is.ran !== undefined && <div class="nstep-ran"><span>{is.state === "running" ? "You run" : "You ran"}</span>{is.ran ? <code class="cmd" title={coverText(is.ran).text}>{coverText(is.ran).text}</code> : <span>a changed command</span>}</div>}
      {p.current && <Buttons key={is.state === "todo" ? "todo" : "after"} {...p} />}
    </li>
  );
}

/** What can be done with the step in turn: one main thing, and the way past it. */
function Buttons(p: Inner & { note: OpenNote; i: number; step: NoteStep; is: StepNow }) {
  const { run, note, i, step, is } = p, { fill } = step;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fill.map((n) => [n, Object.hasOwn(note.values, n) ? note.values[n] ?? "" : ""])));
  const [busy, setBusy] = useState(false);
  const newTab = run.busy(), silent = run.silent();
  const ready = fill.every((n) => values[n]?.trim());
  const put = async () => {
    if (busy || !ready) return;
    setBusy(true);
    const there = await run.put(i, values).finally(() => setBusy(false));
    if (there) p.onPut();
  };
  const skip = <Button size="sm" kind="ghost" onClick={() => run.skip(i)}>Skip</Button>;
  const done = <Button size="sm" onClick={() => run.tick(i)}>Mark as done</Button>;

  if (is.state === "running") {
    const goes = is.startedAt === undefined || p.now - is.startedAt >= LONG_MS;
    return goes && !is.left && note.p.steps.some((s, k) => k !== i && s.state !== "done" && s.state !== "skipped")
      ? <div class="nstep-acts"><p>It can keep running. The next step opens a new tab.</p><Button size="sm" onClick={() => run.goOn(i)}>Go on with the next step</Button></div> : null;
  }
  if (step.cannot) return (
    <div class="nstep-acts"><p>{step.cannot === "unseen" ? "This one has characters that can't be seen, so it is only shown here." : "This one is too long to put at a prompt."}</p>{done}{skip}</div>
  );
  if (is.state === "put") return silent
    ? <div class="nstep-acts"><p>Press Enter in the terminal to run it. This shell does not tell Terminal when a command ends, so say so here.</p><Button size="sm" kind="primary" onClick={() => run.tick(i)}>Mark as done</Button>{skip}</div>
    : <div class="nstep-acts"><p>Press Enter in the terminal to run it. You can change it first.</p>{skip}</div>;

  const again = is.state === "failed" || is.state === "done", failedIn = is.state === "failed" && !wasStopped(is) ? run.failedIn(i) : null;
  const { ask } = p;
  return (
    <form class="nstep-acts" onSubmit={(e) => { e.preventDefault(); void put(); }}>
      {fill.map((n) => (
        <label key={n} class="snipfield"><span>{n}</span><input class="inp" type="text" value={values[n]} spellcheck={false} autocomplete="off" onInput={(e) => { const v = e.currentTarget.value; setValues((all) => ({ ...all, [n]: v })); }} /></label>
      ))}
      {newTab && <p>Something is running in the terminal in front.</p>}
      <Button size="sm" type="submit" kind={is.state === "done" ? undefined : "primary"} disabled={!ready || busy}>{newTab ? "Put it in a new tab" : again ? "Put it there again" : "Put at the prompt"}</Button>
      {is.state !== "done" && is.state !== "skipped" && skip}
      {wasStopped(is) && done}
      {failedIn && ask && <Button size="sm" kind="ghost" icon="agent" onClick={() => ask(failedIn)}>Ask the Agent</Button>}
    </form>
  );
}
