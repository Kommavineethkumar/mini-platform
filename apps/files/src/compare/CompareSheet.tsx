// Compare two files (Labs): which is newer, the answer in one line, then what differs. Two columns when the sheet is wide, one
// above the other when it is narrow. It only reads.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, IconButton, Segmented, Sheet, Spinner, Waiting } from "@mini/kit";
import { explain } from "../api";
import { formatBytes } from "../core";
import { useSwapped } from "../motion";
import { parentPath } from "../policy";
import { pictureLine } from "../previews/pictures";
import { usePicture } from "../previews/usePicture";
import { ageWords, plural, stretches, type Side, type TableDiff, type TableRow } from "./compare";
import { compareFiles, readSide, type Compared } from "./read";
import { cut, TextDiff, usePlaces, type Views } from "./TextDiff";
import "./compare.css";

const when = (at: number) => at ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
/** What to call each side where there is no room for its name. */
type Call = { left: string; right: string };
const callOf = ([a, b]: readonly [Side, Side]): Call => {
  const age = ageWords(a.mtime, b.mtime);
  return age === "Older" ? { left: "older", right: "newer" } : age.startsWith("Newer") ? { left: "newer", right: "older" } : { left: "first", right: "second" };
};

/** Dates, numbers and codes stay on one line. */
const brief = (...cells: string[]) => cells.every((cell) => cell.length <= 12) ? "brief" : undefined;

function TableRows({ row, call }: { row: TableRow; call: Call }) {
  if (row.kind === "changed") return <tr class="changed"><th scope="row">Changed</th>{row.right.map((cell, i) => {
    const was = row.left[i] ?? "";
    return <td key={i} class={brief(was, cell)}>{was === cell ? cell : <span class="cmp-cell">{was ? <del>{was}</del> : <span class="cmp-empty">empty</span>}<span class="sr-only"> became </span>{cell ? <ins>{cell}</ins> : <span class="cmp-empty">empty</span>}</span>}</td>;
  })}</tr>;
  return <tr class={row.kind}><th scope="row">{row.kind === "same" ? <span class="sr-only">Equal</span> : `Only in ${call[row.kind]}`}</th>{row.cells.map((cell, i) => <td key={i} class={brief(cell)}>{cell}</td>)}</tr>;
}

