// The editor's quieter menus. `EditorMore`: the one "More" button at the end of the note toolbar, holding what used to be a
// row of buttons (copy with its formatting or as Markdown, change kind, Also on…, share as a brief, a task on Board, its to-dos on Board, a session about it, delete), the note as a file: export as
// Markdown, as a web page, as a Word document or as slides, all notes as a ZIP, import notes (NoteFiles.tsx), run a recipe on it (runs/recipeThis.ts), work through its commands in Terminal (runs/stepsThis.ts), its words as stickies in Canvas (sources/board.ts), make an app from it (makeAppThis.ts), and what agents may do with it. `StartFromMenu`: the empty editor's
// "Start from a template…", holding the starters that used to be a row of buttons. Both are kit menus (Popover + MenuItem).
import { deckWorthy } from "@mini/deck/markdown";
import { MAKE_APP_LABEL, mini } from "@mini/sdk";
import { MAKE_CARDS_LABEL } from "@mini/sdk/makeCards";
import { ON_BOARD_ICON } from "@mini/sdk/onBoards";
import { Button, IconButton, MenuItem, MenuSep, MOVE_WORK_LABEL, Popover, formatShortcut } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ADD_WORK_ICON, ADD_WORK_LABEL } from "../addWork";
import { agentsOnlyRead, kindOf, titleOf, type AgentAccess, type NoteKind, type NoteView } from "../core";
import { KIND_ICON } from "../kinds";
import { copyWords, linkTo } from "../noteLink";
import type { Surface } from "../labs/useSurface";
import type { OpenTogether } from "../openTogether";
import { SESSION_ICON, SESSION_ONE_LABEL } from "../sessionAbout";
import type { GoWay } from "../gothrough/useGoThrough";
import type { TemplateMenu } from "../templates/useTemplates";
import { MOVE_KEY } from "../movewords/key";
import { RUN_STARTERS } from "../runs/starters";
import { GATHER_KEYS } from "../gather/useGatherPanel";
import { ALOUD_KEY, ALOUD_LABEL } from "../aloud/key";
import { CALM_KEY, CALM_LABEL } from "../calm/key";
import { PRESENT_KEY, PRESENT_LABEL } from "../present/key";
import { SUPPORT_KEY, SUPPORT_LABEL } from "../support/key";
import { KeysDialog } from "./KeysDialog";
import { KindPicker } from "./KindMenu";
import { copyFormatted } from "./copyFormatted";
import type { NoteFiles } from "./NoteFiles";
import { FIRST_STARTERS, MORE_STARTERS } from "./starters";
import type { Sel } from "./types";

const MORE_WIDTH = 304;
/** The most rows a menu shows at once (docs/dev/SIMPLE_FIRST.md). */
const MENU_MOST = 10;

/** Put the keyboard back on the toolbar's More button, after a menu it led to has closed (or a control beside it has gone). */
export function focusMore() {
  document.querySelector<HTMLButtonElement>('.editor .editor-actions button[aria-label="More"]')?.focus({ preventScroll: true });
}

type At = { x: number; y: number };

