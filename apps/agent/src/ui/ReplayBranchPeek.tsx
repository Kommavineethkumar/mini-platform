// Replay (labs, app setting `labsReplay`): a branch a rewind set aside, laid out read only above the chat without
// switching to it (core/replay-peek.ts). It opens from the Trust ledger's See it in Replay when the run sits in such a
// branch, and from the branch bar's Look button. Each set-aside turn shows its tool steps with the world view's marks and
// the files each changed; the run it was opened for is marked. Looking changes nothing. Switch to this branch is the
// existing branch switch, on the person's press, refused while a run goes, with Switch back after it (ReplayUndoToast).
// A step that changed files has See its files: on the press it reads, from the kept copies only, each file as it was right
// after that step, against how the branch went on to leave it and against the thread on screen
// (core/replay-peek-files.ts). It shows; nothing is written or switched.
import { Button, Icon, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { PEEK_STEPS_SHOWN, PEEK_WORDS, peekBranch, peekSummary } from "../core/replay-peek";
import { PEEK_FILE_WORDS, type PeekFile, type PeekStepFiles } from "../core/replay-peek-files";
import type { WorldCache } from "../core/replay-world";
import type { Conversation } from "../core/types";
import { linesMasked, shownMasked } from "./numbersShown";
import type { Controller } from "./controller";
import { useScrollStop } from "./keyFocus";
import { DiffView } from "./DiffView";
import { markOf } from "./ReplayApps";
import type { UiState } from "./uiState";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** At most this many files are named on a step; the rest are counted. */
const FILES_NAMED = 3;

type PeekHost = Pick<Controller, "closeReplayPeek" | "replayPeekSwitch"> & Partial<Pick<Controller, "replayPeekFiles">>;

type Open = "text" | "screen" | "branch" | undefined;

/** One file as it was right after a set-aside step, with its two comparisons, each shown on a press. */
function PeekFileRow({ f, id }: { f: PeekFile; id: string }) {
  const [open, setOpen] = useState<Open>(undefined);
  const toggle = (what: Open) => setOpen((v) => (v === what ? undefined : what));
  const differs = !!f.screenDiff || (f.existedThen !== f.onScreenExists && f.against !== "none");
  // Round two hundred and thirty: the file's name, the file as it was and both differences show a card or routing number
  // masked; nothing here writes.
  const label = shownMasked(f.label);
  return (
    <li class="ag-replay-peek-file">
      <div class="ag-replay-peek-filehead">
        <span id={`${id}-l`} class="ag-replay-peek-filename">{label}</span>
        {differs ? <Pill kind="warn">{f.screenSummary}</Pill> : <span class="muted">{f.screenSummary}</span>}
      </div>
      <span class="muted">{f.branchSummary}.{f.against === "split" ? ` ${PEEK_FILE_WORDS.split}` : ""}</span>
      {(f.after !== undefined || f.screenDiff || f.branchDiff) && (
        <div class="ag-replay-peek-filebtns">
          {f.after !== undefined && (
            <Button size="sm" kind="ghost" expanded={open === "text"} describedBy={`${id}-l`} onClick={() => toggle("text")}>
              {open === "text" ? "Hide the file as it was" : "Show the file as it was"}
            </Button>
          )}
          {f.screenDiff && (
            <Button size="sm" kind="ghost" expanded={open === "screen"} describedBy={`${id}-l`} onClick={() => toggle("screen")}>
              {open === "screen" ? "Hide the difference" : "Show the difference from the thread on screen"}
            </Button>
          )}
          {f.branchDiff && (
            <Button size="sm" kind="ghost" expanded={open === "branch"} describedBy={`${id}-l`} onClick={() => toggle("branch")}>
              {open === "branch" ? "Hide the later change" : "Show what this branch changed later"}
            </Button>
          )}
        </div>
      )}
      {open === "text" && f.after !== undefined && (
        <textarea readOnly rows={8} aria-label={`${label} right after this step, read only`} class="ag-replay-peek-filetext" value={f.after ? linesMasked(f.after) : "(empty)"} />
      )}
      {open === "screen" && f.screenDiff && (
        <fieldset class="ag-replay-peek-diff" aria-label={`${label}: from the thread on screen to right after this step`}>
          <DiffView diff={f.screenDiff} collapsedLines={12} maskNumbers />
          {f.screenDiff.complete === false && <span class="muted">Only part of the difference is shown.</span>}
        </fieldset>
      )}
      {open === "branch" && f.branchDiff && (
        <fieldset class="ag-replay-peek-diff" aria-label={`${label}: from right after this step to where this branch ends`}>
          <DiffView diff={f.branchDiff} collapsedLines={12} maskNumbers />
          {f.branchDiff.complete === false && <span class="muted">Only part of the change is shown.</span>}
        </fieldset>
      )}
    </li>
  );
}

/** See its files: read from the kept copies only, on opening or explicit retry. */
function PeekStepFilesBox({ id, title, load }: { id: string; title: string; load: () => Promise<PeekStepFiles | undefined> }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; attempt: number; got?: PeekStepFiles; error?: string }>();
  const forLoad = result?.load === load ? result : undefined;
  const current = forLoad?.attempt === attempt ? forLoad : undefined;
  const busy = !current;
  const error = current?.error;
  const got = forLoad?.got;
  const emptyStatus = !busy && !error && !got?.files.length
    ? got && !got.retryable ? PEEK_FILE_WORDS.none : "Mini could not confirm saved files for this step."
    : undefined;
  const region = useRef<HTMLFieldSetElement>(null);
  const retried = useRef<typeof result>();
  const retry = (event: MouseEvent) => {
    if (!current || (!current.error && !current.got?.retryable) || retried.current === current) return;
    retried.current = current;
    const box = region.current;
    if (box && event.currentTarget === box.ownerDocument.activeElement) box.focus({ preventScroll: true });
    setAttempt(n => n + 1);
  };
  useEffect(() => {
    let live = true;
    load().then(
      (got) => { if (live) setResult({ load, attempt, got }); },
      (e: unknown) => { if (live) setResult({ load, attempt, error: `Mini could not read the kept copies: ${e instanceof Error ? e.message : String(e)}` }); },
    );
    return () => { live = false; };
  }, [load, attempt]);
  return (
    <fieldset ref={region} tabIndex={-1} id={id} class="ag-replay-peek-filebox" aria-label={`Files of “${title}”`} aria-busy={busy}>
      <p class="muted ag-replay-peek-note">{PEEK_FILE_WORDS.readOnly} {PEEK_FILE_WORDS.thread}</p>
      <span role="status" class={emptyStatus ? "muted" : "sr-only"}>{busy ? "Reading the kept copies." : emptyStatus ?? (got?.files.length ? `${plural(got.files.length, "file")} as they were right after “${title}”.` : "")}</span>
      {busy && <span class="muted">Reading the kept copies…</span>}
      {error && <span role="alert" class="ag-replay-peek-fileerror">{shownMasked(error)}</span>}
      {current && (error || current.got?.retryable) && <Button size="sm" onClick={retry}>Retry kept copies</Button>}
      {got && got.files.length > 0 && (
        <ul class="ag-replay-peek-filelist" aria-label={`Files right after “${title}”`}>
          {got.files.map((f, i) => <PeekFileRow key={f.label} f={f} id={`${id}-f${i}`} />)}
        </ul>
      )}
      {got && got.hidden > 0 && <span class="muted">and {plural(got.hidden, "more file")} not shown</span>}
    </fieldset>
  );
}

