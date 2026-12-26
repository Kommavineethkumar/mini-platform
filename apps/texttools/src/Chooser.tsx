// Going through the changes one by one: the words before and after as two cards, and the text that comes out of the choices.
import { Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { blankName, type Change, changeName, type Choices, chosenCount, type Piece, type Side } from "./choose";
import { num } from "./count";

const SIDES: { side: Side; title: string }[] = [{ side: "before", title: "Before" }, { side: "after", title: "After" }];

export function ChooseBar({ changes, choices, at, onAt, onChoose, onAll, onDone }: {
  changes: readonly Change[]; choices: Choices; at: number; onAt: (n: number) => void; onChoose: (c: Change, s: Side) => void; onAll: (s: Side) => void; onDone: () => void;
}) {
  const c = changes[at], done = chosenCount(changes, choices), all = done === changes.length;
  if (!c) return null;
  return (
    <section class="choose" aria-label="Choose what to keep">
      <div class="choose-head">
        <div class="walk">
          <IconButton icon="left" label="Change before this" disabled={changes.length < 2} onClick={() => onAt((at + changes.length - 1) % changes.length)} />
          <h3 aria-live="polite"><span class="num">Change {num(at + 1)} of {num(changes.length)}</span><span class="sr-only">: {changeName(c)}</span></h3>
          <IconButton icon="right" label="Next change" disabled={changes.length < 2} onClick={() => onAt((at + 1) % changes.length)} />
        </div>
        <p class="muted num" role="status">{all ? "All chosen" : done ? `${num(done)} chosen, ${num(changes.length - done)} to go` : "Press the words you want to keep"}</p>
        <Button size="sm" onClick={onDone}>Done</Button>
      </div>
      <div class="bar" aria-hidden="true"><span style={{ transform: `scaleX(${done / changes.length})` }} /></div>
      {/* Buttons and not a radio group: a press also goes on to the next change, which an arrow key must not do. */}
      <div class="sides" role="group" aria-label="Which words to keep">
        {SIDES.map(({ side, title }) => {
          const words = side === "before" ? c.was : c.now, on = choices.get(c.key) === side;
          return (
            <button key={side} type="button" aria-pressed={on} class={`side ${side}`} onClick={() => onChoose(c, side)}>
              <span class="side-title">{title}{on && <Icon name="check" size={14} />}</span>
              <span class="side-words" dir="auto">{!words ? <span class="muted">Without these words</span> : blankName(words) ? <span class="muted">{blankName(words)}</span> : words.trim()}</span>
            </button>
          );
        })}
      </div>
      {changes.length > 1 && (
        <div class="choose-all">
          <Button size="sm" kind="ghost" onClick={() => onAll("before")}>Keep all from Before</Button>
          <Button size="sm" kind="ghost" onClick={() => onAll("after")}>Keep all from After</Button>
        </div>
      )}
    </section>
  );
}

/** The text with a numbered button at each change, which leads the bar above to it. What was not kept stays in sight, struck out. */
export function ChooseText({ pieces, choices, at, onAt, shown }: { pieces: readonly Piece[]; choices: Choices; at: number; onAt: (n: number) => void; shown: number }) {
  const here = useRef<HTMLButtonElement>(null), first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } here.current?.scrollIntoView?.({ block: "nearest" }); }, [at]);
  let n = -1;
  return (
    <div class="marked choosing" dir="auto">
      {pieces.slice(0, shown).map((p, i) => {
        if (typeof p === "string") return <span key={i}>{p}</span>;
        const nth = ++n, side = choices.get(p.key), mine = (s: Side) => (side ? (side === s ? " kept" : " left") : "");
        return (
          <span key={i} class={`change${nth === at ? " here" : ""}${side ? " chosen" : ""}`}>
            <button ref={nth === at ? here : undefined} type="button" class="nth num" tabIndex={nth === at ? 0 : -1} aria-current={nth === at || undefined} aria-label={`Change ${nth + 1}: ${changeName(p)}${side ? `. The words ${side} are kept` : ""}`} onClick={() => onAt(nth)}>{side ? <Icon name="check" size={10} /> : nth + 1}</button>
            {p.was && <del class={mine("before")}>{p.was}</del>}
            {p.now && <ins class={mine("after")}>{p.now}</ins>}
          </span>
        );
      })}
    </div>
  );
}
