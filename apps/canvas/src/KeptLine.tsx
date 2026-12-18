// The board remembers the sketch (Trail, Labs; sketchKept.ts): beside "Made in Builder · Tally" under a frame, one quiet line,
// "Keeps 4 of 6 sketched parts", when the frame keeps its sketch and no longer shows exactly that. It is a real button: it opens a
// small panel (the kit's Popover as a dialog, "Saved sketch and current frame") with one sentence and the sketch's parts in order, each its
// words over its kind and state ("Button · Not in the current sketch"), then, under a hairline, what only the app has. States are words,
// never colour alone. Escape or a press outside closes it and the focus goes back to the line (the kit's pop-up manager). It only
// reads, so a board this person can only view shows it too; the panel fades in as every kit pop-up does, and not with reduced motion.
// Talk over the differences (talkOver.ts): when there are differences to talk about, the panel ends with one quiet action, "Talk it
// over", which closes it and starts a Creative review session about the frame with one card per difference.
// Pick the talk up again (talkAgain.ts): once the frame was talked over here, the action becomes "Open the talk", or "Add 2 new
// differences" when this frame now differs in ways not sent before. Either opens the same session in Creative. The talk travels
// with the board: a talk this device knows only from the key the frame carries offers "Open the talk", since what was sent is
// kept only on the device that sent it.
// How the talk is going (talkGoing.ts): opening the list asks Creative once how that talk is going, and the quiet line above the
// action says only what Creative confirmed (Say only what was confirmed, trail.md): "Review started in Creative · 3 of 5 cards
// done", "Review started in Creative" with nothing to count, else "Creative review not confirmed" (no answer yet, or none at all).
// Never started: the list is as before the talk ("Talk it over", no line). The line is words, not colour.
// Where this frame went (FrameWhereMark.tsx): its Compare row opens this same list, through `openRef`, so it is never drawn twice.
import type { MutableRef } from "preact/hooks";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Popover } from "@mini/kit";
import type { WorkTalk } from "@mini/sdk";
import type { KeptCompare, KeptRow } from "./sketchKept";
import { talkAction, talkActionLabel, talkActionTitle, type TalkHere } from "./talkAgain";
import { talkedLine } from "./talkGoing";
import "./sketchKept.css";

/** What the line's button is called: its words, then what pressing it does. */
export const keptLabel = (k: Pick<KeptCompare, "line">): string => `${k.line}, compare the saved sketch with this frame`;
/** The panel's name. */
export const KEPT_TITLE = "Saved sketch and current frame";
/** What the panel says when there is nothing to list: no part with words in the saved sketch or in this frame. */
export const KEPT_EMPTY = "There are no parts with words to compare in the saved sketch or this frame.";
/** The panel's width: 300, narrower on a narrow window so it never runs off the side. */
const POP_WIDTH = 300;
const popWidth = (): number => Math.max(200, Math.min(POP_WIDTH, (typeof window === "undefined" ? POP_WIDTH : window.innerWidth) - 16));

// Each row is its words (at most two lines; the whole words in its title and for screen readers), then its kind and state in one
// quiet line led by a small mark whose shape says the state (Polish, trail.md): the same look as Builder's panel and Creative's peek.
function Rows({ rows, label }: { rows: readonly KeptRow[]; label: string }) {
  return (
    <ul class="sketch-kept-list" aria-label={label}>
      {rows.map((r, i) => (
        <li key={i} class="sketch-kept-row" data-state={r.state}>
          <span class="sketch-kept-words" title={r.words}>{r.words}</span>
          <span class="sketch-kept-meta">{r.meta}</span>
        </li>
      ))}
    </ul>
  );
}

/** The line beside a made mark, and the panel it opens. */
export function KeptLine({ kept, onTalk, talked, ask, openRef }: { kept: KeptCompare; onTalk?: () => void; talked?: TalkHere | null; ask?: () => Promise<WorkTalk>; openRef?: MutableRef<(() => void) | null> }) {
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const talkLimitId = useId();
  // How the talk is going: Creative's answer for the list open now; null while waiting or with no answer to ask for.
  const [going, setGoing] = useState<WorkTalk | null>(null);
  const asked = useRef(0);
  useEffect(() => () => { asked.current++; }, []);
  const empty = kept.sketch.length === 0 && kept.added.length === 0;
  const differences = kept.counts.renamed + kept.counts.missing + kept.counts.added;
  const other = differences - kept.talk.length;
  const open = () => {
    const n = ++asked.current;
    setGoing(null);
    if (at) { setAt(null); return; }
    const r = btn.current?.getBoundingClientRect();
    setAt({ x: Math.round(r?.left ?? 0), y: Math.round(r?.bottom ?? 0) + 4, w: popWidth() });
    // Once each time the list opens; an answer for a list closed since is dropped.
    if (talked && onTalk && ask) void ask().then((g) => { if (asked.current === n) setGoing(g); }, () => {});
  };
  const close = () => { asked.current++; setAt(null); };
  // Opened from elsewhere (Where this frame went's Compare): only ever opens, never closes.
  if (openRef) openRef.current = () => { if (!at) open(); };
  // Creative says no session was started for this talk: the list is as before the talk, and the same key goes with Talk it over.
  const action = onTalk ? talkAction(kept.talk, going?.state === "none" ? null : talked) : null;
  return (
    <>
      <button ref={btn} type="button" class="sketch-kept" aria-label={keptLabel(kept)} aria-haspopup="dialog" aria-expanded={at ? "true" : "false"}
        title="Compare the saved sketch with this frame" onClick={open}>
        {kept.line}
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={at.w} role="dialog" label={KEPT_TITLE} modal onClose={close}>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the panel's body is a scrolling region the keyboard reaches and starts on */}
          <div class="sketch-kept-pop" tabIndex={0} autofocus>
            <small class="sketch-kept-source muted">Compares the saved sketch with this frame, excluding dimmed parts. It doesn’t check the live Builder app.</small>
            {empty ? <p class="sketch-kept-empty">{KEPT_EMPTY}</p> : <p class="sketch-kept-sum">{kept.summary}</p>}
            {kept.sketch.length > 0 && <Rows rows={kept.sketch} label="Sketched parts" />}
            {kept.added.length > 0 && <Rows rows={kept.added} label="Only in this frame" />}
            {onTalk && action && (
              <>
                {action.kind === "start" && other > 0 && (
                  <small id={talkLimitId} class="muted">The review can start with the first {kept.talk.length} of {differences} differences. {other === 1 ? "1 stays" : `${other} stay`} on this board.</small>
                )}
                <div class="sketch-kept-act">
                  {action.kind !== "start" && <p class="sketch-kept-talked">{talkedLine(going)}</p>}
                  <Button kind="ghost" size="sm" icon="users" title={talkActionTitle(action)}
                    describedBy={action.kind === "start" && other > 0 ? talkLimitId : undefined}
                    onClick={() => { close(); onTalk(); }}>{talkActionLabel(action)}</Button>
                </div>
              </>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
