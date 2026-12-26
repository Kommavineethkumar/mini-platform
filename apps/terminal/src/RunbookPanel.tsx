// One of the team's runbooks, open beside the terminal so it can be followed step by step: who did which step and when, and each
// step's command, which "Put at the prompt" types into this person's own shell without Enter. The notes on the steps and the earlier
// run-throughs under them are in RunThroughs.tsx. Every text in it was written by a teammate and arrives cleaned (runbook.ts `readRunbook`).
import { Button, Checkbox, Icon, IconButton, LinkButton, ProgressLine, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { Plans, type PlanActs } from "./PlanTime";
import { doneWord } from "./runbook";
import type { TeamRunbook, TeamStep, Tick } from "./runbookRoom";
import { EarlierRuns, StepNotes, UnsentNote, type NoteActs } from "./RunThroughs";
import { Discuss, missing, useNow, type RoomState, type Talk } from "./SharedPanel";
import { SidePanel, since } from "./SidePanel";
import { OwnParts } from "./Suggestions";
import "./teamShare.css";

export interface RunbookPanelProps {
  /** Undefined while it is not here: not loaded yet, or not shared any more. */
  book: TeamRunbook | undefined;
  state: RoomState;
  canShare: boolean;
  over: boolean;
  focus: boolean;
  discuss?: Talk | undefined;
  onTick(step: TeamStep, on: boolean): void;
  onStartOver(): void;
  /** Absent for someone who may only read. */
  notes?: NoteActs | undefined;
  /** Absent for someone who may only read. */
  plans?: PlanActs | undefined;
  /** An earlier run-through goes, for everyone. */
  onForget(run: string): void;
  /** Absent with no terminal in front. */
  onPut?: ((command: string) => void) | undefined;
  onChange(b: TeamRunbook): void;
  onStop(b: TeamRunbook): void;
  onRetry(): void;
  /** To the list. */
  onBack(): void;
  onClose(): void;
}

export function RunbookPanel(p: RunbookPanelProps) {
  const now = useNow(), body = useRef<HTMLDivElement>(null);
  useKeepFocus(body); // a step a teammate ticks is no longer a box to press
  const b = p.state === "failed" || p.state === "closed" || p.state === "access-removed" ? undefined : p.book;
  /** The step whose note is being written. One at a time: its words are kept while the runbook is closed. */
  const [at, setAt] = useState<string | null>(null), kept = p.notes?.kept();
  const isHere = (id: string) => !!b?.steps.some((s) => s.id === id);
  // Not while the runbook only has not come yet: its step may still be there.
  const writing = at && isHere(at) ? at : kept?.step ?? null, astray = kept && (b || p.state === "live") && !isHere(kept.step) ? kept.text : null;
  // A tick says under its step who made it, and Start over takes that away: the steps below follow.
  const steps = useRef<HTMLOListElement>(null);
  useListMotion(steps, b?.steps.map((s) => s.id) ?? [], { layout: `${b?.steps.map((s) => s.ticks.length).join()}|${b?.started?.at ?? ""}` });
  const when = (t: Tick) => (t.waiting ? "not sent yet" : since(t.at, now));

  const step = (s: TeamStep, n: number) => {
    const mine = s.ticks.some((t) => t.mine), who = s.ticks.length > 0 && s.ticks.map((t, i) => <>{i > 0 && " · "}<bdi>{t.by}</bdi>, {when(t)}</>);
    return (
      <li key={s.id} data-flip-key={s.id} class="bookstep">
        {/* A teammate's tick is theirs to take off. */}
        {p.canShare && (mine || !s.ticks.length)
          ? <Checkbox checked={mine} onChange={() => p.onTick(s, !mine)} label={`${n}. ${s.text}`} sub={who} />
          : <div class="bookmark">
              <span class="spanel-tick" data-on={s.ticks.length ? "" : undefined}>{s.ticks.length > 0 && <Icon name="check" size={11} />}</span>
              <span>{s.ticks.length > 0 && <span class="sr-only">Done: </span>}{n}. {s.text}{who && <span class="bookwho">{who}</span>}</span>
            </div>}
        {s.command && <div class="bookcmd">
          <pre class="sharepre">{s.command}</pre>
          <OwnParts command={s.command} />
          {p.onPut && <Button size="sm" icon="term" label={`Put at the prompt: step ${n}`} onClick={() => p.onPut?.(s.command)}>Put at the prompt</Button>}
        </div>}
        <StepNotes step={s} n={n} acts={p.notes} open={writing === s.id} busy={!!writing} when={when} onOpen={(on) => setAt(on ? s.id : null)} />
      </li>
    );
  };

  return (
    <SidePanel title="Shared by your team" over={p.over} focus={p.focus} onClose={p.onClose} onEscape={() => { p.onBack(); return true; }}
      bar={<div class="spanel-bar bookbar">
        <IconButton icon="left" label="Back to the list" onClick={p.onBack} />
        <h3 dir="auto">{b?.title ?? "Runbook"}</h3>
      </div>}
      footer={b && p.discuss && <Discuss {...p.discuss} />}>
      <div ref={body} class="bookbody">
        {astray && <UnsentNote text={astray} onDrop={() => { setAt(null); p.notes?.onWrite(null); }} />}
        {!b ? missing(p.state, p.onRetry) : <>
          {p.state === "offline" && <p class="bookfacts" role="status">You are offline, so the latest may be missing.</p>}
          <div class="bookfacts">
            <span>By <bdi>{b.mine ? "you" : b.by}</bdi>, {b.waiting ? "not sent yet" : since(b.at, now)}</span>
            {b.mine && p.canShare && <>
              <LinkButton onClick={() => p.onChange(b)}>Change</LinkButton>
              <LinkButton tone="danger" onClick={() => p.onStop(b)}>Stop sharing</LinkButton>
            </>}
          </div>
          <div class="bookdone">
            <div>
              <p role="status">{doneWord(b.done, b.steps.length)}</p>
              {p.canShare && b.done > 0 && <LinkButton onClick={p.onStartOver}>Start over</LinkButton>}
            </div>
            <ProgressLine value={b.done / b.steps.length} color="var(--accent)" label="Steps done" />
            {b.started && <p>Started over by <bdi>{b.started.mine ? "you" : b.started.by}</bdi>, {when(b.started)}</p>}
          </div>
          <Plans book={b} now={now} acts={p.plans} />
          <ol ref={steps} class="booksteps">{b.steps.map((s, i) => step(s, i + 1))}</ol>
          {p.onPut && b.steps.some((s) => s.command) && <p class="bookfacts">A command goes to your own prompt. It does not run until you press Enter.</p>}
          {b.earlier.length > 0 && <EarlierRuns book={b} now={now} onForget={b.mine && p.canShare ? p.onForget : undefined} />}
        </>}
      </div>
    </SidePanel>
  );
}
