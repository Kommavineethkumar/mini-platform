// "Take notes beside this" (view `beside`): Notes next to the page or PDF a person is reading, with a strip that says which
// note its words go to, and lets them choose another or stop. The first time, with no note that quotes the place yet, a note
// named after it is made at once; when some do, they are offered first. Nothing of the page is read here: the Browser and the
// Reader hand over its name and address, and later the words the person chose to add (serve.ts, or here for a team's note).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, LinkButton, ListRow, Spinner, ago } from "@mini/kit";
import { App } from "../App";
import { explain } from "../api";
import { aboutSections, aboutSubject, type AboutRow, type AboutSection } from "../about/match";
import { NotePicker } from "../capture/CaptureView";
import type { CaptureStore, Target } from "../capture/store";
import { titleOf, type NoteView } from "../core";
import { BESIDE_KEY, addPassage, newNoteText, notebookFor, notebooksOf, notebooksOver, noteTitleFor, readingOf, takeOut, withNotebook, withoutNotebook, type Landed, type Notebook, type Reading } from "./model";
import { usePort, type NotesPort } from "./port";
import { TableStep, tableAsked } from "../readtable/TableStep";
import "../capture/capture.css";
import "./beside.css";

/** A hand-off older than this is the pane's own params coming back after a restart: nothing is made or added again for it. */
const FRESH_MS = 60_000;
/** The button of the toast after an add; its press comes back as `command toast.action`. */
export const UNDO_ADD = "Undo add";

interface Asked { reading: Reading; fresh: boolean; add?: string }
export function askedOf(params: unknown, now = Date.now()): Asked | null {
  const p = (typeof params === "object" && params !== null ? params : {}) as { at?: unknown; add?: unknown };
  const reading = readingOf(p);
  if (!reading) return null;
  const fresh = typeof p.at === "number" && Math.abs(now - p.at) < FRESH_MS;
  return { reading, fresh, ...(fresh && typeof p.add === "string" && p.add.trim() ? { add: p.add } : {}) };
}

type Step = { is: "wait" | "off" } | { is: "choose"; quoting: AboutRow[]; from: Notebook | null } | { is: "on"; note: Notebook };

/** Throws when the choices cannot be read, before anything is made for a new one. */
const read = async (): Promise<Notebook[]> => { const stored = await mini.kv.get(BESIDE_KEY); notebooksOver(stored, []); return notebooksOf(stored); };
const write = async (change: (all: Notebook[]) => Notebook[]): Promise<void> => { const stored = await mini.kv.get(BESIDE_KEY); await mini.kv.set(BESIDE_KEY, notebooksOver(stored, change(notebooksOf(stored)))); };
const noun = (r: Reading): string => (r.url ? "page" : "PDF");
const say = (text: string, action?: string) => { try { if (action) mini.ui.toast(text, action); else mini.ui.toast(text); } catch { /* not hosted */ } };

/** The notes that quote or cite it already, the last changed first. */
async function quotingNotes(r: Reading, port: NotesPort): Promise<AboutRow[]> {
  const params = r.url ? { url: r.url, title: r.title } : { path: r.path, title: r.title }, subject = aboutSubject(params);
  if (!subject) return [];
  const found: AboutSection[] = port.home.room ? aboutSections(await port.store().list(), subject)
    : ((await mini.call("notes.about.v1", params)) as { sections?: AboutSection[] }).sections ?? [];
  return found.filter((s) => s.id === "clips" || s.id === "cites").flatMap((s) => s.notes).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
}

