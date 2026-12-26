// "Page to share": choose the days, see the page as it will be, press a line to reword it or leave it out, then save, print or copy it.
// See pageToShare.ts for what stands on it and sharePaper.ts for what it looks like.
import { useEffect, useMemo, useRef, useState, type MutableRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { saveFile } from "@mini/bring/save";
import { mini } from "@mini/sdk";
import { Button, Dialog, Empty, ErrorNote, Field, LinkButton, MenuItem, MenuSep, Popover, Segmented, Select, TextArea } from "@mini/kit";
import { healthLabel, type Context, type Health, type Update } from "./core";
import { sureOf } from "./goals";
import { fileName, isChanged, NEW, PARTS, pageOf, pageText, periods, readDraft, type Draft, type Page, type PageLine, type PagePart, type PartId, type PeriodId } from "./pageToShare";
import { clearPrint, PAPER_CSS, paperFile, paperOf, paperPaste, printPaper } from "./sharePaper";
import { FEED_FIRST, FEED_MOST, key, type Client } from "./service";
import type { Goals } from "./useGoals";
import type { Highlights } from "./useHighlights";
import { useOlderCheckins, type Older } from "./useOlderCheckins";
import type { Way } from "./useOpenBlockers";
import { summaryOf } from "./weekSummary";
import "./sharePage.css";

const HEALTHS: Health[] = ["on_track", "at_risk", "off_track"], KIND: Record<Health, string> = { on_track: "ok", at_risk: "warn", off_track: "bad" };
const PERIODS = periods(0).map(p => p.id);
/** What is being changed: a line by its key, or the page's own words. */
type Changing = { line: PageLine | { key: string; text: string }; what: string; long: boolean } | { words: "title" | "opening" } | { said: PageLine | null };
interface Saved { period: PeriodId; start: number; draft: Draft }
const readSaved = (v: unknown): Saved | null => { const s = v as Partial<Saved> | null; return s && typeof s === "object" && PERIODS.includes(s.period as PeriodId) && typeof s.start === "number" ? { period: s.period as PeriodId, start: s.start, draft: readDraft(s.draft) } : null; };

interface Props {
  ctx: Context; client: Client; feed: Update[] | null; goals: Goals; good: Highlights; way: Way; me: string | null; place: string;
  /** How many check-ins were read when there may be more, else 0; whether all the portal sends at once were asked for; and asking for them. */
  readTo: number; asked: boolean; onEarlier(): void; kept: MutableRef<{ older?: Older }>;
}
export function SharePage(p: Props) {
  const k = key(p.ctx, "share-page"), kv = (mini as Partial<typeof mini>).kv, [saved, setSaved] = useState<{ was: Saved | null } | null>(null);
  useEffect(() => { let live = true; void (kv ? kv.get<unknown>(k, p.ctx.workspace) : Promise.resolve(null)).then(v => { if (live) setSaved({ was: readSaved(v) }); }, () => { if (live) setSaved({ was: null }); }); return () => { live = false; }; }, [k]);
  if (!p.feed || !saved) return <p class="muted" role="status">Putting the page together…</p>;
  return <Made {...p} feed={p.feed} was={saved.was} onKeep={s => void kv?.set(k, s, p.ctx.workspace).catch(() => { /* it stays while this is open */ })} />;
}

function Made({ ctx, client, feed: newest, goals, good, way, me, place, readTo, asked, onEarlier, kept, was, onKeep }: Props & { feed: Update[]; was: Saved | null; onKeep(s: Saved): void }) {
  const [now] = useState(() => Date.now()), choices = useMemo(() => periods(now), [now]);
  const [picked, setPicked] = useState<PeriodId>(() => { const same = was && isChanged(was.draft) && choices.find(c => c.id === was.period && c.start === was.start); if (same) return same.id;
    const since = (at: number) => newest.some(u => u.createdAt >= at), [week, last] = choices;
    return week && last && !since(week.start) && since(last.start) ? "lastWeek" : "week"; });
  const period = choices.find(c => c.id === picked) ?? choices[0] as (typeof choices)[number];
  // What was changed for each choice of days stays while the page is open; the last one stays on this device.
  const [drafts, setDrafts] = useState<Partial<Record<PeriodId, Draft>>>(() => was && choices.some(c => c.id === was.period && c.start === was.start) ? { [was.period]: was.draft } : {});
  const draft = drafts[picked] ?? NEW, [undo, setUndo] = useState<{ period: PeriodId; draft: Draft; words: string } | null>(null);
  const change = (more: Partial<Draft>, words?: string) => { calm(); const next = { ...draft, ...more }; setUndo(words ? { period: picked, draft, words } : null); setDrafts(d => ({ ...d, [picked]: next })); onKeep({ period: picked, start: period.start, draft: next }); };

  const older = useOlderCheckins({ client, ctx, feed: newest, cut: readTo >= FEED_MOST, kept }), feed = older.all;
  const oldest = useMemo(() => feed.reduce((t, u) => Math.min(t, u.createdAt), Infinity), [feed]);
  const more = readTo > 0 && (readTo < FEED_MOST || older.more), short = more && oldest > period.start, reading = short && ((asked && readTo === FEED_FIRST) || older.reading);
  useEffect(() => { if (!short || reading || older.problem) return; if (readTo < FEED_MOST) { if (!asked) onEarlier(); } else older.read(); }, [short, reading, older.problem, readTo, asked, feed]);

  const sum = useMemo(() => summaryOf({ feed, back: 0, days: period, now, me: me ?? "", people: null, entries: way.ready ? way.entries : [], nameOf: way.nameOf, good: good.moments }), [feed, period, now, me, way.ready, way.entries, good.moments]);
  const page = useMemo(() => pageOf({ sum, period, goals: goals.goals, feed, place, now, draft }), [sum, period, goals.goals, feed, place, now, draft]);
  const paper = useRef<HTMLElement>(null), [doing, setDoing] = useState<Changing | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [said, setSaid] = useState(""), [problem, setProblem] = useState<string | null>(null), empty = !page.has.length;
  function calm() { setSaid(""); setProblem(null); }
  useEffect(() => clearPrint, []);
  const line = (k: string, text: string | null | undefined, words: string) => { const { [k]: _, ...rest } = draft.lines; change({ lines: text === undefined ? rest : { ...rest, [k]: text } }, words); setDoing(null); };
  const save = () => { calm(); if (paper.current && saveFile(fileName(page), paperFile(page, paperOf(paper.current), document.documentElement.lang || "en"), "text/html;charset=utf-8")) setSaid("Saved as a file. It opens in any browser."); else setProblem("The file could not be saved."); };
  const print = async () => { calm(); if (!paper.current) return; if (await printPaper(fileName(page).replace(/\.html$/, ""), paperOf(paper.current)) === "unavailable") setProblem("Printing did not open here. Save the page as a file, and print it from your browser."); };
  const copy = async () => {
    calm();
    const text = pageText(page, healthLabel(page.health)), html = paper.current ? paperPaste(paperOf(paper.current)) : "";
    try {
      if (typeof ClipboardItem === "function" && navigator.clipboard.write) await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]).catch(() => navigator.clipboard.writeText(text));
      else await navigator.clipboard.writeText(text);
      setSaid("Copied. Paste it into a mail or a document.");
    } catch { setProblem("Could not copy the page. Save it as a file instead."); }
  };
  const flip = (id: PartId) => change({ off: draft.off.includes(id) ? draft.off.filter(x => x !== id) : [...draft.off, id] });

  return <section class="stack share" aria-label="Page to share">
    <div class="share-bar"><Select ariaLabel="Which days" value={picked} onChange={v => { calm(); setUndo(null); setPicked(v); }} options={choices.map(c => ({ value: c.id, label: c.label }))} />
      {!empty && <><Button haspopup="menu" expanded={!!menu} onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 4 }); }}>What goes on it</Button>
        <span class="share-out"><Button onClick={() => void copy()}>Copy</Button><Button onClick={() => void print()}>Print</Button><Button kind="primary" icon="download" onClick={save}>Save as a file</Button></span></>}
      {menu && <Popover x={menu.x} y={menu.y} width={230} label="What goes on it" onClose={() => setMenu(null)}>
        {PARTS.filter(x => page.has.includes(x.id)).map(x => <MenuItem key={x.id} check={!draft.off.includes(x.id)} onClick={() => flip(x.id)}>{x.title}</MenuItem>)}
        <MenuSep /><MenuItem check={draft.names} sub="Who wrote each line" onClick={() => change({ names: !draft.names })}>Names</MenuItem></Popover>}
    </div>
    <p class="share-said lab-small muted"><span role="status">{said || undo?.words || ""}</span>{undo && !said && <LinkButton onClick={() => { const u = undo; setUndo(null); setDrafts(d => ({ ...d, [u.period]: u.draft })); onKeep({ period: u.period, start: period.start, draft: u.draft }); }}>Undo</LinkButton>}
      {!said && !undo && !empty && <span>{reading ? "Reading earlier check-ins…" : "Press a line to reword it or leave it out. Only you see this page until you send it."}</span>}</p>
    <ErrorNote error={problem} />
    {older.problem && short && <div class="actions"><ErrorNote error={older.problem} /><Button size="sm" onClick={older.read}>Try again</Button></div>}
    {short && !reading && !older.problem && !more && <p class="muted lab-small">Earlier check-ins of these days could not be read, so they are not on the page.</p>}
    {empty ? (reading ? <p class="muted" role="status">Reading earlier check-ins…</p> : <Empty icon="file" title="Nothing to put on a page yet" sub={`Nobody checked in ${period.label.toLowerCase()}. Choose other days, or come back once there are check-ins.`} />)
      : <div class="share-desk"><style>{PAPER_CSS}</style><Paper box={paper} page={page} onChange={setDoing} onAll={id => change({ all: [...draft.all, id] })} onBack={(x: PagePart) => { const out = new Set(x.out); change({ lines: Object.fromEntries(Object.entries(draft.lines).filter(([k]) => !out.has(k))) }, "They are back on the page."); }} /></div>}
    {doing && ("line" in doing ? <Words title="Change this line" label={doing.what} value={doing.line.text} long={doing.long} onClose={() => setDoing(null)} onSave={v => line(doing.line.key, v, "Reworded.")} onOut={() => line(doing.line.key, null, "Left out.")}
        onFirst={draft.lines[doing.line.key] === undefined ? undefined : () => line(doing.line.key, undefined, "As it was written.")} />
      : "said" in doing ? <Going said={doing.said?.text ?? ""} health={page.health} onClose={() => setDoing(null)} onSave={(health, text) => { change({ health, lines: { ...draft.lines, "health:said": text.trim() || null } }, "Changed."); setDoing(null); }} />
      : <Words title={doing.words === "title" ? "Name the page" : "A few words to open it"} label={doing.words === "title" ? "Name" : "Your words"} value={doing.words === "title" ? page.title : page.opening} long={doing.words === "opening"} onClose={() => setDoing(null)}
          onSave={v => { change({ [doing.words]: v }, "Changed."); setDoing(null); }} onOut={doing.words === "opening" && page.opening ? () => { change({ opening: "" }, "Left out."); setDoing(null); } : undefined} />)}
  </section>;
}

