// "Kept about this": Notes' panel beside another app (view `about`, in the `sidebar-panel` slot). It names the thing in
// front of the person, lists what is already kept about it (Notes' own sections at once, then other apps' sections as
// those apps answer: `kept.items`, kept/), and takes a jotted note that links back to it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Empty, ErrorNote, Field, Icon, Skeleton, TextArea, useDelayed, useUnsaved } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { NoteRow } from "../NoteRow";
import type { NoteView } from "../core";
import { aboutSections, jotInput, jotSaved, subjectDetail, type AboutRow, type AboutSection, type AboutSubject } from "./match";
import { viewSubject } from "./source";
import { createJot, lookupAbout } from "./sources";
import { useTeamNotes } from "./team";
import { canRetry, isUse, missingWords, splitGroups, usedCount, usedTitle } from "../kept/used";
import type { KeptItem } from "@mini/sdk/kept";
import type { KeptGroup, KeptMiss } from "../kept/about";
import { KeptGroups } from "../kept/KeptGroups";
import { keptClient } from "../kept/host";
import { countWords } from "../shelf/model";
import "./about.css";

export const ABOUT_VIEW = "about";
export const ABOUT_TITLE = "Kept about this";
/** A jotted note is a few lines: long enough for a thought, far under a note's own limit. */
export const JOT_MAX = 20_000;

/** `fresh` answers over `old` ones by app; an app not seen before goes last (the settled answer puts it in its place). */
function mergeGroups(old: readonly KeptGroup[], fresh: readonly KeptGroup[]): KeptGroup[] {
  const by = new Map(old.map((g) => [g.provider.appId, g]));
  for (const g of fresh) by.set(g.provider.appId, g);
  const order = [...old, ...fresh].map((g) => g.provider.appId);
  return [...new Set(order)].flatMap((id) => by.get(id) ?? []);
}

/** Where Mini serves app icons from, or "" when not hosted. */
const hostUrl = (): string => { try { return mini.hostUrl ?? ""; } catch { return ""; } };

const SUBJECT_ICON: Readonly<Record<AboutSubject["kind"], string>> = { page: "globe", chat: "agent", document: "file" };

/** What an empty panel says would show here, per kind of subject. */
export const EMPTY_WORDS: Readonly<Record<AboutSubject["kind"], { title: string; sub: string }>> = {
  page: { title: "No items were returned for this page", sub: "Notes that quote this page, boards with something from it and chats that read it show here." },
  chat: { title: "No items were returned for this chat", sub: "Notes this chat makes and notes you jot about it show here." },
  document: { title: "No items were returned for this document", sub: "Notes that quote this document, boards with something from it and chats that read it show here." },
};

/** A section's row as the list row draws it: the snippet stands in for the text, which the panel never holds. */
const asNote = (r: AboutRow): NoteView & { snippet: string } => ({ ...r, text: "" });

type Loaded = { for: AboutSubject; sections: AboutSection[] } | null;
/** Other apps' groups for a subject, and whether every app has answered (or run out of time). */
type Kept = { for: AboutSubject; groups: KeptGroup[]; settled: boolean; missing: KeptMiss[] } | null;

