// Save what's on this page (Labs, `labsCollect`): the list over the page area. Documents are rows, pictures a grid in their own shapes; what was
// there last time is folded away, so coming back shows what is new. The same rows then say how each file fares.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Badge, BusyButton, Button, Checkbox, EmptyPanel, Field, Icon, IconButton, ProgressLine } from "@mini/kit";
import { fileSize } from "../core/downloadDays";
import { downloadVerdict } from "../orgPolicy";
import { pages } from "../pages";
import { occlude } from "../shell";
import { activeTab, tabs } from "../state";
import { focusFell } from "../ui/focusFell";
import { everything, matching, type Item, type Kind } from "./found";
import { backToList, badWords, closeCollect, collect, extOf, isThere, MOST_FILES, nameFolder, noteMoved, number, openItem, orderMatters, picked, readAgain, save, savedWords, showInFiles, stopSaving, tick, tryAgain, undoSave, wantsNumbers, type Collect } from "./live";
import { cleanName, isProgram, typeWords } from "./names";
import { dayWords, newsLine } from "./since";
import "./collect.css";

export const TITLE = "Save what’s on this page";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function CollectLayer() {
  const c = collect.value, tab = activeTab.value;
  void tabs.value; void pages.value;
  useEffect(() => { noteMoved(); });
  const open = !!c && c.tabId === tab?.id, from = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (open) { from.current = document.activeElement; return; }
    const was = from.current;
    from.current = null;
    if (was instanceof HTMLElement && was.isConnected && focusFell()) was.focus({ preventScroll: true });
  }, [open]);
  return c && open ? <Layer key={c.id} c={c} /> : null;
}

const SAYS = {
  loading: { title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { title: "Mini couldn’t read this page", body: "Try again in a moment. Some pages can’t be read.", again: "Try again" },
  changed: { title: "This page has changed", body: "The list was from the page as it was before. Read it again to see what it holds now.", again: "Read again" },
  gone: { title: "This page is closed", body: "Open it again to save what is on it.", again: "" },
  none: { title: "Nothing to save on this page", body: "Mini looks for documents, pictures and recordings the page links to or shows. Some pages show theirs only after you scroll down or press something.", again: "Look again" },
} as const;

function Layer({ c }: { c: Collect }) {
  useLayoutEffect(() => occlude(TITLE), []);
  const root = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), [query, setQuery] = useState("");
  const saving = c.phase === "saving", listed = c.phase === "pick" || saving || c.phase === "done";
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  // The button that was pressed gives way to the next one, and the keyboard goes along.
  useEffect(() => { if (focusFell()) (root.current?.querySelector<HTMLElement>("[data-next] button") ?? root.current)?.focus({ preventScroll: true }); }, [c.phase]);
  // Another list than before stands there from its top.
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [c.phase]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    if (e.target instanceof HTMLInputElement && e.target.type !== "checkbox") { if (e.target.type === "search" && query) setQuery(""); else root.current?.focus({ preventScroll: true }); return; }
    closeCollect();
  };
  const keyed = useRef(onKey);
  keyed.current = onKey;
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.target === document.body) keyed.current(e); }; window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);
  const all = everything(c.found), says = c.problem ? SAYS[c.problem] : null;
  return (
    <div ref={root} class="clt" role="dialog" aria-label={TITLE} tabIndex={-1} onKeyDown={onKey}>
      <div class="clt-bar">
        <div class="clt-head"><h2>{TITLE}</h2><p title={c.page.title}>{c.page.title || c.page.host}</p></div>
        {c.phase === "pick" && all.length > 24 && (
          <input type="search" class="inp clt-find" placeholder="Search this list" aria-label="Search this list" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        )}
        <IconButton icon="x" label="Close" disabled={saving} onClick={closeCollect} />
      </div>
      <div ref={scroll} class="clt-scroll">
        {c.phase === "reading" && <div class="clt-empty"><EmptyPanel size="compact" kind="loading" title="Looking through the page…" /></div>}
        {c.phase === "problem" && says && (
          <div class="clt-empty">
            <EmptyPanel key={c.problem} size="compact" kind="empty" announce icon={null} title={says.title} body={says.body} action={says.again ? { label: says.again, onClick: readAgain } : undefined} />
            {c.problem === "none" && <LeftOut c={c} />}
          </div>
        )}
        {listed && <List c={c} query={c.phase === "pick" ? query : ""} />}
      </div>
      {listed && <Foot c={c} />}
    </div>
  );
}