export function EditorMore({ sel, current, draft, readOnly, team, personalCopy, deleting, board, surface, copy, onCopyNote, onChecklist, files, find, comments, onAskRead, onShareBrief, onPublish, onDelete, changeKind, onLook, setAgentAccess, onFollowUp, onBoard, boardWords, onRunRecipe, onSteps, onSources, openTogether, onAddToTask, onStickies, layOut, onSession, onMakeApp, onMakeCards, onGather, onDraw, onRecord, support, onArrange, onTemplate, onConnections, onBringBack, onMoveWords, onMoveAway, going, onCalm, onPresent, onAloud, selected, sendTo, onForSomeone }: {
  sel: Sel; current: NoteView | undefined; draft: string; readOnly: boolean; team: boolean; personalCopy: boolean; deleting: string | null;
  /** Offer "Open Team board": someone is signed in, or the note has open items to take there. */
  board: boolean;
  /** The note as a file, and files as notes. `files.pick` is absent where importing does not apply. */
  files: Pick<NoteFiles, "written" | "exportAs" | "exportWord" | "copyOut" | "exportSlides" | "exportAll" | "print" | "pick">;
  /** Find in this note (labs): opens its bar. Absent: not offered. */
  find?: () => void;
  /** Comments on the text (labs): opens their panel. Absent: not a shared note, or the switch is off. */
  comments?: () => void;
  /** Ask people to read this (labs): opens its sheet. Absent: not a shared note this person may write in, or the switch is off. */
  onAskRead?: () => void;
  surface: Surface; copy: () => Promise<boolean>;
  /** Make a new note with the same words. Absent where notes cannot be added. */
  onCopyNote?: () => void;
  /** Make a to-do of every line under the title (insert/tickRules.ts). Absent for a note that is no plain list. */
  onChecklist?: () => void;
  onShareBrief: () => void; onDelete: () => void;
  /** Offer "Publish to your organisation…": in a team workspace, whose organisation the page is for. */
  onPublish?: () => void; changeKind: (kind: NoteKind) => Promise<void>;
  /** Choose the note's icon and cover (labs, look/). Absent: not offered. */
  onLook?: (() => void) | undefined;
  setAgentAccess?: (access: AgentAccess) => Promise<void>;
  /** A follow-up from meeting notes (labs): absent while the switch is off. */
  onFollowUp?: () => void;
  /** Add the note's open to-dos and decisions to Board: absent without any, or without Board. `boardWords` says which it has. Its sheet opens Board too, so "Open Team board" goes. */
  onBoard?: () => void; boardWords?: string;
  /** "Sources in this note" (sources/): offered once the note names two. */
  onSources?: () => void;
  /** Open the note's web links as one tab group (labs, openTogether.ts): absent with fewer than two, or while the switch is off. */
  openTogether?: OpenTogether;
  /** Put the note's words on a board as stickies (sources/board.ts). Absent when nothing stands under its title: not offered. */
  onStickies?: () => void;
  /** Lay the note out on a board and keep the two in step, or open the board it is on (OnBoards.tsx, Canvas's Labs). It stands in for "Put on a board", which copies the same words once. */
  layOut?: { label: string; sub?: string; run: () => void } | undefined;
  /** What the note holds as cards for a live session (sessionAbout.ts). Absent without Creative. */
  onSession?: (() => void) | undefined;
  /** "Your sources" beside the note (gather/): add a quote from what the person kept. Absent where the text cannot be changed. */
  onGather?: () => void;
  /** Make a drawing where the caret is (pictures/draw/). Absent where the text cannot be changed. */
  onDraw?: (() => void) | undefined;
  /** Record the voice where the caret is (recordings/). Absent where the text cannot be changed. */
  onRecord?: (() => void) | undefined;
  /** "Find support for this" (support/): a row only while words are chosen or the caret is in a sentence. */
  support?: { offered: () => boolean; start: () => void };
  /** Move and split the note's parts (labs, parts/): offered once it has two headings. */
  onArrange?: () => void;
  /** Say the day this note comes back on (labs, bringback/). Absent: not offered. */
  onBringBack?: () => void;
  /** Move the chosen lines to another note (labs, movewords/). Absent: not offered. */
  onMoveWords?: () => void;
  /** To another of the person's workspaces, in Mini's own window. Absent: there is none, or they may not take it from here. */
  onMoveAway?: (() => void) | undefined;
  /** Go through the note's list one step at a time (labs, gothrough/). Absent: no list, or the switch is off. */
  going?: GoWay | undefined;
  /** The open note alone, for writing (calm/). Absent where it cannot be written in. */
  onCalm?: () => void;
  /** The note as slides, one at a time (present/). Absent for one with no words. */
  onPresent?: () => void;
  /** The note read aloud, from the caret or the chosen words (aloud/). Absent for one with no words. */
  onAloud?: () => void;
  /** Open Recipes with this note to run one on (runs/recipeThis.ts). Absent: not offered. */
  onRunRecipe?: () => void;
  /** Open the note's commands as steps in Terminal (runs/stepsThis.ts, labs). Absent: not offered. */
  onSteps?: () => void;
  /** Hand the note to Builder to make an app from (makeAppThis.ts). Absent: not offered. */
  onMakeApp?: () => void;
  /** Flashcards from this note. Absent where a card could not lead back to it. */
  onMakeCards?: () => void;
  /** The words selected in the note's text, "" for none: they are what "Send to…" sends then. */
  selected: () => string;
  sendTo: (selection: string) => void;
  /** Make a template of the note (labs): absent while the switch is off. */
  onTemplate?: () => void;
  /** The notes this one links with, both ways (labs). Absent: not offered. */
  onConnections?: () => void;
  /** Put the open note on a task of Board (addWork.ts). Absent where nobody else on that board could open it. */
  onAddToTask?: () => void;
  /** One page of this note and the ones around it, to hand to somebody (forsomeone/). Absent for a note not saved yet. */
  onForSomeone?: () => void;
}) {
  const [at, setAt] = useState<At | null>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // What was selected when the menu opened.
  const [selection, setSelection] = useState("");
  const [onSentence, setOnSentence] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const revealed = useRef<HTMLDivElement>(null);
  // The picker a row opened in place of this menu; focus comes back to More when it closes.
  const [follow, setFollow] = useState<"kind" | "also" | null>(null);
  const { surf, alsoMenu, setAlsoMenu } = surface;
  useEffect(() => {
    if (follow === "also" && !alsoMenu) { setFollow(null); focusMore(); }
  }, [follow, alsoMenu]);

  const kind = current ? kindOf(current) : null;
  // A new note with nothing in it yet has nothing to copy, send, export or delete: those rows come with the first words.
  const blank = !current && !draft.trim();
  const canKind = !!current && kind === "note" && !readOnly;
  const canAlso = surf.on && sel.kind === "note" && !blank;
  const canShare = team && personalCopy && !!current;
  const canDelete = !readOnly && !blank;

  // What another note says to link to this one; a title with brackets in it cannot be linked.
  const link = current ? linkTo(titleOf(draft)) : null;
  const canCopyNote = !!onCopyNote && !!current;
  const slides = open && deckWorthy(draft);
  // A menu stays within ten rows ("More…" is one of them). Past that, whole groups wait behind it and open in place, the ones used
  // least first, and only as many as it takes.
  const count = (...on: unknown[]) => on.filter(Boolean).length;
  const locked = !!setAgentAccess && !!current && agentsOnlyRead(current);
  const groups = [
    // What few people need: the kind, the Markdown, what agents may do (in sight while it is on), the note as a file, as stickies.
    count(canKind, onPresent, onAloud, onRecord, !blank, setAgentAccess && current && !locked, !blank, !blank, !blank, true, slides, files.pick, layOut ?? onStickies, onSession, onMakeApp, !blank && onMakeCards, link, onChecklist, true),
    count(canAlso, canShare, onMoveAway, onAddToTask, onBoard || (board && !onAddToTask)),
    count(onFollowUp, onTemplate, onRunRecipe, onSteps, onSources, onPublish && current),
    count(onSentence, onLook, onArrange, openTogether, onMoveWords, onBringBack, onConnections, files.print, onCalm),
  ];
  const front = count(going, find, onDraw, onGather, comments, onAskRead, !blank && onForSomeone, !blank, !blank, locked, canDelete);
  let wait = 0;
  let shown = front + groups.reduce((n, g) => n + g, 0);
  for (; shown + (wait ? 1 : 0) > MENU_MOST && wait < groups.length; wait++) shown -= groups[wait] ?? 0;
  // A copy is made often enough to show at once, but never in the place of one of those rows.
  if (canCopyNote && !wait && shown === MENU_MOST) { shown -= groups[0] ?? 0; wait = 1; }
  const copyUp = shown + (wait ? 1 : 0) < MENU_MOST;
  const long = wait > 0;
  // The keyboard goes to the first row "More…" brought in.
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);

  const close = () => setOpen(false);
  const toggle = (e: MouseEvent) => {
    setAll(false);
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, b.right - MORE_WIDTH), y: b.bottom + 4 });
    setSelection(open ? "" : selected());
    setOnSentence(!open && !!support?.offered());
    setOpen(!open);
  };
  const closeKind = () => { setFollow(null); focusMore(); };
  // The rows a long menu keeps behind "More…"; a short one has them in their usual places.
  const kindRow = canKind && <MenuItem icon={KIND_ICON.note} disabled={deleting !== null} onClick={() => { close(); setFollow("kind"); }}>Change kind…</MenuItem>;
  const markdownRow = !blank && <MenuItem icon="copy" disabled={!draft} onClick={() => { close(); if (files.copyOut("copyMarkdown")) return; void copy().then((ok) => { if (ok) void mini.ui.toast("Copied"); }); }}>Copy as Markdown</MenuItem>;
  const agentRow = setAgentAccess && current && <MenuItem icon="lock" check={agentsOnlyRead(current)} disabled={deleting !== null}
    onClick={() => { close(); void setAgentAccess(agentsOnlyRead(current) ? "change" : "read"); }}>Agents can only read</MenuItem>;
  const fileRows = <>
    {!blank && <>
    <MenuItem icon="download" disabled={!draft.trim()} onClick={() => { close(); files.exportAs("markdown"); }}>Export as Markdown</MenuItem>
    <MenuItem icon="globe" disabled={!draft.trim()} onClick={() => { close(); files.exportAs("html"); }}>Export as web page</MenuItem>
    <MenuItem icon="doc" disabled={!draft.trim()} onClick={() => { close(); files.exportWord(); }}>Export as Word document</MenuItem>
    </>}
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
  const stickyRow = layOut ? <MenuItem icon={ON_BOARD_ICON} sub={layOut.sub} onClick={() => { close(); layOut.run(); }}>{layOut.label}</MenuItem>
    : onStickies && <MenuItem icon="grid" sub="Its points as stickies in Canvas" onClick={() => { close(); onStickies(); }}>Put on a board</MenuItem>;
  const makeAppRow = onMakeApp && <MenuItem icon="puzzle" disabled={!draft.trim()} onClick={() => { close(); onMakeApp(); }}>{MAKE_APP_LABEL}</MenuItem>;
  const makeCardsRow = !blank && onMakeCards && <MenuItem icon="layers" disabled={!draft.trim()} onClick={() => { close(); onMakeCards(); }}>{MAKE_CARDS_LABEL}</MenuItem>;
  const sessionRow = onSession && <MenuItem icon={SESSION_ICON} disabled={!draft.trim()} onClick={() => { close(); onSession(); }}>{SESSION_ONE_LABEL}</MenuItem>;
  const placeRows = <>
    {canAlso && <MenuItem icon="sync" disabled={!current} onClick={() => { close(); if (!at) return; setFollow("also"); setAlsoMenu({ x: at.x, y: at.y }); }}>Also on…</MenuItem>}
    {canShare && <MenuItem icon="share" disabled={!draft.trim()} onClick={() => { close(); onShareBrief(); }}>Share as project brief…</MenuItem>}
    {onMoveAway && <MenuItem icon="move" disabled={!draft.trim() || deleting !== null} onClick={() => { close(); setTimeout(onMoveAway, 0); }}>{MOVE_WORK_LABEL}</MenuItem>}
  </>;
  // Board takes the note itself, its open to-dos and decisions, or, with none to take, is just opened.
  const taskRow = onAddToTask && <MenuItem icon={ADD_WORK_ICON} disabled={deleting !== null} onClick={() => { close(); onAddToTask(); }}>{ADD_WORK_LABEL}</MenuItem>;
  const boardRow = onBoard ? <MenuItem icon="kanban" onClick={() => { close(); onBoard(); }}>{boardWords}…</MenuItem> : board && !onAddToTask && <MenuItem icon="kanban" onClick={() => { close(); void mini.ui.openView({ app: "dev.mini.teamboard", view: "main" }); }}>Open Board</MenuItem>;
  const sourcesRow = onSources && <MenuItem icon="book" onClick={() => { close(); onSources(); }}>Sources in this note</MenuItem>;
  const makeRows = <>
    {onFollowUp && <MenuItem icon="mail" disabled={!draft.trim()} onClick={() => { close(); onFollowUp(); }}>Write a follow-up…</MenuItem>}
    {onTemplate && <MenuItem icon="doc" disabled={!draft.trim()} onClick={() => { close(); onTemplate(); }}>Make a template…</MenuItem>}
    {onRunRecipe && <MenuItem icon="wand" disabled={!draft.trim()} onClick={() => { close(); onRunRecipe(); }}>Run a recipe on this…</MenuItem>}
    {onSteps && <MenuItem icon="term" onClick={() => { close(); onSteps(); }}>Work through it in Terminal</MenuItem>}
  </>;
  const supportRow = onSentence && support && <MenuItem icon="search" shortcut={formatShortcut(SUPPORT_KEY)} onClick={() => { close(); setTimeout(support.start, 0); }}>{SUPPORT_LABEL}</MenuItem>;
  const moveRow = onMoveWords && <MenuItem icon="move" shortcut={formatShortcut(MOVE_KEY)} onClick={() => { close(); setTimeout(onMoveWords, 0); }}>Move to another note…</MenuItem>;
  const bringBackRow = onBringBack && <MenuItem icon="clock" onClick={() => { close(); setTimeout(onBringBack, 0); }}>Bring back…</MenuItem>;
  const lookRow = onLook && <MenuItem icon="image" disabled={deleting !== null} onClick={() => { close(); setTimeout(onLook, 0); }}>Icon and cover…</MenuItem>;
  const arrangeRow = onArrange && <MenuItem icon="list" onClick={() => { close(); onArrange(); }}>Arrange the parts…</MenuItem>;
  const togetherRow = openTogether && <MenuItem icon="popout" onClick={() => { close(); openTogether.run(); }}>{openTogether.label}</MenuItem>;
  const connectionsRow = onConnections && <MenuItem icon="link" onClick={() => { close(); setTimeout(onConnections, 0); }}>Show connections</MenuItem>;
  // The menu closes first, so it is not on the paper.
  const printRow = !blank && files.print && <MenuItem icon="print" shortcut={formatShortcut("Mod+P")} disabled={!draft.trim()} onClick={() => { close(); setTimeout(() => files.print?.(), 0); }}>Print or save as PDF</MenuItem>;
  const calmRow = onCalm && <MenuItem icon="edit" shortcut={formatShortcut(CALM_KEY)} onClick={() => { close(); setTimeout(onCalm, 0); }}>{CALM_LABEL}</MenuItem>;
  const presentRow = onPresent && <MenuItem icon="present" shortcut={formatShortcut(PRESENT_KEY)} onClick={() => { close(); setTimeout(onPresent, 0); }}>{PRESENT_LABEL}</MenuItem>;
  const aloudRow = onAloud && <MenuItem icon="speaker" shortcut={formatShortcut(ALOUD_KEY)} sub={selection.trim() ? "The selected text" : undefined} onClick={() => { close(); setTimeout(onAloud, 0); }}>{ALOUD_LABEL}</MenuItem>;
  const recordRow = onRecord && <MenuItem icon="mic" onClick={() => { close(); setTimeout(onRecord, 0); }}>Record your voice…</MenuItem>;
  const publishRow = onPublish && current && <MenuItem icon="org" disabled={!draft.trim()} onClick={() => { close(); onPublish(); }}>Publish to your organisation…</MenuItem>;
  const keysRow = <MenuItem icon="keyboard" onClick={() => { close(); setKeysOpen(true); }}>Keyboard shortcuts</MenuItem>;
  return (
    <>
      <IconButton icon="more" label="More" haspopup="menu" expanded={open || follow !== null} onClick={toggle} />
      {open && at && (
        <Popover x={at.x} y={at.y} width={MORE_WIDTH} label="More" onClose={close}>
          {going && <MenuItem icon="play" onClick={() => { close(); setTimeout(going.go, 0); }}>{going.label}</MenuItem>}
          {/* The menu gives the keyboard back to its button as it closes; the bar takes it after that. */}
          {find && <MenuItem icon="search" shortcut={formatShortcut("Mod+F")} onClick={() => { close(); setTimeout(find, 0); }}>Find in this note</MenuItem>}
          {onDraw && <MenuItem icon="edit" onClick={() => { close(); setTimeout(onDraw, 0); }}>Add a drawing…</MenuItem>}
          {!long && recordRow}
          {onGather && <MenuItem icon="bookmark" shortcut={formatShortcut(GATHER_KEYS)} onClick={() => { close(); setTimeout(onGather, 0); }}>Add from your sources…</MenuItem>}
          {wait < 4 && calmRow}
          {!long && presentRow}
          {!long && aloudRow}
          {wait < 4 && supportRow}
          {wait < 4 && lookRow}
          {wait < 4 && arrangeRow}
          {wait < 4 && togetherRow}
          {wait < 4 && moveRow}
          {wait < 4 && bringBackRow}
          {comments && <MenuItem icon="chat" onClick={() => { close(); setTimeout(comments, 0); }}>Comments on the text</MenuItem>}
          {onAskRead && <MenuItem icon="eye" disabled={deleting !== null} onClick={() => { close(); setTimeout(onAskRead, 0); }}>Ask people to read this…</MenuItem>}
          {!blank && <MenuItem icon="copy" disabled={!draft.trim()} onClick={() => { close(); if (files.copyOut("copyFormatted")) return; void copyFormatted(files.written()).then((ok) => { if (ok) void mini.ui.toast("Copied with its formatting"); else void mini.ui.toastError("Could not copy"); }); }}>Copy with formatting</MenuItem>}
          {wait < 3 && sourcesRow}
          {wait < 4 && connectionsRow}
          {!long && markdownRow}
          {copyUp && copyRow}
          {!long && noteRows}
          {wait < 4 && printRow}
          {!long && fileRows}
          {!blank && onForSomeone && <MenuItem icon="file" disabled={!draft.trim()} onClick={() => { close(); setTimeout(onForSomeone, 0); }}>Make a page for someone…</MenuItem>}
          {!blank && <MenuItem icon="send" disabled={!draft.trim() || deleting !== null} sub={selection.trim() ? "The selected text" : undefined} onClick={() => { close(); sendTo(selection); }}>Send to…</MenuItem>}
          {wait < 3 && makeRows}
          {!long && stickyRow}
          {!long && makeCardsRow}
          {!long && makeAppRow}
          {!long && sessionRow}
          {wait < 2 && placeRows}
          {wait < 3 && publishRow}
          {wait < 2 && taskRow}
          {wait < 2 && boardRow}
          {(!long || locked) && agentRow}
          {!long && kindRow}
          {!long && keysRow}
          {long && (all ? <div ref={revealed} style={{ display: "contents" }}>{wait > 3 && <>{calmRow}{supportRow}{lookRow}{arrangeRow}{togetherRow}{moveRow}{bringBackRow}{connectionsRow}{printRow}</>}{recordRow}{presentRow}{aloudRow}{wait > 2 && sourcesRow}{kindRow}{markdownRow}{!locked && agentRow}{noteRows}{fileRows}{wait > 2 && makeRows}{stickyRow}{sessionRow}{makeCardsRow}{makeAppRow}{wait > 1 && placeRows}{wait > 2 && publishRow}{wait > 1 && <>{taskRow}{boardRow}</>}{keysRow}</div> : <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem>)}
          {canDelete && <MenuSep />}
          {canDelete && <MenuItem icon="trash" danger disabled={!current || deleting !== null} onClick={() => { close(); onDelete(); }}>Delete note</MenuItem>}
        </Popover>
      )}
      {keysOpen && <KeysDialog onClose={() => { setKeysOpen(false); focusMore(); }} />}
      {follow === "kind" && at && kind && (
        <KindPicker at={at} current={kind} onChange={(k) => void changeKind(k)} onClose={closeKind} />
      )}
    </>
  );
}