/** The look at a set-aside branch of `conv`, when one is open on it; nothing otherwise. */
export function ReplayBranchPeek({ c, s, conv, locked, onCompare }: {
  c: PeekHost;
  s: Pick<UiState, "replayPeek">;
  conv: Conversation;
  /** A run goes in this chat: Switch waits. */
  locked: boolean;
  /** Open Compare branches on this branch beside the thread; absent: not offered. */
  onCompare?: (branchId: string) => void;
}) {
  const p = s.replayPeek && s.replayPeek.convId === conv.id ? s.replayPeek : undefined;
  const peek = useMemo(() => (p ? peekBranch(conv, p.branchId, p.runs, p.runId) : undefined), [p, conv]);
  const [busy, setBusy] = useState(false);
  const switching = useRef(false);
  // The one step whose files are open, by `WorldStep.id`, for this look only.
  const [filesOf, setFilesOf] = useState<string | undefined>(undefined);
  useEffect(() => setFilesOf(undefined), [p?.n]);
  // One cache of kept copies per look, so opening a step again reads nothing new.
  const cache = useMemo<WorldCache>(() => new Map(), [p?.n, conv.checkpoints]);
  const loaders = useMemo(() => new Map<string, () => Promise<PeekStepFiles | undefined>>(), [p?.n, conv.checkpoints]);
  const loaderOf = (stepId: string) => {
    const read = c.replayPeekFiles;
    if (!read) return undefined;
    let l = loaders.get(stepId);
    if (!l) {
      l = () => read.call(c, stepId, cache);
      loaders.set(stepId, l);
    }
    return l;
  };
  const root = useRef<HTMLElement>(null);
  const turns = useRef<HTMLOListElement>(null);
  useScrollStop(turns, {}, peek);
  // Focus moves to the look when it opens, so a keyboard user lands on it.
  useLayoutEffect(() => { if (peek) root.current?.focus(); }, [p?.n]);
  if (!p || !peek) return null;
  const close = () => { if (!switching.current) c.closeReplayPeek(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const doSwitch = async () => {
    if (switching.current || locked) return;
    switching.current = true;
    setBusy(true);
    try { await c.replayPeekSwitch(); }
    finally { switching.current = false; setBusy(false); }
  };
  return (
    <section ref={root} tabIndex={-1} class="ag-replay-peek" aria-labelledby="ag-replay-peek-h" onKeyDown={onKeyDown}
      data-mini-region="replay-peek" data-mini-region-label="Set-aside branch">
      <div class="ag-replay-peek-head">
        <Icon name="branch" size={14} />
        <h3 id="ag-replay-peek-h" class="ag-replay-peek-title">The branch “{peek.label}”, set aside</h3>
      </div>
      <p class="muted ag-replay-peek-line" role="status">{busy ? "Switching to this branch…" : `${PEEK_WORDS.looking} ${peekSummary(peek)}`}</p>
      {peek.turns.length > 0 && (
        <ol ref={turns} class="ag-replay-peek-turns" aria-label="Turns set aside">
          {peek.turns.map((t) => (
            <li key={t.turn} class={t.focused ? "ag-replay-peek-turnrow is-focused" : "ag-replay-peek-turnrow"} aria-current={t.focused ? "true" : undefined}>
              <div class="ag-replay-peek-turn">
                <b>Turn {t.turn}</b>
                <span class="ag-replay-peek-text">‘{shownMasked(t.text)}’</span>
                {t.focused && <Pill kind="agent">The run you opened</Pill>}
              </div>
              {t.steps.length > 0 ? (
                <ul class="ag-replay-peek-steps" aria-label={`Steps of turn ${t.turn}`}>
                  {t.steps.slice(0, PEEK_STEPS_SHOWN).map((st) => {
                    const mark = markOf(st);
                    const named = st.files.slice(0, FILES_NAMED).map(shownMasked).join(", ");
                    const title = shownMasked(st.title);
                    const more = st.files.length > FILES_NAMED ? `, and ${plural(st.files.length - FILES_NAMED, "more file")}` : "";
                    const load = st.files.length > 0 ? loaderOf(st.id) : undefined;
                    const shown = filesOf === st.id;
                    const boxId = `ag-replay-peek-files-${st.id.replace(/[^\w-]/g, "_")}`;
                    return (
                      <li key={st.id} class="ag-replay-peek-step">
                        <span class="ag-replay-peek-step">{title}</span>
                        {mark && <Pill kind={mark.kind}>{mark.text}</Pill>}
                        {st.files.length > 0 && <span class="ag-replay-peek-files">{named}{more}</span>}
                        {load && (
                          <Button size="sm" kind="ghost" expanded={shown}
                            title="Read each file as it was right after this step, from the kept copies. Nothing is written."
                            onClick={() => setFilesOf(shown ? undefined : st.id)}>{shown ? "Hide its files" : "See its files"}</Button>
                        )}
                        {load && shown && <PeekStepFilesBox id={boxId} title={title} load={load} />}
                      </li>
                    );
                  })}
                  {t.steps.length > PEEK_STEPS_SHOWN && <li class="muted ag-replay-peek-step">and {plural(t.steps.length - PEEK_STEPS_SHOWN, "more step")}</li>}
                </ul>
              ) : <span class="muted">{t.missing ? "" : "No tool steps."}</span>}
              {t.missing > 0 && <span class="muted">Mini no longer keeps {plural(t.missing, "run")} of this turn.</span>}
            </li>
          ))}
        </ol>
      )}
      {peek.hidden > 0 && <span class="muted">and {plural(peek.hidden, "earlier turn")} not shown</span>}
      {peek.turns.length > 0 && <p class="muted ag-replay-peek-line">{PEEK_WORDS.marks}</p>}
      <div class="ag-replay-peek-actions">
        <Button size="sm" kind="primary" disabled={locked || busy} busy={busy} onClick={() => void doSwitch()}
          title={locked ? PEEK_WORDS.busy : `Make “${peek.label}” the branch on screen; Switch back follows`}>Switch to this branch</Button>
        {onCompare && <Button size="sm" kind="ghost" disabled={busy} onClick={() => { if (!switching.current) onCompare(peek.branchId); }}>Compare beside the thread</Button>}
        <Button size="sm" kind="ghost" disabled={busy} onClick={close} title="Close the look (Escape); nothing was changed">Close</Button>
      </div>
      {locked && <span class="muted">{PEEK_WORDS.busy}</span>}
    </section>
  );
}
