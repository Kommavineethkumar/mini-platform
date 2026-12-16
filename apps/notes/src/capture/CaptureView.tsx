// "Save to Notes": the capture sheet (manifest view `capture`). Another app hands over a page or some text; the person
// chooses what is kept and where, and nothing is saved until they press Save. Logic in capture.ts and store.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Button, Field, Icon, ListRow, Radio, Spinner, ago, formatShortcut } from "@mini/kit";
import { explain } from "../api";
import { NOTES_ROOM, scopeName, type NotesArrangement, type NotesRoom } from "../collab";
import type { Note } from "../core";
import { ROOM_OPTS, collabApi } from "../ui/collabApi";
import { CAPTURE_SOURCE_APP, MAX_LINE, appLabel, captureModes, defaultMode, docWhere, hostOf, parseCapture, previewOf, sourceLine, type Capture, type CaptureMode } from "./capture";
import { teamStore, workerStore, type CaptureStore, type Saved, type Target } from "./store";
import "./capture.css";

type Place = "mine" | "team";
type Phase = "form" | "saving" | "saved" | "cancelled";

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "character" : "characters"}`;

/** What a choice is called on the sheet, by what was sent: a page's text, an answer's, a transcript. */
// Every sender shares these words (the Browser's page, selection, highlights and lassoed region, an Agent answer, Voice, the
// Reader, the shell's Lasso), so they name only what is in the capture: a page or a file, a part of a longer text, a transcript.
export function modeWords(c: Capture, m: CaptureMode): { label: string; sub: string } {
  if (m === "bookmark") return { label: "Bookmark", sub: c.url ? "The title and address only" : "The title, file and page only" };
  // "The part you chose" only beside the whole of it (an Agent answer); alone, the text may be a selection, a region or a page.
  if (m === "clip") return { label: "Clip", sub: c.quoted ? "The passages, as quotes" : c.pageText ? "The part you chose, as a quote" : "The text, as a quote" };
  if (c.url) return { label: "Whole page", sub: c.pageCut ? `The first ${count(c.pageText.length)} of the page` : "The text of the page" };
  return c.kind === "transcript" ? { label: "Transcript", sub: "What was said, as text" } : { label: "All of it", sub: "The whole text, as it was sent" };
}

/** The line under the form that says what is kept beside the text. */
export function sourceWords(c: Capture): string {
  // Only the Browser has private tabs to speak of.
  if (c.url) return `The page address and title are kept as the source.${fromBrowser(c) ? " Private tabs cannot be saved." : ""}`;
  if (c.doc) return "The file's path and page are kept as the source.";
  if (c.cites) return "A link back to where this came from is kept with a new note.";
  if (c.title || appLabel(c)) return "Where it came from is kept as the source.";
  return "";
}
const fromBrowser = (c: Capture) => c.fromApp === CAPTURE_SOURCE_APP || (!c.fromApp && c.app === "Browser");

/** Ask the shell to close the sheet (an older shell ignores it, and the sheet says what to do instead). */
const closeSheet = () => { try { mini.ui.close?.(); } catch { /* not hosted */ } };

export function CaptureView() {
  // Each hand-off is its own sheet: a new one starts from its own defaults, with nothing left over from the one before.
  const [held, setHeld] = useState<{ capture: Capture | null; n: number }>(() => ({ capture: parseCapture(mini.view?.params), n: 0 }));
  const busy = useRef(false);
  const capture = held.capture;

  useEffect(() => {
    try { mini.ui?.setTitle?.("Save to Notes", hostOf(capture?.url) || undefined); } catch { /* not hosted */ }
  }, [capture]);

  // A later hand-off to the open sheet (`command view.params`) replaces the capture on screen, unless a save is running.
  useEffect(() => mini.on("command", ({ name, args }) => {
    if (name !== "view.params" || busy.current) return;
    const next = parseCapture(args);
    if (next) setHeld((h) => ({ capture: next, n: h.n + 1 }));
  }), []);

  return capture ? <Sheet key={held.n} capture={capture} busy={busy} /> : <Nothing />;
}

function Sheet({ capture, busy }: { capture: Capture; busy: { current: boolean } }) {
  const [mode, setMode] = useState<CaptureMode>(() => defaultMode(capture));
  const [line, setLine] = useState("");
  const [place, setPlace] = useState<Place>("mine");
  const [existing, setExisting] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [phase, setPhase] = useState<Phase>("form");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ result: Saved; place: Place } | null>(null);
  const [undoing, setUndoing] = useState(false);
  // "More options" holds the rarer choices; it stays open while one of them is in use.
  const [moreOpen, setMoreOpen] = useState(false);
  // The team workspace or project the person is in, once its room is open and they may write there.
  const [team, setTeam] = useState<{ scope: CollabScope; room: NotesRoom } | null>(null);
  const [inTeam, setInTeam] = useState(false);
  // The workspace the sheet opened in: a save after a switch is refused by the worker.
  const workspace = useRef(mini.context?.workspace);
  const openRef = useRef<HTMLDivElement>(null);

  const mine = useMemo(() => workerStore((action, input) => mini.call(action, input), workspace.current), []);
  const store: CaptureStore = useMemo(() => (place === "team" && team ? teamStore(team.room) : mine), [place, team, mine]);

  const rootRef = useRef<HTMLDivElement>(null);
  // Coming back to the sheet (after Undo, or from "Nothing was saved") puts the cursor in "Add a line of your own"; a failed
  // save leaves it on Save.
  const shown = phase === "form" || phase === "saving";
  // Not on opening: a frame may not take the keyboard before the person has acted in it.
  const wasShown = useRef(true);
  useEffect(() => {
    if (shown && !wasShown.current) {
      // The line field sits in "More options"; while that is closed, the cursor goes to its summary instead.
      const field = rootRef.current?.querySelector<HTMLElement>("input.inp");
      (field?.closest("details:not([open])") ? rootRef.current?.querySelector<HTMLElement>(".capture-more > summary") : field)?.focus();
    }
    wasShown.current = shown;
  }, [shown]);

  // In a team workspace or project the Notes view shows the room "notes": offer it as a place to keep the capture.
  useEffect(() => {
    const c = collabApi();
    if (!c) return;
    let scope: CollabScope;
    try { scope = c.scope(); } catch { return; }
    if (scope.kind === "personal") return;
    setInTeam(true);
    if (!scope.capabilities.canWrite) return;
    let room: NotesRoom | null = null, gone = false;
    void c.room<Note, NotesArrangement>(NOTES_ROOM, ROOM_OPTS).then((r) => {
      if (gone || r.scope.kind === "personal" || r.readOnly) { r.close(); return; }
      room = r; setTeam({ scope: r.scope, room: r });
    }, () => { /* the room could not be opened: only "Mine" is offered */ });
    return () => { gone = true; room?.close(); };
  }, []);

  // Mod+Enter saves from anywhere on the sheet.
  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void saveRef.current(); }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [shown]);

  const modes = captureModes(capture);
  const preview = previewOf(capture, mode);
  const from = sourceLine(capture);
  const needsMore = line !== "" || place !== "mine" || existing;
  const previewBox = preview.text
    ? <blockquote class="capture-preview">{preview.text}{preview.cut && <span class="muted capture-count">{count(preview.length)}</span>}</blockquote>
    : <div class="capture-preview capture-bookmark"><span>{capture.title || hostOf(capture.url)}</span><span class="muted capture-url">{capture.url ?? (capture.doc ? docWhere(capture.doc) : "")}</span></div>;
  const canSave = phase === "form" && (!existing || !!target);

  const save = async () => {
    if (busy.current || !canSave) return;
    busy.current = true; setPhase("saving"); setError(null); setNotice(null);
    try {
      const result = existing && target ? await store.append(target, capture, mode, line) : await store.create(capture, mode, line);
      setSaved({ result, place }); setPhase("saved");
      requestAnimationFrame(() => openRef.current?.querySelector<HTMLElement>("button")?.focus());
    } catch (e) {
      // A note that changed since it was listed is left alone: the picker reads it again.
      setError(explain(e)); setPhase("form"); setTarget(null);
    } finally { busy.current = false; }
  };

  const undo = async () => {
    if (!saved?.result.undo || undoing) return;
    setUndoing(true);
    try {
      await saved.result.undo();
      setSaved(null); setPhase("form"); setTarget(null);
      setNotice(saved.result.appended ? "Taken back. The note is as it was." : "Taken back. The new note is in Trash.");
    } catch (e) { setError(explain(e)); }
    finally { setUndoing(false); }
  };

  saveRef.current = save;

  if (phase === "saved" && saved) {
    const r = saved.result;
    // In a team scope the Notes view lists the team's notes, so a note kept as "Mine" is not there to open.
    const canOpen = !(inTeam && saved.place === "mine");
    return (
      <div class="capture mini-root">
        <div class="capture-done" role="status" ref={openRef}>
          <div class="capture-done-head"><Icon name="check" size={16} color="var(--ok)" /><span>{r.appended ? `Added to “${r.title}”` : "Saved to Notes"}</span></div>
          {!r.appended && <div class="muted capture-sm">{r.title}</div>}
          {!canOpen && <div class="muted capture-sm">Kept in your own notes on this device. Notes shows the team's notes here, so it is not in that list.</div>}
          {error && <div class="capture-error" role="alert">{error}</div>}
          <div class="capture-actions">
            {canOpen && <Button kind="primary" onClick={() => { mini.ui.openView({ view: "main", params: { noteId: r.id } }); closeSheet(); }}>Open note</Button>}
            {r.undo && <Button onClick={() => void undo()} disabled={undoing}>Undo</Button>}
            <Button kind={canOpen ? "ghost" : "primary"} onClick={closeSheet}>Done</Button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "cancelled") {
    return (
      <div class="capture mini-root">
        <div class="capture-done" role="status">
          <div class="capture-done-head"><span>Nothing was saved</span></div>
          <div class="muted capture-sm">You can close this pane.</div>
          <div class="capture-actions"><Button onClick={() => setPhase("form")}>Back to the capture</Button></div>
        </div>
      </div>
    );
  }

  const saving = phase === "saving";
  return (
    <div class="capture mini-root" ref={rootRef}>
      <header class="capture-head">
        <h1>Save to Notes</h1>
        {from && <div class="muted capture-sm capture-from">{from}</div>}
        {capture.title && <div class="capture-title">{capture.title}</div>}
      </header>

      {notice && <div class="capture-notice" role="status">{notice}</div>}

      {modes.length > 1 ? (
        <fieldset class="capture-group" disabled={saving}>
          <legend>Save as</legend>
          {modes.map((m) => { const w = modeWords(capture, m); return <Radio key={m} name="capture-mode" checked={mode === m} onChange={() => setMode(m)} label={w.label} sub={w.sub} />; })}
          {previewBox}
        </fieldset>
      ) : (
        // One way to save it: no choice to make, just what will be kept.
        <div class="capture-group">
          <p class="capture-one"><span>{modeWords(capture, mode).label}</span> <span class="muted">{modeWords(capture, mode).sub}</span></p>
          {previewBox}
        </div>
      )}

      <details class="set-disc capture-more" open={moreOpen || needsMore} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>More options</summary>
        <Field label="Add a line of your own" value={line} onInput={(v) => setLine(v.slice(0, MAX_LINE))} placeholder="Optional" disabled={saving} />

        {team && (
          <fieldset class="capture-group" disabled={saving}>
            <legend>Keep it in</legend>
            <Radio name="capture-place" checked={place === "mine"} onChange={() => { setPlace("mine"); setTarget(null); }} label="Mine" sub="Only you" />
            <Radio name="capture-place" checked={place === "team"} onChange={() => { setPlace("team"); setTarget(null); }} label={scopeName(team.scope)} sub={team.scope.kind === "project" ? "Everyone in this project" : "Everyone in this workspace"} />
          </fieldset>
        )}

        <fieldset class="capture-group" disabled={saving}>
          <legend>Add to</legend>
          <Radio name="capture-add" checked={!existing} onChange={() => setExisting(false)} label="New note" />
          <Radio name="capture-add" checked={existing} onChange={() => setExisting(true)} label="Existing note" sub="Added as a new block at the end" />
          {existing && <NotePicker key={place} store={store} value={target} onPick={setTarget} disabled={saving} />}
        </fieldset>
      </details>

      {sourceWords(capture) && <p class="muted capture-sm capture-fine">{sourceWords(capture)}</p>}
      {error && <div class="capture-error" role="alert">{error}</div>}

      <footer class="capture-actions">
        <Button onClick={() => { setPhase("cancelled"); closeSheet(); }} disabled={saving}>Cancel</Button>
        <Button kind="primary" onClick={() => void save()} disabled={!canSave} title={`Save (${formatShortcut("Mod+Enter")})`}>{saving ? <><Spinner /> Saving</> : "Save"}</Button>
      </footer>
    </div>
  );
}

/** The view opened with nothing to save (from the Library, or a reload after the hand-off was used). */
function Nothing() {
  return (
    <div class="capture mini-root">
      <div class="capture-done">
        <div class="capture-done-head"><span>Nothing to save yet</span></div>
        <div class="muted capture-sm">Choose Save to Notes in another app, such as the Browser, the Agent or the Reader, and what you chose shows here.</div>
        <div class="capture-actions"><Button onClick={() => mini.ui.openView({ view: "main" })}>Open Notes</Button></div>
      </div>
    </div>
  );
}

/** A small searchable list of the notes edited last. One Tab stop for the field, arrows move through the rows. */
function NotePicker({ store, value, onPick, disabled }: { store: CaptureStore; value: Target | null; onPick: (t: Target | null) => void; disabled?: boolean }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Target[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const list = useRef<HTMLFieldSetElement>(null);

  // Read again once the choice is cleared (after a save that found the note changed), so the newer version is listed.
  const stale = value === null;
  useEffect(() => {
    let live = true;
    const q = query.trim();
    const t = setTimeout(() => {
      (q ? store.search(q, 20) : store.recent(30)).then(
        (r) => { if (live) { setRows(r); setFailed(null); } },
        (e) => { if (live) { setRows([]); setFailed(explain(e)); } },
      );
    }, q ? 120 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [query, store, stale]);

  // The arrows move from the search field into the rows and through them; Home and End go to the ends once in the rows.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const all = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (!all.length || (i < 0 && e.key !== "ArrowDown")) return;
      const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : i - 1;
      e.preventDefault();
      if (next < 0) el.querySelector<HTMLElement>("input.inp")?.focus();
      else all[next]?.focus();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div class="capture-picker" ref={box}>
      <Field ariaLabel="Search notes" placeholder="Search notes" icon="search" value={query} onInput={setQuery} disabled={disabled} />
      <fieldset class="capture-rows" ref={list} aria-label={query.trim() ? "Matching notes" : "Recent notes"}>
        {rows === null ? <div class="muted capture-sm capture-empty">Loading notes</div>
          : failed ? <div class="capture-error" role="alert">{failed}</div>
          : rows.length === 0 ? <div class="muted capture-sm capture-empty">{query.trim() ? "No note matches that." : "No notes yet. Save this as a new note."}</div>
          : rows.map((n) => <ListRow key={n.id} size="sm" title={n.title} meta={ago(n.updatedAt)} selected={value?.id === n.id} disabled={disabled} onClick={() => onPick(n)} />)}
      </fieldset>
    </div>
  );
}
