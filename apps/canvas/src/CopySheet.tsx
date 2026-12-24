// Bring both up to date (Labs, `labsOutAndBack`; useCopies.tsx): what changed on the board and in its note or table since both were the same, line by
// line, and one button that brings the chosen ones over. Two sheets of paper stand behind the bar: the board with a few of its notes, and
// the note, or a small table; the bar says what pressing the button would do, and counts again with every tick.
//
// Everything that adds or changes words is ticked; what would take something away is not, and says what ticking it does. A line changed on
// both sides has to be chosen: until then it is left as it is on both. Nothing is written here: `bring` reads both sides again, and when
// they no longer say what this shows it answers with what they say now, which is shown in its place with a word about it.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Icon, Segmented } from "@mini/kit";
import { KIND_WORD, moreOutside, placeWords, rowSub, willDo, type KindWords } from "./copyWords";
import { changeSign, firstPicks, goesTo, wordParts, type Change, type InStep, type Picks } from "./inStep";
import "./copies.css";

/** What the sheet shows: both sides as they were read, and what is different between them. */
export interface SheetNow {
  step: InStep;
  /** The frame's name, or the board's, and the words on it in reading order. */
  name: string; words: readonly string[];
  /** The note's or the table's name and its first lines, or the first rows of its cells, headings first. */
  title: string; lines: readonly string[]; rows?: readonly (readonly string[])[];
}
export interface CopySheetProps {
  now: SheetNow;
  /** What people read about the other side. */
  kind: KindWords;
  /** About one frame; else the whole board. */
  frame: boolean;
  shared: boolean; readOnly: boolean;
  /** Null when it was done. */
  bring(shown: SheetNow, picks: Picks): Promise<{ now?: SheetNow; problem?: string } | null>;
  onClose(): void;
}

/** What someone who may only look at the board can still bring over. */
const mayGo = (c: Change, readOnly: boolean): boolean => !c.blocked && !(readOnly && c.to === "board");
const startPicks = (step: InStep, readOnly: boolean): Map<string, true | "board" | "other"> => new Map([...firstPicks(step)].filter(([id]) => { const c = step.changes.find((x) => x.id === id); return !!c && mayGo(c, readOnly); }));

/** A row's words: before and after, what went struck through and what came underlined, so the colour is not needed to tell them. */
function Words({ change: c, kind }: { change: Change; kind: KindWords }) {
  const sub = rowSub(c, kind), under = sub && <span class="copy-sub">{sub}</span>;
  if (c.what === "place") return <span class="copy-words"><span>{c.where}</span><span class="copy-was">{placeWords(c.before)}<span aria-hidden="true"> → </span><span class="sr-only"> to </span>{placeWords(c.after)}</span>{under}</span>;
  if (c.kind === "changed") {
    const parts = wordParts(c.before, c.after);
    return (
      <span class="copy-words">
        <span class="copy-was"><span class="sr-only">Before: </span>{parts.flatMap((p, i) => (p.is === "in" ? [] : [p.is === "out" ? <del key={i}>{p.text}</del> : p.text]))}</span>
        <span><span class="sr-only">After: </span>{parts.flatMap((p, i) => (p.is === "out" ? [] : [p.is === "in" ? <ins key={i}>{p.text}</ins> : p.text]))}</span>
        {under}
      </span>
    );
  }
  return <span class="copy-words"><span class={c.kind === "gone" ? "copy-was" : undefined}>{c.kind === "gone" ? c.before : c.after}</span>{under}</span>;
}

function ChangeRow({ change: c, kind, on, disabled, pick }: { change: Change; kind: KindWords; on: boolean; disabled: boolean; pick(on: boolean): void }) {
  return (
    <li class="copy-row">
      <Checkbox checked={on} disabled={disabled} onChange={pick} label={<span class="copy-line"><span class="copy-kind" data-kind={c.kind}>{KIND_WORD[c.kind]}</span><Words change={c} kind={kind} /></span>} />
    </li>
  );
}

function BothRow({ change: c, kind, chosen, readOnly, disabled, pick }: { change: Change; kind: KindWords; chosen: "board" | "other" | undefined; readOnly: boolean; disabled: boolean; pick(side: "board" | "other"): void }) {
  const words = c.what === "words", board = words ? c.before : placeWords(c.before), other = words ? c.after : placeWords(c.after);
  const items = [{ value: "board" as const, label: words ? "Board’s words" : "Board’s place" }, ...(readOnly ? [] : [{ value: "other" as const, label: `${kind.One}’s ${words ? "words" : "place"}` }])];
  return (
    <li class="copy-row copy-both">
      <span class="copy-kind" data-kind="both">{KIND_WORD.both}</span>
      {!words && <span>{c.where}</span>}
      <dl><dt>Board</dt><dd data-kept={chosen === "board" ? "" : undefined}>{board}</dd><dt>{kind.One}</dt><dd data-kept={chosen === "other" ? "" : undefined}>{other}</dd></dl>
      <div class="copy-choice" inert={disabled || undefined}>
        <Segmented kind="choice" label={`Which to keep: “${board}” on the board, or “${other}” in the ${kind.one}`} items={items} value={(chosen ?? "") as "board"} onChange={pick} />
        {!chosen && <span class="muted">Left as it is on both until you choose</span>}
      </div>
    </li>
  );
}

