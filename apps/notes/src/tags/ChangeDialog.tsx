// One change to a tag, before it is made: the new name or the tag to join, and every note it touches with the line as it is and as
// it will be. A note can be left out. Nothing is written until the button that says what it does is pressed.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Dialog, Field, ProgressLine, Radio, Skeleton } from "@mini/kit";
import { MAX_TEXT, type Note } from "../core";
import { explain } from "../api";
import { walkRows } from "../shelf/ShelfRail";
import type { Write } from "./job";
import { filterTags, linksTo, many, notesWith, pieces, readName, reviewOf, sortTags, tagsUnder, type Change, type Item, type Library, type LineChange, type TagRow } from "./model";
import type { Outcome, Running } from "./useTags";

export type Ask =
  | { kind: "rename"; tag: TagRow }
  /** `pair`: from "Nearly the same", where either name may be the one that stays. */
  | { kind: "join"; tag: TagRow; to?: TagRow; pair?: boolean }
  | { kind: "remove"; tag: TagRow }
  /** One tag with several spellings: write them all as the one used most. */
  | { kind: "same"; tag: TagRow };

const PAGE = 40;
const LINES = 3;
const PICK = 60;

export function ChangeDialog({ ask, rows, library, read, running, stop, run, onClose, onDone }: {
  ask: Ask; rows: readonly TagRow[]; library: Library; read: (ids: readonly string[]) => Promise<Note[]>;
  running: Running | null; stop: () => void; run: (writes: readonly Write[], words: string, change: Change) => Promise<Outcome | null>;
  onClose: () => void;
  /** It was written: the tag that is there now (null when it came off), and the one that was changed. */
  onDone: (to: string | null, from: string) => void;
}) {
  const [typed, setTyped] = useState(ask.tag.name);
  const [composing, setComposing] = useState(false);
  const [target, setTarget] = useState<TagRow | null>(ask.kind === "join" ? ask.to ?? null : null);
  const [swapped, setSwapped] = useState(false);
  const [under, setUnder] = useState(true);
  const [keepWords, setKeepWords] = useState(true);
  /** Notes the person put in or left out by hand; the others go by whether something speaks against them. */
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [limit, setLimit] = useState(PAGE);
  const [texts, setTexts] = useState<{ of: string; notes: Note[] } | { of: string; error: string } | null>(null);
  const [again, setAgain] = useState(0);
  const busy = useRef(false);
  /** Enter in the name goes on to the button that makes the change, once the review is there: that button is pressed on its own. */
  const [entered, setEntered] = useState(false);

  const tag = ask.kind === "join" && swapped && target ? target : ask.tag;
  const other = ask.kind === "join" && swapped ? ask.tag : target;
  const children = useMemo(() => (ask.kind === "rename" ? tagsUnder(rows, tag.tag) : []), [ask, rows, tag]);
  const name = readName(typed);
  const existing = ask.kind === "rename" && "name" in name && name.name.toLowerCase() !== tag.tag ? rows.find((r) => r.tag === name.name.toLowerCase()) : undefined;
  const change = useMemo<Change | null>(() => {
    if (ask.kind === "remove") return { kind: "remove", from: tag.tag };
    if (ask.kind === "same") return { kind: "rename", from: tag.tag, to: tag.name };
    if (ask.kind === "join") return other ? { kind: "rename", from: tag.tag, to: other.name } : null;
    if (!("name" in name) || name.name === tag.name || composing) return null;
    return { kind: "rename", from: tag.tag, to: existing?.name ?? name.name, under: under && children.length > 0 };
  }, [ask.kind, tag, other, "name" in name ? name.name : "", existing?.name, under, children.length, composing]);

  // The notes are read as they are now, once for each set of tags: typing a name reads nothing again.
  const with_ = change?.kind === "rename" && change.under ? [tag.tag, ...children.map((r) => r.tag)] : [tag.tag];
  const of = with_.join(" ");
  const wanted = ask.kind !== "join" || other !== null;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const ids = [...new Set(with_.flatMap((t) => notesWith(library, t).map((e) => e.id)))];
    read(ids).then((notes) => { if (live) setTexts({ of, notes }); }, (e) => { if (live) setTexts({ of, error: explain(e) }); });
    return () => { live = false; };
  }, [of, wanted, again]);
  const linked = useMemo(() => linksTo(library), [library]);
  const items = useMemo(() => (change && texts?.of === of && "notes" in texts ? reviewOf(texts.notes, change, { keepWords, linked, most: MAX_TEXT }) : null), [change, texts, of, keepWords, linked]);
  const sentences = useMemo(() => (!keepWords || !!items?.some((i) => i.kept > 0)), [items, keepWords]);
  const isIn = (i: Item) => !i.stuck && (picked.get(i.id) ?? !i.caution);
  const chosen = items?.filter(isIn) ?? [];
  const free = items?.filter((i) => !i.stuck) ?? [];

  useEffect(() => {
    if (!entered || !chosen.length) return;
    setEntered(false);
    document.querySelector<HTMLElement>(".tags-dialog .df .btn:last-child")?.focus();
  }, [entered, chosen.length > 0]);

  const to = change?.kind === "rename" ? change.to : null;
  const joins = ask.kind === "join" || !!existing;
  const failed = texts?.of === of && "error" in texts ? texts.error : null;
  const verb = `${ask.kind === "remove" ? "Take the tag off" : joins ? "Join" : ask.kind === "same" ? "Write alike" : "Rename"}${chosen.length ? ` ${ask.kind === "remove" ? "" : "in "}${many(chosen.length, "note")}` : ""}`;
  const go = async () => {
    if (!change || !chosen.length || busy.current) return;
    busy.current = true;
    const words = ask.kind === "remove" ? `#${tag.name} was taken off` : `${ask.kind === "same" ? `Every one is now #${to}` : `#${tag.name} is now ${joins ? "part of " : ""}#${to}`} in`;
    // The note changed longest ago is written first, so the list keeps its order.
    const end = await run([...chosen].sort((a, b) => a.updatedAt - b.updatedAt).map(({ id, title, before, after }) => ({ id, title, before, after })), words, change);
    busy.current = false;
    if (end) onDone(end.written.length ? to?.toLowerCase() ?? null : tag.tag, tag.tag);
  };

  const title = ask.kind === "remove" ? `Take #${tag.name} off your notes` : ask.kind === "rename" ? `Rename #${tag.name}` : ask.kind === "same" ? `Write #${tag.name} one way` : ask.pair ? "Join two tags" : `Join #${tag.name} with another tag`;
  const sub = ask.kind === "remove" ? "The notes stay. Only the tag goes." : ask.kind === "same" ? "Notes already counts these as one tag. This writes them all alike." : ask.kind === "join" && ask.pair ? "Choose the name that stays." : undefined;
  if (running) {
    return (
      <Dialog title={title} width={640} class="tags-dialog" footer={<Button disabled={running.stopping} onClick={stop}>{running.stopping ? "Stopping" : "Stop"}</Button>}>
        <div class="tags-job" role="status">
          <div>Changing your notes, {running.done.toLocaleString()} of {running.total.toLocaleString()}</div>
          <ProgressLine value={running.done / running.total} color="var(--progress)" label="Notes done" />
          <div class="tags-foot">You can stop at any time. What was changed by then can be undone.</div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={title} sub={sub} width={640} class="tags-dialog" onClose={onClose} canEscape={() => !composing}
      footer={<>
        <span class="tags-foot tags-sum" aria-live="polite">{items && items.length > 0 && chosen.length < items.length ? `${many(items.length - chosen.length, "note")} left as ${items.length - chosen.length === 1 ? "it is" : "they are"}` : ""}</span>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind={ask.kind === "remove" ? "danger" : "primary"} disabled={!chosen.length} onClick={() => void go()}>{verb}</Button>
      </>}>
      {ask.kind === "rename" && (
        <Field label="New name" value={typed} onInput={(v) => { setTyped(v); setEntered(false); }} onCompositionStart={() => setComposing(true)} onCompositionEnd={(v) => { setComposing(false); setTyped(v); }}
          onEnter={() => setEntered(true)} error={"error" in name && name.error ? name.error : undefined}
          hint={existing ? `#${existing.name} is already on ${many(existing.count, "note")}. The two become one tag.` : "name" in name && /\s/.test(typed.trim()) ? `Written as #${name.name}, since a tag has no spaces.` : undefined} />
      )}
      {ask.kind === "rename" && children.length > 0 && (
        <Checkbox checked={under} onChange={setUnder} label={`Also rename the ${children.length === 1 ? "tag" : `${children.length} tags`} under it, such as #${children[0]?.name}`} />
      )}
      {ask.kind === "join" && ask.pair && target && (
        <div class="tags-stay" role="radiogroup" aria-label="The name that stays">
          {[target, ask.tag].map((r, i) => <Radio key={r.tag} name="tags-stay" checked={swapped === (i === 1)} onChange={() => { setSwapped(i === 1); setPicked(new Map()); }} label={<><strong>#{r.name}</strong> <span class="muted">{many(r.count, "note")}</span></>} />)}
        </div>
      )}
      {ask.kind === "join" && !ask.pair && (target ? (
        <div class="tags-into"><span>It becomes part of <strong>#{target.name}</strong>, which is on {many(target.count, "note")}.</span><button type="button" class="tags-link" onClick={() => { setTarget(null); setPicked(new Map()); }}>Choose another</button></div>
      ) : <PickTag rows={rows} not={ask.tag.tag} onPick={setTarget} />)}

      {failed ? <Banner tone="danger" title="The notes could not be read." action={<Button size="sm" onClick={() => { setTexts(null); setAgain((n) => n + 1); }}>Try again</Button>}>{failed}</Banner>
        : !change ? (ask.kind === "rename" && !("error" in name && name.error) ? <p class="tags-foot">Every line that changes shows here first.</p> : null)
        : !items ? <div role="status" aria-busy="true" aria-label="Reading the notes">{["70%", "55%", "62%"].map((w) => <div key={w} class="tags-skel"><Skeleton width={w} height={11} /></div>)}</div>
        : items.length === 0 ? <p class="tags-foot">Nothing in your notes would change.</p>
        : (
          <section class="tags-review" aria-label="What will change">
            <div class="review-head">
              <Checkbox checked={free.length > 0 && chosen.length === free.length} disabled={!free.length} label={<strong>{items.length === 1 ? "1 note" : `All ${many(items.length, "note")}`}</strong>} onChange={(v) => setPicked(new Map(free.map((i) => [i.id, v])))} />
              {sentences && <Checkbox checked={keepWords} onChange={setKeepWords} label="Inside a sentence, leave the word" />}
            </div>
            <ul>{items.slice(0, limit).map((i) => <ReviewNote key={i.id} item={i} on={isIn(i)} onChange={(v) => setPicked((cur) => new Map(cur).set(i.id, v))} />)}</ul>
            {items.length > limit && <Button size="sm" kind="ghost" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, items.length - limit)} more</Button>}
          </section>
        )}
    </Dialog>
  );
}

function ReviewNote({ item, on, onChange }: { item: Item; on: boolean; onChange: (v: boolean) => void }) {
  const [all, setAll] = useState(false);
  const lines = all ? item.lines : item.lines.slice(0, LINES), more = item.lines.length - LINES;
  return (
    <li class={`review-note${on ? "" : " out"}`}>
      <Checkbox checked={on} disabled={!!item.stuck} onChange={onChange} label={<span class="review-title" dir="auto">{item.title}</span>} sub={item.stuck ? `${item.stuck} It stays as it is.` : item.caution} />
      {!item.stuck && <div class="review-lines">
        {lines.map((l) => <ReviewLine key={l.line} line={l} />)}
        {more > 0 && <button type="button" class="tags-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer lines" : `${many(more, "more line", "more lines")}`}</button>}
      </div>}
    </li>
  );
}