/** How many templates the menu shows before "More…", the person's own and their team's together; where there are many of both, two are the team's. */
const FIRST_SHOWN = 5, TEAM_SHOWN = 2;

/**
 * The empty editor's second way in: a menu of starters. "New recipe" / "New notebook" are offered only with `startKind`,
 * and "Import notes…" only with `onImport`: an empty library is when a person brings their notes in, and no note
 * is open then to carry a More menu. With `templates` (labs) the person's own come first, then those their team shares;
 * past ten rows the rest waits behind "More…". `quiet`: the "More…" at the end of the line of choices in an empty new note opens the same menu.
 * `firstShown`: the first starters are on screen as cards already (FirstNote.tsx), so they are left out.
 */
export function StartFromMenu({ startFrom, startKind, onImport, templates, quiet, firstShown }: { startFrom: (text: string, caret?: number) => Promise<unknown>; startKind?: (kind: NoteKind, text: string) => Promise<void>; onImport?: () => void; templates?: TemplateMenu; quiet?: boolean; firstShown?: boolean }) {
  const [at, setAt] = useState<At | null>(null);
  const [all, setAll] = useState(false);
  const revealed = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);
  const close = () => setAt(null);
  const own = templates?.own ?? [], shared = templates?.team?.list ?? [];
  const teamFirst = Math.max(FIRST_SHOWN - own.length, TEAM_SHOWN), ownFirst = FIRST_SHOWN - Math.min(shared.length, teamFirst);
  const starters = firstShown ? MORE_STARTERS : [...FIRST_STARTERS, ...MORE_STARTERS];
  const long = own.length + shared.length + (templates?.starters ?? starters).length + (startKind ? RUN_STARTERS.length : 0) + (onImport ? 1 : 0) + (own.length ? 1 : 0) > MENU_MOST;
  const ownRow = (t: { id: string; name: string }) => <MenuItem key={t.id} icon="doc" onClick={() => { close(); templates?.start(t.id); }}>{t.name}</MenuItem>;
  /** The team's, under a heading of their own, each with who shared it. */
  const sharedRows = (most: number, from = 0) => shared.slice(from, most).map((t) => <MenuItem key={t.id} icon="users" sub={t.by} onClick={() => { close(); templates?.start(t.id); }}>{t.name}</MenuItem>);
  const moreShared = long && all && shared.length > teamFirst, moreOwn = long && all && own.length > ownFirst;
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
          {own.slice(0, long ? ownFirst : own.length).map(ownRow)}
          {moreOwn && <div ref={revealed} style={{ display: "contents" }}>{own.slice(ownFirst).map(ownRow)}</div>}
          {own.length > 0 && <MenuSep />}
          {shared.length > 0 && <div role="group" aria-label={templates?.team?.title}>
            <div class="tpl-menu-head" aria-hidden="true">{templates?.team?.title}</div>
            {sharedRows(long ? teamFirst : shared.length)}
            {moreShared && <div ref={moreOwn ? undefined : revealed} style={{ display: "contents" }}>{sharedRows(shared.length, teamFirst)}</div>}
          </div>}
          {shared.length > 0 && <MenuSep />}
          {templates ? templates.starters.map((t) => <MenuItem key={t.name} icon={t.icon} onClick={() => { close(); templates.start(t.name); }}>{t.name}</MenuItem>)
            : starters.map((t) => <MenuItem key={t.id} icon={t.icon} onClick={() => { close(); const n = t.make(new Date()); void startFrom(n.text, n.caret); }}>{t.label}</MenuItem>)}
          {startKind && !long && <MenuSep />}
          {!long ? rest : all ? <div ref={moreOwn || moreShared ? undefined : revealed} style={{ display: "contents" }}>{rest}</div> : <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem>}
          {(own.length > 0 || shared.length > 0) && <MenuSep />}
          {(own.length > 0 || shared.length > 0) && templates && <MenuItem icon="gear" onClick={() => { close(); templates.manage(); }}>Manage your templates…</MenuItem>}
        </Popover>
      )}
    </>
  );
}