const GROUPS: { kind: Kind; name: string }[] = [{ kind: "documents", name: "Documents" }, { kind: "pictures", name: "Pictures" }, { kind: "media", name: "Sound and video" }];

function List({ c, query }: { c: Collect; query: string }) {
  const picking = c.phase === "pick", all = everything(c.found), day = c.was ? dayWords(c.was.at, Date.now()) : "";
  // Which pictures show moves with nothing while the list is up, so the grid is not built again for every tick.
  const shown = useMemo(() => {
    const rows = picking ? matching(all, query) : all.filter((x) => c.rows[x.key]);
    // What did not arrive comes first, once it is over.
    return c.phase === "done" ? [...rows].sort((a, b) => Number(c.rows[b.key]?.state === "bad") - Number(c.rows[a.key]?.state === "bad")) : rows;
  }, [c.found, c.phase, query, c.phase === "pick" ? null : c.rows]);
  return (
    <div class="clt-sheet">
      {picking && c.news && !query && (
        <p class="clt-news">{newsLine(c.news, all, day)}</p>
      )}
      {picking && query && !shown.length && <div class="clt-empty"><EmptyPanel size="compact" icon="search" title={`Nothing here called “${query.trim()}”`} /></div>}
      {GROUPS.map(({ kind, name }) => {
        const items = shown.filter((x) => x.kind === kind);
        return items.length ? <Group key={kind} c={c} name={name} kind={kind} items={items} searching={!!query} /> : null;
      })}
      {picking && !query && <LeftOut c={c} />}
    </div>
  );
}

function Group({ c, name, kind, items, searching }: { c: Collect; name: string; kind: Kind; items: Item[]; searching: boolean }) {
  const picking = c.phase === "pick", news = picking && !searching ? c.news : null;
  const now = news ? items.filter((x) => news[x.key] === "new" || news[x.key] === "changed") : items, before = news ? items.filter((x) => !now.includes(x)) : [];
  const free = (news ? now : items).filter((x) => !c.known[x.key]?.bad && !isProgram(extOf(x, c.known[x.key]))), on = items.filter((x) => c.ticks.has(x.key)).length, every = free.length > 0 && free.every((x) => c.ticks.has(x.key));
  const show = (list: Item[]) => (kind === "pictures" ? <ul class="clt-grid">{list.map((x) => <Picture key={x.key} c={c} x={x} />)}</ul> : <ul class="clt-rows">{list.map((x) => <Row key={x.key} c={c} x={x} />)}</ul>);
  return (
    <section class="clt-group" aria-label={name}>
      <div class="clt-group-h">
        <h3>{name}</h3>
        <span class="clt-n">{picking ? `${on} of ${items.length}` : items.length}</span>
        {picking && free.length > 1 && <Button size="sm" kind="ghost" onClick={() => tick(free.map((x) => x.key), !every)}><span aria-hidden="true">{every ? "Untick all" : "Tick all"}</span><span class="sr-only">{`${every ? "Untick" : "Tick"} all ${name.toLowerCase()}`}</span></Button>}
      </div>
      {now.length > 0 && show(now)}
      {before.length > 0 && (
        <details class="clt-before"><summary>{now.length ? `${before.length} more from last time` : `${before.length} from last time`}</summary>{show(before)}</details>
      )}
    </section>
  );
}

const newsWord = (c: Collect, x: Item): string => {
  const n = c.phase === "pick" ? c.news?.[x.key] : undefined;
  return n === "new" ? "New" : n === "changed" ? "Changed" : "";
};
/** What is said under a name: what it is, and anything the person should know before they save it. */
function facts(c: Collect, x: Item): { text: string; care?: true } {
  const k = c.known[x.key], ext = extOf(x, k), s = c.rows[x.key];
  if (s?.state === "bad") return { text: s.why, care: true };
  if (k?.bad) return { text: badWords(k.bad), care: true };
  if (isProgram(ext)) return { text: `${typeWords(ext)}. It runs when it is opened, so save it only if you trust this site.`, care: true };
  return { text: [x.kind === "pictures" ? typeWords(ext) : "", x.host ? `on ${x.host}` : "", c.phase === "pick" && c.news?.[x.key] === "saved" ? "saved" : ""].filter(Boolean).join(" · ") };
}
function State({ c, x }: { c: Collect; x: Item }) {
  const s = c.rows[x.key];
  if (s?.state === "done") return <span class="clt-ok"><Icon name="check" size={14} /><span class="sr-only">Saved</span></span>;
  if (s?.state === "wait") return <span class="clt-ok" />;
  if (s?.state === "bad") return s.open ? <Button size="sm" onClick={() => openItem(x)}><span aria-hidden="true">Open</span><span class="sr-only">{`Open ${x.words}`}</span></Button> : null;
  return null;
}

