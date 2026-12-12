// Replay (labs, app setting `labsReplay`): a branch a rewind set aside, laid out read only above the chat without
// switching to it (core/replay-peek.ts). It opens from the Trust ledger's See it in Replay when the run sits in such a
// branch, and from the branch bar's Look button. Each set-aside turn shows its tool steps with the world view's marks and
// the files each changed; the run it was opened for is marked. Looking changes nothing. Switch to this branch is the
// existing branch switch, on the person's press, refused while a run goes, with Switch back after it (ReplayUndoToast).
import { Button, Icon, Pill } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { PEEK_STEPS_SHOWN, PEEK_WORDS, peekBranch, peekSummary } from "../core/replay-peek";
import type { Conversation } from "../core/types";
import type { Controller } from "./controller";
import { markOf } from "./ReplayApps";
import type { UiState } from "./uiState";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** At most this many files are named on a step; the rest are counted. */
const FILES_NAMED = 3;

type PeekHost = Pick<Controller, "closeReplayPeek" | "replayPeekSwitch">;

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
  const root = useRef<HTMLElement>(null);
  // Focus moves to the look when it opens, so a keyboard user lands on it.
  useLayoutEffect(() => { if (peek) root.current?.focus(); }, [p?.n]);
  if (!p || !peek) return null;
  const close = () => c.closeReplayPeek();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const doSwitch = async () => {
    setBusy(true);
    try { await c.replayPeekSwitch(); } finally { setBusy(false); }
  };
  return (
    <section ref={root} tabIndex={-1} class="ag-replay-peek" aria-labelledby="ag-replay-peek-h" onKeyDown={onKeyDown}
      data-mini-region="replay-peek" data-mini-region-label="Set-aside branch">
      <div class="ag-replay-peek-head">
        <Icon name="branch" size={13} />
        <h3 id="ag-replay-peek-h" class="ag-replay-peek-title">The branch “{peek.label}”, set aside</h3>
      </div>
      <p class="muted ag-replay-peek-line" role="status">{PEEK_WORDS.looking} {peekSummary(peek)}</p>
      {peek.turns.length > 0 && (
        <ol class="ag-replay-peek-turns" aria-label="Turns set aside">
          {peek.turns.map((t) => (
            <li key={t.turn} class={t.focused ? "ag-replay-peek-turnrow is-focused" : "ag-replay-peek-turnrow"} aria-current={t.focused ? "true" : undefined}>
              <div class="ag-replay-peek-turn">
                <b>Turn {t.turn}</b>
                <span class="ag-replay-peek-text">‘{t.text}’</span>
                {t.focused && <Pill kind="agent">The run you opened</Pill>}
              </div>
              {t.steps.length > 0 ? (
                <ul class="ag-replay-peek-steps" aria-label={`Steps of turn ${t.turn}`}>
                  {t.steps.slice(0, PEEK_STEPS_SHOWN).map((st) => {
                    const mark = markOf(st);
                    const named = st.files.slice(0, FILES_NAMED).join(", ");
                    const more = st.files.length > FILES_NAMED ? `, and ${plural(st.files.length - FILES_NAMED, "more file")}` : "";
                    return (
                      <li key={st.id} class="ag-replay-peek-step">
                        <span class="ag-replay-peek-step">{st.title}</span>
                        {mark && <Pill kind={mark.kind}>{mark.text}</Pill>}
                        {st.files.length > 0 && <span class="ag-replay-peek-files">{named}{more}</span>}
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
        {onCompare && <Button size="sm" kind="ghost" disabled={busy} onClick={() => onCompare(peek.branchId)}>Compare beside the thread</Button>}
        <Button size="sm" kind="ghost" disabled={busy} onClick={close} title="Close the look (Escape); nothing was changed">Close</Button>
      </div>
      {locked && <span class="muted">{PEEK_WORDS.busy}</span>}
    </section>
  );
}