const Press = ({ children, what, onClick }: { children: ComponentChildren; what: string; onClick(): void }) => <button type="button" class="share-press" title={what} onClick={onClick}>{children}</button>;
/** The page itself. What only helps to change it is marked `data-only-here` and is never sent. */
function Paper({ box, page: p, onChange, onAll, onBack }: { box: MutableRef<HTMLElement | null>; page: Page; onChange(c: Changing): void; onAll(id: PartId): void; onBack(p: PagePart): void }) {
  return <article ref={box as MutableRef<HTMLElement>} class="sp">
    <header><h1 dir="auto"><Press what="Name the page" onClick={() => onChange({ words: "title" })}>{p.title}</Press></h1><p class="sp-when">{p.when}</p></header>
    {p.opening ? <p class="sp-open" dir="auto"><Press what="Change these words" onClick={() => onChange({ words: "opening" })}>{p.opening}</Press></p>
      : <p data-only-here="" class="share-add"><LinkButton onClick={() => onChange({ words: "opening" })}>Add a few words to open it</LinkButton></p>}
    {p.healthy && <div class="sp-how" data-k={KIND[p.health]}><strong>{healthLabel(p.health)}</strong>{p.said ? <p dir="auto"><Press what="Change how it is going" onClick={() => onChange({ said: p.said })}>{p.said.text}</Press></p> : <LinkButtonHere onClick={() => onChange({ said: null })} />}</div>}
    {p.parts.map(x => (x.lines.length > 0 || x.goals.length > 0 || x.out.length > 0) && <section key={x.id} data-part={x.id} data-only-here={x.lines.length + x.goals.length ? undefined : ""}><h2>{x.title}</h2>
      {x.goals.length > 0 && <ul class="sp-goals">{x.goals.map(g => <li key={g.key} class="sp-goal"><b dir="auto"><Press what="Change this goal" onClick={() => onChange({ line: { key: g.key, text: g.title }, what: "Goal", long: false })}>{g.title}</Press></b>
        <p class="sp-num"><span>{g.now}</span>{g.aim && ` ${g.aim}`}</p>{g.bar && <span class="sp-bar" aria-hidden="true"><i style={{ width: `${Math.round(g.share * 100)}%` }} /></span>}
        {(g.moved || g.sure || g.ended || g.who) && <p class="sp-meta">{g.ended && <span class="sp-sure">{g.ended}</span>}{g.sure && <span class="sp-sure" data-k={g.sure === "likely" ? "ok" : g.sure === "maybe" ? "warn" : "bad"}>{`${sureOf(g.sure).label} in time`.replace("Not sure in time", "Not sure yet")}</span>}{g.moved && <span>{g.moved}</span>}{g.who && <span>{g.who}</span>}</p>}</li>)}</ul>}
      {x.lines.length > 0 && <ul class="sp-lines">{x.lines.map(l => <li key={l.key}><span dir="auto"><Press what="Change this line" onClick={() => onChange({ line: l, what: "Words", long: true })}>{l.text}</Press></span>{l.note && <span class="sp-note"> {l.note}</span>}{l.more.length > 0 && <ul>{l.more.map((m, i) => <li key={i} dir="auto">{m}</li>)}</ul>}</li>)}</ul>}
      {x.hidden > 0 && <p class="sp-more">{`And ${x.hidden} more.`}<span data-only-here=""> <LinkButton onClick={() => onAll(x.id)}>Put them all on the page</LinkButton></span></p>}
      {x.out.length > 0 && <p data-only-here="" class="sp-more">{x.out.length === 1 ? "1 is left out." : `${x.out.length} are left out.`} <LinkButton onClick={() => onBack(x)}>{x.out.length === 1 ? "Put it back" : "Put them back"}</LinkButton></p>}
    </section>)}
    <footer><p>{p.from}</p></footer>
  </article>;
}
const LinkButtonHere = ({ onClick }: { onClick(): void }) => <span data-only-here=""><LinkButton onClick={onClick}>Change it, or say more</LinkButton></span>;

