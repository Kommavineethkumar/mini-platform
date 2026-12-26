// "Highlights": what was good, by week or by month, to look back on, find again and copy. The same page on one's own and in a project.
// See highlights.ts for what stands on it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AutoChunkSentinel, Avatar, Button, Empty, ErrorNote, Field, IconButton, KindTile, LinkButton, MenuItem, Popover, Segmented, Select, useAutoChunk, useListMotion } from "@mini/kit";
import type { Context } from "./core";
import { dayWords } from "./days";
import { heart, star } from "./highlightGlyphs";
import { asText, fits, groupsOf, headline, markedBy, peopleIn, readSpan, thanksWords, type Moment, type Span } from "./highlights";
import { key, type Client } from "./service";
import { ShownCards } from "./ShownWorkParts";
import type { ShownWork } from "./useShownWork";
import type { Highlights, TakenBack } from "./useHighlights";
import "./highlights.css";

const SPANS = [{ value: "week", label: "By week" }, { value: "month", label: "By month" }] as const;
const EVERYONE = "", FIRST = 40, MENU_WIDTH = 240;
/** With this many, a search and the choice of a person help; with fewer the list is read at a glance. */
const FIND_FROM = 4;
const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** `onOpen`: goes to a check-in in the list. `onBack`: to the check-ins, where lines are marked. */
export function HighlightsPage({ good, work, onNotice, ctx, client, onOpen, onBack }: { good: Highlights; work: ShownWork; onNotice(text: string): void; ctx: Context; client: Client; onOpen(checkin: string): void; onBack(): void }) {
  const { moments, shared } = good, [now] = useState(() => Date.now()), kept = key(ctx, "highlights-span");
  const [span, setSpan] = useState<Span | null>(null), [person, setPerson] = useState(EVERYONE), [query, setQuery] = useState("");
  const [said, setSaid] = useState(""), [undo, setUndo] = useState<TakenBack | null>(null), [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    client.get(kept).then(v => { if (live) setSpan(s => s ?? readSpan(v)); }, () => { if (live) setSpan(s => s ?? "week"); });
    return () => { live = false; };
  }, [client, kept]);
  const by = span ?? "week", people = useMemo(() => shared ? peopleIn(moments) : [], [moments, shared]);
  // Somebody whose last highlight was taken back is nobody to look for any more.
  const who = people.some(p => p.id === person) ? person : EVERYONE;
  const found = useMemo(() => moments.filter(m => fits(m, who || null, query)), [moments, who, query]);
  const chunk = useAutoChunk(found.length, { initial: FIRST, step: FIRST, resetKey: `${by}|${who}|${query}` });
  const groups = useMemo(() => groupsOf(found.slice(0, chunk.shown), by, now), [found, chunk.shown, by, now]);
  useListMotion(list, found.slice(0, chunk.shown).map(m => m.key), { view: `${by}|${who}|${query.trim()}` });
  const calm = () => { setSaid(""); setProblem(null); setUndo(null); };
  const clear = () => { setQuery(""); setPerson(EVERYONE); root.current?.querySelector<HTMLInputElement>(".hl-find input")?.focus(); };
  const copy = async (words: string, done: string) => {
    calm();
    try { await navigator.clipboard.writeText(words); setSaid(done); } catch { setProblem("Could not copy. Try again."); }
  };
  const toUndo = () => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".hl-status button")?.focus({ preventScroll: true }));
  const takeBack = async (m: Moment, entry: string, done: string) => {
    calm();
    const out = await good.takeBack(m, entry);
    if ("why" in out) { setProblem(out.why); return; }
    setSaid(done); setUndo(out.undo); toUndo();
  };
  const unmark = async (m: Moment) => {
    const own = m.marks[0];
    // A mark of my own comes back as it was. Those of others on my line are theirs, so there is nothing for me to put back.
    if (own && m.marks.length === 1 && own.mine) { await takeBack(m, own.entry, "Taken off the highlights."); return; }
    calm();
    const why = await good.unmark(m);
    if (why) setProblem(why); else setSaid("Taken off the highlights.");
  };
  const putBack = async () => {
    const what = undo;
    if (!what) return;
    calm();
    const why = await good.putBack(what);
    if (why) { setProblem(why); setUndo(what); } else setSaid("It is back.");
  };

  const any = moments.length > 0, find = moments.length >= FIND_FROM || !!query || !!who;
  return <section ref={root} class="stack hl-page" aria-label="Highlights">
    {any && <header class="hl-top">
      <span class="hl-pair" aria-hidden="true"><KindTile glyph={star} tone="amber" size="lg" />{moments.some(m => m.thanks.length) && <KindTile glyph={heart} tone="pink" />}</span>
      <div><h2>{capital(headline(moments, now))}</h2><p class="muted">{shared ? `What everyone in ${good.place} wants to remember.` : "What you want to remember. Only you see it."}</p></div>
    </header>}
    {good.problem && <div class="actions"><ErrorNote error={good.problem} /><Button onClick={good.retry}>Try again</Button></div>}
    {!good.problem && !good.ready && <p class="muted" role="status">Opening highlights…</p>}
    {good.offline && <p class="muted lab-small" role="status">You are offline. This is what was here last. What you change goes out when you are back online.</p>}
    {good.ready && !any && <Empty icon="star" title="No highlights yet" sub={shared
      ? good.canWrite ? "Press the star at a finished line, or thank a teammate for it. What the team keeps shows up here." : "The lines your team marks, and its thanks, show up here."
      : "Press the star at something you finished, and it is here to look back on. Only you see it."} action={<Button onClick={onBack}>Go to the check-ins</Button>} />}
    {any && <div class="hl-tools">
      {find && <div class="hl-find"><Field ariaLabel="Search highlights" placeholder="Search highlights" icon="search" value={query} onInput={v => { calm(); setQuery(v); }} /></div>}
      {find && people.length > 1 && <Select ariaLabel="Whose highlights" value={who} onChange={v => { calm(); setPerson(v); }} options={[{ value: EVERYONE, label: "Everyone" }, ...people.map(p => ({ value: p.id, label: p.id === good.me ? `${p.name} (you)` : p.name }))]} />}
      <Segmented<Span> kind="choice" label="Put together" value={by} items={[...SPANS]} onChange={v => { setSpan(v); void client.set(kept, v).catch(() => { /* kept until the app closes */ }); }} />
      <Button icon="copy" disabled={!found.length} title={found.length < moments.length ? "Copies what is shown, as text" : "Copies all of it, as text"} onClick={() => void copy(asText(groupsOf(found, by, now), shared, now), "Copied as text.")}>Copy</Button>
    </div>}
    <p class="hl-status muted lab-small"><span role="status">{said}</span>{undo && <LinkButton onClick={() => void putBack()}>Undo</LinkButton>}</p>
    <ErrorNote error={problem} />
    {any && find && <span class="sr-only" role="status">{query.trim() || who ? `${found.length || "No"} ${found.length === 1 ? "highlight" : "highlights"} found` : ""}</span>}
    {any && !found.length && <Empty icon="search" title="Nothing found" sub={`No highlight ${who ? `with ${people.find(p => p.id === who)?.name} ` : ""}${query.trim() ? `mentions “${query.trim()}”` : "to show"}.`} action={<Button onClick={clear}>Show all</Button>} />}
    <div ref={list} class="hl-groups">{groups.map(g => <section key={g.start} class="hl-group" aria-labelledby={`hl-${g.start}`}>
      <div class="hl-when"><h3 id={`hl-${g.start}`}>{g.title}</h3>{g.sub && <span class="muted lab-small">{g.sub}</span>}</div>
      <ol class="hl-cards">{g.items.map(m => <MomentCard key={m.key} m={m} good={good} work={work} onNotice={onNotice} now={now} onOpen={onOpen} onCopy={words => void copy(words, "Copied.")} onUnmark={() => void unmark(m)} onTakeBack={entry => void takeBack(m, entry, "Your thanks were taken back.")} />)}</ol>
    </section>)}</div>
    <AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} />
  </section>;
}

