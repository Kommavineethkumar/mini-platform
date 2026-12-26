// One title: where the person is with it, the next step, how it was, and what is written down about it. Beside the list where there is
// room (App.tsx), else in a sheet over it. A number and a note are kept as they are typed.
import { Button, Chip, ChipGroup, Icon, IconButton, MenuItem, MenuSep, NumberField, Popover, RollingFigures, Segmented, TextArea, useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { HowFar } from "./Continue";
import { dateText, fullDate, lastText, untilText } from "./days";
import { stepWord } from "./glances";
import { KIND_WORD, LENGTH_WORD, linksIn, type Row, STATE_WORD, VERDICT_WORD } from "./rows";
import { ListChips } from "./OwnLists";
import type { OwnList } from "./rows";
import { ThoughtsPart } from "./ThoughtsPart";
import { goesBack, type State, VERDICTS } from "./title";
import { Tile } from "./Tile";
import type { Dates, Details, Undo } from "./worker";

const MENU = 250;
/** Long enough to go on typing, short enough that a closed window loses nothing. */
const SAVE_MS = 600;

export interface TitlePageProps {
  row: Row; today: string; /** The person's own lists, all of them. */ lists: readonly OwnList[];
  onMove: (row: Row, to: State, stopped?: boolean) => void; onNext: (row: Row, season?: boolean) => void; onEdit: (row: Row) => void; onDelete: (row: Row) => void; onCopy: (row: Row) => void; onSchedule: (row: Row) => void; /** "Remind me": one reminder of Mini's own that opens this title again. */ onRemind: (row: Row) => void; /** "Up next": put first or last there, or taken out. */ onUpNext: (row: Row, to: "first" | "last" | "off") => void; /** It was given back. */ onBack: (row: Row) => void;
  /** "Linked items": what belongs with it in other apps, in Mini's own list. */
  onLinked: () => void;
  /** Kept without a word: what was typed is its own sign. */
  onKeep: (row: Row, fields: Details & Dates) => Promise<void>;
  say: (text: string, undo?: Undo | null) => void;
}

/** Holds what is typed until it is kept: a moment after the last key, when the field is left, or when the page closes. */
function useTyped<T>(saved: T, keep: (v: T) => Promise<void>): [T, (v: T) => void, () => Promise<void>] {
  const [typed, setTyped] = useState<{ v: T } | null>(null), latest = useRef<{ v: T } | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(), keeping = useRef(keep);
  keeping.current = keep;
  const flush = async () => {
    clearTimeout(timer.current);
    const now = latest.current;
    if (!now) return;
    latest.current = null;
    await keeping.current(now.v);
    // Typed on meanwhile: the newer words stay.
    if (!latest.current) setTyped(null);
  };
  const type = (v: T) => { latest.current = { v }; setTyped({ v }); clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), SAVE_MS); };
  useEffect(() => () => { void flush(); }, []);
  return [typed ? typed.v : saved, type, flush];
}

type Place = Pick<Row, "season" | "episode" | "episodes" | "chapter" | "chapters" | "page" | "pages">;

