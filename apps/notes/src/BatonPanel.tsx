import { useLayoutEffect, useRef, useState } from "preact/hooks";
// Baton (labs; src/baton.ts): the strip that says who has the pen and how many of the Agent's edits wait, and the review
// that lists them once the person stops typing. Nothing here changes the note: every press goes back to App.tsx, which
// takes an edit through the same path as typing.
import { Icon } from "@mini/kit";
import { holderWords, markerWords, reviewWords, type Holder, type Rebased } from "./baton";

/** Lines shown for each side of an edit before it is cut with "…". */
const SHOWN_LINES = 6;

function Lines({ lines, label, kind }: { lines: string[]; label: string; kind: "was" | "mine" | "theirs" }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = lines.length - SHOWN_LINES;
  const shown = hidden > 0 && !expanded ? [...lines.slice(0, SHOWN_LINES), "…"] : lines;
  const text = shown.join("\n") || "(empty line)";
  const toggle = expanded ? "Show fewer lines" : `Show ${hidden} more ${hidden === 1 ? "line" : "lines"}`;
  return (
    <div class={`baton-lines baton-${kind}`}>
      <span class="baton-side">{label}</span>
      <div style={{ minWidth: 0 }}>
        {kind === "was" ? <del>{text}</del> : kind === "theirs" ? <ins>{text}</ins> : <span class="baton-text">{text}</span>}
        {hidden > 0 && (
          <div><button type="button" class="btn sm ghost" aria-expanded={expanded} aria-label={`${toggle}: ${label}`} onClick={() => setExpanded(!expanded)}>{toggle}</button></div>
        )}
      </div>
    </div>
  );
}

/** Under the toolbar while the lab is on and a note of this device is open: who has the pen, and the marker. */
export function BatonStrip({ holder, waiting, open, onHand, onTakeBack, onReview }: {
  holder: Holder; waiting: number; open: boolean; onHand: () => void; onTakeBack: () => void; onReview: () => void;
}) {
  return (
    <div class="baton-strip" data-testid="baton-strip" data-mini-region="editor/baton" data-mini-region-label="Who is writing">
      <Icon name={holder === "agent" ? "agent" : "edit"} size={11} />
      <span class="baton-holder">{holderWords(holder)}</span>
      <span class="grow" />
      {waiting > 0 && (
        <button type="button" class={`btn sm baton-marker${open ? " on" : ""}`} aria-expanded={open} aria-controls="baton-review" onClick={onReview} data-testid="baton-marker">
          {markerWords(waiting)}
        </button>
      )}
      {holder === "you"
        ? <button type="button" class="btn sm ghost" onClick={onHand} title="Let the Agent's edits go straight into this note until you type again">Hand to the Agent</button>
        : <button type="button" class="btn sm ghost" onClick={onTakeBack}>Take it back</button>}
    </div>
  );
}

/** Above the note, once the person stops typing or presses the marker: the held edits, rebased onto what they wrote since. */
export function BatonReview({ items, canUndo, onTake, onDrop, onUseTheirs, onTakeAll, onDropAll, onUndo, onClose }: {
  items: Rebased[]; canUndo: boolean;
  onTake: (item: Rebased) => void; onDrop: (id: string) => void; onUseTheirs: (item: Rebased) => void;
  onTakeAll: () => void; onDropAll: () => void; onUndo: () => void; onClose: () => void;
}) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const actOnReview = (action: () => void) => { if (active.current) action(); };
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const clean = items.filter((i) => i.kind === "clean").length;
  return (
    <section class="baton-review" id="baton-review" aria-labelledby="baton-review-title" data-testid="baton-review" data-mini-region="editor/baton-review" data-mini-region-label="The Agent's edits">
      <p id="baton-review-title" class="baton-title">{reviewWords(items)}</p>
      <p class="baton-help">Nothing here is in your note until you take it. What the Agent wrote is also kept in History.</p>
      <ul class="baton-items">
        {items.map((item) => (
          <li key={item.id} class={`baton-item ${item.kind}`} data-testid={`baton-${item.kind}`}>
            <span class="baton-where">{item.kind === "clash" ? `Clash at line ${item.at + 1}` : `Line ${item.at + 1}`}</span>
            {item.kind === "clean" && item.words ? (
              <>
                <Lines lines={item.remove} label="Yours" kind="mine" />
                <Lines lines={item.insert} label="Together" kind="theirs" />
                <p class="baton-note">You and the Agent changed different words here, so both are kept.</p>
                <div class="baton-acts">
                  <button type="button" class="btn sm" aria-label={`Take, line ${item.at + 1}`} onClick={() => actOnReview(() => onTake(item))}>Take</button>
                  <button type="button" class="btn sm ghost" aria-label={`Drop, line ${item.at + 1}`} onClick={() => actOnReview(() => onDrop(item.id))}>Drop</button>
                </div>
              </>
            ) : item.kind === "clean" ? (
              <>
                {item.remove.length > 0 && <Lines lines={item.remove} label="Was" kind="was" />}
                {item.insert.length > 0 && <Lines lines={item.insert} label="The Agent's" kind="theirs" />}
                <div class="baton-acts">
                  <button type="button" class="btn sm" aria-label={`Take, line ${item.at + 1}`} onClick={() => actOnReview(() => onTake(item))}>Take</button>
                  <button type="button" class="btn sm ghost" aria-label={`Drop, line ${item.at + 1}`} onClick={() => actOnReview(() => onDrop(item.id))}>Drop</button>
                </div>
              </>
            ) : (
              <>
                <Lines lines={item.mine} label="Yours" kind="mine" />
                <Lines lines={item.theirs} label="The Agent's" kind="theirs" />
                <div class="baton-acts">
                  <button type="button" class="btn sm" aria-label={`Keep mine, line ${item.at + 1}`} onClick={() => actOnReview(() => onDrop(item.id))}>Keep mine</button>
                  <button type="button" class="btn sm ghost" aria-label={`Use the Agent's, line ${item.at + 1}`} onClick={() => actOnReview(() => onUseTheirs(item))}>Use the Agent's</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      <div class="baton-acts">
        {clean > 1 && <button type="button" class="btn sm" onClick={() => actOnReview(onTakeAll)}>Take all {clean}</button>}
        {items.length > 1 && <button type="button" class="btn sm ghost" onClick={() => actOnReview(onDropAll)}>Drop all</button>}
        {canUndo && <button type="button" class="btn sm ghost" onClick={() => actOnReview(onUndo)}>Undo</button>}
        <span class="grow" />
        <button type="button" class="btn sm ghost" onClick={close}>Later</button>
      </div>
    </section>
  );
}