export function BesideView() {
  const [asked, setAsked] = useState<Asked | null>(() => askedOf(mini.view?.params));
  const [step, setStep] = useState<Step>({ is: asked ? "wait" : "off" });
  // A reading table (labs) to start, or words for one: a step of its own over the notes, with no note chosen for the page.
  const [table, setTable] = useState(() => tableAsked(mini.view?.params));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const port = usePort(), portNow = useRef(port);
  portNow.current = port;
  const turn = useRef(0);
  /** Words that wait for the person to choose the note they go to. */
  const waiting = useRef<string | undefined>(undefined);
  const undo = useRef<{ id: string; title: string; landed: Landed } | null>(null);
  const home = port ? JSON.stringify([port.home.room, port.home.project, port.home.readOnly]) : null;

  useEffect(() => mini.on("command", ({ name, args }) => {
    if (name === "view.params") { const next = askedOf(args); setError(null); setTable(tableAsked(args)); setAsked(next); if (!next) setStep({ is: "off" }); }
    else if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO_ADD) void takeBack();
  }), []);

  const keep = async (r: Reading, p: NotesPort, noteId: string, title: string, made?: string): Promise<Notebook> => {
    const n: Notebook = { key: r.key, noteId, title, at: Date.now(), ...(p.home.room ? { room: true as const } : {}), ...(p.home.team ? { team: p.home.team } : {}), ...(p.home.room && p.home.project ? { project: p.home.project } : {}), ...(made ? { made } : {}) };
    await write((all) => withNotebook(all, n));
    return n;
  };
  const make = async (r: Reading, p: NotesPort): Promise<Notebook> => {
    const text = newNoteText(r), { id } = await p.store().create(text, false, p.workspace());
    const n = await keep(r, p, id, noteTitleFor(r), text.trim());
    await p.open(id);
    return n;
  };
  /** The note that was made for this reading and has nothing in it but its name goes when it is not used after all. */
  const tidy = async (was: Notebook | null, p: NotesPort): Promise<boolean> => {
    if (!was?.made) return false;
    const text = (await p.store().list()).find((n: NoteView) => n.id === was.noteId)?.text;
    if (text?.trim() !== was.made) return false;
    return (await p.store().remove(was.noteId, p.workspace())) !== false;
  };

  /** Words that come here: a team's note is not the worker's to write (serve.ts answered `view`), or a note is chosen first. */
  const addHere = async (r: Reading, n: Notebook, p: NotesPort) => {
    const words = waiting.current;
    waiting.current = undefined;
    if (!words) return;
    let landed: Landed | null = null;
    const done = await p.change(n.noteId, (text) => { const put = addPassage(text, r, words, !!p.home.team); landed = put?.landed ?? null; return put?.text ?? null; });
    if (!done || !landed) { say(`These words are in “${n.title}” already`); return; }
    undo.current = { id: n.noteId, title: n.title, landed };
    if (n.made) await keep(r, p, n.noteId, n.title);
    say(`Added to “${n.title}”`, UNDO_ADD);
  };
  const takeBack = async () => {
    const u = undo.current, p = portNow.current;
    undo.current = null;
    if (!u || !p) return;
    try {
      const out = await p.change(u.id, (text) => takeOut(text, u.landed));
      say(out ? `Taken back out of “${u.title}”` : `“${u.title}” was changed since, so the words stay in it`);
    } catch (e) { say(explain(e)); }
  };

  const settle = useCallback(async (a: Asked, p: NotesPort) => {
    const mine = ++turn.current, live = () => mine === turn.current;
    waiting.current = a.add;
    try {
      const had = notebookFor(await read(), a.reading.key, p.home);
      if (had && await p.open(had.noteId)) {
        const title = titleOf((await p.store().list()).find((n: NoteView) => n.id === had.noteId)?.text ?? had.title);
        const n = title === had.title ? had : { ...had, title };
        if (n !== had) await write((all) => withNotebook(all, n));
        if (!live()) return;
        setStep({ is: "on", note: n });
        await addHere(a.reading, n, p);
        return;
      }
      const quoting = p.home.readOnly ? [] : await quotingNotes(a.reading, p).catch(() => []);
      if (!live()) return;
      if (p.home.readOnly || quoting.length || had || !a.fresh) { setStep({ is: "choose", quoting, from: null }); return; }
      const n = await make(a.reading, p);
      if (!live()) return;
      setStep({ is: "on", note: n });
      await addHere(a.reading, n, p);
    } catch (e) { if (live()) { setError(explain(e)); setStep((s) => (s.is === "wait" ? { is: "choose", quoting: [], from: null } : s)); } }
  }, []);
  // asked again only for another page, or where the notes themselves are others
  useEffect(() => { if (asked && portNow.current) void settle(asked, portNow.current); }, [asked, home]);

  const act = async (fn: (r: Reading, p: NotesPort) => Promise<void>) => {
    const p = portNow.current;
    if (!asked || !p || busy) return;
    setBusy(true); setError(null);
    try { await fn(asked.reading, p); } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };
  const was = step.is === "choose" ? step.from : null;
  const pick = (id: string, title: string) => act(async (r, p) => {
    if (!await p.open(id)) { setError("That note could not be opened. Choose another one."); return; }
    const n = await keep(r, p, id, title);
    if (was && was.noteId !== id) await tidy(was, p);
    setStep({ is: "on", note: n });
    await addHere(r, n, p);
  });
  const startNew = () => act(async (r, p) => { const n = await make(r, p); await tidy(was, p); setStep({ is: "on", note: n }); await addHere(r, n, p); });
  const change = () => act(async (r, p) => { if (step.is === "on") setStep({ is: "choose", from: step.note, quoting: (await quotingNotes(r, p).catch(() => [])).filter((n) => n.id !== step.note.noteId) }); });
  const stop = () => act(async (r, p) => {
    if (step.is !== "on") return;
    await write((all) => withoutNotebook(all, r.key, p.home));
    const gone = await tidy(step.note, p);
    setStep({ is: "off" }); setAsked(null);
    if (gone) { say("Stopped. The empty note is in Trash."); mini.ui.close?.(); return; }
    say(`Stopped. Words from this ${noun(r)} are no longer added to “${step.note.title}”.`);
    // The pane is that note's from now on, after a restart too.
    mini.ui.openView({ view: "beside", params: { noteId: step.note.noteId } });
  });

  const choosing = step.is === "choose", r = asked?.reading;
  return (
    <div class="beside mini-root">
      {r && step.is === "on" && <Strip reading={r} note={step.note} port={port} busy={busy} error={error} onChange={() => void change()} onStop={() => void stop()} />}
      {r && step.is === "wait" && <div class="beside-strip" role="status"><Spinner /><span class="muted">Opening your notes</span></div>}
      {r && choosing && port && (
        <Choose reading={r} port={port} quoting={step.quoting} from={step.from} busy={busy} error={error} onPick={pick} onNew={() => void startNew()} onKeep={() => { if (step.from) { setError(null); setStep({ is: "on", note: step.from }); } }} />
      )}
      {table && (port ? <TableStep asked={table} port={port} onDone={() => setTable(null)} /> : <div class="beside-strip" role="status"><Spinner /><span class="muted">Opening your notes</span></div>)}
      <div class="beside-notes" hidden={choosing || (table?.is === "start" && !!port)}><App /></div>
    </div>
  );
}

