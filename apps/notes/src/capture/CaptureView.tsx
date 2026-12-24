// "Save to Notes": the capture sheet (manifest view `capture`). Another app hands over a page or some text; the person
// chooses what is kept and where, and nothing is saved until they press Save. Logic in capture.ts and store.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, parseIntentBack } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Button, Field, Icon, LinkButton, ListRow, Radio, Select, Spinner, ago, formatShortcut } from "@mini/kit";
import { explain } from "../api";
import { NOTES_ROOM, scopeName, type NotesArrangement, type NotesRoom } from "../collab";
import type { Note } from "../core";
import { ROOM_OPTS, collabApi } from "../ui/collabApi";
import { CAPTURE_SOURCE_APP, MAX_LINE, appLabel, captureModes, defaultMode, docWhere, hostOf, parseCapture, previewOf, sourceLine, type Capture, type CaptureMode } from "./capture";
import { headingsToAddUnder } from "./add";
import { COLLECT_KEY, holds } from "./collect";
import { teamStore, workerStore, type CaptureStore, type Saved, type Target } from "./store";
import { digestOf, endedHere, setEnded, type Ended } from "../dealtWith";
import { useLabSwitch } from "../labSwitch";
import { Markdown } from "../markdown";
import { keepWay } from "../wayBack";
import { CapturedPicture } from "../pictures/PictureViews";
import "./capture.css";

type Place = "mine" | "team";
interface Gathering { id: string; title: string }
type Phase = "form" | "saving" | "saved" | "cancelled";

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "character" : "characters"}`;

/** What a choice is called on the sheet, by what was sent: a page's text, an answer's, a transcript. */
// Every sender shares these words (the Browser's page, selection, highlights and lassoed region, an Agent answer, Voice, the
// Reader, the shell's Lasso), so they name only what is in the capture: a page or a file, a part of a longer text, a transcript.
export function modeWords(c: Capture, m: CaptureMode): { label: string; sub: string } {
  if (c.picture && !c.selection && !c.pageText) return { label: "Picture", sub: c.url ? "With the page's title and address" : "As a note of its own" };
  if (m === "bookmark") return { label: "Bookmark", sub: c.picture && c.url ? "The picture, title and address" : c.url ? "The title and address only" : "The title, file and page only" };
  // "The part you chose" only beside the whole of it (an Agent answer); alone, the text may be a selection, a region or a page.
  if (m === "clip") return { label: "Clip", sub: c.quoted ? "The passages, as quotes" : c.pageText ? "The part you chose, as a quote" : "The text, as a quote" };
  if (c.url) return { label: "Whole page", sub: c.pageCut ? `The first ${count(c.pageText.length)} of the page` : "The text of the page" };
  return c.kind === "transcript" ? { label: "Transcript", sub: "What was said, as text" } : { label: "All of it", sub: "The whole text, as it was sent" };
}

/** The line under the form that says what is kept beside the text. */
export function sourceWords(c: Capture): string {
  // Only the Browser has private tabs to speak of.
  if (c.url) return `The page address and title are kept as the source.${fromBrowser(c) ? " Private tabs cannot be saved." : ""}`;
  if (c.doc) return `The file's path${c.doc.web ? ", page and web address" : " and page"} are kept as the source.`;
  if (c.cites) return "A link back to where this came from is kept with a new note.";
  if (c.title || appLabel(c)) return "Where it came from is kept as the source.";
  return "";
}
const fromBrowser = (c: Capture) => c.fromApp === CAPTURE_SOURCE_APP || (!c.fromApp && c.app === "Browser");

/** Ask the shell to close the sheet (an older shell ignores it, and the sheet says what to do instead). */
const closeSheet = () => { try { mini.ui.close?.(); } catch { /* not hosted */ } };

const previewScope = () => {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
};

type CaptureOffer = { capture: Capture; key: number };
/** `ended`: how this pane ended this capture before it was handed over again; undefined while that is looked up. */
type HeldCapture = { capture: Capture | null; n: number; offer?: CaptureOffer; ended?: Ended | null };
type CaptureHandoff = {
  offer?: CaptureOffer;
  typed(dirty: boolean): void;
  finish(): void;
  choose(offer: CaptureOffer, replace: boolean, keyboardFrom?: HTMLButtonElement): boolean;
};

