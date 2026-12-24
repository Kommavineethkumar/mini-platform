// The editor's quieter menus. `EditorMore`: the one "More" button at the end of the note toolbar, holding what used to be a
// row of buttons (change kind, copy with its formatting or as Markdown, Also on…, share as a brief, a task on Board, its to-dos on Board, delete), the note as a file: export as
// Markdown, as a web page or as slides, all notes as a ZIP, import notes (NoteFiles.tsx), run a recipe on it (runs/recipeThis.ts), its words as stickies in Canvas (sources/board.ts), and what agents may do with it. `StartFromMenu`: the empty editor's
// "Start from a template…", holding the starters that used to be a row of buttons. Both are kit menus (Popover + MenuItem).
import { deckWorthy } from "@mini/deck/markdown";
import { mini } from "@mini/sdk";
import { Button, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ADD_WORK_ICON, ADD_WORK_LABEL } from "../addWork";
import { agentsOnlyRead, kindOf, titleOf, type AgentAccess, type NoteKind, type NoteView } from "../core";
import { KIND_ICON } from "../kinds";
import { copyWords, linkTo } from "../noteLink";
import type { Surface } from "../labs/useSurface";
import type { TemplateMenu } from "../templates/useTemplates";
import { RUN_STARTERS } from "../runs/starters";
import { GATHER_KEYS } from "../gather/useGatherPanel";
import { KindPicker } from "./KindMenu";
import { copyFormatted } from "./copyFormatted";
import type { NoteFiles } from "./NoteFiles";
import type { Sel } from "./types";

/** Starters offered by the empty editor: each opens a new note already holding the template (saved like any typing). */
const STARTERS = [
  { label: "Meeting notes", icon: "users", text: "# Meeting notes\n\nAttendees: \n\n## Agenda\n- \n\n## Action items\n- [ ] " },
  { label: "To-do list", icon: "check", text: "# To-do\n\n- [ ] \n- [ ] \n- [ ] " },
  { label: "Daily journal", icon: "edit", text: `# Journal · ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}\n\n` },
] as const;

const MORE_WIDTH = 304;
/** The most rows a menu shows at once (docs/dev/SIMPLE_FIRST.md). */
const MENU_MOST = 10;

/** Put the keyboard back on the toolbar's More button, after a menu it led to has closed (or a control beside it has gone). */
export function focusMore() {
  document.querySelector<HTMLButtonElement>('.editor .editor-actions button[aria-label="More"]')?.focus({ preventScroll: true });
}

type At = { x: number; y: number };

