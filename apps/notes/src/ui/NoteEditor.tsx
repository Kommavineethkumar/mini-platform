// The editor pane: a note in Trash (read only), the empty state with its starters, or the open note with its toolbar, the
// labs' strips, History, the text (write / split / preview), backlinks and the status bar. It holds no state of its own:
// App.tsx owns the note, the save queue and the refs, and hands them down as `NoteEditorProps`.
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { api } from "../api";
import { RewindLookPanel } from "../RewindLookPanel";
import type { RewindLook } from "../rewindLook";
import type { StainMark } from "../stainMarks";
import { Button, Chip, EmptyPanel, ErrorCard, ErrorNote, Icon, IconButton, IconSwapButton, Kbd, Segmented, Spinner, ago, formatShortcut } from "@mini/kit";
import type { NotesRoom } from "../collab";
import { ConflictBanner } from "../ConflictBanner";
import type { Choice } from "../conflict";
import { kindOf, type NoteKind, type NoteView } from "../core";
import { BatonReviewSlot, BatonStripSlot } from "../labs/BatonSlots";
import { AlsoOnButton, AlsoOnMenu, SurfaceStrip } from "../labs/SurfaceStrip";
import type { Baton } from "../labs/useBaton";
import type { Surface } from "../labs/useSurface";
import { Markdown } from "../markdown";
import type { NoteSaveFailureCard } from "../saveFailure";
import type { NoteHistory } from "./NoteHistory";
import { HistoryPanel } from "./NoteHistory";
import { KindMenu } from "./KindMenu";
import { RunBlock } from "../runs/RunBlock";
import { RUN_STARTERS, runKindOf } from "../runs/starters";
import { MODES, type Announce, type Mode, type NoteConflict, type NotesRefs, type PurgeChoice, type Ref, type SaveState, type Sel } from "./types";

/** Starters offered by the empty editor: each opens a new note already holding the template (saved like any typing). */
const STARTERS = [
  { label: "Meeting notes", icon: "users", text: "# Meeting notes\n\nAttendees: \n\n## Agenda\n- \n\n## Action items\n- [ ] " },
  { label: "To-do list", icon: "check", text: "# To-do\n\n- [ ] \n- [ ] \n- [ ] " },
  { label: "Daily journal", icon: "edit", text: `# Journal · ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}\n\n` },
] as const;

export interface NoteEditorProps {
  refs: NotesRefs;
  sel: Sel; compact: boolean; shell: boolean; inTrash: boolean; readOnly: boolean; team: boolean; personalCopy: boolean;
  notes: NoteView[] | null; room: NotesRoom | null; ctx: typeof mini.context;
  error: string | null; setError: (e: string | null) => void;
  /** The note in Trash being looked at, if it is still there. */
  trashed: NoteView | undefined; purging: boolean; restoreNote: (id: string) => Promise<void>; setConfirmPurge: (choice: PurgeChoice | null) => void;
  back: () => Promise<boolean>; startNew: () => Promise<boolean>; startFrom: (text: string) => Promise<void>; focusSearch: () => void;
  /** "New recipe" / "New notebook": a new note of that kind holding a starter (App.tsx `startKind`). Absent: not offered. */
  startKind?: (kind: NoteKind, text: string) => Promise<void>;
  /** The open note as the list has it (undefined for a new note not saved yet). */
  current: NoteView | undefined; draft: string; draftTitle: string; previewDraft: string;
  mode: Mode; setMode: (next: Mode) => void;
  peerEditing: { name: string } | undefined;
  togglePin: () => Promise<void>; changeKind: (kind: NoteKind) => Promise<void>; deleting: string | null; onDelete: () => void; onShareBrief: () => void; copy: () => Promise<boolean>;
  surface: Surface; baton: Baton; history: NoteHistory;
  actionItems: unknown[]; handOff: () => void; taskTitleCopy?: ComponentChildren; sharedChanges?: ComponentChildren;
  conflict: NoteConflict | null; conflictErr: string | null; settle: (choice: Choice, reviewed: NoteConflict) => Promise<void>;
  /** The open note is being deleted: its text is not to be changed meanwhile. */
  locked: boolean;
  composition: Ref<HTMLTextAreaElement | null>; quoteCaret: Ref<{ noteId: string; at: number; text: string } | null>;
  onInput: (text: string) => void; setDraft: (text: string) => void; setFocused: (focused: boolean) => void; flush: () => Promise<boolean>;
  toggleTask: (line: number, checked: boolean) => void; followLink: (title: string) => void; pickTag: (tag: string) => void; hasNote: (title: string) => boolean;
  openWebLink: (url: string) => boolean; openLinkInWrite: (e: MouseEvent) => void;
  backlinks: { id: string; title: string }[]; openNote: (id: string) => Promise<boolean>;
  failCard: NoteSaveFailureCard | null; announce: Announce; save: SaveState; saveErr: string | null; checkSavedNote?: () => void; wordsCount: number;
  /** Replay (Agent labs): a take-back drawn over the open note (rewindLook.ts), and how to put it away. */
  rewindLook?: RewindLook; onHideRewind: () => void;
  /** Stain (labs): the Agent's values from web pages in this note, as a line above the text and as marks in the preview. */
  stainHere?: string; stainMarks?: readonly StainMark[];
}