const readBack = (value: unknown) => (value === undefined ? null : parseIntentBack(value));

export function CaptureView() {
  const [held, setHeld] = useState<HeldCapture>(() => ({ capture: parseCapture(mini.view?.params, readBack), n: 0 }));
  const latest = useRef(held);
  const mounted = useRef(false);
  const busy = useRef(false);
  const typed = useRef(false);
  const nextOffer = useRef(0);
  const heading = useRef<HTMLElement>(null);
  const switchFocus = useRef<{ n: number; from: HTMLButtonElement; scope: string }>();
  const capture = held.capture;
  const show = (next: HeldCapture) => { latest.current = next; setHeld(next); };
  // Only what the pane was opened with can be an old one: Mini hands it over again after a restart.
  useEffect(() => {
    const first = latest.current;
    if (first.capture) void endedHere(digestOf(first.capture)).then((ended) => { if (mounted.current && latest.current === first) show({ ...first, ended }); });
  }, []);
  const replace = (next: Capture, keyboardFrom?: HTMLButtonElement) => {
    typed.current = false;
    const n = latest.current.n + 1;
    switchFocus.current = keyboardFrom ? { n, from: keyboardFrom, scope: previewScope() } : undefined;
    show({ capture: next, n, ended: null });
  };
  const owned = () => mounted.current && latest.current.n === held.n;

  useLayoutEffect(() => {
    const move = switchFocus.current;
    switchFocus.current = undefined;
    const target = heading.current;
    const doc = target?.ownerDocument;
    // Only the chosen preview can recover focus just lost from its own retired switch button.
    if (move?.n === held.n && latest.current.n === held.n && move.scope === previewScope() && !move.from.isConnected &&
        doc === move.from.ownerDocument && doc.hasFocus() && doc.activeElement === doc.body) {
      target?.focus({ preventScroll: true });
    }
  }, [held.n]);

  useEffect(() => {
    try { mini.ui?.setTitle?.("Save to Notes", hostOf(capture?.url) || undefined); } catch { /* not hosted */ }
  }, [capture]);

  // Unedited captures still take the new hand-off immediately. Keep at most one preview waiting while local typing is unsaved.
  useEffect(() => {
    mounted.current = true;
    const off = mini.on("command", ({ name, args }) => {
      if (name !== "view.params" || !mounted.current || busy.current) return;
      const next = parseCapture(args, readBack);
      if (!next) return;
      if (typed.current || latest.current.offer) show({ ...latest.current, offer: { capture: next, key: ++nextOffer.current } });
      else replace(next);
    });
    return () => { mounted.current = false; off(); };
  }, []);

  const handoff: CaptureHandoff = {
    offer: held.offer,
    typed: dirty => { if (owned()) typed.current = dirty; },
    finish() {
      if (!owned()) return;
      typed.current = false;
      if (latest.current.offer) show({ capture, n: held.n, ended: null });
    },
    choose(offer, switchPreview, keyboardFrom) {
      if (!owned() || busy.current || latest.current.offer !== offer) return false;
      if (switchPreview) replace(offer.capture, keyboardFrom);
      else show({ capture, n: held.n, ended: null });
      return true;
    },
  };
  const setHeading = (element: HTMLElement | null) => { heading.current = element; };
  if (!capture) return <Nothing />;
  if (held.ended === undefined) return <div class="capture mini-root" aria-busy="true" />;
  return <Sheet key={held.n} capture={capture} ended={held.ended} busy={busy} handoff={handoff} setHeading={setHeading} />;
}