export function EditorMore({ sel, current, draft, readOnly, team, personalCopy, deleting, board, surface, copy, onCopyNote, onChecklist, files, find, onShareBrief, onPublish, onDelete, changeKind, setAgentAccess, onFollowUp, onBoard, onRunRecipe, onSources, onAddToTask, onStickies, onGather, onArrange, onTemplate, onConnections, selected, sendTo }: {
  sel: Sel; current: NoteView | undefined; draft: string; readOnly: boolean; team: boolean; personalCopy: boolean; deleting: string | null;
  /** Offer "Open Team board": someone is signed in, or the note has open items to take there. */
  board: boolean;
  /** The note as a file, and files as notes. `files.pick` is absent where importing does not apply. */
  files: Pick<NoteFiles, "exportAs" | "exportSlides" | "exportAll" | "print" | "pick">;
  /** Find in this note (labs): opens its bar. Absent: not offered. */
  find?: () => void;
  surface: Surface; copy: () => Promise<boolean>;
  /** Make a new note with the same words. Absent where notes cannot be added. */
  onCopyNote?: () => void;
  /** Make a to-do of every line under the title (insert/tickRules.ts). Absent for a note that is no plain list. */
  onChecklist?: () => void;
  onShareBrief: () => void; onDelete: () => void;
  /** Offer "Publish to your organisation…": in a team workspace, whose organisation the page is for. */
  onPublish?: () => void; changeKind: (kind: NoteKind) => Promise<void>;
  setAgentAccess?: (access: AgentAccess) => Promise<void>;
  /** A follow-up from meeting notes (labs): absent while the switch is off. */
  onFollowUp?: () => void;
  /** Add the note's open to-dos to Board: absent without any, or without Board. Its sheet opens Board too, so "Open Team board" goes. */
  onBoard?: () => void;
  /** "Sources in this note" (sources/): offered once the note names two. */
  onSources?: () => void;
  /** Put the note's words on a board as stickies (sources/board.ts). Absent when nothing stands under its title: not offered. */
  onStickies?: () => void;
  /** "Your sources" beside the note (gather/): add a quote from what the person kept. Absent where the text cannot be changed. */
  onGather?: () => void;
  /** Move and split the note's parts (labs, parts/): offered once it has two headings. */
  onArrange?: () => void;
  /** Open Recipes with this note to run one on (runs/recipeThis.ts). Absent: not offered. */
  onRunRecipe?: () => void;
  /** The words selected in the note's text, "" for none: they are what "Send to…" sends then. */
  selected: () => string;
  sendTo: (selection: string) => void;
  /** Make a template of the note (labs): absent while the switch is off. */
  onTemplate?: () => void;
  /** The notes this one links with, both ways (labs). Absent: not offered. */
  onConnections?: () => void;
  /** Put the open note on a task of Board (addWork.ts). Absent where nobody else on that board could open it. */
  onAddToTask?: () => void;
}) {
  const [at, setAt] = useState<At | null>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // What was selected when the menu opened.
  const [selection, setSelection] = useState("");
  const revealed = useRef<HTMLDivElement>(null);
  // The picker a row opened in place of this menu; focus comes back to More when it closes.
  const [follow, setFollow] = useState<"kind" | "also" | null>(null);
  const { surf, alsoMenu, setAlsoMenu } = surface;
  useEffect(() => {
    if (follow === "also" && !alsoMenu) { setFollow(null); focusMore(); }
  }, [follow, alsoMenu]);

  const kind = current ? kindOf(current) : null;
  const canKind = !!current && kind === "note" && !readOnly;
  const canAlso = surf.on && sel.kind === "note";
  const canShare = team && personalCopy && !!current;
  const canDelete = !readOnly;

  // What another note says to link to this one; a title with brackets in it cannot be linked.
  const link = current ? linkTo(titleOf(draft)) : null;
  const canCopyNote = !!onCopyNote && !!current;
  const slides = open && deckWorthy(draft);
  // A menu stays within ten rows: past that, the ones used least wait behind "More…" and open in place.
  const rows = [link, onChecklist, canKind, find, onArrange, onConnections, true, true, true, true, true, true, slides, files.pick, files.print, onGather, onSources, onFollowUp, onTemplate, onRunRecipe, onStickies, canAlso, canShare, onPublish && current, onAddToTask, onBoard || (board && !onAddToTask), setAgentAccess && current, canDelete].filter(Boolean).length;
  const long = rows + (canCopyNote ? 1 : 0) > MENU_MOST;
  // The note as a file, and as stickies, go first; the other places for it follow only when that is not enough ("More…" is a row too).
  const inSight = rows - [true, true, true, slides, files.pick, files.print, onStickies, link, onChecklist].filter(Boolean).length + 1;
  const longer = inSight > MENU_MOST;
  // A copy is made often enough to show at once, but never in the place of one of those rows.
  const copyUp = !long || inSight < MENU_MOST;
  // The keyboard goes to the first row "More…" brought in.
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);

  const close = () => setOpen(false);
  const toggle = (e: MouseEvent) => {
    setAll(false);
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, b.right - MORE_WIDTH), y: b.bottom + 4 });
    setSelection(open ? "" : selected());
    setOpen(!open);
  };
  const closeKind = () => { setFollow(null); focusMore(); };
  // The rows a long menu keeps behind "More…"; a short one has them in their usual places.
  const fileRows = <>
    <MenuItem icon="download" disabled={!draft.trim()} onClick={() => { close(); files.exportAs("markdown"); }}>Export as Markdown</MenuItem>
    <MenuItem icon="globe" disabled={!draft.trim()} onClick={() => { close(); files.exportAs("html"); }}>Export as web page</MenuItem>
    {/* A note in sections, or with a table, makes slides; any other is one paragraph on one slide. */}
    {slides && <MenuItem icon="present" onClick={() => { close(); files.exportSlides(); }}>Export as slides</MenuItem>}
    <MenuItem icon="download" onClick={() => { close(); files.exportAll(); }}>Export all notes</MenuItem>
    {files.pick && <MenuItem icon="upload" onClick={() => { close(); files.pick?.(); }}>Import notes…</MenuItem>}
  </>;
  const copyRow = canCopyNote && <MenuItem icon="doc" disabled={!draft.trim()} onClick={() => { close(); setTimeout(() => onCopyNote?.(), 0); }}>Make a copy</MenuItem>;
  const noteRows = <>
    {!copyUp && copyRow}
    {onChecklist && <MenuItem icon="check" sub="A to-do of every line under the title" onClick={() => { close(); onChecklist(); }}>Make a checklist</MenuItem>}
    {link && <MenuItem icon="link" onClick={() => { close(); void copyWords(link).then((ok) => { if (ok) void mini.ui.toast("Copied. Paste it in another note to link to this one."); else void mini.ui.toastError("Could not copy"); }); }}>Copy a link to this note</MenuItem>}
  </>;
  // The words say what lands, so it is not taken for the Team board, or for "Also on…", which keeps the note whole.
  const stickyRow = onStickies && <MenuItem icon="grid" sub="Its points as stickies in Canvas" onClick={() => { close(); onStickies(); }}>Put on a board</MenuItem>;
  const placeRows = <>
    {canAlso && <MenuItem icon="link" disabled={!current} onClick={() => { close(); if (!at) return; setFollow("also"); setAlsoMenu({ x: at.x, y: at.y }); }}>Also on…</MenuItem>}
    {canShare && <MenuItem icon="note" disabled={!draft.trim()} onClick={() => { close(); onShareBrief(); }}>Share as project brief…</MenuItem>}
  </>;
  // Board takes the note itself, its open to-dos, or, with neither to take, is just opened.
  const taskRow = onAddToTask && <MenuItem icon={ADD_WORK_ICON} disabled={deleting !== null} onClick={() => { close(); onAddToTask(); }}>{ADD_WORK_LABEL}</MenuItem>;
  const boardRow = onBoard ? <MenuItem icon="kanban" onClick={() => { close(); onBoard(); }}>Add to-dos to Board…</MenuItem> : board && !onAddToTask && <MenuItem icon="kanban" onClick={() => { close(); void mini.ui.openView({ app: "dev.mini.teamboard", view: "main" }); }}>Open Team board</MenuItem>;
  return (
    <>
      <IconButton icon="more" label="More" haspopup="menu" expanded={open || follow !== null} onClick={toggle} />
      {open && at && (
        <Popover x={at.x} y={at.y} width={MORE_WIDTH} label="More" onClose={close}>
          {canKind && <MenuItem icon={KIND_ICON.note} disabled={deleting !== null} onClick={() => { close(); setFollow("kind"); }}>Change kind…</MenuItem>}
          {/* The menu gives the keyboard back to its button as it closes; the bar takes it after that. */}
          {find && <MenuItem icon="search" shortcut={formatShortcut("Mod+F")} onClick={() => { close(); setTimeout(find, 0); }}>Find in this note</MenuItem>}
          {onGather && <MenuItem icon="bookmark" shortcut={formatShortcut(GATHER_KEYS)} onClick={() => { close(); setTimeout(onGather, 0); }}>Add from your sources…</MenuItem>}
          {onArrange && <MenuItem icon="list" onClick={() => { close(); onArrange(); }}>Arrange the parts…</MenuItem>}
          <MenuItem icon="copy" disabled={!draft.trim()} onClick={() => { close(); void copyFormatted(draft).then((ok) => { if (ok) void mini.ui.toast("Copied with its formatting"); else void mini.ui.toastError("Could not copy"); }); }}>Copy with formatting</MenuItem>
          {onSources && <MenuItem icon="book" onClick={() => { close(); onSources(); }}>Sources in this note</MenuItem>}
          {onConnections && <MenuItem icon="link" onClick={() => { close(); setTimeout(onConnections, 0); }}>Show connections</MenuItem>}
          <MenuItem icon="copy" disabled={!draft} onClick={() => { close(); void copy().then((ok) => { if (ok) void mini.ui.toast("Copied"); }); }}>Copy as Markdown</MenuItem>
          {copyUp && copyRow}
          {!long && noteRows}
          {/* The menu closes first, so it is not on the paper. */}
          {files.print && <MenuItem icon="file" shortcut={formatShortcut("Mod+P")} disabled={!draft.trim()} onClick={() => { close(); setTimeout(() => files.print?.(), 0); }}>Print or save as PDF</MenuItem>}
          {!long && fileRows}
          <MenuItem icon="send" disabled={!draft.trim() || deleting !== null} sub={selection.trim() ? "The selected text" : undefined} onClick={() => { close(); sendTo(selection); }}>Send to…</MenuItem>
          {onFollowUp && <MenuItem icon="mail" disabled={!draft.trim()} onClick={() => { close(); onFollowUp(); }}>Write a follow-up…</MenuItem>}
          {onTemplate && <MenuItem icon="doc" disabled={!draft.trim()} onClick={() => { close(); onTemplate(); }}>Make a template…</MenuItem>}
          {onRunRecipe && <MenuItem icon="play" disabled={!draft.trim()} onClick={() => { close(); onRunRecipe(); }}>Run a recipe on this…</MenuItem>}
          {!long && stickyRow}
          {!longer && placeRows}
          {onPublish && current && <MenuItem icon="org" disabled={!draft.trim()} onClick={() => { close(); onPublish(); }}>Publish to your organisation…</MenuItem>}
          {!longer && taskRow}
          {!longer && boardRow}
          {setAgentAccess && current && <MenuItem icon="lock" check={agentsOnlyRead(current)} disabled={deleting !== null}
            onClick={() => { close(); void setAgentAccess(agentsOnlyRead(current) ? "change" : "read"); }}>Agents can only read</MenuItem>}
          {long && (all ? <div ref={revealed} style={{ display: "contents" }}>{noteRows}{fileRows}{stickyRow}{longer && <>{placeRows}{taskRow}{boardRow}</>}</div> : <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem>)}
          {canDelete && <MenuSep />}
          {canDelete && <MenuItem icon="trash" danger disabled={!current || deleting !== null} onClick={() => { close(); onDelete(); }}>Delete note</MenuItem>}
        </Popover>
      )}
      {follow === "kind" && at && kind && (
        <KindPicker at={at} current={kind} onChange={(k) => void changeKind(k)} onClose={closeKind} />
      )}
    </>
  );
}

