import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, TextArea } from "@mini/kit";
import { capabilityInfo } from "@mini/types";
import type { Turn } from "../core/types";
import { useEnterSend } from "./useEnterSend";

/** The turn the engine is working on: what was asked and the one progress line shown for it. */
export interface ThreadRun {
  ask: string;
  /** The latest progress line from `runTurn`'s `emit`. Each one replaces the last. */
  progress?: string;
  /** Capabilities an edit would add, while the engine waits for Allow or Not now (§1.7). */
  approval?: readonly string[];
}

export interface ThreadProps {
  turns: readonly Turn[];
  /** Index in `turns` of the turn the app is at (`AppDraft.head`); -1 with no turns. */
  head: number;
  /** The turn in flight, or undefined when nothing runs. */
  running?: ThreadRun;
  /** The first thing still wrong after the last turn, when it failed. */
  problem?: string;
  onSend: (ask: string) => void;
  onStop: () => void;
  onUndo?: () => void;
  onShowChanges?: (turn: Turn) => void;
  onFix?: () => void;
  onAllow?: () => void;
  onNotNow?: () => void;
}

/** "Keep its own data on this Mac and show progress and messages in Mini": the plain words for what a change adds. */
export function capsSentence(ids: readonly string[]): string {
  const parts = ids.map((id) => {
    const s = capabilityInfo(id).sentence;
    return s.charAt(0).toLowerCase() + s.slice(1);
  });
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function TurnView({ turn, last, current, undone, problem, running, onUndo, onShowChanges, onFix }: {
  turn: Turn; last: boolean; current: boolean; undone: boolean; problem?: string; running: boolean;
  onUndo?: () => void; onShowChanges?: (turn: Turn) => void; onFix?: () => void;
}) {
  const reply = turn.say || (turn.status === "stopped" ? "Stopped." : "Updated your app.");
  const failed = last && current && turn.status === "failed";
  return (
    <article class="bd-turn" aria-current={current ? "step" : undefined}>
      {(current || undone) && <p class="muted small">{current ? "Current draft" : "Undone"}</p>}
      <p class="bd-turn-ask">{turn.ask}</p>
      <p class="bd-turn-say">{reply}</p>
      {failed && (
        <div class="bd-turn-problem">
          <p>{problem ? `Something's still wrong: ${problem}` : "Something's still wrong."}</p>
          {onFix && <Button size="sm" onClick={onFix} disabled={running}>Try to fix it</Button>}
        </div>
      )}
      {((last && current && onUndo) || onShowChanges) && (
        <div class="bd-turn-foot">
          {last && current && onUndo && <Button kind="ghost" size="sm" onClick={onUndo} disabled={running}>Undo this</Button>}
          {onShowChanges && <Button kind="ghost" size="sm" onClick={() => onShowChanges(turn)}>Show changes</Button>}
        </div>
      )}
    </article>
  );
}

/** The chat beside the app (build plan §2 Thread): each ask, what came of it, and the box for the next one. */
export function Thread({ turns, head, running, problem, onSend, onStop, onUndo, onShowChanges, onFix, onAllow, onNotNow }: ThreadProps) {
  const [text, setText] = useState("");
  const send = () => {
    const ask = text.trim();
    if (!ask || running) return;
    setText("");
    onSend(ask);
  };
  // Stop hands the ask back, ahead of anything typed since, so nothing the person wrote is lost.
  const stop = () => {
    if (!running) return;
    onStop();
    setText(text.trim() ? `${running.ask}\n${text}` : running.ask);
  };
  const boxRef = useEnterSend(send);

  // Keep the newest line in view as turns and progress arrive.
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns.length, running?.progress, running?.approval, problem]);

  const lastIndex = turns.length - 1;
  return (
    <section class="bd-thread" aria-label="Chat">
      <div class="bd-thread-log" role="log" aria-live="polite" ref={logRef}>
        {turns.map((turn, i) => (
          <TurnView key={turn.id} turn={turn} last={i === lastIndex} current={i === head} undone={i > head} problem={problem}
            running={running !== undefined} onUndo={onUndo} onShowChanges={onShowChanges} onFix={onFix} />
        ))}
        {running && (
          <article class="bd-turn" aria-busy="true">
            <p class="bd-turn-ask">{running.ask}</p>
            {/* The kit's shimmer says "still working" without a spinner; under reduced motion it is plain muted text. */}
            {running.progress && <p class="bd-turn-progress mini-shimmer">{running.progress}</p>}
            {running.approval && running.approval.length > 0 && (
              <div class="bd-turn-cap">
                <p>This change lets the app {capsSentence(running.approval)}.</p>
                <div class="bd-turn-foot">
                  <Button size="sm" onClick={onAllow}>Allow</Button>
                  <Button kind="ghost" size="sm" onClick={onNotNow}>Not now</Button>
                </div>
              </div>
            )}
          </article>
        )}
      </div>
      <div class="bd-thread-composer" ref={boxRef}>
        <TextArea ariaLabel="Ask for a change" placeholder="Ask for a change" rows={2} value={text} onInput={setText} />
        <div class="bd-thread-send">
          {running
            ? <IconButton icon="stop" label="Stop" onClick={stop} />
            : <IconButton icon="send" label="Send" onClick={send} disabled={!text.trim()} />}
        </div>
      </div>
    </section>
  );
}