function Sheet({ capture, ended, busy, handoff, setHeading }: {
  capture: Capture; ended: Ended | null; busy: { current: boolean }; handoff: CaptureHandoff; setHeading(element: HTMLElement | null): void;
}) {
  const [mode, setMode] = useState<CaptureMode>(() => defaultMode(capture));
  const [line, setLine] = useState("");
  const inComposition = useRef(false);
  const editLine = (value: string) => {
    const next = value.slice(0, MAX_LINE);
    handoff.typed(inComposition.current || next !== "");
    setLine(next);
  };
  const [place, setPlace] = useState<Place>("mine");
  const [existing, setExisting] = useState(capture.into === "existing");
  const [target, setTarget] = useState<Target | null>(null);
  // The heading of the chosen note to add under, by its place in the list; null: at the end. It goes with the note it was chosen in.
  const [under, setUnder] = useState<{ note: Target; index: number } | null>(null);
  const headings = useMemo(() => (target ? headingsToAddUnder(target.text) : []), [target]);
  const heading = under && under.note === target ? headings[under.index] : undefined;
  const [phase, setPhase] = useState<Phase>(ended?.was === "saved" || ended?.was === "cancelled" ? ended.was : "form");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // `opens`: one that was saved before this pane started again, and whether Notes can show it from here.
  const [saved, setSaved] = useState<{ result: Saved; place: Place; opens?: boolean; held?: true } | null>(ended?.was === "saved" ? { result: { id: ended.note, title: "", appended: ended.added }, place: "mine", opens: ended.opens } : null);
  const key = useMemo(() => digestOf(capture), [capture]);
  // How to open it again where it came from stays beside a note of the person's own, on this device.
  const way = (note: string, keep: boolean) => (capture.back && capture.fromApp && place === "mine"
    ? keepWay(note, { app: capture.fromApp, name: appLabel(capture) || "the app it came from", title: capture.title, ...capture.back }, keep, workspace.current) : undefined);
  const [undoing, setUndoing] = useState(false);
  // The note passages are collected in (collect.ts): one press adds this one to it as well. `was`: what is remembered of it, for Undo.
  const [gathering, setGathering] = useState<Gathering | null>(null);
  const was = useRef<unknown>(undefined);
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
  const focusLine = () => {
    // The line field sits in "More options"; while that is closed, the cursor goes to its summary instead.
    const field = rootRef.current?.querySelector<HTMLElement>("input.inp");
    (field?.closest("details:not([open])") ? rootRef.current?.querySelector<HTMLElement>(".capture-more > summary") : field)?.focus();
  };
  useEffect(() => {
    if (shown && !wasShown.current) focusLine();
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

  // Only its name is shown; its text is read at the press. In a team's place the notes listed are the team's.
  const personal = !inTeam;
  useEffect(() => {
    if (!personal) return;
    let live = true;
    void Promise.resolve(mini.call("notes.collecting.v1", {})).then((r) => { if (live) setGathering((r as { note?: Gathering } | null)?.note ?? null); }, () => { /* not offered */ });
    return () => { live = false; };
  }, [personal]);
  const collectIn = async (id: string) => {
    try {
      was.current = await mini.kv.get(COLLECT_KEY, workspace.current) ?? null;
      await mini.kv.set(COLLECT_KEY, { id, at: Date.now() }, workspace.current);
    } catch { /* the next passage goes through the sheet again */ }
  };
  const collectAsBefore = async () => { try { if (was.current !== undefined) await mini.kv.set(COLLECT_KEY, was.current, workspace.current); } catch { /* the same */ } };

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
  // A text that is kept as it is shows as the note will read; a quote as the words it is of.
  const asText = mode === "page", preview = previewOf(capture, mode, asText ? 1200 : undefined);
  const from = sourceLine(capture), { back } = capture;
  const needsMore = line !== "" || place !== "mine" || existing;
  const showPicture = useLabSwitch("labsPictures");
  const pictureBox = capture.picture && <CapturedPicture picture={capture.picture} show={showPicture} />;
  const textBox = preview.text && asText
    ? <><div class="notes capture-preview capture-text"><Markdown text={preview.text} readOnly /></div>{preview.cut && <span class="muted capture-count">{count(preview.length)}</span>}</>
    : preview.text
    ? <blockquote class="capture-preview">{preview.text}{preview.cut && <span class="muted capture-count">{count(preview.length)}</span>}</blockquote>
    : <div class="capture-preview capture-bookmark"><span>{capture.title || hostOf(capture.url)}</span><span class="muted capture-url">{capture.url ?? (capture.doc ? docWhere(capture.doc) : "")}</span></div>;
  // Under a picture the title and address would only say again what is over it.
  const previewBox = <>{pictureBox}{(!pictureBox || preview.text) && textBox}</>;
  const canSave = phase === "form" && (!existing || !!target);

  // In a team scope the Notes view lists the team's notes, so a note kept as "Mine" is not there to open.
  const opensHere = (kept: Place) => !(inTeam && kept === "mine");
  const save = async (into?: Gathering) => {
    if (busy.current || (into ? phase !== "form" : !canSave)) return;
    busy.current = true; setPhase("saving"); setError(null); setNotice(null);
    try {
      const to = into && ((await mini.call("notes.get.v1", { id: into.id })) as { note: Target }).note;
      if (to && !line && holds(to.text, capture, mode)) {
        handoff.finish();
        setSaved({ result: { id: to.id, title: to.title, appended: true }, place: "mine", held: true }); setPhase("saved");
        return;
      }
      const result = to ? await mine.append(to, capture, mode, line) : existing && target ? await store.append(target, capture, mode, line, heading?.at) : await store.create(capture, mode, line);
      const kept = to ? "mine" : place;
      handoff.finish();
      // A whole page or a bookmark is a note of its own; passages, and anything added to a note, are the start of a collection.
      if (kept === "mine" && personal && (result.appended || mode === "clip")) await collectIn(result.id);
      setSaved({ result, place: kept }); setPhase("saved");
      await way(result.id, true);
      void setEnded(key, { was: "saved", note: result.id, added: result.appended, opens: opensHere(kept) });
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
      await collectAsBefore();
      void way(saved.result.id, false);
      void setEnded(key, null);
      handoff.typed(line !== "");
      setSaved(null); setPhase("form"); setTarget(null);
      setNotice(saved.result.appended ? "Taken back. The note is as it was." : "Taken back. The new note is in Trash.");
    } catch (e) { setError(explain(e)); }
    finally { setUndoing(false); }
  };

  /** Closing takes the page away, so what it says about itself is written first, for as long as that takes and no longer. */
  const leave = async () => {
    await Promise.race([setEnded(key, { was: "cancelled" }), new Promise((r) => setTimeout(r, 400))]);
    closeSheet();
  };

  saveRef.current = () => save();

  if (phase === "saved" && saved) {
    const r = saved.result;
    // Only once passages are collected in it: what the menus of other apps offer from now on.
    const goesOn = was.current !== undefined && !saved.held;
    const canOpen = saved.opens ?? opensHere(saved.place), before = saved.opens !== undefined;
    return (
      <div class="capture mini-root">
        <div class="capture-done" role="status" ref={openRef}>
          <div class="capture-done-head"><Icon name="check" size={16} color="var(--ok)" /><span>{before ? "This is in your notes already" : saved.held ? `Already in “${r.title}”` : r.appended ? `Added to “${r.title}”` : "Saved to Notes"}</span></div>
          {before ? capture.title && <div class="muted capture-sm">{capture.title}</div> : !r.appended && <div class="muted capture-sm">{r.title}</div>}
          {goesOn && <div class="muted capture-sm">The next words you select can go here too, with one press.</div>}
          {!canOpen && <div class="muted capture-sm">Kept in your own notes on this device. Notes shows the team's notes here, so it is not in that list.</div>}
          {error && <Problem text={error} />}
          <div class="capture-actions">
            {canOpen && <Button kind="primary" onClick={() => { mini.ui.openView({ view: "main", params: { noteId: r.id } }); closeSheet(); }}>Open note</Button>}
            {r.undo && <Button onClick={() => void undo()} disabled={undoing}>Undo</Button>}
            {before && <Button onClick={() => { setSaved(null); setPhase("form"); }}>Save it again</Button>}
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
          <div class="capture-actions"><Button onClick={() => { void setEnded(key, null); handoff.typed(line !== ""); setPhase("form"); }}>Back to the capture</Button></div>
        </div>
      </div>
    );
  }

  const saving = phase === "saving";
  const offer = handoff.offer;
  return (
    <div class="capture mini-root" ref={rootRef}>
      <header class="capture-head">
        <h1 ref={capture.title ? undefined : setHeading} tabIndex={capture.title ? undefined : -1}>Save to Notes</h1>
        {from && <div class="muted capture-sm capture-from">{back && capture.fromApp
          ? <LinkButton size="inline" tone="muted" underline="always" onClick={() => { mini.ui.openView({ app: capture.fromApp ?? "", view: back.view, params: back.params }); }}>{from}</LinkButton> : from}</div>}
        {capture.title && <h2 ref={setHeading} class="capture-title" tabIndex={-1}>{capture.title}</h2>}
      </header>

      {notice && <div class="capture-notice" role="status">{notice}</div>}
      {offer && <section key={offer.key} class="capture-group" aria-label="New capture waiting">
        <p class="capture-notice capture-fine" role="status">{line || inComposition.current
          ? "A new preview is ready. Switching will discard your unsaved line."
          : "A new preview is ready. Keep editing this capture or switch to the new preview."}</p>
        <div class="capture-actions">
          <Button kind="primary" disabled={saving} onClick={e => {
            const button = e.currentTarget;
            const ownsFocus = e.detail === 0 && button instanceof HTMLButtonElement && button.ownerDocument.hasFocus()
              && button.ownerDocument.activeElement === button;
            if (handoff.choose(offer, false) && ownsFocus) focusLine();
          }}>Keep editing</Button>
          <Button kind="ghost" disabled={saving} onClick={e => {
            const button = e.currentTarget;
            const keyboardFrom = e.detail === 0 && button instanceof HTMLButtonElement && button.ownerDocument.hasFocus()
              && button.ownerDocument.activeElement === button ? button : undefined;
            handoff.choose(offer, true, keyboardFrom);
          }}>Switch preview</Button>
        </div>
      </section>}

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
        <Field label="Add a line of your own" value={line} onInput={editLine}
          onCompositionStart={() => { inComposition.current = true; handoff.typed(true); }}
          onCompositionEnd={value => { inComposition.current = false; editLine(value); }} placeholder="Optional" disabled={saving} />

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
          <Radio name="capture-add" checked={existing} onChange={() => setExisting(true)} label="Existing note" sub={heading ? `Added under “${heading.title}”` : "Added as a new block at the end"} />
          {existing && <NotePicker key={place} store={store} value={target} onPick={setTarget} disabled={saving} />}
          {existing && target && headings.length > 0 && (
            <Select label="Where in the note" value={heading && under ? String(under.index) : "end"} disabled={saving}
              onChange={(v) => setUnder(v === "end" ? null : { note: target, index: Number(v) })}
              options={[{ value: "end", label: "At the end" }, ...headings.map((h, i) => ({ value: String(i), label: `${"\u00a0\u00a0".repeat(h.depth)}Under ${h.title}` }))]} />
          )}
        </fieldset>
      </details>

      {!existing && (
        <div class="capture-gather">
          {gathering && personal && <Button icon="plus" title={`Add to “${gathering.title}”`} disabled={saving} onClick={() => void save(gathering)}><span class="capture-gather-name">Add to “{gathering.title}”</span></Button>}
          <LinkButton size="inline" disabled={saving} onClick={() => { setExisting(true); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(".capture-picker input.inp")?.focus()); }}>{gathering && personal ? "Another note…" : "Add to a note you have…"}</LinkButton>
        </div>
      )}

      {sourceWords(capture) && <p class="muted capture-sm capture-fine">{sourceWords(capture)}</p>}
      {error && <Problem text={error} />}

      <footer class="capture-actions">
        <Button onClick={() => { handoff.finish(); setPhase("cancelled"); void leave(); }} disabled={saving}>Cancel</Button>
        <Button kind="primary" onClick={() => void save()} disabled={!canSave} title={`Save (${formatShortcut("Mod+Enter")})`}>{saving ? <><Spinner /> Saving</> : "Save"}</Button>
      </footer>
    </div>
  );
}

/** What went wrong, marked with an icon and a box as well as the colour. */
function Problem({ text }: { text: string }) {
  return <div class="capture-error" role="alert"><Icon name="warn" size={12} /><span>{text}</span></div>;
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
          : failed ? <Problem text={failed} />
          : rows.length === 0 ? <div class="muted capture-sm capture-empty">{query.trim() ? "No note matches that." : "No notes yet. Save this as a new note."}</div>
          : rows.map((n) => <ListRow key={n.id} size="sm" title={n.title} meta={ago(n.updatedAt)} selected={value?.id === n.id} disabled={disabled} onClick={() => onPick(n)} />)}
      </fieldset>
    </div>
  );
}