function TableDiffView({ diff, call, at, open, onOpen, limit, onMore }: { diff: TableDiff; call: Call } & Views) {
  const all = useMemo(() => stretches(diff.rows, (row) => row.kind === "same", 1, 2), [diff]);
  const { parts, more } = cut(all, open, limit);
  const wide = diff.head.length + 1;
  const foldRow = (key: string, words: string, press: () => void) => <tbody key={key}><tr><td class="cmp-foldcell" colSpan={wide}><button type="button" class="cmp-fold" onClick={press}><Icon name="down" size={12} />{words}</button></td></tr></tbody>;
  return <table class="cmp-table">
    <thead><tr><th scope="col"><span class="sr-only">What differs</span></th>{diff.head.map((name, i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
    {parts.map((part) => part.kind === "fold" && !open.has(part.from) ? foldRow(String(part.from), `Show ${plural(part.rows.length, "equal row")}`, () => onOpen(part.from))
      : <tbody key={part.from} data-from={part.from} tabIndex={-1} class={part.kind === "place" ? `place${part.place === at ? " at" : ""}` : undefined} data-place={part.kind === "place" ? part.place : undefined}>{part.rows.map((row, i) => <TableRows key={i} row={row} call={call} />)}</tbody>)}
    {more > 0 && foldRow("more", `Show more, ${plural(more, "row")} left`, onMore)}
  </table>;
}

export function Picture({ side }: { side: Side }) {
  const [state, undrawable] = usePicture(side.path, side.size);
  const [dims, setDims] = useState<{ w: number; h: number }>();
  return <figure class="cmp-pic">
    <div>{state.kind === "ready" ? <img src={state.url} alt={side.name} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={undrawable} />
      : <p class="muted">{state.kind === "waiting" ? "Reading picture…" : state.message}</p>}</div>
    <figcaption>{pictureLine(side.path, formatBytes(side.size), state.kind === "ready" && state.measured ? dims : undefined)}</figcaption>
  </figure>;
}

function Card({ side, other, sign, signed }: { side: Side; other: Side; sign: string; signed: boolean }) {
  const age = ageWords(side.mtime, other.mtime);
  return <div class="cmp-card">
    <p class="cmp-name">{signed && <span class={`cmp-key ${sign === "+" ? "right" : "left"}`} aria-hidden="true">{sign}</span>}<strong title={side.path}>{side.name}</strong>{age && age !== "Changed at the same time" && <span class={`cmp-age${age === "Older" ? "" : " new"}`}>{age}</span>}</p>
    <p class="cmp-facts" title={side.path}>{[parentPath(side.path) || "Workspace", formatBytes(side.size), side.mtime ? `changed ${when(side.mtime)}` : "", age === "Changed at the same time" ? "same time" : ""].filter(Boolean).join(" · ")}</p>
  </div>;
}

export function CompareSheet({ paths, drafts, onClose }: { paths: readonly [string, string]; /** Of the two, those with edits that are not saved. */ drafts: readonly string[]; onClose: () => void }) {
  const [swapped, setSwapped] = useState(false);
  const [turn, setTurn] = useState(0);
  const [shown, setShown] = useState<{ sides: [Side, Side]; result: Compared; swapped: boolean }>();
  const [failed, setFailed] = useState("");
  const [view, setView] = useState<"table" | "text">("table");
  const body = useRef<HTMLElement>(null);
  const [first, second] = paths;
  useSwapped(body, `${view} ${shown?.swapped ?? swapped}`);

  useEffect(() => {
    let live = true;
    setFailed("");
    (async () => {
      const [one, two] = await Promise.all([readSide(first), readSide(second)]);
      // The older one stands first, so what the newer one adds reads from left to right. Swap turns that round.
      const [a, b] = (one.mtime && two.mtime && one.mtime - two.mtime >= 3000) !== swapped ? [two, one] : [one, two];
      const result = await compareFiles(a, b, () => live);
      if (!live) return;
      reset();
      setShown({ sides: [a, b], result, swapped });
      if (body.current) body.current.scrollTop = 0;
    })().catch((e) => { if (live) { setShown(undefined); setFailed(explain(e)); } });
    return () => { live = false; };
  }, [first, second, swapped, turn]);

  const result = shown?.result;
  const asTable = result?.kind === "table" && view === "table";
  const current = result?.kind === "table" && !asTable ? result.text : result;
  const places = result?.kind === "text" || result?.kind === "table" ? current?.answer.places ?? 0 : 0;
  const answer = current?.answer;

  const rows: readonly { kind: string }[] = result?.kind === "table" ? asTable ? result.table.rows : result.text.rows : result?.kind === "text" ? result.rows : [];
  const { at, go, reset, views } = usePlaces(body, rows, places);
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const step = event.key === "F7" ? event.shiftKey ? -1 : 1 : event.shiftKey ? 0 : event.key.toLowerCase() === "n" ? 1 : event.key.toLowerCase() === "p" ? -1 : 0;
      if (!step || (event.target instanceof Element && event.target.closest("input, textarea, select"))) return;
      event.preventDefault();
      latest.current(step);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const sides = shown?.sides;
  const call = sides ? callOf(sides) : { left: "first", right: "second" };
  const names = { left: `the ${call.left} file`, right: `the ${call.right} file` };
  const lined = result?.kind === "text" || (result?.kind === "table" && !asTable);
  // Swapped, the rows are other rows: none of them is followed.
  const sidesOf = String(shown?.swapped);
  let content: ComponentChildren = null;
  if (result?.kind === "table" && asTable) content = <TableDiffView diff={result.table} call={call} {...views} />;
  else if (result?.kind === "table") content = <TextDiff key={sidesOf} rows={result.text.rows} names={names} {...views} />;
  else if (result?.kind === "text") content = result.rows.length > 0 && <TextDiff key={sidesOf} rows={result.rows} names={names} {...views} />;
  else if (result?.kind === "pictures" && sides) content = <div class="cmp-pics">{sides.map((side) => <Picture key={side.path} side={side} />)}</div>;

  return <Sheet title="Compare two files" width={1040} onClose={onClose} scrim>
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setTurn((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {!shown && !failed && <Waiting class="cmp-wait" role="status"><Spinner /><p>Comparing…</p></Waiting>}
    {sides && answer && <div class="cmp">
      <div class="cmp-head">
        <div class="cmp-cards"><Card side={sides[0]} other={sides[1]} sign="−" signed={lined && places > 0} /><Card side={sides[1]} other={sides[0]} sign="+" signed={lined && places > 0} /></div>
        {drafts.length > 0 && <p class="cmp-note"><Icon name="info" size={13} />Your unsaved edits to {drafts.map((p) => p.slice(p.lastIndexOf("/") + 1)).join(" and ")} are not in this comparison.</p>}
        <div class="cmp-bar">
          <div class="cmp-answer" role="status"><h3>{answer.line}</h3>{answer.more && <p>{answer.more}</p>}</div>
          <div class="cmp-tools">
            {result?.kind === "table" && result.text.answer.places > 0 && <Segmented label="How to compare" value={view} onChange={(next) => { setView(next); reset(); }} items={[{ value: "table", label: "Rows" }, { value: "text", label: "Text" }]} />}
            {places > 0 && <div class="cmp-steps"><span class="cmp-count" aria-live="polite">{at ? `${at} of ${places.toLocaleString("en-US")}` : ""}</span>
              <IconButton icon="up" label="Previous difference" title="Previous difference (P)" disabled={at <= 1} onClick={() => go(-1)} /><IconButton icon="down" label="Next difference" title="Next difference (N)" disabled={at >= places} onClick={() => go(1)} /></div>}
            {(places > 0 || result?.kind === "pictures") && <Button size="sm" onClick={() => setSwapped((v) => !v)}>Swap sides</Button>}
          </div>
        </div>
      </div>
      {content && <section ref={body} class={`cmp-body${asTable ? " table" : ""}`} aria-label="Differences" /* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled region has to be reachable with the keyboard */ tabIndex={0}>{content}</section>}
    </div>}
  </Sheet>;
}
