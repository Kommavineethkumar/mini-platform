// The recordings library: record, find and open. One recording is Player.tsx's (`OneRecording`).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Dialog, Field, Icon, IconButton, LinkButton, MenuItem, MenuSep, personActed, Popover, SearchField, settle, SETTLE_SM, Spinner, useListMotion } from "@mini/kit";
import { recordingGoesTo, chooseEngine, type SpeechProvider } from "../core/providers";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import type { VoiceView } from "../ui/useVoice";
import { addMore, clock, lasts, MAX_BYTES, megabytes, nameFor, nameOf, type Recording, textState, TITLE_MAX } from "./model";
import { OneRecording } from "./OneRecording";
import { RecordCard } from "./Record";
import { around, findIn, type Found } from "./search";
import { type Recordings, useRecordings } from "./useRecordings";
import { SmallWave } from "./Wave";
import "./recordings.css";

/** What to show, and where in it: a moment, and what was looked for. */
export interface Open { id: string; at?: number; query?: string }

export const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
const HITS_SHOWN = 3;

/** "Today", "Yesterday", "Last 7 days", "October" or "October 2025". */
export function dayGroup(at: number, now: number): string {
  const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }, days = Math.round((day(now) - day(at)) / 86_400_000), d = new Date(at);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Last 7 days";
  return d.toLocaleDateString(undefined, { month: "long", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

export function RecordingsPage({ v, host, cfg, rec, open, onOpen }: { v: VoiceView; host: Pick<Host, "speech">; cfg: VoiceSettings; rec: Recordings; open: Open | null; onOpen: (o: Open | null) => void }) {
  const [providers, setProviders] = useState<SpeechProvider[] | null>(null), [query, setQuery] = useState(""), [renaming, setRenaming] = useState<Recording | null>(null);
  useEffect(() => { let live = true; void host.speech().then((c) => { if (live) setProviders(c.listeners); }, () => { if (live) setProviders([]); }); return () => { live = false; }; }, [cfg.provider, cfg.language]);
  const sentTo = providers && chooseEngine(cfg, providers, false).engine === "none" ? null : providers ? recordingGoesTo(cfg, providers, false) : "";
  const page = useRef<HTMLDivElement>(null), was = useRef(open?.id);
  const r = open ? rec.list.find((x) => x.id === open.id) : undefined;
  useEffect(() => {
    if (was.current === open?.id) return;
    const from = was.current;
    was.current = open?.id;
    const el = page.current?.firstElementChild;
    if (el instanceof HTMLElement && personActed()) settle(el, SETTLE_SM);
    // Back in the list the keyboard is on the recording that was open.
    if (!open && from) (page.current?.querySelector<HTMLElement>(`[data-flip-key="${from}"] .rc-open`) ?? page.current?.querySelector<HTMLElement>(".rc-tools input"))?.focus({ preventScroll: true });
  }, [open?.id]);
  const remove = async (x: Recording) => { if (open?.id === x.id) onOpen(null); await rec.remove(x); };
  // The recorder is at the top of the list, so more of a recording is recorded there, wherever it was asked for.
  const [asked, setAsked] = useState(0);
  const more = async (x: Recording) => {
    if (open) { was.current = undefined; onOpen(null); }
    if (!(await rec.ask("start", x.id))) mini.ui.toastError("Voice did not answer. Try again in a moment.");
    setAsked((n) => n + 1);
  };
  useEffect(() => {
    const card = asked ? page.current?.querySelector<HTMLElement>(".rc-record") : null;
    card?.scrollIntoView?.({ block: "nearest" });
    card?.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  }, [asked]);
  const rename = renaming && <Rename r={renaming} onClose={() => setRenaming(null)} onSave={async (title) => { if (await rec.change(renaming, (m) => ({ ...m, title }))) setRenaming(null); }} />;
  if (open && r && rec.library) {
    return <div ref={page} class="rc-page"><OneRecording key={r.id} r={r} t={rec.transcripts.get(r.id)} rec={rec} library={rec.library} sentTo={sentTo} open={open} onBack={() => onOpen(null)} onMore={() => void more(r)} onRename={() => setRenaming(r)} onRemove={() => void remove(r)} />{rename}</div>;
  }
  return (
    <div ref={page} class="rc-page">
      <div class="vbody rc-list-page">
        {open && !r && rec.read === "ready" && rec.now.id !== open.id && <Banner role="status" onDismiss={() => onOpen(null)}>That recording is no longer kept in Voice.</Banner>}
        <RecordCard v={v} rec={rec} sentTo={sentTo} first={rec.read === "ready" && !rec.list.length} onOpen={(id) => onOpen({ id })} />
        {rec.read === "failed" && <Banner tone="warn" role="alert" action={<Button size="sm" onClick={rec.again}>Try again</Button>}>Your recordings could not be read. They are still kept.</Banner>}
        {rec.read === "loading" && <div class="note" role="status"><Spinner size={14} /><span>Loading your recordings…</span></div>}
        {rec.read === "ready" && <Shelf rec={rec} sentTo={sentTo} query={query} onQuery={setQuery} onOpen={onOpen} onMore={(x) => void more(x)} onRename={setRenaming} onRemove={(x) => void remove(x)} />}
      </div>
      {rename}
    </div>
  );
}

function Shelf({ rec, sentTo, query, onQuery, onOpen, onMore, onRename, onRemove }: { rec: Recordings; sentTo: string | null; query: string; onQuery: (q: string) => void; onOpen: (o: Open) => void; onMore: (r: Recording) => void; onRename: (r: Recording) => void; onRemove: (r: Recording) => void }) {
  const list = rec.list.filter((r) => r.id !== rec.now.id || rec.now.phase === "off"), now = Date.now();
  const found = useMemo(() => (query.trim() ? findIn(list.map((r) => ({ id: r.id, name: nameOf(r), words: rec.transcripts.get(r.id)?.words ?? [], marks: r.marks })), query) : null), [query, rec.list, rec.transcripts, rec.now.id]);
  const ul = useRef<HTMLDivElement>(null);
  useListMotion(ul, list.map((r) => r.id));
  const undo = rec.gone && <p class="un-said sub mini-settle-sm" role="status"><span>Deleted “{nameOf(rec.gone)}”.</span> <LinkButton size="inline" onClick={() => void rec.putBack()}>Undo</LinkButton></p>;
  if (!list.length) {
    return <>
      {undo}
      {rec.now.phase === "off" && !undo && <ul class="rc-why-list" aria-label="What you can do with a recording">
        <li><Icon name="play" size={16} /><span><b>Listen and read along</b>The words light up as they are said. Press one to go there.</span></li>
        <li><Icon name="search" size={16} /><span><b>Find what was said</b>Search every recording, and open it at that moment.</span></li>
        <li><Icon name="edit" size={16} /><span><b>Keep the good parts</b>Highlight a passage, or send it to Notes or Board.</span></li>
      </ul>}
    </>;
  }
  // One is written down where it is opened; several, as after days without a speech model, need not be opened one by one.
  const waiting = list.filter((r) => textState(r) !== "written" && !rec.now.writing.includes(r.id)), many = waiting.length > 1 && rec.now.phase === "off";
  const writeAll = async () => {
    ul.current?.querySelector<HTMLElement>(".rc-open")?.focus({ preventScroll: true });
    for (const r of waiting) if (!(await rec.ask("write", r.id))) { mini.ui.toastError("Voice did not answer. Try again in a moment."); return; }
  };
  const total = list.reduce((a, r) => a + r.ms, 0), size = rec.list.reduce((a, r) => a + r.size, 0);
  let group = "";
  return (
    <>
      <div class="rc-tools"><SearchField label="Search your recordings" placeholder="Search what was said" value={query} onInput={onQuery} /></div>
      {undo}
      {many && !found && <p class="un-said sub" role="status"><span>{waiting.length} recordings are not written down yet.{sentTo === null ? " That needs a speech model." : sentTo ? ` Their sound goes to ${sentTo} for that.` : ""}</span> <LinkButton size="inline" onClick={() => (sentTo === null ? openModels() : void writeAll())}>{sentTo === null ? "Open Models" : "Write them all down"}</LinkButton></p>}
      {found ? <Results found={found} rec={rec} query={query} onOpen={onOpen} /> : (
        <div ref={ul} class="rc-shelf" role="list">
          {list.map((r) => {
            const g = dayGroup(r.at, now), head = g !== group;
            group = g;
            return [head && <h3 key={`g-${g}`} class="cap rc-group">{g}</h3>, <Row key={r.id} r={r} words={rec.transcripts.get(r.id)?.words.slice(0, 24).map((w) => w.text).join(" ") ?? ""} writing={rec.now.writing.includes(r.id)} going={rec.now.phase !== "off"} onOpen={() => onOpen({ id: r.id })} onMore={() => onMore(r)} onRename={() => onRename(r)} onRemove={() => onRemove(r)} />];
          })}
        </div>
      )}
      {!found && <p class="sub rc-foot">{lasts(total)} kept on this computer, {megabytes(size)} of {megabytes(MAX_BYTES)}. Mini deletes a recording when it is as old as you keep transcripts, 30 days unless you changed that in Settings. Export what you want to keep longer.</p>}
    </>
  );
}

function Row({ r, words, writing, going, onOpen, onMore, onRename, onRemove }: { r: Recording; words: string; writing: boolean; /** Something is being recorded. */ going: boolean; onOpen: () => void; onMore: () => void; onRename: () => void; onRemove: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), state = textState(r), name = nameOf(r), add = menu && addMore(r, going, Date.now());
  const when = r.title ? new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const act = (fn: () => void) => () => { setMenu(null); fn(); };
  return (
    <div class="rc-row" role="listitem" data-flip-key={r.id} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <button type="button" class="rc-open" onClick={onOpen}>
        <SmallWave r={r} />
        <span class="rc-what">
          <span class="rc-name" dir="auto">{name}</span>
          <span class="rc-begin" dir="auto">{writing ? "Being written down…" : words || (state === "written" ? "Nobody speaks in it." : state === "failed" ? "Not written down. Open it to try again." : "Not written down yet.")}</span>
        </span>
        <span class="rc-meta num"><span>{clock(r.ms)}</span>{(when || r.marks.length > 0) && <span class="faint">{r.marks.length > 0 ? `${r.marks.length} highlight${r.marks.length === 1 ? "" : "s"}` : when}</span>}</span>
      </button>
      <IconButton icon="more" label={`More for “${name}”`} haspopup="menu" expanded={!!menu} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.right - 200, y: b.bottom + 4 }); }} />
      {menu && <Popover x={menu.x} y={menu.y} width={200} label={`More for ${name}`} onClose={() => setMenu(null)}>
        <MenuItem icon="play" onClick={act(onOpen)}>Open</MenuItem>
        {add && <MenuItem icon="mic" disabled={!!add.why} sub={add.why || undefined} onClick={act(onMore)}>Record more</MenuItem>}
        <MenuItem icon="edit" onClick={act(onRename)}>Rename…</MenuItem>
        <MenuSep />
        <MenuItem icon="trash" danger onClick={act(onRemove)}>Delete</MenuItem>
      </Popover>}
    </div>
  );
}