/** How many of the person's own templates the menu shows before "More…". */
const OWN_FIRST = 5;

/**
 * The empty editor's second way in: a menu of starters. "New recipe" / "New notebook" are offered only with `startKind`,
 * and "Import notes…" only with `onImport`: an empty library is when a person brings their notes in, and no note
 * is open then to carry a More menu. With `templates` (labs) the person's own come first; past ten rows the rest waits
 * behind "More…". `quiet`: the "More…" at the end of the line of choices in an empty new note opens the same menu.
 */
export function StartFromMenu({ startFrom, startKind, onImport, templates, quiet }: { startFrom: (text: string) => Promise<unknown>; startKind?: (kind: NoteKind, text: string) => Promise<void>; onImport?: () => void; templates?: TemplateMenu; quiet?: boolean }) {
  const [at, setAt] = useState<At | null>(null);
  const [all, setAll] = useState(false);
  const revealed = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);
  const close = () => setAt(null);
  const own = templates?.own ?? [];
  const long = own.length + STARTERS.length + (startKind ? RUN_STARTERS.length : 0) + (onImport ? 1 : 0) + (own.length ? 1 : 0) > MENU_MOST;
  const ownRow = (t: { id: string; name: string }) => <MenuItem key={t.id} icon="doc" onClick={() => { close(); templates?.start(t.id); }}>{t.name}</MenuItem>;
  const rest = <>
    {startKind && RUN_STARTERS.map((t) => <MenuItem key={t.label} icon={t.icon} onClick={() => { close(); void startKind(t.kind, t.text); }}>{t.label}</MenuItem>)}
    {onImport && <MenuSep />}
    {onImport && <MenuItem icon="upload" onClick={() => { close(); onImport(); }}>Import notes…</MenuItem>}
  </>;
  const button = (
    <Button kind="ghost" icon={quiet ? undefined : "note"} label={quiet ? "More templates" : undefined} haspopup="menu" expanded={!!at}
      onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAll(false); setAt(at ? null : { x: b.left, y: b.bottom + 4 }); }}>{quiet ? "More…" : "Start from a template…"}</Button>
  );
  return (
    <>
      {templates ? <span data-templates-menu>{button}</span> : button}
      {at && (
        <Popover x={at.x} y={at.y} width={templates ? 260 : 220} label="Templates" onClose={close}>
          {own.slice(0, long ? OWN_FIRST : own.length).map(ownRow)}
          {long && all && own.length > OWN_FIRST && <div ref={revealed} style={{ display: "contents" }}>{own.slice(OWN_FIRST).map(ownRow)}</div>}
          {own.length > 0 && <MenuSep />}
          {templates ? templates.starters.map((t) => <MenuItem key={t.name} icon={t.icon} onClick={() => { close(); templates.start(t.name); }}>{t.name}</MenuItem>)
            : STARTERS.map((t) => <MenuItem key={t.label} icon={t.icon} onClick={() => { close(); void startFrom(t.text); }}>{t.label}</MenuItem>)}
          {startKind && !long && <MenuSep />}
          {!long ? rest : all ? <div ref={own.length > OWN_FIRST ? undefined : revealed} style={{ display: "contents" }}>{rest}</div> : <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem>}
          {own.length > 0 && <MenuSep />}
          {own.length > 0 && templates && <MenuItem icon="gear" onClick={() => { close(); templates.manage(); }}>Manage your templates…</MenuItem>}
        </Popover>
      )}
    </>
  );
}