/** Season and episode, or chapter or page. Films and games have no such place. */
function PlaceBox({ row, onKeep }: { row: Row; onKeep: (fields: Details) => Promise<void> }) {
  const { season, episode, episodes, chapter, chapters, page, pages } = row, byPage = !!page;
  const [at, type, flush] = useTyped<Place>({ season, episode, episodes, chapter, chapters, page, pages }, (p) => onKeep({
    ...(row.kind === "series" ? { season: p.season ?? 0 } : {}), ...(row.kind === "book" ? (paged ? { page: p.page ?? 0, pages: p.pages ?? 0 } : { chapter: p.chapter ?? 0, chapters: p.chapters ?? 0 }) : { episode: p.episode ?? 0, episodes: p.episodes ?? 0 }),
  }));
  const [paged, setPaged] = useState(byPage);
  useEffect(() => setPaged(byPage), [byPage]);
  // The end is typed once, so it has no buttons to count with; another season has an end of its own.
  const number = (label: string, k: keyof Place, max?: number) => <NumberField label={label} value={at[k] ?? null} min={1} max={max} steppers={!/s$/.test(k)} placeholder={/s$/.test(k) ? "Not known" : undefined} onInput={(n) => type({ ...at, ...(k === "season" ? { episodes: undefined } : {}), [k]: n ?? undefined })} />;
  if (row.kind === "film" || row.kind === "game") return null;
  return (
    <fieldset class="wr-place" onFocusOut={() => void flush()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); void flush(); } }}>
      <legend class="sr-only">Where you are</legend>
      {row.kind === "book" && <Segmented kind="choice" label="Count by" value={paged ? "page" : "chapter"} onChange={(v) => setPaged(v === "page")} items={[{ value: "chapter", label: "Chapter" }, { value: "page", label: "Page" }]} />}
      <div class="wr-pair">
        {row.kind === "series" && number("Season", "season")}
        {row.kind !== "book" && <>{number("Episode", "episode", at.episodes)}{number("Last episode", "episodes")}</>}
        {row.kind === "book" && (paged ? <>{number("Page", "page", at.pages)}{number("Last page", "pages")}</> : <>{number("Chapter", "chapter", at.chapters)}{number("Last chapter", "chapters")}</>)}
      </div>
    </fieldset>
  );
}

function NotesBox({ notes, onKeep }: { notes: string; onKeep: (notes: string) => Promise<void> }) {
  const [text, type, flush] = useTyped(notes, onKeep);
  return <div onFocusOut={() => void flush()}><TextArea label="Notes" value={text} onInput={type} rows={3} placeholder="A line to remember it by" /></div>;
}

const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
/** Where it stands, in one sentence. */
function stateText(r: Row, today: string): string {
  if (r.soon && r.out) return `Comes out ${untilText(r.out, today)}`;
  if (r.state === "waiting") return `Added ${dateText(r.added, today)}`;
  if (r.state === "underway") return r.at ?? (r.began ? `Started ${dateText(r.began, today)}` : STATE_WORD.underway);
  return `${r.stopped ? "Stopped halfway" : STATE_WORD.finished}${r.ended ? ` ${r.ended === today ? "today" : fullDate(r.ended)}` : ""}${r.stopped && r.at ? `, at ${r.at.toLowerCase()}` : ""}`;
}

