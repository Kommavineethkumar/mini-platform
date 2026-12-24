// "Compare these pages": tick two to five open tabs, then one table with a column for each page and a row for each fact the pages state.
// Everything in it is page text, drawn as text. A cell that says "Not stated" is a page that does not say, never a guess; a page Mini
// could not read says that instead. No page is called better than another. The reading is comparePages.ts; nothing outlives the panel.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, IconButton, useFieldId } from "@mini/kit";
import { MAX_PAGES, MIN_PAGES, cellWords, compareRows, sourceLine, sourceShort, toSheet, toText, type Column, type CompareRow } from "../core/compareRows";
import { asleepLike, choicesOf, suggested, toLookAt, type Choice } from "../core/compareTabs";
import { toHtml, toTsv } from "../core/tableExport";
import type { Tab } from "../core/types";
import { displayHost } from "../core/url";
import { copyText } from "../clipboard";
import { comparing, startComparison, stillThere, type Comparison, type PageRead } from "../comparePages";
import { pageAt } from "../findInTabs";
import { copyTable } from "../pageTables";
import { pages } from "../pages";
import { tabs } from "../state";
import { activate, useOcclusion } from "../tabActions";
import { SiteTile, titleOf } from "./common";
import "./ComparePages.css";

const TITLE = "Compare pages";
const close = () => { comparing.value = null; };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ComparePages() {
  const open = comparing.value;
  return open ? <Panel front={open.front} privately={open.privately} /> : null;
}

function Panel({ front, privately }: { front: string | undefined; privately: boolean }) {
  useOcclusion(true, "compare pages");
  const [work] = useState(() => startComparison(privately));
  // The ticked tabs; null until the first ones are worked out.
  const [ticked, setTicked] = useState<readonly string[] | null>(null);
  const [table, setTable] = useState(false);
  const [note, setNote] = useState("");
  void pages.value; // a tab that loads or sleeps moves in the list
  const choices = choicesOf(tabs.value.tabs, privately, pageAt);
  const reads = work.reads.value;

  useEffect(() => {
    // The front tab and the ones used last are read first: what they are about decides which are ticked.
    const look = toLookAt(choices, front);
    let gone = false;
    void work.read(look).then(() => {
      if (gone) return;
      const kinds = new Map(look.map((id) => { const r = work.reads.peek().get(id); return [id, r?.state === "ready" ? r.facts.kind : null] as const; }));
      setTicked((had) => had ?? suggested(choicesOf(tabs.peek().tabs, privately, pageAt), front, kinds));
    });
    return () => { gone = true; work.stop(); };
  }, [work]);

  // A tab that closes, or is given to an agent, leaves the comparison.
  const here = new Set(choices.map((c) => c.tab.id));
  const chosen = (ticked ?? []).filter((id) => here.has(id));
  useEffect(() => {
    if (!ticked || chosen.length === ticked.length) return;
    setTicked(chosen);
    setNote(`${plural(ticked.length - chosen.length, "page was", "pages were")} closed and taken out.`);
    if (chosen.length < MIN_PAGES) setTable(false);
  }, [ticked, chosen.length]);

  const takeOut = (id: string, name: string) => {
    const left = chosen.filter((x) => x !== id);
    setTicked(left);
    setNote(`${name} was taken out.`);
    if (left.length < MIN_PAGES) setTable(false);
  };
  if (table) {
    // In the order of the tabs, however they were ticked or opened.
    const list = choices.filter((c) => chosen.includes(c.tab.id)).map((c) => c.tab);
    return <Table tabs={list} reads={reads} work={work} note={note} onNote={setNote} onTakeOut={takeOut} onChoose={() => { setNote(""); setTable(false); }} />;
  }
  return <Choose choices={choices} chosen={ticked ? chosen : null} reads={reads} work={work} front={front} privately={privately} note={note}
    onTick={(ids) => { setNote(""); setTicked(ids); }} onDone={() => { setNote(""); void work.read(chosen); setTable(true); }} />;
}

// ---------------------------------------------------------------- choosing the pages