function ReviewLine({ line }: { line: LineChange }) {
  return (
    <div class="review-line">
      <div class="review-was" dir="auto"><span class="sr-only">Now: </span>{pieces(line.before.trimEnd(), line.was).map((x, i) => (x.mark ? <del key={i}>{x.text}</del> : x.text))}</div>
      <div class="review-now" dir="auto"><span class="sr-only">After: </span>{line.after === null ? <span class="review-gone">The line goes, it holds nothing else.</span> : pieces(line.after, line.now).map((x, i) => (x.mark ? <ins key={i}>{x.text}</ins> : x.text))}</div>
    </div>
  );
}

/** The tag to join with: every other one, the most used first, found by typing. */
function PickTag({ rows, not, onPick }: { rows: readonly TagRow[]; not: string; onPick: (row: TagRow) => void }) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const found = useMemo(() => filterTags(sortTags(rows.filter((r) => r.tag !== not), "count"), query), [rows, not, query]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the buttons inside, which stay in the Tab order
    <div ref={box} class="tags-pick" onKeyDown={(e) => {
      if (e.key === "ArrowDown" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); box.current?.querySelector<HTMLElement>(".pick-tag")?.focus(); }
      else if ((e.target as HTMLElement).matches(".pick-tag")) walkRows(e, box.current, ".pick-tag");
    }}>
      <Field label="Join with" value={query} onInput={setQuery} icon="search" placeholder="Find a tag" onEnter={() => { if (found[0] && query.trim()) onPick(found[0]); }} />
      {found.length === 0 ? <p class="tags-foot" role="status">No other tag has “{query.trim()}” in it.</p> : (
        <ul aria-label="Tags">
          {found.slice(0, PICK).map((r) => <li key={r.tag}><button type="button" class="pick-tag" onClick={() => onPick(r)}><span class="pick-name"><span class="tag-hash">#</span>{r.name}</span><span class="tag-count">{r.count.toLocaleString()}<span class="sr-only">{r.count === 1 ? " note" : " notes"}</span></span></button></li>)}
        </ul>
      )}
    </div>
  );
}