export function TitlePage({ row, today, lists, onMove, onNext, onEdit, onDelete, onCopy, onSchedule, onRemind, onUpNext, onBack, onLinked, onKeep, say }: TitlePageProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), page = useRef<HTMLDivElement>(null), acts = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  const step = row.state === "underway" ? stepWord(row) : undefined, pick = (what: () => void) => () => { setMenu(null); what(); };
  // Started, finished or put back: what is asked then drops in, what stands under it makes room, and the buttons trade places.
  useMakesRoom(page, row.state === "finished" ? "verdict" : row.state === "underway" && row.kind !== "film" && row.kind !== "game" ? "place" : "", ":scope > :is(.wr-place, section)");
  useListMotion(acts, [...(step ? ["step"] : []), ...(row.soon ? ["schedule"] : []), ...(row.back ? ["back"] : []), ...(row.state === "waiting" ? ["start"] : []), ...(row.soon ? [] : [row.state === "finished" ? "again" : "finished"]), "more"], { selector: ":scope > *" });
  const links = linksIn(row.notes);
  const facts = [
    ["Told by", row.from], ["Where", row.where], ["By", row.by], ["Length", row.length && LENGTH_WORD[row.length]],
    ["Comes out", row.soon && row.out && fullDate(row.out)], ["Came out", !row.soon && row.out && fullDate(row.out)], [goesBack(row) ? "Give back by" : "There until", (row.state !== "finished" || row.back) && row.until && fullDate(row.until)], ["Added", (row.state !== "waiting" || row.soon) && dateText(row.added, today)], ["Started", row.state !== "waiting" && row.began && (row.at || row.state === "finished") && dateText(row.began, today)],
    ["Finished before", row.before?.map((d) => dateText(d, today)).join(", ")],
  ].filter((f): f is [string, string] => !!f[1]);
  return (
    <div ref={page} class="wr-page">
      <div class="wr-top"><Tile row={row} large /><div><p class="wr-state"><RollingFigures text={stateText(row, today)} /></p><p class="muted">{[KIND_WORD[row.kind].one, row.year].filter(Boolean).join(", ")}</p>{row.until && (row.hurry || row.back) && <p class="wr-last">{sentence(lastText(row.until, today, goesBack(row)))}</p>}<HowFar row={row} today={today} /></div></div>
      <div ref={acts} class="wr-acts">
        {step && <Button kind="primary" onClick={() => onNext(row)}>{step}</Button>}
        {row.soon && <Button kind="primary" icon="cal" onClick={() => onSchedule(row)}>Add to Schedule</Button>}
        {row.state === "waiting" && <Button kind={row.soon ? "" : "primary"} onClick={() => onMove(row, "underway")}>Start</Button>}
        {row.back && <Button kind="primary" icon="check" onClick={() => onBack(row)}>Given back</Button>}
        {row.soon ? null : row.state !== "finished" ? <Button kind={row.state === "underway" && !step ? "primary" : ""} icon="check" onClick={() => onMove(row, "finished")}>Finished</Button>
          : <Button onClick={() => onMove(row, "underway")}>{row.stopped ? "Go on with it" : row.kind === "series" && row.season ? "Next season" : "Start again"}</Button>}
        <IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 }); }} />
      </div>
      {row.state === "underway" && <PlaceBox key={row.id} row={row} onKeep={(fields) => onKeep(row, fields)} />}
      {row.state === "finished" && (
        <section><h3 class="lbl" id="wr-was">How was it?</h3>
          <ChipGroup labelledBy="wr-was">{VERDICTS.map((v) => <Chip key={v} pressed={row.verdict === v} onClick={() => void onKeep(row, { verdict: row.verdict === v ? "" : v })}>{VERDICT_WORD[v]}</Chip>)}</ChipGroup>
        </section>
      )}
      <NotesBox key={`notes ${row.id}`} notes={row.notes ?? ""} onKeep={(notes) => onKeep(row, { notes })} />
      <ThoughtsPart key={`thoughts ${row.id}`} row={row} today={today} say={say} />
      <ListChips key={`lists ${row.id}`} row={row} all={lists} onChange={(names) => onKeep(row, { lists: names })} />
      {links.length > 0 && <ul class="wr-links">{links.map((l, i) => <li key={l.url}><a class="btn sm" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}><Icon name="popout" size={14} />{`Open ${l.site}${links.findIndex((x) => x.site === l.site) === i ? "" : ` (${i + 1})`}`}</a></li>)}</ul>}
      {facts.length > 0 && <dl class="wr-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${row.name}`} onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={pick(() => onEdit(row))}>Edit</MenuItem>
        {row.state === "waiting" && !row.soon && (row.next ? <><MenuItem icon="up" onClick={pick(() => onUpNext(row, "first"))}>Put first in “Up next”</MenuItem><MenuItem icon="x" onClick={pick(() => onUpNext(row, "off"))}>Take out of “Up next”</MenuItem></> : <MenuItem icon="up" onClick={pick(() => onUpNext(row, "last"))}>Put up next</MenuItem>)}
        <MenuItem icon="copy" onClick={pick(() => onCopy(row))}>Copy to send to someone</MenuItem>
        <MenuItem icon="bell" onClick={pick(() => onRemind(row))}>Remind me about it…</MenuItem>
        <MenuItem icon="link" onClick={pick(onLinked)}>Linked items…</MenuItem>
        {row.state === "underway" && row.kind === "series" && <MenuItem icon="right" onClick={pick(() => onNext(row, true))}>Next season</MenuItem>}
        {row.state === "underway" && <MenuItem icon="stop" onClick={pick(() => onMove(row, "finished", true))}>Stop halfway</MenuItem>}
        {row.state !== "waiting" && <><MenuItem icon="undo" onClick={pick(() => onMove(row, "waiting"))}>{`Back to “${STATE_WORD.waiting}”`}</MenuItem><MenuSep /></>}
        <MenuItem icon="trash" danger onClick={pick(() => onDelete(row))}>Delete</MenuItem>
      </Popover>}
    </div>
  );
}