export function NoteEditor({
  refs: { selRef, taRef, previewRef, readOnlyRef, deletingRef, workspace, pending, timer },
  sel, compact, shell, inTrash, readOnly, team, personalCopy, notes, room, ctx, error, setError, trashed, purging, restoreNote, setConfirmPurge,
  back, startNew, startFrom, startKind, focusSearch, current, draft, draftTitle, previewDraft, mode, setMode, peerEditing, togglePin, changeKind, deleting, onDelete, onShareBrief, copy,
  surface, baton, history, actionItems, handOff, taskTitleCopy, sharedChanges, conflict, conflictErr, settle, locked, composition, quoteCaret, onInput, setDraft, setFocused, flush,
  toggleTask, followLink, pickTag, hasNote, openWebLink, openLinkInWrite, rewindLook, onHideRewind, stainHere, stainMarks, backlinks, openNote, failCard, announce, save, saveErr, checkSavedNote, wordsCount,
}: NoteEditorProps) {
  const { historyOpen, previewing, toggleHistory } = history;
  const editing = sel.kind !== "none";
  const writable = sel.kind === "note" || sel.kind === "new";
  const showWrite = mode !== "preview";
  const showPreview = mode !== "write";
  const runKind = current ? runKindOf(kindOf(current)) : null;
  return (
    <section class="editor" aria-label={sel.kind === "trash" ? "Deleted note" : "Note editor"} data-mini-region="editor" data-mini-region-label="Note editor">
      {sel.kind === "trash" ? (
        <>
          <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
            {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
            <span class="grow">{trashed?.title ?? "Deleted note"}</span>
            <Button size="sm" icon="history" onClick={() => void restoreNote(sel.id)} disabled={!trashed || purging}>Restore</Button>
            <Button size="sm" kind="danger" icon="trash" onClick={() => trashed && setConfirmPurge({ kind: "one", id: trashed.id, title: trashed.title, trashedAt: trashed.trashedAt })} disabled={!trashed || purging}>Delete permanently</Button>
          </div>
          {trashed ? (
            <div class="preview solo" role="document" aria-label={`Deleted note: ${trashed.title}`} tabIndex={0}><Markdown text={trashed.text} readOnly /></div>
          ) : <div class="center"><span class="muted">This note is no longer in Trash.</span></div>}
          <div class="foot" role="status" data-mini-region="editor/status-bar" data-mini-region-label="Status bar"><Icon name="trash" size={11} /> In Trash{trashed?.trashedAt ? ` · deleted ${ago(trashed.trashedAt)}` : ""} · read only</div>
        </>
      ) : !editing ? (
        <div class="center">
          {inTrash ? (
            <span class="muted">Pick a deleted note to look at it, restore it, or delete it for good.</span>
          ) : (
            <EmptyPanel fill icon="note" level={2}
              title={readOnly ? (notes?.length ? "Pick a note to read" : room?.status === "offline" ? "No cached notes to show" : "No notes here yet") : "Capture a thought"}
              body={readOnly ? "Notes in this space are view only." : notes?.length ? "Open a note from the sidebar, or start from a template." : "Write in Markdown, or start from a template."}
              actions={!readOnly && (<>
                <Button kind="primary" icon="plus" onClick={() => void startNew()}>New note<Kbd>{formatShortcut("Mod+N")}</Kbd></Button>
                {STARTERS.map((t) => <Button key={t.label} icon={t.icon} onClick={() => void startFrom(t.text)}>{t.label}</Button>)}
                {startKind && RUN_STARTERS.map((t) => <Button key={t.label} icon={t.icon} onClick={() => void startKind(t.kind, t.text)}>{t.label}</Button>)}
              </>)}>
              {!!notes?.length && <Button kind="ghost" size="sm" icon="search" onClick={focusSearch}>Search {notes.length} {notes.length === 1 ? "note" : "notes"}</Button>}
            </EmptyPanel>
          )}
        </div>
      ) : (
        <>
          {compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>}
          <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
            {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
            <span class="grow">{!shell && draftTitle}</span>
            {peerEditing && <span class="peer-editing">Editing: {peerEditing.name}</span>}
            <Segmented items={MODES} value={mode} onChange={setMode} label="Editor mode" />
            <div class="editor-actions">
              <IconButton icon="pin" label={current?.pinned ? "Unpin note" : "Pin note"} title={readOnly ? "View only: you can't pin notes here" : undefined} active={!!current?.pinned} color={current?.pinned ? "var(--ink)" : undefined} onClick={togglePin} disabled={!current || readOnly || (deleting === current.id && deletingRef.current?.ws === workspace.current)} />
              <KindMenu current={current} disabled={deleting !== null} fixed={readOnly ? "View only: you can't change kinds here" : undefined} onChange={(k) => void changeKind(k)} />
              <button type="button" class={`btn sm ghost hist-toggle${historyOpen ? " on" : ""}`} aria-label="History" aria-pressed={historyOpen} aria-controls="note-history" onClick={() => void toggleHistory()} disabled={!current || !!room} title={room ? "History is kept for notes in a personal workspace" : "History"}>
                <Icon name="history" size={13} /><span class="hist-label">History</span>
              </button>
              <IconSwapButton icon="copy" activeIcon="check" label="Copy note Markdown" activeLabel="Copied note Markdown" onClick={copy} disabled={!draft} />
              <AlsoOnButton surface={surface} sel={sel} current={current} />
              {team && personalCopy && current && (
                <Button size="sm" kind="ghost" haspopup="dialog" disabled={!draft.trim()} onClick={onShareBrief}>Share as project brief…</Button>
              )}
              {!readOnly && <IconButton icon="trash" label="Delete note" onClick={onDelete} disabled={!current || deleting !== null} />}
            </div>
          </div>
          <SurfaceStrip surface={surface} sel={sel} current={current} draft={draft} />
          <AlsoOnMenu surface={surface} sel={sel} />
          <BatonStripSlot baton={baton} />
          {(actionItems.length > 0 || ctx?.account) && (
            <div class="collaboration" data-mini-region="editor/collaboration" data-mini-region-label="Hand-off bar">
              {actionItems.length > 0 && <><span class="num">{actionItems.length} open {actionItems.length === 1 ? "item" : "items"}</span><Button size="sm" onClick={handOff} disabled={workspace.current !== ctx?.workspace}>Hand off items</Button></>}
              <Button size="sm" onClick={() => mini.ui.openView({ app: "dev.mini.teamboard", view: "main" })}>Open board</Button>
            </div>
          )}
          {taskTitleCopy}
          {sharedChanges}
          <HistoryPanel history={history} workspace={workspace} />
          {!previewing && current && runKind && (
            <RunBlock key={`${workspace.current}:${current.id}`} kind={runKind} noteId={current.id} text={draft} shared={team} />
          )}
          {previewing ? (
            <div class="body rev-preview" role="document" aria-label={`Earlier version: ${previewing.title}`} tabIndex={0}>{previewing.text}</div>
          ) : (
            <>
            <BatonReviewSlot baton={baton} draft={draft} />
            {rewindLook && sel.kind === "note" && sel.id === rewindLook.noteId && (
              <RewindLookPanel look={rewindLook} note={current ? { text: draft, updatedAt: current.updatedAt, saved: draft === current.text } : undefined}
                loadVersions={(id) => api.revisions(id)} onHide={onHideRewind} />
            )}
            {conflict && sel.kind === "note" && conflict.id === sel.id && <ConflictBanner conflict={conflict} onChoose={(c) => void settle(c, conflict)} error={conflictErr} readOnly={readOnly} />}
            {stainHere && !conflict && !(baton.batonShown && baton.batonReview) && <p class="stain-here" title="The Agent wrote these here from web pages. Switch to Preview to see each one.">{stainHere}</p>}
            <div class={`panes mode-${mode}`} data-mini-region="editor/body" data-mini-region-label="Note text">
              {showWrite && <textarea ref={taRef} class="body" aria-label="Note text" value={draft} disabled={locked} readOnly={readOnly} aria-readonly={readOnly ? "true" : undefined} placeholder="Start writing. The first line becomes the title." spellcheck onClick={openLinkInWrite}
                onCompositionStart={e => {
                  if (readOnlyRef.current) return;
                  composition.current = e.currentTarget;
                  window.clearTimeout(timer.current);
                }}
                onCompositionEnd={e => {
                  if (composition.current !== e.currentTarget) return;
                  composition.current = null;
                  if (!readOnlyRef.current) { baton.batonTyped(); onInput(e.currentTarget.value); }
                  else { pending.current = e.currentTarget.value; setDraft(e.currentTarget.value); }
                }}
                onInput={e => { if (!readOnlyRef.current) { baton.batonTyped(); onInput(e.currentTarget.value); } }} onFocus={() => setFocused(true)} onBlur={(e) => { const t = e.target as HTMLTextAreaElement; const o = selRef.current; quoteCaret.current = o.kind === "note" ? { noteId: o.id, at: t.selectionEnd, text: t.value } : null; setFocused(false); void flush(); }} />}
              {showPreview && (
                <div ref={previewRef} class={`preview${showWrite ? "" : " solo"}`} role="document" aria-label="Note preview" tabIndex={0}>
                  <Markdown text={previewDraft} onToggleTask={writable && !locked && !readOnly && previewDraft === draft ? toggleTask : undefined} onWikiLink={followLink} onTag={pickTag} hasNote={hasNote} onLink={openWebLink} readOnly={locked || readOnly} stain={stainMarks?.length ? stainMarks : undefined} />
                </div>
              )}
            </div>
            </>
          )}
          {!previewing && backlinks.length > 0 && (
            <nav class="backlinks" aria-label="Linked from" data-mini-region="editor/backlinks" data-mini-region-label="Backlinks">
              <span class="backlinks-label"><Icon name="link" size={11} /> Linked from</span>
              {backlinks.map((n) => <Chip key={n.id} class="backlink" title={`Open “${n.title}”`} onClick={() => void openNote(n.id)}>{n.title}</Chip>)}
            </nav>
          )}
          {failCard && (
            <div class="notes-save-fail" data-failure={failCard.kind}>
              <ErrorCard title={failCard.title} happened={failCard.happened} safe={failCard.safe} todo={failCard.todo}
                details={failCard.details} level={2} focusAction
                action={failCard.action === "retry" ? { label: "Try again", icon: "refresh", onClick: () => void flush() }
                  : failCard.action === "copy" ? { label: "Copy the text", icon: "copy", onClick: () => void copy().then((ok) => { if (ok) announce("Copied the text."); }) }
                  : undefined} />
            </div>
          )}
          <div class="foot" role="status" data-mini-region="editor/status-bar" data-mini-region-label="Status bar">
            {save === "saving" && <><Spinner /> Saving…</>}
            {save === "saved" && <><Icon name="check" size={11} /> Saved</>}
            {save === "error" && (failCard ? <span class="err">Not saved</span>
              : <span class="err">{checkSavedNote ? saveErr : `Not saved: ${saveErr}`} <button type="button" class="btn sm" onClick={checkSavedNote ?? (() => void flush())}>{checkSavedNote ? "Check saved note" : "Retry"}</button></span>)}
            {previewing && <><Icon name="history" size={11} /> Previewing a version from {ago(previewing.at)} · read only</>}
            {save === "unsaved" && <>Unsaved changes</>}
            {save === "stored" && <>Stored text matches your draft</>}
            {!previewing && save === "idle" && current && <>Last edited · {ago(current.updatedAt)}</>}
            <span style={{ flex: 1 }} />
            <span class="num">{wordsCount} words</span>
          </div>
        </>
      )}
    </section>
  );
}
