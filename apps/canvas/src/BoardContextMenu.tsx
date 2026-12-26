// The menu a right-click opens on the board (Shift+F10 or the menu key from the keyboard): what can be done with the shapes
// under the pointer, or with the empty board at that very point. Every row is also a key, a command or a toolbar button, so
// nothing lives here alone; the rows only call back into the board. At most ten show (docs/dev/SIMPLE_FIRST.md); the ones
// needed now and then take their place when "More…" is pressed, under small headings and in the same order every time, at
// most ten of them too: past that, the least used wait one press further, behind "Less used…".
import { Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { ADD_WORK_ICON, ADD_WORK_LABEL } from "./addWork";
import { alikeLabel, moreAlike, type Alike } from "./alike";
import { hintText } from "./CommandMenu";
import { KIND_NAME } from "./kinds";
import { holdsWords, isBox, isConnector, isKnown, type Doc, type ShapeId } from "./model";
import { isArtKind } from "./art";
import { kindOf, RESHAPE_KINDS, reshapable, type ReshapeKind } from "./reshape";
import type { OrderSide } from "./stacking";
import { FLAG_KEYS, isHidden, isLocked, labelOff, type LayerFlag } from "./layerFlags";
import { stylable } from "./styling";
import { sizableIn, sizeNow, TEXT_SIZES, type SizeChoice } from "./textSize";
import { STACK_DIRS, type StackDir } from "./autoStack";
import { ALIGN_NAME, FONT_NAME, INK_NAME, LIST_KEYS, LIST_NAME, MARK_KEYS, MARK_NAME, PLACE_NAME, wordsNow, wordyIn, type WordChange } from "./wordOps";
import { ALIGNS, FONTS, INKS, MARKS, PLACES } from "./wordStyle";
import { TIDY_UP_KEY } from "./Tidy";
import { OpenLock, ToolIcon } from "./toolIcons";

/** The headings of the rows behind "More…", in the order they come. */
export type MorePart = "Arrange" | "Change" | "Find" | "Share and plan";

/** One row: its words, the key that does the same, and what it does. */
export interface ContextRow {
  label: string; run: () => void; icon?: string; keys?: string; danger?: boolean;
  /** The drawing of a kind of shape beside the words, and whether it is what the selection is now. */
  shape?: ReshapeKind; now?: boolean;
  /** The heading it stands under behind "More…". */
  part?: MorePart;
  /** An open lock beside the words. */
  unlocks?: boolean;
  /** Said before the words where they cannot be seen: "Move to". */
  before?: string;
  /** A few muted words after them. */
  sub?: string;
  /** It may wait behind "Less used…" when there are too many: it has a key, or is on the toolbar too. The lowest number goes first. */
  seldom?: number;
  /** Under a card: left out of a menu while the button with this key stands beside it (ThingWays.tsx). */
  unless?: string;
  /** The row opens these in place of the menu's own, rather than doing anything itself. */
  choices?: readonly ContextRow[];
}

export interface ContextActs {
  /** Type in the one selected shape: its words, a line's label, a frame's name. */
  edit(id: ShapeId): void;
  cut(): void;
  copy(): void;
  /** Paste with its middle where the menu was opened. */
  paste(): void;
  duplicate(): void;
  order(side: OrderSide): void;
  /** Put the selected shapes in even rows. */
  tidyUp(): void;
  copyLink(): void;
  /** Put the selection on a task of Board as linked work (addWork.ts). */
  addToTask?(): void;
  remove(): void;
  zoomToSelection(): void;
  /** Put a new frame round the selection, or take the one selected frame off and keep what it holds. */
  frame(): void;
  unframe(): void;
  /** Make the selection a stack, or turn the one selected back into loose items (useStacks.ts); absent when it is neither. */
  stack?: { make(dir?: StackDir): void } | { loose(): void } | undefined;
  /** Make the selected shapes another kind. */
  reshape(kind: ReshapeKind): void;
  /** Opens the library to change the shape to one that is not in this menu. */
  moreShapes?: (() => void) | undefined;
  /** Draw the words of the selected shapes at this size. */
  textSize(size: SizeChoice): void;
  /** Change how the words of the selected shapes look: bold, a list, a side, a font, a colour. */
  words(change: WordChange): void;
  /** Opens the style picker (StylePicker.tsx) for the selection. */
  style?(): void;
  /** Keep how the one selected shape looks: its colours, its line, the size of its words. */
  copyLook?(): void;
  /** Give the selection the look that was copied; absent, none was. */
  pasteLook?: (() => void) | undefined;
  /** Put the label of the one selected line back in its middle. */
  centreLabel(): void;
  /** Put a sticky note or a text box where the menu was opened, open for typing. */
  add(kind: "sticky" | "text"): void;
  selectAll(): void;
  /** Pick everything on the board of the selection's kind, or in its colour. */
  selectAlike(by: Alike): void;
  fit(): void;
  layouts(): void;
  /** Open the picker of things from other apps. */
  apps?(): void;
  /** Find words on the board; absent, it is turned off. */
  find?: (() => void) | undefined;
  commandMenu(): void;
  /** Lock or hide what the menu is for, or undo that (layerFlags.ts). */
  flag(flag: LayerFlag, on: boolean): void;
}

/** The most rows a view of the menu shows. */
const MOST = 10;
const LESS = "Less used…";
/** These rows when they are few enough, else the ten at most that are left with the least used behind one row at the end. */
function atMostTen(rows: ContextRow[]): ContextRow[] {
  if (rows.length <= MOST) return rows;
  const last = rows.filter((r) => r.seldom !== undefined && !r.choices).sort((a, b) => (a.seldom ?? 0) - (b.seldom ?? 0)).slice(0, rows.length - MOST + 1);
  const away = new Set(last);
  return [...rows.filter((r) => !away.has(r)), { label: LESS, run: () => {}, choices: rows.filter((r) => away.has(r)) }];
}

const editLabel = (doc: Doc, id: ShapeId): string => {
  const s = doc.get(id);
  return s?.kind === "frame" ? "Name this frame" : isConnector(s) ? "Edit label" : s?.kind === "table" ? "Edit the cells" : s && isArtKind(s.kind) ? "Change picture…" : "Edit text";
};

/** The rows of one menu in groups, and those that wait behind its "More…". */
export interface ContextMenu { groups: ContextRow[][]; more: ContextRow[] }

/**
 * The rows for a selection; a view-only board keeps the ones that change nothing. Opened in Layers (`inList`), there is no "here" to paste.
 * `task` (MakeTask.tsx) makes the shape's task on the team's Board or opens it. It takes the place of Copy link, which the toolbar
 * shows too and which waits behind "More…" then, so the menu keeps its ten rows.
 * `time` (PlanTime.tsx) sets time aside for the shape on the person's own Schedule: last behind "More…", and in the open on a
 * view-only board, whose short menu has no "More…". `dates` (TimelinePanels.tsx) are a timeline's own: its days, and the date of a thing on it.
 * `stand` (FrameState.tsx) says where a frame stands, and is not on a view-only board.
 */
export function selectionRows(o: { doc: Doc; order: readonly ShapeId[]; selection: readonly ShapeId[]; readOnly: boolean; inList?: boolean; task?: ContextRow | null; time?: ContextRow | null; stand?: ContextRow | null; dates?: readonly ContextRow[]; /** "Save as a team layout…" (KeptLayouts.tsx), not on a view-only board. */ keep?: ContextRow | null; /** "Make a part…" (useParts.tsx), not on a view-only board. */ part?: ContextRow | null; /** "Open in Board" on a card of another app's thing (useThings.tsx): in the place of Edit text, as its words are its app's. */ open?: ContextRow | null; /** What else that card can do: "Move to…", "Show more". Copy link gives its place to a second one, as it does to a task. */ card?: readonly ContextRow[]; /** How many shapes a tidy up would move. */ loose?: number }, a: ContextActs): ContextMenu {
  const only = o.selection.length === 1 ? o.selection[0] : undefined, frame = only !== undefined && o.doc.get(only)?.kind === "frame";
  const copy: ContextRow = { label: "Copy", icon: "copy", keys: "Mod+C", run: a.copy };
  const cards = o.card ?? [], ten = !!o.task || cards.length > 1;
  const link: ContextRow = { label: frame ? "Copy link to this frame" : "Copy link to selection", icon: "link", seldom: 5, run: a.copyLink };
  const task: ContextRow[] = a.addToTask ? [{ label: ADD_WORK_LABEL, icon: ADD_WORK_ICON, run: a.addToTask }] : [];
  const zoom: ContextRow = { label: "Zoom to selection", icon: "eye", keys: "Shift+2", seldom: 1, run: a.zoomToSelection };
  const ways: ContextRow[] = [
    ...(moreAlike(o.doc, o.order, o.selection, "kind") ? [{ label: alikeLabel(o.doc, o.selection), run: () => a.selectAlike("kind") }] : []),
    ...(moreAlike(o.doc, o.order, o.selection, "colour") ? [{ label: "Select all in this colour", run: () => a.selectAlike("colour") }] : []),
  ];
  // One way is a row that says what it does; more than one share a row.
  const same: ContextRow[] = ways.length > 1 ? [{ label: "Select alike…", run: () => {}, choices: ways }] : ways;
  // Locked, and picked in Layers: free again first, and until then nothing that would change it.
  if (!o.readOnly && o.selection.length > 0 && o.selection.every((id) => isLocked(o.doc.get(id)))) return { groups: [[{ ...unlockRow(a), keys: FLAG_KEYS.locked }], [copy, link], [...same, zoom]], more: [] };
  const made = o.task ? [o.task] : [];
  const time = o.time ? [o.time] : [];
  const stand = o.stand ? [o.stand] : [];
  const opens = [...(o.open ? [o.open] : []), ...cards];
  if (o.readOnly) return { groups: [opens, [...made, ...time], [copy, link, ...task], [...same, zoom]], more: [] };
  const around: ContextRow[] = o.selection.some((id) => isBox(o.doc.get(id))) ? [{ label: "Put in a new frame", icon: "plus", keys: "Mod+G", seldom: 4, run: a.frame }] : [];
  const off: ContextRow[] = frame ? [{ label: "Remove frame, keep shapes", icon: "minus", run: a.unframe }] : [];
  const stack: ContextRow[] = !a.stack ? [] : "loose" in a.stack ? [{ label: "Turn back into loose items", icon: "minus", run: a.stack.loose }]
    : frame ? [{ label: "Make a stack", icon: "columns", keys: "Shift+A", seldom: 0.5, run: () => (a.stack && "make" in a.stack ? a.stack.make() : undefined) }]
    : [{ label: "Make a stack…", icon: "columns", run: () => {}, choices: STACK_DIRS.map((d) => ({ label: d === "row" ? "Row" : d === "column" ? "Column" : "Grid", run: () => (a.stack && "make" in a.stack ? a.stack.make(d) : undefined) })) }];
  const loose = !!a.stack && "loose" in a.stack;
  const kind = kindOf(o.doc, o.selection);
  const change: ContextRow[] = o.selection.some((id) => reshapable(o.doc.get(id))) ? [{
    label: "Change shape…", run: () => {},
    choices: [...RESHAPE_KINDS.map((k) => ({ label: KIND_NAME[k], shape: k, now: k === kind, run: () => a.reshape(k) })), ...(a.moreShapes ? [{ label: "More shapes…", icon: "grid" as const, run: a.moreShapes }] : [])],
  }] : [];
  const worded = sizableIn(o.doc, o.selection), size = sizeNow(o.doc, worded);
  const sizes: ContextRow[] = worded.length ? [{ label: "Text size…", run: () => {}, choices: TEXT_SIZES.map(([s, label]) => ({ label, now: s === size, run: () => a.textSize(s) })) }] : [];
  const drawn = stylable(o.doc, o.selection), lined = drawn.lines.length > 0, shaped = drawn.boxes.length > 0;
  // The size is among the looks of words that can have them; a line's label has only its size.
  const styles: ContextRow[] = wordRows(o.doc, o.selection, a.words, sizes);
  const looks: ContextRow[] = [
    ...(a.style && (lined || shaped) ? [{ label: lined && shaped ? "Line and shape style…" : lined ? "Line style…" : "Shape style…", seldom: 0.5, run: a.style }] : []),
    ...(a.copyLook && only !== undefined && isKnown(o.doc.get(only)) ? [{ label: "Copy look", keys: "Mod+Alt+C", seldom: 3.5, run: a.copyLook }] : []),
    ...(a.pasteLook ? [{ label: "Paste look", keys: "Mod+Alt+V", run: a.pasteLook }] : []),
  ];
  const middle: ContextRow[] = labelOff(o.doc, o.selection) ? [{ label: "Put label in the middle", run: a.centreLabel }] : [];
  const steps: ContextRow[] = [
    { label: "Bring forward", keys: "Shift+]", seldom: 3, run: () => a.order("forward") },
    { label: "Send backward", keys: "Shift+[", seldom: 2, run: () => a.order("backward") },
  ];
  // Of several, those not locked yet are locked, and those that are can be let go; the same for hiding.
  const some = (is: (s: ReturnType<Doc["get"]>) => boolean) => o.selection.some((id) => is(o.doc.get(id)));
  const flags: ContextRow[] = [
    ...(some((s) => !isLocked(s)) ? [{ label: "Lock in place", icon: "lock", keys: FLAG_KEYS.locked, run: () => a.flag("locked", true) }] : []),
    // The key locks while any is free, so of several only Lock shows it.
    ...(some(isLocked) ? [unlockRow(a)] : []),
    some((s) => !isHidden(s)) ? { label: "Hide", icon: "eyeoff", keys: FLAG_KEYS.hidden, seldom: 6, run: () => a.flag("hidden", true) } : { label: "Show", icon: "eye", keys: FLAG_KEYS.hidden, run: () => a.flag("hidden", false) },
  ];
  const under = (part: MorePart, ...rows: ContextRow[]): ContextRow[] => rows.map((r) => ({ ...r, part }));
  const tidy: ContextRow[] = (o.loose ?? 0) > 1 ? [{ label: frame ? "Tidy up this frame" : "Tidy up", icon: "grid", keys: TIDY_UP_KEY, seldom: 7, run: a.tidyUp }] : [];
  return { more: atMostTen([
    ...under("Arrange", ...steps, ...stack, ...(frame && !loose ? tidy : []), ...around, ...(loose ? [] : off)),
    ...under("Change", ...(o.part ? [o.part] : []), ...middle, ...change, ...(styles.length ? styles : sizes), ...looks, ...flags),
    ...under("Find", ...same, zoom),
    ...under("Share and plan", ...stand, ...(ten ? [link] : []), ...task, ...(o.keep ? [{ ...o.keep, ...(frame ? {} : { seldom: 2.6 }) }] : []), ...time, ...(o.dates ?? [])),
  ]), groups: [
    opens.length ? opens : only !== undefined && holdsWords(o.doc.get(only)) ? [{ label: editLabel(o.doc, only), icon: "edit", ...(o.inList ? {} : { keys: "Enter" }), run: () => a.edit(only) }] : tidy,
    [
      { label: "Cut", keys: "Mod+X", run: a.cut },
      copy,
      { label: o.inList ? "Paste" : "Paste here", keys: "Mod+V", run: a.paste },
      { label: "Duplicate", keys: "Mod+D", run: a.duplicate },
    ],
    [
      { label: "Bring to front", icon: "up", keys: "]", run: () => a.order("front") },
      { label: "Send to back", icon: "down", keys: "[", run: () => a.order("back") },
    ],
    o.task ? made : ten ? [] : [link],
    [{ label: "Delete", icon: "trash", keys: "Delete", danger: true, run: a.remove }],
  ] };
}

/** "Text style…": bold and the like, the lists, and behind a row each where the words stand, their font and their colour. */
function wordRows(doc: Doc, selection: readonly ShapeId[], act: (c: WordChange) => void, sizes: readonly ContextRow[]): ContextRow[] {
  const now = wordsNow(doc, wordyIn(doc, selection));
  if (!now) return [];
  const row = (label: string, c: WordChange, on: boolean, keys?: string): ContextRow => ({ label, now: on, ...(keys ? { keys } : {}), run: () => act(c) });
  const behind = (label: string, choices: ContextRow[]): ContextRow => ({ label, run: () => {}, choices });
  return [behind("Text style…", [
    ...MARKS.map((m) => row(MARK_NAME[m], { mark: m }, now.marks[m], MARK_KEYS[m])),
    ...(["bullet", "number"] as const).map((l) => row(LIST_NAME[l], { list: l }, now.list === l, LIST_KEYS[l])),
    ...sizes,
    behind("Place…", [...ALIGNS.map((x) => row(ALIGN_NAME[x], { align: x }, now.align === x)), ...PLACES.map((x) => row(PLACE_NAME[x], { place: x }, now.place === x))]),
    behind("Font…", [row("Usual", { font: null }, now.font === null), ...FONTS.map((f) => row(FONT_NAME[f], { font: f }, now.font === f))]),
    behind("Text colour…", [row("Usual", { ink: null }, now.ink === null), ...INKS.map((i) => row(INK_NAME[i], { ink: i }, now.ink === i))]),
  ])];
}

const unlockRow = (a: ContextActs): ContextRow => ({ label: "Unlock", unlocks: true, run: () => a.flag("locked", false) });

/** The rows on a locked shape: Unlock, then those of the board, as a press goes through it to what is behind. */
export function lockedRows(o: { count: number; readOnly: boolean; apps?: boolean }, a: ContextActs): ContextMenu {
  const board = boardRows(o, a);
  return o.readOnly ? board : { ...board, groups: [[unlockRow(a)], ...board.groups] };
}

/** The rows for the empty board, at the point the menu was opened. `apps`: things from other apps can be added (Labs). */
export function boardRows(o: { count: number; readOnly: boolean; apps?: boolean }, a: ContextActs): ContextMenu {
  const all: ContextRow[] = o.count > 0 ? [{ label: "Select all", keys: "Mod+A", run: a.selectAll }] : [];
  const fit: ContextRow[] = o.count > 0 ? [{ label: "Zoom to fit", icon: "map", keys: "Shift+1", run: a.fit }] : [];
  const menu: ContextRow = { label: "Command menu", icon: "search", keys: "Mod+J", run: a.commandMenu };
  const find: ContextRow[] = o.count > 0 && a.find ? [{ label: "Find on the board", keys: "Mod+F", run: a.find }] : [];
  if (o.readOnly) return { groups: [[...all, ...fit], [...find, menu]], more: [] };
  return { more: [], groups: [
    [{ label: "Add a sticky note", icon: "note", run: () => a.add("sticky") }, { label: "Add text", icon: "edit", run: () => a.add("text") }, ...(o.apps ? [{ label: "Add from your apps…", icon: "plus", run: () => a.apps?.() }] : [])],
    [{ label: "Paste here", keys: "Mod+V", run: a.paste }, ...all],
    [...fit, { label: "Start from a layout…", icon: "grid", run: a.layouts }, ...find, menu],
  ] };
}

const MORE = "More…";

export function BoardContextMenu({ x, y, label, menu, onClose }: { x: number; y: number; label: string; menu: ContextMenu; onClose: () => void }) {
  const [showAll, setShowAll] = useState(false);
  // The rows opened one inside another, the last one shown.
  const [path, setPath] = useState<readonly ContextRow[]>([]);
  const opened = path[path.length - 1], choices = opened?.choices;
  const mark = useRef<HTMLSpanElement>(null), cameFrom = useRef<string | null>(null);
  // The rows shown in place of the menu's own take their place for the keyboard too: focus goes to the first of them, and
  // after Back to the row that opened them.
  useLayoutEffect(() => {
    const from = cameFrom.current;
    if (!showAll && !choices && !from) return;
    const rows = [...(mark.current?.parentElement?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    cameFrom.current = null;
    ((from && rows.find((r) => r.querySelector(".t")?.textContent === from)) || rows[0])?.focus();
  }, [showAll, choices]);
  const back = (from: string, go: () => void) => (
    <>
      <span ref={mark} hidden />
      <MenuItem icon="left" onClick={() => { cameFrom.current = from; go(); }}>Back</MenuItem>
      <MenuSep />
    </>
  );
  // Once the menu has closed and the board has its focus back, so a row that opens a field keeps the focus there.
  const press = (row: ContextRow) => { onClose(); void Promise.resolve().then(row.run); };
  const item = (row: ContextRow) => (
    <MenuItem key={row.label} icon={row.icon} shortcut={row.keys && hintText(row.keys)} danger={row.danger} check={row.now} sub={row.sub} onClick={() => { if (row.choices) setPath([...path, row]); else press(row); }}>
      {row.unlocks ? <span class="shape-pick"><OpenLock />{row.label}</span> : row.shape ? <span class="shape-pick"><ToolIcon tool={row.shape} />{row.label}</span> : <>{row.before && <span class="sr-only">{row.before} </span>}{row.label}</>}
    </MenuItem>
  );
  if (opened && choices) {
    // What is being chosen, in the words of the row that opened it.
    const what = opened.label.replace(/…$/, "");
    return (
      <Popover x={x} y={y} width={240} onClose={onClose} label={label}>
        {back(opened.label, () => setPath(path.slice(0, -1)))}
        <div role="group" aria-label={what}><div class="sec" aria-hidden="true">{what}</div>{choices.map(item)}</div>
      </Popover>
    );
  }
  if (showAll) {
    const parts = [...new Set(menu.more.flatMap((r) => r.part ?? []))], rest = menu.more.filter((r) => !r.part);
    return (
      <Popover x={x} y={y} width={240} onClose={onClose} label={label}>
        {back(MORE, () => setShowAll(false))}
        {parts.map((part) => (
          <div key={part} role="group" aria-label={part}>
            <div class="sec" aria-hidden="true">{part}</div>
            {menu.more.filter((r) => r.part === part).map(item)}
          </div>
        ))}
        {rest.length > 0 && <MenuSep />}
        {rest.map(item)}
      </Popover>
    );
  }
  return (
    <Popover x={x} y={y} width={240} onClose={onClose} label={label}>
      <span ref={mark} hidden />
      {menu.groups.filter((g) => g.length > 0).map((g, i) => (
        <Fragment key={g[0]?.label}>
          {i > 0 && <MenuSep />}
          {g.map(item)}
        </Fragment>
      ))}
      {menu.more.length > 0 && <><MenuSep /><MenuItem icon="more" onClick={() => setShowAll(true)}>{MORE}</MenuItem></>}
    </Popover>
  );
}
