// Replay (labs, app setting `labsReplay`): the world at this step, inside the scrubber. For the turn being previewed, or
// one of its tool steps the person picks, it shows read only what each file the chat changed looked like then (from the
// kept checkpoint copies, through `Controller.replayWorld`), a small diff from then to how the chat left it, and the
// tool steps up to there. Looking never writes. Rewinding stays the scrubber's own "Rewind to here", and that still
// works by turn; a picked step offers "Take back this step" (ReplayTakeBack), which checks first and changes files only
// on its own second press; a step with no kept copy whose app named its own way back offers the same through that app
// (ReplayInverse). "Now" means how the chat's runs left each file; a file's
// "Read the file now" reads it again from disk through the Agent's read path (`Controller.replayReadNow`, reads only)
// and says plainly whether the disk still matches that. Above the steps, one box per app the chat changed (ReplayApps)
// shows that app at the cut, marked when something there changed after it; each step in the list carries a mark saying
// whether what it did can be taken back ("Can't be taken back" for a step that left Mini). Both only show. With the chat's
// steps given, "Scrub the steps" (ReplayStepScrub) lays them on one timeline across turns: moving it picks a step, and
// the turn scrubber follows through `onTurn`; it only moves this view. A workspace file's "Show beside in the Editor"
// ghosts what a rewind to this point would do onto the real file (core/replay-ghost.ts): one fresh read, then the Editor
// opens in a pane beside the chat with that change shown read only. Nothing is written; rewinding stays on its own buttons.
// At the foot, "What this chat keeps" (ReplayKept) lists each run's kept copies and their size, and lets the person let go
// of one run's copies on a second press, with Undo.
import { Button, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { timelineIndex } from "../core/replay-timeline";
import { canGhost, type GhostSent } from "../core/replay-ghost";
import type { DiskRead, WorldAt, WorldCache, WorldCut, WorldFile, WorldStep } from "../core/replay-world";
import type { Conversation } from "../core/types";
import { DiffView } from "./DiffView";
import { linesMasked, shownMasked, worldTitleMasked } from "./numbersShown";
import { markOf, ReplayApps } from "./ReplayApps";
import { ReplayInverse, type InverseSource } from "./ReplayInverse";
import { ReplayKept, type KeptSource } from "./ReplayKept";
import { ReplayStepScrub } from "./ReplayStepScrub";
import { ReplayTakeBack, type TakeBackSource } from "./ReplayTakeBack";
import { ReplayToStep, type ToStepSource } from "./ReplayToStep";

/** At most this many steps up to the cut are listed, newest last; the earlier ones are counted. */
export const WORLD_STEPS_SHOWN = 12;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATUS: Partial<Record<WorldStep["status"], string>> = { error: "failed", denied: "not allowed", stopped: "stopped", waiting: "waiting", running: "running" };

/** What the view needs from the controller: a read of the world at a cut. Nothing that writes. */
export interface WorldSource {
  replayWorld(conv: Conversation, cut: WorldCut, cache?: WorldCache): Promise<WorldAt>;
  /** A fresh read of one file from disk, compared with how the runs left it. Reads only; absent where it can't. */
  replayReadNow?(conv: Conversation, label: string, cache?: WorldCache): Promise<DiskRead>;
  /** "Show beside in the Editor": what a rewind to this point would do to the file now, read only in the Editor. Absent where it can't. */
  replayGhost?(conv: Conversation, label: string, cut: WorldCut, cache?: WorldCache): Promise<GhostSent>;
  /** "Take back this step": check, then on a second press put back only that step's files, with Undo. Absent where it can't. */
  replayStepCheck?: TakeBackSource["replayStepCheck"];
  replayTakeBackStep?: TakeBackSource["replayTakeBackStep"];
  replayUndoStep?: TakeBackSource["replayUndoStep"];
  /** The same for a step with no kept copy, through its app's own way back (ReplayInverse). Absent where it can't. */
  replayInverseCheck?: InverseSource["replayInverseCheck"];
  replayInverseRun?: InverseSource["replayInverseRun"];
  replayInverseUndo?: InverseSource["replayInverseUndo"];
  /** "Show over the note": the take-back drawn over the note in Notes beside the chat. Only shows. Absent where it can't. */
  replayNoteLook?: InverseSource["replayNoteLook"];
  /** "Rewind files to here": every file a later step changed back as it was right after the picked step, the chat kept (ReplayToStep). */
  replayToStepCheck?: ToStepSource["replayToStepCheck"];
  replayToStep?: ToStepSource["replayToStep"];
  replayUndoToStep?: ToStepSource["replayUndoToStep"];
  /** Undo for the later steps it took back through their apps; without it, those steps are not offered. */
  replayUndoToStepApps?: ToStepSource["replayUndoToStepApps"];
  /** "What this chat keeps": each run's kept copies and their size, and letting go of them with Undo (ReplayKept). */
  replayKept?: KeptSource["replayKept"];
  replayLetGoCheck?: KeptSource["replayLetGoCheck"];
  replayLetGo?: KeptSource["replayLetGo"];
  replayUndoLetGo?: KeptSource["replayUndoLetGo"];
  /** Undo of the last let-go kept past this view, and letting go of everything before a turn in one press. */
  replayLetGoHeld?: KeptSource["replayLetGoHeld"];
  replayLetGoBeforeCheck?: KeptSource["replayLetGoBeforeCheck"];
  replayLetGoBefore?: KeptSource["replayLetGoBefore"];
}

export interface ReplayWorldProps {
  c: WorldSource;
  conv: Conversation;
  /** The runs the controller holds: a new object when one changes, so the view reads again. */
  runs: unknown;
  /** The turn the scrubber previews (1-based). */
  turn: number;
  /** A step a step row of the run view opened Replay at (`WorldStep.id`); a new `n` picks it again. */
  focusStep?: { turn: number; id: string; n: number };
  /** Every tool step of the chat (`worldSteps`): shows "Scrub the steps", one timeline across turns. */
  allSteps?: readonly WorldStep[];
  /** A step picked on that timeline lies in another turn: move the turn scrubber there. */
  onTurn?: (turn: number) => void;
}

/** "Rewrote it · changed src/a.ts", for a step's button and screen readers. */
function stepText(s: WorldStep): string {
  // Round two hundred and thirty: the step's title and its files with a card or routing number masked.
  const bits = [shownMasked(s.title)];
  if (STATUS[s.status]) bits.push(STATUS[s.status]!);
  if (s.simulated) bits.push("simulated");
  if (s.files.length) bits.push(`changed ${s.files.map(shownMasked).join(", ")}`);
  if (s.outside) bits.push("done outside Mini");
  return bits.join(" · ");
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** The disk does not hold what the runs left. */
const DIFFERS: ReadonlySet<DiskRead["state"]> = new Set(["changed", "missing", "back"]);

/** "Read the file now": one fresh read from disk, on the press, and what it found. */
function DiskNow({ label, id, readNow, scope }: { label: string; id: string; readNow: () => Promise<DiskRead>; scope: object }) {
  const [result, showResult] = useState<{ scope: object; disk?: DiskRead; busy?: boolean; error?: string }>();
  const active = useRef<object>();
  const flight = useRef<object>();
  useLayoutEffect(() => {
    active.current = scope;
    return () => { active.current = undefined; };
  }, [scope]);
  const { disk, busy, error } = result?.scope === scope ? result : {};
  const [openResult, setOpenResult] = useState<DiskRead>();
  const diffOpen = !busy && !!disk && openResult === disk;
  const read = async () => {
    if (active.current !== scope || flight.current === scope) return;
    flight.current = scope;
    showResult(previous => ({ scope, busy: true, disk: previous?.scope === scope ? previous.disk : undefined }));
    try {
      const next = await readNow();
      if (active.current === scope) showResult({ scope, disk: next });
    } catch (e) {
      if (active.current === scope) showResult({ scope, error: `Mini could not read it now: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      if (flight.current === scope) flight.current = undefined;
    }
  };
  const differs = !!disk && DIFFERS.has(disk.state);
  return (
    <div class="ag-replay-world-disk" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1)" }}>
        <Button size="sm" kind="ghost" icon="refresh" describedBy={`${id}-l`} disabled={busy} onClick={() => void read()}
          title="Read this file from disk now and compare it with how the runs left it. Nothing is written.">
          {busy ? "Reading…" : disk ? "Read it again" : "Read the file now"}
        </Button>
        {!busy && differs && disk.diff && (
          <Button size="sm" kind="ghost" expanded={diffOpen} describedBy={`${id}-l`} onClick={() => setOpenResult(diffOpen ? undefined : disk)}>
            {diffOpen ? "Hide the difference on disk" : "Show the difference on disk"}
          </Button>
        )}
      </div>
      <div role="status" style={differs ? { color: "var(--warn-ink)" } : undefined}>
        {disk ? `${busy ? "Last confirmed comparison: " : ""}${shownMasked(disk.summary)} Read at ${clock(disk.at)}.` : ""}
      </div>
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(error)}</div>}
      {diffOpen && disk?.diff && (
        <div role="group" aria-label={`${label}: from how the runs left it to the disk now`}>
          <DiffView diff={disk.diff} collapsedLines={12} maskNumbers />
          {disk.diff.complete === false && <span class="muted">Only part of the difference is shown.</span>}
        </div>
      )}
    </div>
  );
}

/** "Show beside in the Editor": on the press, the Editor opens beside the chat with what a rewind here would do. Writes nothing. */
function GhostInEditor({ label, id, where, ghost }: { label: string; id: string; where: string; ghost: () => Promise<GhostSent> }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<GhostSent | undefined>(undefined);
  const show = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setSaid(await ghost());
    } catch (e) {
      setSaid({ ok: false, error: `Nothing was shown: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="ag-replay-world-ghost" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1)" }}>
        <Button size="sm" kind="ghost" icon="beside" describedBy={`${id}-l`} disabled={busy} onClick={() => void show()}
          title={`Open the Editor beside this chat and show what rewinding ${where} would do to ${label} as it is now. Nothing is written.`}>
          {busy ? "Showing…" : "Show beside in the Editor"}
        </Button>
      </div>
      <div role="status" style={said && !said.ok && !said.same ? { color: "var(--warn-ink)" } : undefined}>
        {said ? shownMasked(said.ok ? said.text : said.error) : ""}
      </div>
    </div>
  );
}

function FileThen({ f, id, readNow, readScope, ghost, where }: { f: WorldFile; id: string; readNow?: () => Promise<DiskRead>; readScope: object; ghost?: () => Promise<GhostSent>; where: string }) {
  const [diffOpen, setDiffOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const pill = f.state === "same" ? undefined : f.state === "changed" ? "warn" : f.state === "unknown" ? "neutral" : "agent";
  // Round two hundred and thirty: the file's name, its line, the change since and the file as it was show a card or routing
  // number masked; reading it now and showing it in the Editor still go by the real file.
  const label = shownMasked(f.label);
  const summary = shownMasked(f.summary);
  return (
    <li class="ag-replay-world-file" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" }}>
        <span class="p" style={{ fontFamily: "var(--mono)", overflowWrap: "anywhere" }}>{label}</span>
        {pill ? <Pill kind={pill}>{summary}</Pill> : <span class="muted">{summary}</span>}
      </div>
      {(readNow || ghost) && <span id={`${id}-l`} class="sr-only">{label}</span>}
      {(f.diff || f.then !== undefined) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)" }}>
          {f.diff && (
            <Button size="sm" kind="ghost" expanded={diffOpen} describedBy={`${id}-l`} onClick={() => setDiffOpen((v) => !v)}>
              {diffOpen ? "Hide the change since" : "Show the change since"}
            </Button>
          )}
          {f.then !== undefined && (
            <Button size="sm" kind="ghost" expanded={textOpen} describedBy={`${id}-l`} onClick={() => setTextOpen((v) => !v)}>
              {textOpen ? "Hide the file as it was" : "Show the file as it was"}
            </Button>
          )}
          {!readNow && !ghost && <span id={`${id}-l`} class="sr-only">{label}</span>}
        </div>
      )}
      {diffOpen && f.diff && (
        <div role="group" aria-label={`${label}: from then to now`}>
          <DiffView diff={f.diff} collapsedLines={12} maskNumbers />
          {f.diff.complete === false && <span class="muted">Only part of the change is shown.</span>}
        </div>
      )}
      {textOpen && f.then !== undefined && (
        <pre tabIndex={0} aria-label={`${label} as it was, read only`} class="ag-replay-world-text"
          style={{ margin: 0, padding: "var(--sp-15) var(--sp-2)", maxHeight: "16em", overflow: "auto", background: "var(--wash)", borderRadius: "var(--r-md)", fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {f.then ? linesMasked(f.then) : "(empty)"}
        </pre>
      )}
      {ghost && <GhostInEditor key={where} label={label} id={id} where={where} ghost={ghost} />}
      {readNow && <DiskNow label={label} id={id} readNow={readNow} scope={readScope} />}
    </li>
  );
}

/** The world at the previewed turn, or at one of its steps: files as they were, the change since, and the steps so far. */
export function ReplayWorld(props: ReplayWorldProps) {
  return <ReplayWorldView key={props.conv.id} {...props} />;
}

function ReplayWorldView({ c, conv, runs, turn, focusStep, allSteps, onTurn }: ReplayWorldProps) {
  // A picked step belongs to the turn it was picked in; a new turn starts at its end.
  const [picked, setPicked] = useState<{ turn: number; id: string } | undefined>(focusStep ? { turn: focusStep.turn, id: focusStep.id } : undefined);
  useEffect(() => { if (focusStep) setPicked({ turn: focusStep.turn, id: focusStep.id }); }, [focusStep?.n]);
  const step = picked?.turn === turn ? picked.id : undefined;
  const setStep = (id: string | undefined) => setPicked(id ? { turn, id } : undefined);
  const [world, setWorld] = useState<WorldAt | undefined>(undefined);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ owner: object; text: string }>();
  // One cache of snapshot texts for this chat, so moving back and forth reads each kept copy once.
  const cache = useMemo<WorldCache>(() => new Map(), [conv.id, conv.checkpoints]);
  // Disk comparisons are relative to what the active branch last left, not to the scrubber's currently shown turn.
  const diskScope = useMemo(() => ({}), [c, cache, conv.items, conv.projectId, conv.projectWorkspace]);
  const seq = useRef(0);
  const preview = useMemo(() => ({ c, conv, runs, turn, step, cache }), [c, conv, runs, turn, step, cache]);
  // A previous failure is not a result for the newly selected preview, even before the next effect runs.
  const error = failure?.owner === preview ? failure.text : "";

  useEffect(() => {
    const n = ++seq.current;
    const { c, conv, turn, step, cache } = preview;
    setBusy(true);
    c.replayWorld(conv, { turn, ...(step ? { step } : {}) }, cache).then(
      (w) => { if (n === seq.current) { setWorld(w); setFailure(undefined); setBusy(false); } },
      (e: unknown) => {
        if (n === seq.current) { setFailure({ owner: preview, text: e instanceof Error ? e.message : String(e) }); setBusy(false); }
      },
    );
  }, [preview]);

  // While the next point loads, the last one stays up (marked busy) rather than flickering away.
  const at = world;
  // Round two hundred and sixty: each step is named for these lines by its title read against the step its run keeps, so a
  // sub-agent's task or the agent's question the engine cut part way through a card or routing number shows none of its
  // digits (`worldTitleMasked`). Only the title of the copy changes; every press goes by the step's id, turn and files.
  const named = (s: WorldStep): WorldStep => ({ ...s, title: worldTitleMasked(s, runs) });
  const namedSteps = useMemo(() => allSteps?.map(named), [allSteps, runs]);
  const atStep = at?.step ? named(at.step) : undefined;
  const where = atStep ? `after “${atStep.title}” in turn ${at?.turn}` : `after turn ${at?.turn ?? turn}`;
  const shown = at ? at.steps.slice(-WORLD_STEPS_SHOWN) : [];
  const earlier = at ? at.steps.length - shown.length : 0;
  const pick = (id: string) => setStep(step === id ? undefined : id);
  // The timeline goes by the cut asked for, not the one loaded, so arrowing on is never held back by a slow read.
  const timelineAt = allSteps ? timelineIndex(allSteps, { turn, ...(step ? { step } : {}) }) : -1;
  const pickOnTimeline = (s: WorldStep) => {
    setPicked({ turn: s.turn, id: s.id });
    if (s.turn !== turn) onTurn?.(s.turn);
  };
  const stepButton = (s: WorldStep, later: boolean) => {
    const current = at?.step ? s.id === at.step.id : !later && s === shown[shown.length - 1] && s.turn === at?.turn;
    const mark = markOf(s);
    return (
      <li key={s.id} class={later ? "muted" : undefined} style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", minWidth: 0 }}>
        <button type="button" class="ag-replay-world-step" aria-current={current ? "step" : undefined} aria-pressed={at?.step?.id === s.id}
          title={later ? "After this point: look at the world after this step" : "Look at the world after this step"}
          onClick={() => pick(s.id)}
          style={{ display: "flex", gap: "var(--sp-15)", alignItems: "baseline", flex: "1 1 auto", minWidth: 0, textAlign: "left", background: current ? "var(--wash)" : "transparent", border: 0, borderRadius: "var(--r-sm)", padding: "var(--sp-1) var(--sp-15)", color: "inherit", font: "inherit", cursor: "pointer" }}>
          <span class="muted" style={{ fontVariantNumeric: "tabular-nums", flex: "none" }}>{s.turn}</span>
          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{stepText(named(s))}{later ? " · after this point" : ""}</span>
        </button>
        {mark && <span class="ag-replay-world-mark"><Pill kind={mark.kind}>{mark.text}</Pill></span>}
      </li>
    );
  };

  return (
    <section class="ag-replay-world" aria-labelledby="ag-replay-world-h" aria-busy={busy}
      style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", minWidth: 0, paddingTop: "var(--sp-2)", borderTop: "var(--bw) solid var(--hair)" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--sp-2)" }}>
        <b id="ag-replay-world-h">The world {where}</b>
        <span class="muted">Read only, from the copies this chat kept. Each file is compared with how the chat left it{c.replayReadNow ? "; Read the file now checks it on disk" : ""}.</span>
      </div>
      <div role="status" class="sr-only">{at ? `Showing files as they were ${where}.` : ""}</div>
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(error)}</div>}
      {at && <ReplayApps at={at} />}
      {namedSteps && namedSteps.length > 0 && <ReplayStepScrub steps={namedSteps} at={timelineAt} onPick={pickOnTimeline} />}
      {at && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: "var(--sp-3)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
            <b id="ag-replay-world-steps">Steps up to here</b>
            {at.steps.length || at.laterInTurn.length ? (
              <>
                {earlier > 0 && <span class="muted">{plural(earlier, "earlier step")} not shown.</span>}
                <ol aria-labelledby="ag-replay-world-steps" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
                  {shown.map((s) => stepButton(s, false))}
                  {at.laterInTurn.map((s) => stepButton(s, true))}
                </ol>
                {at.step ? (
                  <>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" }}>
                      <Button size="sm" kind="ghost" onClick={() => setStep(undefined)}>Show the end of turn {at.turn}</Button>
                      <span class="muted">Rewind to here still works by turn: it keeps all of turn {at.turn}.</span>
                    </div>
                    {c.replayToStepCheck && c.replayToStep && c.replayUndoToStep && (
                      <ReplayToStep key={`to:${at.step.id}`} conv={conv} step={atStep ?? at.step}
                        c={{ replayToStepCheck: c.replayToStepCheck.bind(c), replayToStep: c.replayToStep.bind(c), replayUndoToStep: c.replayUndoToStep.bind(c),
                          ...(c.replayUndoToStepApps ? { replayUndoToStepApps: c.replayUndoToStepApps.bind(c) } : {}) }} />
                    )}
                    {c.replayStepCheck && c.replayTakeBackStep && c.replayUndoStep && (
                      <ReplayTakeBack key={at.step.id} conv={conv} step={atStep ?? at.step}
                        c={{ replayStepCheck: c.replayStepCheck.bind(c), replayTakeBackStep: c.replayTakeBackStep.bind(c), replayUndoStep: c.replayUndoStep.bind(c) }} />
                    )}
                    {c.replayInverseCheck && c.replayInverseRun && c.replayInverseUndo && (
                      <ReplayInverse key={`inv:${at.step.id}`} conv={conv} step={atStep ?? at.step}
                        c={{ replayInverseCheck: c.replayInverseCheck.bind(c), replayInverseRun: c.replayInverseRun.bind(c), replayInverseUndo: c.replayInverseUndo.bind(c),
                          ...(c.replayNoteLook ? { replayNoteLook: c.replayNoteLook.bind(c) } : {}) }} />
                    )}
                  </>
                ) : <span class="muted">Pick a step to see the files as they were right after it.</span>}
              </>
            ) : <span class="muted">No tool steps up to here.</span>}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
            <b id="ag-replay-world-files">Files then</b>
            {at.files.length ? (
              <ul aria-labelledby="ag-replay-world-files" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
                {at.files.map((f, i) => <FileThen key={f.label} f={f} id={`ag-replay-world-f${i}`} where={where} readScope={diskScope}
                  {...(c.replayReadNow ? { readNow: c.replayReadNow.bind(c, conv, f.label, cache) } : {})}
                  {...(c.replayGhost && canGhost(f) ? { ghost: c.replayGhost.bind(c, conv, f.label, { turn: at.turn, ...(at.step ? { step: at.step.id } : {}) }, cache) } : {})} />)}
              </ul>
            ) : <span class="muted">No kept file changes in this chat.</span>}
          </div>
        </div>
      )}
      {c.replayKept && c.replayLetGoCheck && c.replayLetGo && c.replayUndoLetGo && (
        <ReplayKept conv={conv} c={{ replayKept: c.replayKept.bind(c), replayLetGoCheck: c.replayLetGoCheck.bind(c), replayLetGo: c.replayLetGo.bind(c), replayUndoLetGo: c.replayUndoLetGo.bind(c),
          ...(c.replayLetGoHeld ? { replayLetGoHeld: c.replayLetGoHeld.bind(c) } : {}),
          ...(c.replayLetGoBeforeCheck && c.replayLetGoBefore ? { replayLetGoBeforeCheck: c.replayLetGoBeforeCheck.bind(c), replayLetGoBefore: c.replayLetGoBefore.bind(c) } : {}) }} />
      )}
    </section>
  );
}