function Results({ found, rec, query, onOpen }: { found: Found[]; rec: Recordings; query: string; onOpen: (o: Open) => void }) {
  const [all, setAll] = useState<ReadonlySet<string>>(new Set()), hits = found.reduce((a, f) => a + f.hits.length, 0);
  useEffect(() => setAll(new Set()), [query]);
  if (!found.length) return <p class="sub rc-none" role="status">Nothing in your recordings has “{query.trim()}”. {rec.list.some((r) => textState(r) !== "written") ? "Some are not written down yet." : "Try fewer or other words."}</p>;
  return (
    <div class="rc-found">
      <p class="sub" role="status">{hits ? `Said ${hits === 1 ? "once" : `${hits} times`} in ${found.filter((f) => f.hits.length).length === 1 ? "one recording" : `${found.filter((f) => f.hits.length).length} recordings`}` : `In ${found.length === 1 ? "one recording" : `${found.length} recordings`}`}</p>
      {found.map((f) => {
        const r = rec.list.find((x) => x.id === f.id), words = rec.transcripts.get(f.id)?.words ?? [];
        if (!r) return null;
        const shown = all.has(f.id) ? f.hits : f.hits.slice(0, HITS_SHOWN);
        return (
          <section key={f.id} class="rc-result" aria-label={nameOf(r)}>
            <button type="button" class="rc-result-t" onClick={() => onOpen({ id: f.id, query })}><span class="ell" dir="auto">{f.name ? <mark>{nameOf(r)}</mark> : nameOf(r)}</span><span class="faint num">{clock(r.ms)}</span></button>
            {shown.map((h) => { const [a, b, c] = around(words, h); return <button type="button" key={h.from} class="rc-hitline" onClick={() => onOpen({ id: f.id, at: h.at, query })}><span class="rc-at num">{clock(h.at)}</span><span dir="auto">{a} <mark>{b}</mark> {c}</span></button>; })}
            {f.marks.map((m) => <button type="button" key={m.id} class="rc-hitline" onClick={() => onOpen({ id: f.id, at: m.start })}><span class="rc-at num">{clock(m.start)}</span><span dir="auto"><span class="faint">Your note:</span> {m.note}</span></button>)}
            {f.hits.length > shown.length && <LinkButton size="inline" onClick={() => setAll((s) => new Set(s).add(f.id))}>Show {f.hits.length - shown.length} more</LinkButton>}
          </section>
        );
      })}
    </div>
  );
}

function Rename({ r, onSave, onClose }: { r: Recording; onSave: (title: string) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState(r.title), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); await onSave(title.trim().slice(0, TITLE_MAX)); setBusy(false); };
  return (
    <Dialog title="Rename recording" width={400} typed={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>Save</Button></>}>
      <Field label="Name" value={title} placeholder={nameFor(r.at)} onInput={setTitle} onEnter={() => void save()} hint="Left empty, it goes by its day and time." />
    </Dialog>
  );
}

/** The library with its own reading of what is kept: what Voice's own view shows under Recordings. */
export function RecordingsHome({ v, host, cfg, open, onOpen }: { v: VoiceView; host: Pick<Host, "speech">; cfg: VoiceSettings; open: Open | null; onOpen: (o: Open | null) => void }) {
  return <RecordingsPage v={v} host={host} cfg={cfg} rec={useRecordings(v)} open={open} onOpen={onOpen} />;
}