function MomentCard({ m, good, work, onNotice, now, onOpen, onCopy, onUnmark, onTakeBack }: { m: Moment; good: Highlights; work: ShownWork; onNotice(text: string): void; now: number; onOpen(checkin: string): void; onCopy(words: string): void; onUnmark(): void; onTakeBack(entry: string): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), box = useRef<HTMLLIElement>(null);
  const { shared } = good, own = m.thanks.find(t => t.mine), mayUnmark = good.canWrite && m.marks.length > 0 && (m.mine || m.marks.some(x => x.mine));
  const name = m.mine && shared ? "You" : m.who.name, title = m.line || `Thanks to ${m.mine ? "you" : m.who.name}`;
  const close = () => { setMenu(null); box.current?.querySelector<HTMLElement>(".hl-act button")?.focus({ preventScroll: true }); };
  return <li ref={box} class="hl-card" data-flip-key={m.key}>
    <KindTile glyph={m.marks.length ? star : heart} tone={m.marks.length ? "amber" : "pink"} />
    <div class="hl-card-in">
      <p class="hl-title" dir="auto">{title}</p>
      <p class="hl-meta muted">{shared && m.line && <><Avatar name={m.who.name} size={18} /><span>{name}</span><span aria-hidden="true">·</span></>}<time dateTime={new Date(m.said).toISOString()} title={new Date(m.said).toLocaleString()}>{capital(dayWords(m.said, now))}</time>
        {shared && m.marks.length > 0 && <><span aria-hidden="true">·</span><span>{markedBy(m.marks)}</span></>}{good.offline && [...m.marks, ...m.thanks].some(x => x.waiting) && <><span aria-hidden="true">·</span><span>Not sent yet</span></>}</p>
      <ShownCards list={work.line({ on: m.on, words: m.words, who: m.who.id })} work={work} onNotice={onNotice} />
      {m.thanks.length > 0 && <ul class="hl-quotes" aria-label="Thanks">{m.thanks.map(t => <li key={t.entry}><Avatar name={t.name} size={20} /><p>{t.text ? <><span class="hl-text" dir="auto">“{t.text}”</span> <span class="muted">{t.mine ? "You" : t.name}</span></> : <span>{t.mine ? "You" : t.name} said thank you</span>}</p></li>)}</ul>}
    </div>
    <span class="hl-act" data-open={menu ? "" : undefined}><IconButton icon="more" label={`More for “${title}”`} haspopup="menu" expanded={!!menu} onClick={e => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
    }} /></span>
    {menu && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for “${title}”`} onClose={close}>
      {m.listed && <MenuItem icon="doc" onClick={() => { setMenu(null); onOpen(m.on); }}>Open the check-in</MenuItem>}
      <MenuItem icon="copy" onClick={() => { close(); onCopy([title, ...m.thanks.map(t => thanksWords(t))].join("\n")); }}>Copy as text</MenuItem>
      {mayUnmark && <MenuItem icon="star" onClick={() => { close(); onUnmark(); }}>Take it off the highlights</MenuItem>}
      {own && good.canWrite && <MenuItem icon="undo" onClick={() => { close(); onTakeBack(own.entry); }}>Take back my thanks</MenuItem>}
    </Popover>}
  </li>;
}
