// A change in place, word by word: what goes is struck through, what comes is underlined, so it can be told without colours and
// heard by a screen reader. Corrections are buttons, each kept or left out by itself. The text is drawn as the note's own box
// draws it, so its lines stay where they were.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import type { Change } from "../format/lines";

export function BeforeAfter({ text, from, to, row, end, changes, left, onTurn, doubts }: {
  text: string;
  /** The words that were chosen, in the lines `row`..`end` they stand in. */
  from: number; to: number; row: number; end: number;
  changes: readonly Change[];
  /** The corrections left out, by their place among the changes. */
  left: ReadonlySet<number>;
  /** Keep a correction, or leave it out. Absent: the changes go together. */
  onTurn?: (i: number) => void;
  /** Changes with something in them to look at. */
  doubts: ReadonlySet<number>;
}) {
  const root = useRef<HTMLDivElement>(null), here = useRef(0);
  const step = (e: KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? changes.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    root.current?.querySelector<HTMLElement>(`[data-change="${(next + changes.length) % changes.length}"]`)?.focus();
  };
  const was = (c: Change) => text.slice(c.from, c.to);
  // A space or a line break that goes has nothing to strike: it is shown by its sign.
  const shown = (s: string): ComponentChildren => (s.trim() ? s : s.replace(/\n/g, "↵").replace(/[^\S\n]/g, "␣"));
  const out: ComponentChildren[] = [];
  let at = from;
  changes.forEach((c, i) => {
    const old = was(c), doubt = doubts.has(i) ? " doubt" : "", off = left.has(i);
    out.push(text.slice(at, c.from));
    at = c.to;
    if (onTurn) {
      const gone = old.trim() || (old && "a space"), come = c.insert.trim() || (c.insert && "a space");
      out.push(
        <button key={i} type="button" class={`reword-fix${off ? " off" : ""}${doubt}`} data-change={i} aria-pressed={!off} tabIndex={i === Math.min(here.current, changes.length - 1) ? 0 : -1}
          aria-label={!old ? `Add ${come}` : !c.insert ? `Take out ${gone}` : `${gone}, corrected to ${come}`} title={off ? "Left as it was. Press to correct it" : "Press to leave this one out"}
          onFocus={() => { here.current = i; }} onKeyDown={(e) => step(e, i)} onClick={() => onTurn(i)}>
          {old && <del>{shown(old)}</del>}{c.insert && !(off && old) && <ins>{c.insert.trim() ? c.insert : shown(c.insert)}</ins>}
        </button>,
      );
      return;
    }
    // The space around words is not underlined or struck: it would look like words.
    const [, lead = "", words = "", trail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(old) ?? [], [, before = "", come = "", behind = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(c.insert) ?? [];
    out.push(
      <span key={i} class={`reword-change${doubt}`} data-change={i}>
        {words && <>{lead}<del><span class="sr-only">Taken out: </span>{words}<span class="sr-only">. </span></del>{come ? "" : trail}</>}
        {words && come && !before ? " " : before}{come && <ins><span class="sr-only">Put in: </span>{come}<span class="sr-only">. </span></ins>}{behind}
      </span>,
    );
  });
  out.push(text.slice(at, to));
  return (
    <div ref={root} class="reword-text" dir="auto">
      {row < from && <span class={/[\p{L}\p{N}]/u.test(text.slice(row, from).replace(/\[x\]|\d+[.)]/gi, "")) ? "reword-around" : undefined}>{text.slice(row, from)}</span>}
      {out}
      {end > to && <span class="reword-around">{text.slice(to, end)}</span>}
    </div>
  );
}