function Row({ c, x }: { c: Collect; x: Item }) {
  const k = c.known[x.key], ext = extOf(x, k), said = facts(c, x), s = c.rows[x.key], picking = c.phase === "pick", size = fileSize(k?.size ?? x.size), word = newsWord(c, x), name = cleanName(x.words);
  const inside = (
    <span class="clt-row-in">
      <span class="clt-type" title={typeWords(ext)} data-care={isProgram(ext) ? "" : undefined}>{ext && ext.length <= 4 ? ext : <Icon name={x.kind === "media" ? "play" : "doc"} size={14} />}</span>
      <span class="clt-main">
        <span class="clt-name"><span dir="auto" title={name}>{name}</span>{word && <Badge kind={word === "New" ? "progress" : "warn"}>{word}</Badge>}</span>
        {said.text && <span class="clt-sub" data-care={said.care ? "" : undefined}>{said.text}</span>}
      </span>
      {s?.state === "now" ? <span class="clt-line"><ProgressLine value={s.share || undefined} label={name} color="var(--ink2)" /></span> : size && !said.care && <span class="clt-size">{size}</span>}
    </span>
  );
  return (
    <li class="clt-row" data-state={s?.state} data-off={picking && !!k?.bad ? "" : undefined}>
      {picking ? <Checkbox checked={c.ticks.has(x.key)} disabled={!!k?.bad} onChange={(v) => tick([x.key], v)} label={inside} /> : inside}
      {picking && k?.bad && k.bad !== "gone" ? <Button size="sm" onClick={() => openItem(x)}><span aria-hidden="true">Open</span><span class="sr-only">{`Open ${name}`}</span></Button> : <State c={c} x={x} />}
    </li>
  );
}

function Picture({ c, x }: { c: Collect; x: Item }) {
  const k = c.known[x.key], thumb = c.thumbs[x.key], s = c.rows[x.key], picking = c.phase === "pick", w = x.w || thumb?.w || 4, h = x.h || thumb?.h || 3, word = newsWord(c, x), name = cleanName(x.words);
  const care = s?.state === "bad" || k?.bad ? facts(c, x).text : "", sides = x.larger ? "Full size" : x.w && x.h ? `${x.w} × ${x.h}` : "";
  const inside = (
    <span class="clt-pic-in">
      <span class="clt-frame">
        {thumb ? <img src={thumb.src} alt="" draggable={false} /> : <span class="clt-blank" data-wait={thumb === undefined ? "" : undefined}><Icon name="image" size={18} /></span>}
        {word && <span class="clt-word"><Badge kind={word === "New" ? "progress" : "warn"}>{word}</Badge></span>}
        {s?.state === "done" && <span class="clt-tick"><Icon name="check" size={13} /><span class="sr-only">Saved</span></span>}
        {s?.state === "now" && <span class="clt-line"><ProgressLine value={s.share || undefined} label={name} color="var(--ink2)" /></span>}
      </span>
      <span class="clt-cap"><span dir="auto" title={name}>{name}</span><small data-care={care ? "" : undefined} title={care || undefined}>{!care ? sides : k?.bad === "gone" ? "Not there any more" : k?.bad || (s?.state === "bad" && s.open) ? "Open it to save it" : "Did not arrive"}</small></span>
    </span>
  );
  return (
    <li class="clt-pic" data-state={s?.state} data-on={picking && c.ticks.has(x.key) ? "" : undefined} data-off={picking && !!k?.bad ? "" : undefined} style={{ "--r": Math.min(2.6, Math.max(.6, w / h)) }}>
      {picking ? <Checkbox checked={c.ticks.has(x.key)} disabled={!!k?.bad} onChange={(v) => tick([x.key], v)} label={inside} /> : inside}
      {((picking && k?.bad && k.bad !== "gone") || (s?.state === "bad" && s.open)) && <Button size="sm" class="clt-open" onClick={() => openItem(x)}><span aria-hidden="true">Open</span><span class="sr-only">{`Open ${name}`}</span></Button>}
    </li>
  );
}