export function AboutPanel() {
  const [subject, paintSubject] = useState<AboutSubject | null>(() => viewSubject(mini.view?.params));
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [kept, setKept] = useState<Kept>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const draftEdit = useRef(0);
  const draftNow = useRef("");
  useUnsaved(!!draft.trim());
  const composingJot = useRef(false);
  const [jotComposing, setJotComposing] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const [said, setSaid] = useState("");
  const [jotError, setJotError] = useState<string | null>(null);
  const subjectRef = useRef(subject);
  const setSubject = (next: AboutSubject) => { subjectRef.current = next; paintSubject(next); };
  /** Counts lookups, so an answer that comes back after a newer one was asked for is dropped. */
  const asked = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  // In a team workspace or project, the team's notes too (the room the Notes view lists there), sorted here.
  const team = useTeamNotes();
  const teamSections = useMemo(() => (team && subject ? aboutSections(team.notes, subject) : []), [team, subject]);

  const load = useCallback(async () => {
    const s = subjectRef.current;
    if (!s) return;
    const mine = ++asked.current;
    setLoading(true);
    // Other apps answer through `onKept`, each as it comes in; an answer for an older lookup is dropped.
    const onKept = (groups: KeptGroup[], settled: boolean, missing: KeptMiss[] = []) => {
      if (mine !== asked.current) return;
      // Asked again about the same subject: rows already up stay until their app answers again, so nothing flickers.
      setKept((was) => ({ for: s, groups: settled || was?.for !== s ? groups : mergeGroups(was.groups, groups), settled, missing }));
    };
    try {
      const sections = await lookupAbout(s, onKept);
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
  useEffect(() => { setLoaded(null); setKept(null); setError(null); setSaid(""); setJotError(null); void load(); }, [subject]);

  useEffect(() => {
    // The app beside the panel asks again (another page, another chat): `command view.params` (CONTRACT § 5).
    const offParams = mini.on("command", ({ name, args }) => {
      if (name !== "view.params") return;
      const next = viewSubject(args);
      if (next) setSubject(next);
    });
    // Notes change while the panel is out of sight (a clip saved from the page beside it): ask again on the way back.
    // An app that asked the person (a rule says "ask") gets one more try on the way back: they may have said yes in Requests.
    const back = () => { keptClient().retryHeld(); void load(); };
    const offVis = mini.on("visibility", (v) => { if (v) back(); });
    const offCtx = mini.on("context", () => { keptClient().forget(); setLoaded(null); setKept(null); void load(); });
    const onFocus = back;
    window.addEventListener("focus", onFocus);
    return () => { offParams(); offVis(); offCtx(); window.removeEventListener("focus", onFocus); };
  }, []);

  const open = useCallback((note: NoteView) => {
    mini.ui.openView({ view: "main", params: { noteId: note.id } });
  }, []);

  // Another app's row opens in that app's own view: the app Notes asked, never one named in its answer.
  const openKept = useCallback((group: KeptGroup, item: KeptItem) => {
    mini.ui.openView({ app: group.provider.appId, view: item.open.view, ...(item.open.params ? { params: item.open.params } : {}) });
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

  const editDraft = (value: string) => {
    draftNow.current = value;
    draftEdit.current++;
    setDraft(value);
    if (said) setSaid("");
  };
  const save = async () => {
    const s = subjectRef.current;
    const text = draftNow.current.trim();
    if (!s || s !== subject || !text || saveInFlight.current || composingJot.current) return;
    const workspace = mini.context?.workspace, submittedEdit = draftEdit.current;
    const current = () => s === subjectRef.current && workspace === mini.context?.workspace;
    saveInFlight.current = true;
    setSaving(true); setSaid(""); setJotError(null);
    try {
      await createJot(jotInput(s, text), workspace);
      if (!current()) return;
      if (draftEdit.current === submittedEdit) { draftNow.current = ""; setDraft(""); setSaid(jotSaved(s)); }
      else setSaid("Earlier note saved. Your newer text is still here.");
      void load();
    } catch (e) {
      if (current()) setJotError(explain(e));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };

  const sections = loaded && loaded.for === subject ? loaded.sections : null;
  const others = kept?.for === subject ? kept.groups : [];
  const bare = !sections?.length && !teamSections.length && !others.length;
  // "Nothing kept" waits for the other apps too (each is time-boxed), so it does not flash before their rows arrive. Until
  // then the panel says it is still looking: Notes alone having nothing would leave it blank.
  const nothing = !!sections && bare && kept?.for === subject && kept.settled;
  const looking = !!subject && !error && bare && !nothing;
  const slow = useDelayed(looking);
  // What was made from the page or PDF comes first, and gives the panel its name once more than notes were.
  const { uses, beside } = splitGroups(others);
  const used = sections && usedCount([...sections, ...teamSections], uses), title = used === null ? ABOUT_TITLE : usedTitle(used);
  const missing = kept?.for === subject && kept.settled ? missingWords(kept.missing) : [];
  useEffect(() => { try { mini.ui?.setTitle?.(title, subject?.title); } catch { /* not hosted */ } }, [subject, title]);

  if (!subject) return <NoSubject onPick={setSubject} />;

  const words = EMPTY_WORDS[subject.kind];
  const own = (sec: AboutSection) => (
    <section key={sec.id} class="about-sec" aria-labelledby={`about-${sec.id}`}>
      <h3 id={`about-${sec.id}`} class="cap">{sec.title} <span class="num">{countWords(sec.total)}</span></h3>
      {sec.notes.map((r) => <NoteRow key={r.id} note={asNote(r)} query="" selected={false} inTrash={false} peer={undefined} onPick={open} />)}
      {sec.total > sec.notes.length && <p class="about-more">{`and ${countWords(sec.total - sec.notes.length)} more`}</p>}
    </section>
  );
  return (
    <div class="notes about mini-root">
      <header class="about-head">
        <h2>{title}</h2>
        <div class="about-card">
          <span class="about-icon"><Icon name={SUBJECT_ICON[subject.kind]} size={14} /></span>
          <div class="what">
            <div class="t" title={subject.title}>{subject.title}</div>
            <div class="d" title={subjectDetail(subject)}>{subjectDetail(subject)}</div>
          </div>
        </div>
      </header>
      <div class="about-body" ref={body} aria-busy={loading && !sections ? "true" : undefined}>
        {error && <div class="about-error"><ErrorNote error={error} /><Button size="sm" onClick={() => void load()}>Try again</Button></div>}
        {looking && slow && <div class="about-wait" role="status" aria-label={sections ? "Asking other apps" : "Looking in Notes"}>{[60, 45, 70].map((w) => <div key={w} class="about-wait-row"><Skeleton width={`${w}%`} height={11} /><Skeleton height={9} /></div>)}</div>}
        {nothing && !error && <Empty icon="note" title={words.title} sub={words.sub} />}
        {sections?.filter(isUse).map(own)}
        {team && teamSections.length > 0 && (
          <section class="about-app about-team" aria-labelledby="about-team-head">
            <h3 id="about-team-head" class="about-app-head"><Icon name="users" size={14} /><span class="name">{`In ${team.name}`}</span></h3>
            {teamSections.map((sec) => (
              <section key={sec.id} class="about-sec" aria-labelledby={`about-team-${sec.id}`}>
                <h4 id={`about-team-${sec.id}`} class="cap">{sec.title} <span class="num">{countWords(sec.total)}</span></h4>
                {sec.notes.map((r) => <NoteRow key={r.id} note={asNote(r)} query="" selected={false} inTrash={false} peer={undefined} onPick={open} />)}
                {sec.total > sec.notes.length && <p class="about-more">{`and ${countWords(sec.total - sec.notes.length)} more`}</p>}
              </section>
            ))}
          </section>
        )}
        {(sections || error) && <KeptGroups groups={uses} hostUrl={hostUrl()} onOpen={openKept} />}
        {sections?.filter((sec) => !isUse(sec)).map(own)}
        {(sections || error) && <KeptGroups groups={beside} hostUrl={hostUrl()} onOpen={openKept} part="beside" />}
        {missing.length > 0 && (
          <div class="about-missing">
            {missing.map((line) => <p key={line}>{line}</p>)}
            {canRetry(kept?.missing ?? []) && <Button size="sm" kind="ghost" onClick={() => void load()}>Try again</Button>}
          </div>
        )}
      </div>
      <form class="about-foot" onSubmit={(e) => { e.preventDefault(); void save(); }}
        onCompositionStart={() => { composingJot.current = true; setJotComposing(true); }}
        onCompositionEnd={(e) => {
          if (e.target instanceof HTMLTextAreaElement) editDraft(e.target.value);
          composingJot.current = false;
          setJotComposing(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat
              || e.isComposing || e.keyCode === 229 || composingJot.current) return;
          e.preventDefault();
          void save();
        }}>
        <TextArea label="Jot a note about this" value={draft} onInput={editDraft} rows={2} maxLength={JOT_MAX} />
        <ErrorNote error={jotError} />
        <div class="about-acts">
          <span class="said" role="status">{said}</span>
          <BusyButton kind="primary" size="sm" type="submit" busy={saving} busyLabel="Saving…" disabled={jotComposing || !draft.trim()}>Save</BusyButton>
        </div>
      </form>
    </div>
  );
}

export const NOT_A_LINK = "That is not a web address. Paste a link that starts with https or http.";

/**
 * The panel opened with nothing in front of it (from the command palette, or after a restart): say where it is opened from,
 * and take a pasted web address to look up instead. Only an http(s) address is taken, read as the panel reads one (match.ts).
 */
function NoSubject({ onPick }: { onPick: (s: AboutSubject) => void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const look = () => {
    const url = link.trim();
    if (!url) return;
    const s = viewSubject({ url });
    if (s?.kind === "page") onPick(s); else setError(NOT_A_LINK);
  };
  return (
    <div class="notes about mini-root">
      <header class="about-head"><h2>{ABOUT_TITLE}</h2></header>
      <div class="about-body">
        <Empty icon="note" title="Nothing to look up" sub="Open this from a web page, an Agent chat or a document to see what you kept about it, or paste a link." />
        <form class="about-paste" onSubmit={(e) => { e.preventDefault(); look(); }}>
          <Field label="Look up a link" placeholder="https://" value={link} onInput={(v) => { setLink(v); if (error) setError(null); }} {...(error ? { error } : {})} />
          <div class="about-acts"><Button size="sm" type="submit" disabled={!link.trim()}>Look up</Button></div>
        </form>
      </div>
    </div>
  );
}