function Strip({ reading, note, port, busy, error, onChange, onStop }: { reading: Reading; note: Notebook; port: NotesPort | null; busy: boolean; error: string | null; onChange(): void; onStop(): void }) {
  const there = port?.openId === note.noteId;
  return (
    <section class="beside-strip" aria-label="Notes beside what you read">
      <Icon name={reading.url ? "globe" : "reader"} size={14} />
      <div class="beside-what">
        <div class="beside-title" title={reading.title}>{reading.title}</div>
        <div class="beside-how">
          {there ? <span>{reading.url ? "Select words on the page, then right-click to add them here." : "Select words in the PDF to add them here."}</span>
            : <span>Words go to <LinkButton size="inline" onClick={() => void port?.open(note.noteId)}>{note.title || "Untitled"}</LinkButton></span>}
          {note.team && <span class="beside-team"><Icon name="users" size={12} />Shared with everyone in {note.team}</span>}
        </div>
        {error && <div class="beside-error" role="alert">{error}</div>}
      </div>
      <Button size="sm" onClick={onChange} disabled={busy}>Change note</Button>
      <Button size="sm" kind="ghost" onClick={onStop} disabled={busy}>Stop</Button>
    </section>
  );
}

function Choose({ reading, port, quoting, from, busy, error, onPick, onNew, onKeep }: { reading: Reading; port: NotesPort; quoting: AboutRow[]; from: Notebook | null; busy: boolean; error: string | null; onPick(id: string, title: string): Promise<void>; onNew(): void; onKeep(): void }) {
  const { team, readOnly } = port.home, room = port.home.room;
  // Another list only where the notes themselves are others. The note in use now and the ones above are not listed again.
  const skip = [from?.noteId, ...quoting.map((n) => n.id)].join(" ");
  const store = useMemo((): Pick<CaptureStore, "recent" | "search"> => {
    const target = (n: NoteView): Target => ({ id: n.id, title: titleOf(n.text), text: n.text, updatedAt: n.updatedAt });
    return {
      recent: async (limit = 30) => (await port.store().list()).filter((n) => !skip.split(" ").includes(n.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit).map(target),
      search: async (query, limit = 20) => (await port.store().search(query)).filter((n) => !skip.split(" ").includes(n.id)).slice(0, limit).map(target),
    };
  }, [room, team, skip]);
  const [others, setOthers] = useState(false);
  useEffect(() => { void store.recent(1).then((l) => setOthers(l.length > 0), () => setOthers(true)); }, [store]);
  return (
    <div class="capture beside-choose">
      <header class="capture-head">
        <h1>Take notes beside this {noun(reading)}</h1>
        <h2 class="capture-title">{reading.title}</h2>
      </header>
      {team && !readOnly && <p class="capture-notice capture-fine beside-team"><Icon name="users" size={14} /><span>Notes here are shared with everyone in {team}.{reading.path ? " They see the PDF's title and page, not where it is on your computer." : ""}</span></p>}
      {error && <div class="capture-error" role="alert"><Icon name="warn" size={12} /><span>{error}</span></div>}
      {readOnly ? <p class="capture-notice capture-fine">You can only view the notes{team ? ` of ${team}` : " here"}, so nothing can be added to them.</p> : <>
        {quoting.length > 0 && (
          <section class="capture-group" aria-label={`Notes that quote this ${noun(reading)}`}>
            <p class="capture-one">Already quotes this {noun(reading)}</p>
            <div class="beside-rows">{quoting.map((n) => <ListRow key={n.id} size="sm" lead={<Icon name="note" size={14} />} title={n.title} meta={ago(n.updatedAt)} disabled={busy} onClick={() => void onPick(n.id, n.title)} />)}</div>
          </section>
        )}
        <div class="capture-actions beside-new">
          <Button kind="primary" icon="plus" onClick={onNew} disabled={busy}>New note</Button>
          {from && <Button kind="ghost" onClick={onKeep}>Keep “{from.title.length > 30 ? `${from.title.slice(0, 29).trimEnd()}…` : from.title}”</Button>}
        </div>
        {others && (
          <section class="capture-group" aria-label="Another note">
            <p class="capture-one">Another note</p>
            <NotePicker store={store} value={null} onPick={(t) => { if (t) void onPick(t.id, t.title); }} disabled={busy} />
          </section>
        )}
      </>}
    </div>
  );
}
