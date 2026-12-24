// Ready-made automations to begin from (Labs, `labsWhen`; ../ready/starts.ts) in the Routines tab: a short shelf where there
// are no routines yet, and behind one quiet row where there are. A press opens the routine's own sheet, filled in.
import { Button, Icon } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Start, usesAgent } from "../ready/starts";
import { kindWords, whenWords } from "../when";
import { iconOf } from "./When";

/** In sight before "Show more". */
const FIRST = 6;

const whenOf = ({ when: w, what }: Start): string => (w.on === "file" ? `${what ?? kindWords(w.match)} arrives in a folder you choose` : whenWords(w).replace(/^When /, ""));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Uses Mini's agent", so that it is known before it is chosen. */
const AgentMark = () => <span class="st-agent"><Icon name="agent" size={12} />Uses Mini’s agent</span>;

function Shelf({ starts, onPick }: { starts: readonly Start[]; onPick: (s: Start) => void }) {
  const [all, setAll] = useState(false);
  const grid = useRef<HTMLUListElement>(null);
  // "Show more" goes away with its press: the first card it brought takes the focus.
  useLayoutEffect(() => { if (all) grid.current?.querySelectorAll<HTMLElement>("button")[FIRST]?.focus(); }, [all]);
  const more = starts.length - FIRST;
  return (
    <>
      <ul ref={grid} class="st-grid" data-mini-region="routine-starts" data-mini-region-label="Ready-made routines">
        {(all ? starts : starts.slice(0, FIRST)).map((s) => (
          <li key={s.id}>
            <button type="button" class="st-card" onClick={() => onPick(s)}>
              <span class="st-title">{s.title}</span>
              <span class="st-part"><span class="wh-ic"><Icon name={iconOf(s.when.on)} size={14} /></span><span class="wh-says"><span class="wh-cap">When</span> <span>{cap(whenOf(s))}</span></span></span>
              <span class="st-line" aria-hidden="true" />
              <span class="st-part"><span class="wh-ic do"><Icon name={s.recipe.icon} size={14} /></span><span class="wh-says"><span class="wh-cap">Do</span> <span>{s.does}</span></span></span>
              {usesAgent(s) && <AgentMark />}
            </button>
          </li>
        ))}
      </ul>
      {!all && more > 0 && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${more} more`}</Button></div>}
    </>
  );
}

/** The Routines tab before there is a routine. */
export function Starts({ starts, onPick, onBrowse }: { starts: readonly Start[]; onPick: (s: Start) => void; onBrowse: () => void }) {
  return (
    <section class="st" aria-labelledby="st-head">
      <div class="st-head">
        <div><h2 id="st-head">No routines yet</h2><p class="rc-sub">Pick one to begin with. You choose the details, and nothing runs until you save it.</p></div>
        <Button size="sm" icon="wand" onClick={onBrowse}>Browse recipes</Button>
      </div>
      <Shelf starts={starts} onPick={onPick} />
      <p class="rc-sub">Any recipe can be a routine too: open it and choose “Make it a routine”.</p>
    </section>
  );
}

/** The same shelf where there are routines: one row, until it is opened. */
export function StartsFold({ starts, onPick }: { starts: readonly Start[]; onPick: (s: Start) => void }) {
  return (
    <details class="rc-more st-fold">
      <summary>Start from a ready-made one</summary>
      <div class="rc-more-body"><Shelf starts={starts} onPick={onPick} /><p class="rc-sub">Or open a recipe and choose “Make it a routine”.</p></div>
    </details>
  );
}

/** In the sheet, under what it does: whether an AI model does it, and what is good to know before it is saved. */
export function StartNote({ start }: { start: Start }) {
  if (!start.tip && !usesAgent(start)) return null;
  return <div class="st-note rc-sub">{usesAgent(start) && <AgentMark />}{start.tip && <p>{start.tip}</p>}</div>;
}