function LeftOut({ c }: { c: Collect }) {
  const lines = [
    c.small ? `${plural(c.small, "small picture")}, such as icons, ${c.small === 1 ? "is" : "are"} left out.` : "",
    c.streams ? `${plural(c.streams, "player")} on this page ${c.streams === 1 ? "streams its" : "stream their"} sound or video. Mini leaves ${c.streams === 1 ? "it" : "them"} alone.` : "",
    c.cut ? "This page holds more than Mini lists at once. The first ones are here." : "",
  ].filter(Boolean);
  return lines.length ? <p class="clt-out">{lines.join(" ")}</p> : null;
}

function Foot({ c }: { c: Collect }) {
  const policy = downloadVerdict(undefined, c.page.host);
  if (c.phase === "saving") {
    const rows = Object.values(c.rows), over = rows.filter((s) => s.state === "done" || s.state === "bad").length, now = rows.find((s) => s.state === "now"), share = (over + (now?.state === "now" ? now.share : 0)) / Math.max(1, rows.length);
    return (
      <div class="clt-foot" data-kind="saving">
        <div class="clt-prog"><span class="num">{c.stopping ? "Stopping…" : `Saving ${Math.min(over + 1, rows.length)} of ${rows.length}`}</span><ProgressLine value={share} label={`Saving ${plural(rows.length, "file")}`} color="var(--ink2)" /></div>
        <span data-next=""><Button disabled={c.stopping} onClick={stopSaving}>Stop</Button></span>
      </div>
    );
  }
  if (c.phase === "done" && c.saved) {
    const s = c.saved, missed = s.missed > 0;
    return (
      <div class="clt-foot" data-kind="done">
        <p class="clt-said" role="status">
          <Icon name={s.count ? "check" : "warn"} size={15} />
          <span><strong>{savedWords(s)}</strong>{(c.trouble || missed || s.stopped) && <small>{[c.trouble, !c.trouble && missed ? `${plural(s.missed, "file")} did not arrive.` : "", s.stopped ? "You stopped the rest." : ""].filter(Boolean).join(" ")}</small>}</span>
        </p>
        <div class="clt-acts">
          {s.count > 0 && <BusyButton kind="ghost" busy={c.busy === "undo"} disabled={!!c.busy} onClick={() => void undoSave()}>Undo</BusyButton>}
          {missed && <Button disabled={!!c.busy} onClick={() => void tryAgain()}>Try again</Button>}
          <span data-next="">{!s.count ? <Button onClick={backToList}>Back to the list</Button> : <Button kind="primary" icon="folder" onClick={() => showInFiles(s.folder)}>Show in Files</Button>}</span>
        </div>
      </div>
    );
  }
  const items = picked(c), n = Math.min(items.length, MOST_FILES), there = !!c.there && isThere(c.there, c.folder), sizes = items.map((x) => c.known[x.key]?.size ?? x.size), total = sizes.length && sizes.every((v) => v !== undefined) ? fileSize(sizes.reduce<number>((a, b) => a + (b ?? 0), 0)) : "";
  return (
    <div class="clt-foot">
      <div class="clt-into">
        {c.told && <p class="clt-told" role="status"><Icon name="trash" size={14} />{c.told}</p>}
        <Field label="Folder in Files" icon="folder" value={c.folder} error={c.trouble} onInput={nameFolder} onEnter={() => void save()} hint={there ? (c.was?.folder === c.folder ? "From last time. What is in it stays as it is." : "This folder is there already. The files go in beside what it holds.") : c.private ? "A new folder. Private tab: where the files are from is not kept." : "A new folder, with a note about where the files are from."} />
        {orderMatters(c, items) && <Checkbox checked={wantsNumbers(c, items)} onChange={number} label="Number them in the page’s order" />}
        {policy.rule === "ask" && <p class="clt-policy">{policy.note}</p>}
      </div>
      <div class="clt-acts">
        {total && <span class="clt-size">{total}</span>}
        <span data-next=""><Button kind="primary" disabled={!n || !c.folder.trim()} title={n ? undefined : "Tick what you want to save"} onClick={() => void save()}>{n ? `Save ${plural(n, "file")}` : "Save"}</Button></span>
      </div>
    </div>
  );
}