/** How many lines from a part that is not on the board are listed at once. */
const FAR_ROWS = 30;
const first = (words: string): string => words.split("\n", 1)[0] ?? "";
/** The two papers behind the bar: the board with its first few notes, the note with its first lines or the table with its first rows. Only a picture of what the rest says. */
function Papers({ now }: { now: SheetNow }) {
  return (
    <div class="copy-papers" aria-hidden="true">
      <div class="copy-paper copy-paper-board"><b>{now.name}</b><span class="copy-notes">{now.words.slice(0, 4).map((w, i) => <i key={i}>{first(w)}</i>)}</span></div>
      <div class="copy-paper copy-paper-other"><b>{now.title}</b>
        {now.rows ? <span class="copy-cells" style={{ gridTemplateColumns: `repeat(${Math.max(1, now.rows[0]?.length ?? 1)}, minmax(0, 1fr))` }}>{now.rows.flatMap((r, y) => r.map((c, x) => <i key={`${y}:${x}`} data-head={y ? undefined : ""}>{c}</i>))}</span>
          : now.lines.slice(0, 4).map((w, i) => <span key={i}>{first(w)}</span>)}
      </div>
    </div>
  );
}

export function CopySheet({ now: opened, kind, frame, shared, readOnly, bring, onClose }: CopySheetProps) {
  const [now, setNow] = useState(opened), [picks, setPicks] = useState(() => startPicks(opened.step, readOnly));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), working = useRef(false);
  const { changes } = now.step, side = (to: "board" | "other") => changes.filter((c) => c.to === to), both = changes.filter((c) => c.to === null);
  const going = changes.map((c) => goesTo(c, picks)), board = going.filter((g) => g === "board").length, other = going.filter((g) => g === "other").length, left = both.filter((c) => !picks.has(c.id)).length;
  const set = (id: string, value: true | "board" | "other" | undefined) => setPicks((was) => { const next = new Map(was); if (value === undefined) next.delete(id); else next.set(id, value); return next; });
  const go = async () => {
    if (working.current || !(board + other)) return;
    working.current = true;
    setBusy(true); setProblem(null);
    const answer = await bring(now, picks);
    working.current = false;
    setBusy(false);
    if (!answer) { onClose(); return; }
    setProblem(answer.problem ?? null);
    if (!answer.now) return;
    // What was chosen for a change that is still there stays chosen; what is new starts as it would in a sheet just opened.
    const seen = new Map(changes.map((c) => [changeSign(c), c.id])), start = startPicks(answer.now.step, readOnly);
    setPicks(new Map(answer.now.step.changes.flatMap((c) => { const old = seen.get(changeSign(c)), p = old === undefined ? start.get(c.id) : picks.get(old); return p === undefined ? [] : [[c.id, p] as const]; })));
    setNow(answer.now);
  };
  const what = frame ? "frame" : "board", tell = shared && board > 0 ? "Everyone on this board will see them." : left ? `${left === 1 ? "1 line is" : `${left} lines are`} waiting for your choice.` : "";
  const group = (title: string, list: readonly Change[], none?: string) => {
    // What was left out when only a part was laid out can be a thousand rows of a table: a few are enough to choose from, the next follow later.
    const far = new Set(list.filter((c) => c.outside && !picks.has(c.id)).slice(FAR_ROWS));
    return (list.length > 0 || none) && (
      <section class="copy-group"><h3>{title}</h3>{none && <p class="muted">{none}</p>}
        <ul>{list.filter((c) => !far.has(c)).map((c) => <ChangeRow key={c.id} change={c} kind={kind} on={picks.has(c.id)} disabled={busy || !mayGo(c, readOnly)} pick={(on) => set(c.id, on ? true : undefined)} />)}</ul>
        {far.size > 0 && <p class="muted">{moreOutside(far.size, kind)}</p>}
      </section>
    );
  };
  return (
    <Dialog class="copy-sheet" title="Bring both up to date" sub={`What changed on the ${what} and in its ${kind.one} since both were the same.`} width={600} onClose={onClose} first=".copy-bar .btn.primary:not(:disabled)">
      <Papers now={now} />
      <div class="copy-bar">
        <span class="copy-bar-words"><strong>{now.name}</strong><span role="status">{willDo(board, other, kind)}{tell && <span class="copy-bar-tell">{tell}</span>}</span></span>
        <Button kind="primary" busy={busy} disabled={busy || !(board + other)} onClick={() => void go()}>{busy ? "Bringing up to date…" : "Bring up to date"}</Button>
      </div>
      <ErrorNote error={problem} />
      {!changes.length && <p class="copy-none"><Icon name="check" size={14} /> Both are the same now.</p>}
      {both.length > 0 && <section class="copy-group"><h3>Changed in both</h3><ul>{both.map((c) => <BothRow key={c.id} change={c} kind={kind} chosen={picks.get(c.id) as "board" | "other" | undefined} readOnly={readOnly} disabled={busy} pick={(v) => set(c.id, v)} />)}</ul></section>}
      {group(`Coming to the ${frame ? "frame" : "board"}`, side("board"), readOnly && side("board").length ? `You can look at this board and not change it, so only the ${kind.one} can be brought up to date.` : undefined)}
      {group(`Going to the ${kind.one}`, side("other"))}
    </Dialog>
  );
}