function Choose({ choices, chosen, reads, work, front, privately, note, onTick, onDone }: {
  choices: Choice[]; chosen: readonly string[] | null; reads: ReadonlyMap<string, PageRead>; work: Comparison; front: string | undefined; privately: boolean; note: string;
  onTick: (ids: readonly string[]) => void; onDone: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const ids = chosen ?? [], full = ids.length >= MAX_PAGES;
  const now = useRef(ids);
  now.current = ids;
  // The first ticked tab takes the keyboard once the ticks are there; the way on is one Enter or a few Tabs from it.
  useEffect(() => {
    if (chosen) (list.current?.querySelector<HTMLElement>("input:checked") ?? list.current?.querySelector<HTMLElement>("input:not(:disabled), button"))?.focus({ preventScroll: true });
  }, [chosen === null]);
  const tick = (id: string, on: boolean) => {
    const others = now.current.filter((x) => x !== id);
    // Kept here at once: several pages may finish opening before the next drawing.
    now.current = on ? [...others, id].slice(0, MAX_PAGES) : others;
    onTick(now.current);
  };
  const openIt = async (id: string) => {
    await work.open(id);
    if (work.reads.peek().get(id)?.state === "ready" && now.current.length < MAX_PAGES) tick(id, true);
  };
  // The button is gone once it is pressed, so the first ticked tab takes the focus.
  const like = asleepLike(choices.filter((c) => c.tab.id === front || !reads.has(c.tab.id)), front, MAX_PAGES - ids.length);
  const openLike = async () => { if (like) { list.current?.querySelector<HTMLElement>("input:checked")?.focus({ preventScroll: true }); await Promise.all(like.ids.map(openIt)); } };
  const says = note || (chosen === null ? "Looking at your open pages…" : full ? `That is ${MAX_PAGES} pages, the most at once.` : ids.length < MIN_PAGES ? "Tick at least two pages." : "");
  return (
    <Dialog title={TITLE} sub={`Tick ${MIN_PAGES} to ${MAX_PAGES} ${privately ? "private " : ""}tabs to see what each page says, side by side.`} width={560} onClose={close} class="cmp-choose"
      footer={<>
        <span class="cmp-said" role="status">{says}</span>
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={ids.length < MIN_PAGES} onClick={onDone}>{ids.length < MIN_PAGES ? "Compare" : `Compare ${ids.length} pages`}</Button>
      </>}>
      {like && chosen !== null && <Button size="sm" onClick={() => void openLike()}>{like.by === "group" ? `Open the other ${like.ids.length} in this group to compare` : `Open ${like.ids.length} more from this site to compare`}</Button>}
      <ul ref={list} class="cmp-tabs" aria-label="Your open tabs">
        {choices.map(({ tab, at }) => {
          const read = reads.get(tab.id), title = titleOf(tab), host = displayHost(tab.url), opening = read?.state === "opening";
          const where = [tab.id === front ? "This tab" : "", host && host !== title ? host : ""].filter(Boolean).join(" · ");
          const on = ids.includes(tab.id);
          // A page that was opened here and put back to sleep since is still read.
          const can = at === "open" && !opening || read?.state === "ready";
          return (
            <li key={tab.id}>
              <SiteTile url={tab.url} title={tab.title} size={16} />
              {can ? <Checkbox checked={on} disabled={chosen === null || (full && !on)} onChange={(v) => tick(tab.id, v)} label={<span class="cmp-title">{title}</span>} sub={where} />
                : <span class="cmp-off"><span class="cmp-title">{title}</span><span class="cmp-where">{[where, at === "not" ? "Can’t be read from here" : read?.state === "failed" ? "Mini couldn’t read this page" : "Not loaded"].filter(Boolean).join(" · ")}</span></span>}
              {!can && at !== "not" && <Button size="sm" busy={opening} disabled={opening || full} label={opening ? `Opening ${title}` : `Open ${title} to compare`} onClick={() => void openIt(tab.id)}>{opening ? "Opening…" : "Open it to compare"}</Button>}
            </li>
          );
        })}
      </ul>
      <p class="cmp-about">{privately ? "Only your private tabs are here. " : tabs.value.tabs.some((t) => t.private) ? "Private tabs are left out. " : ""}Mini reads what the pages say about themselves. Nothing is saved.</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the table

function Table({ tabs: list, reads, work, note, onNote, onTakeOut, onChoose }: {
  tabs: Tab[]; reads: ReadonlyMap<string, PageRead>; work: Comparison; note: string; onNote: (s: string) => void; onTakeOut: (id: string, name: string) => void; onChoose: () => void;
}) {
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [sources, setSources] = useState(false);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLElement>(null);
  const loneId = useFieldId("cmp-lone");
  // The table takes the keyboard when it opens: the arrows scroll it, Tab goes on to the pages in its header.
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);

  const facts = list.map((t) => { const r = reads.get(t.id); return r?.state === "ready" ? r.facts : null; });
  const rows = useMemo(() => compareRows(facts), facts);
  const waiting = list.some((t) => { const s = reads.get(t.id)?.state; return s === undefined || s === "reading" || s === "opening"; });
  const cols: Column[] = list.map((t, i) => ({ name: facts[i]?.name || titleOf(t), url: facts[i]?.url ?? t.url, read: !!facts[i] }));
  const main = rows.filter((r) => !r.lone), lone = rows.filter((r) => r.lone), differ = rows.filter((r) => r.differs).length;
  const shown = [...(onlyDiff ? main.filter((r) => r.differs) : main), ...(all && !onlyDiff ? lone : [])];
  const left = rows.length - shown.length;

  const tell = (ok: boolean, how: string) => onNote(ok ? `Copied ${plural(shown.length, "row")}${how}.${left ? ` ${plural(left, "row")} not shown here ${left === 1 ? "was" : "were"} left out.` : ""}` : "Mini couldn’t copy the table. Try again.");
  const copySheet = async () => { const pick = toSheet(cols, shown); tell(await copyTable(toTsv(pick), toHtml(pick)), " for a spreadsheet"); };
  const copyWords = async () => tell(await copyText(toText(cols, shown)), " as text");
  const go = (id: string) => { close(); void activate(id).catch(() => {}); };
  const line = note || (waiting ? "Reading the pages…" : rows.length ? (differ ? `${plural(differ, "row differs", "rows differ")} between the pages.` : "Nothing these pages both state is different.") : "");

  return (
    <Dialog title={TITLE} width={1160} onClose={close} class="cmp"
      footer={<>
        <span class="cmp-said" role="status">{line}</span>
        <Button onClick={onChoose}>Change pages…</Button>
        <Button disabled={waiting || !shown.length} onClick={() => void copyWords()}>Copy as text</Button>
        <Button kind="primary" disabled={waiting || !shown.length} onClick={() => void copySheet()}>Copy for a spreadsheet</Button>
      </>}>
      {rows.length > 0 && <div class="cmp-bar">
        <Checkbox checked={onlyDiff} onChange={(v) => { onNote(""); setOnlyDiff(v); }} label="Only differences" />
        <Checkbox checked={sources} onChange={setSources} label="Show where each fact is from" />
      </div>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the table scrolls both ways, so the keyboard needs a way in */}
      <section ref={box} class="cmp-scroll" tabIndex={0} aria-label="What each page says">
        <table style={{ "--cmp-n": list.length }}>
          <thead><tr>
            <th scope="col" class="cmp-corner">Page</th>
            {list.map((t, i) => <Head key={t.id} tab={t} name={cols[i]?.name ?? ""} read={reads.get(t.id)} onGo={() => go(t.id)} onAgain={() => void work.read([t.id], true)} onOut={() => { onTakeOut(t.id, cols[i]?.name ?? ""); box.current?.focus({ preventScroll: true }); }} />)}
          </tr></thead>
          <tbody>{shown.map((r) => <Row key={r.key} row={r} cols={cols} sources={sources} waiting={list.map((t) => { const s = reads.get(t.id)?.state; return s !== "ready" && s !== "failed"; })} />)}</tbody>
        </table>
        {!waiting && !rows.length && <EmptyPanel size="compact" icon={null} title="These pages state no facts Mini can line up" body="Mini reads prices, ratings, specification tables and the like. Some pages show theirs only after you open a section on them." action={{ label: "Choose other pages", onClick: onChoose }} />}
        {onlyDiff && !shown.length && rows.length > 0 && <p class="cmp-none">No row differs. Untick “Only differences” to see what the pages say.</p>}
        {lone.length > 0 && !onlyDiff && <div class="cmp-more"><Button size="sm" kind="ghost" icon={all ? "up" : "down"} expanded={all} describedBy={loneId} onClick={() => setAll(!all)}>{all ? "Hide what only one page states" : `Show ${plural(lone.length, "fact")} only one page states`}</Button><span id={loneId} hidden>Facts the other pages do not mention.</span></div>}
      </section>
    </Dialog>
  );
}

function Head({ tab, name, read, onGo, onAgain, onOut }: { tab: Tab; name: string; read: PageRead | undefined; onGo: () => void; onAgain: () => void; onOut: () => void }) {
  const state = read?.state, moved = read?.state === "ready" && !stillThere(tab.id, read.facts);
  return (
    <th scope="col">
      <div class="cmp-head">
        <button type="button" class="cmp-go" title={`Go to this tab: ${name}`} onClick={onGo}>
          <span class="cmp-site"><SiteTile url={tab.url} title={tab.title} size={14} /><span>{displayHost(tab.url)}</span></span>
          <span class="cmp-name">{name}</span>
        </button>
        <IconButton icon="x" size={14} label={`Take ${name} out`} title="Take this page out" onClick={onOut} />
      </div>
      {(state === "failed" || moved) && <div class="cmp-fail"><span>{moved ? "This tab shows another page now." : "Mini couldn’t read this page."}</span><Button size="sm" label={`Read ${name} again`} onClick={onAgain}>Read again</Button></div>}
    </th>
  );
}

function Row({ row, cols, sources, waiting }: { row: CompareRow; cols: Column[]; sources: boolean; waiting: boolean[] }) {
  const mark = row.differs ? "Differs" : row.same ? "Same" : "";
  return (
    <tr data-differs={row.differs ? "" : undefined} data-same={row.same ? "" : undefined}>
      <th scope="row"><span class="cmp-label">{row.label}</span>{mark && <span class="cmp-mark">{mark}</span>}</th>
      {row.cells.map((c, i) => c
        ? <td key={i} title={sourceLine(c)}><span class="cmp-value">{c.text}</span>{sources && <span class="cmp-from">{sourceShort(c)}</span>}</td>
        : <td key={i} data-none="">{waiting[i] ? "Reading…" : cellWords(row, i, cols[i] as Column)}</td>)}
    </tr>
  );
}