function Words({ title, label, value, long, onClose, onSave, onOut, onFirst }: { title: string; label: string; value: string; long: boolean; onClose(): void; onSave(v: string): void; onOut?(): void; /** Back to the words it had. */ onFirst?(): void }) {
  const [text, setText] = useState(value), ready = !!text.trim() || (label === "Your words" && !!value), save = () => { if (ready) onSave(text.trim()); };
  return <Dialog title={title} width={480} typed={text} onClose={onClose} footer={<>{onOut && <Button class="share-leave" kind="ghost" onClick={onOut}>Leave it out</Button>}<Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={save}>Save</Button></>}>
    <div class="goal-form">{long ? <TextArea label={label} rows={3} value={text} onInput={setText} /> : <Field label={label} value={text} onInput={setText} onEnter={save} />}
      {onFirst && <p class="muted lab-small">You changed this. <LinkButton onClick={onFirst}>Use the words it had</LinkButton></p>}</div></Dialog>;
}
function Going({ said, health: first, onClose, onSave }: { said: string; health: Health; onClose(): void; onSave(h: Health, text: string): void }) {
  const [health, setHealth] = useState(first), [text, setText] = useState(said);
  return <Dialog title="How it is going" width={480} typed={[health, text]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => onSave(health, text)}>Save</Button></>}>
    <div class="goal-form"><Segmented<Health> kind="choice" label="How it is going" value={health} onChange={setHealth} items={HEALTHS.map(value => ({ value, label: healthLabel(value) }))} />
      <TextArea label="A few words about it, if you like" rows={3} value={text} onInput={setText} /></div></Dialog>;
}
