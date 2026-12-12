// "Kept about this": Notes' panel beside another app (view `about`, in the `sidebar-panel` slot). It names the thing in
// front of the person, lists what is already kept about it, and takes a jotted note that links back to it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Empty, ErrorNote, Icon, Skeleton, TextArea, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { NoteRow } from "../NoteRow";
import type { NoteView } from "../core";
import { jotInput, jotSaved, subjectDetail, type AboutRow, type AboutSection, type AboutSubject } from "./match";
import { viewSubject } from "./source";
import { createJot, lookupAbout } from "./sources";
import "./about.css";

export const ABOUT_VIEW = "about";
export const ABOUT_TITLE = "Kept about this";
/** A jotted note is a few lines: long enough for a thought, far under a note's own limit. */
export const JOT_MAX = 20_000;

const SUBJECT_ICON: Readonly<Record<AboutSubject["kind"], string>> = { page: "globe", chat: "agent", document: "file" };

/** What an empty panel says would show here, per kind of subject. */
export const EMPTY_WORDS: Readonly<Record<AboutSubject["kind"], { title: string; sub: string }>> = {
  page: { title: "Nothing kept about this page yet", sub: "Clips you save from this page, notes that cite it and other things kept from this site show here." },
  chat: { title: "Nothing kept from this chat yet", sub: "Notes this chat makes and notes you jot about it show here." },
  document: { title: "Nothing kept about this document yet", sub: "Notes that cite this document show here." },
};

/** A section's row as the list row draws it: the snippet stands in for the text, which the panel never holds. */
const asNote = (r: AboutRow): NoteView & { snippet: string } => ({ ...r, text: "" });

type Loaded = { for: AboutSubject; sections: AboutSection[] } | null;

export function AboutPanel() {
  const [subject, setSubject] = useState<AboutSubject | null>(() => viewSubject(mini.view?.params));
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState("");
  const [jotError, setJotError] = useState<string | null>(null);
  const subjectRef = useRef(subject);
  subjectRef.current = subject;
  /** Counts lookups, so an answer that comes back after a newer one was asked for is dropped. */
  const asked = useRef(0);
  const body = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const s = subjectRef.current;
    if (!s) return;
    const mine = ++asked.current;
    setLoading(true);
    try {
      const sections = await lookupAbout(s);
      if (mine !== asked.current) return;
      setLoaded({ for: s, sections }); setError(null);
    } catch (e) {
      if (mine !== asked.current) return;
      setError(explain(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, []);

  // A new subject: what was listed for the last one goes at once, so one page's notes never sit under another's name.
  useEffect(() => { setLoaded(null); setError(null); setSaid(""); setJotError(null); void load(); }, [subject]);

  useEffect(() => {
    // The app beside the panel asks again (another page, another chat): `command view.params` (CONTRACT § 5).
    const offParams = mini.on("command", ({ name, args }) => {
      if (name !== "view.params") return;
      const next = viewSubject(args);
      if (next) setSubject(next);
    });
    // Notes change while the panel is out of sight (a clip saved from the page beside it): ask again on the way back.
    const offVis = mini.on("visibility", (v) => { if (v) void load(); });
    const offCtx = mini.on("context", () => { setLoaded(null); void load(); });
    const onFocus = () => { void load(); };
    window.addEventListener("focus", onFocus);
    return () => { offParams(); offVis(); offCtx(); window.removeEventListener("focus", onFocus); };
  }, []);

  useEffect(() => { try { mini.ui?.setTitle?.(ABOUT_TITLE, subject?.title); } catch { /* not hosted */ } }, [subject]);

  const open = useCallback((note: NoteView) => {
    mini.ui.openView({ view: "main", params: { noteId: note.id } });
  }, []);

  // Arrow keys walk the rows across sections; Home and End go to the first and the last. Each row is a Tab stop too.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onRowKey = (e: KeyboardEvent) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      const rows = [...el.querySelectorAll<HTMLElement>("button.item")];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      if (at < 0) return;
      const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
      const row = rows[to];
      if (!row) return;
      e.preventDefault();
      row.focus();
    };
    el.addEventListener("keydown", onRowKey);
    return () => el.removeEventListener("keydown", onRowKey);
  }, [!subject]);

  const save = async () => {
    const s = subjectRef.current;
    const text = draft.trim();
    if (!s || !text || saving) return;
    setSaving(true); setSaid(""); setJotError(null);
    try {
      await createJot(jotInput(s, text), mini.context?.workspace);
      setDraft(""); setSaid(jotSaved(s));
      void load();
    } catch (e) {
      setJotError(explain(e));
    } finally {
      setSaving(false);
    }
  };

  const slow = useDelayed(loading && !loaded);

  if (!subject) {
    return (
      <div class="notes about mini-root">
        <header class="about-head"><h2>{ABOUT_TITLE}</h2></header>
        <div class="about-body"><Empty icon="note" title="Nothing to look up" sub="Open this from a web page, an Agent chat or a document to see what you kept about it." /></div>
      </div>
    );
  }

  const sections = loaded?.for === subject ? loaded.sections : null;
  const words = EMPTY_WORDS[subject.kind];
  return (
    <div class="notes about mini-root">
      <header class="about-head">
        <h2>{ABOUT_TITLE}</h2>
        <div class="about-card">
          <span class="about-icon"><Icon name={SUBJECT_ICON[subject.kind]} size={15} /></span>
          <div class="what">
            <div class="t" title={subject.title}>{subject.title}</div>
            <div class="d" title={subjectDetail(subject)}>{subjectDetail(subject)}</div>
          </div>
        </div>
      </header>
      <div class="about-body" ref={body} aria-busy={loading && !sections ? "true" : undefined}>
        {error && <div class="about-error"><ErrorNote error={error} /><Button size="sm" onClick={() => void load()}>Try again</Button></div>}
        {!sections && !error && slow && <div class="about-wait" role="status" aria-label="Looking in Notes"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>}
        {sections && !sections.length && !error && <Empty icon="note" title={words.title} sub={words.sub} />}
        {sections?.map((sec) => (
          <section key={sec.id} class="about-sec" aria-labelledby={`about-${sec.id}`}>
            <h3 id={`about-${sec.id}`} class="cap">{sec.title} <span class="num">{sec.total}</span></h3>
            {sec.notes.map((r) => <NoteRow key={r.id} note={asNote(r)} query="" selected={false} inTrash={false} peer={undefined} onPick={open} />)}
            {sec.total > sec.notes.length && <p class="about-more">{`and ${sec.total - sec.notes.length} more`}</p>}
          </section>
        ))}
      </div>
      <form class="about-foot" onSubmit={(e) => { e.preventDefault(); void save(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
        <TextArea label="Jot a note about this" value={draft} onInput={(v) => { setDraft(v); if (said) setSaid(""); }} rows={2} maxLength={JOT_MAX} />
        <ErrorNote error={jotError} />
        <div class="about-acts">
          <span class="said" role="status">{said}</span>
          <BusyButton kind="primary" size="sm" type="submit" busy={saving} busyLabel="Saving…" disabled={!draft.trim()}>Save</BusyButton>
        </div>
      </form>
    </div>
  );
}
