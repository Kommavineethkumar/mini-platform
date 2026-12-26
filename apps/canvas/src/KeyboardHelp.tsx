// The keyboard shortcuts sheet: every key the board knows, in four plain groups, opened with "?" (while nothing is
// being typed), from the More menu, or from the command menu. Its rows are read from the toolbar's table (kinds.ts),
// the Arrange menu's (Tidy.tsx) and the key map (keymap.ts, navigation.tsx), so it never names a key that does
// nothing; keymap tests check each row against the real handlers. Keys are spelled the way the first-run card does
// (⌘Z on a Mac, Ctrl+Z elsewhere). The kit's Dialog traps focus, closes on Escape or a press outside, and hands focus back.
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Dialog, Field, Kbd } from "@mini/kit";
import { hintText } from "./CommandMenu";
import { commands } from "./commands";
import type { ToolEntry } from "./kinds";
import { FLAG_KEYS } from "./layerFlags";
import { MENU_SHORTCUT, isTyping } from "./navigation";
import { SIZE_KEYS } from "./textSize";
import { LIST_KEYS, LIST_NAME, MARK_KEYS, MARK_NAME } from "./wordOps";
import { MARKS } from "./wordStyle";
import { TIDY_ITEMS, TIDY_UP_KEY } from "./Tidy";

/** The key that opens the sheet. */
export const HELP_KEY = "?";
/** The arrow keys, as one row: the sheet names them once rather than four times. */
export const ARROWS = "Arrow keys";
/** Shift held during a pointer gesture: dragging goes straight, drawing keeps a square or a straight line, resizing keeps the proportions. */
export const SHIFT = "Shift";

/** Alt held while dragging or resizing shapes (Option on a Mac). */
export const ALT = "Alt";

/** One row: what happens, and the keys (in the platform's spelling, `Mod+Z`) that do it, any one of them. */
export interface KeyRow { label: string; keys: readonly string[]; hold?: boolean }
export interface KeyGroup { title: "Tools" | "Edit" | "Selection" | "View"; rows: KeyRow[] }

/** The sheet's rows. A view-only board leaves out the keys that change it; `comment` adds the Agent's comment key, `vote` a running dot vote's, `dates` those of a timeline, and `find` is false when a person turned Find off. */
export function shortcutGroups({ tools, readOnly, comment, vote, dates, find = true }: { tools: readonly ToolEntry[]; readOnly: boolean; comment: boolean; vote?: boolean; dates?: boolean; find?: boolean }): KeyGroup[] {
  const groups: KeyGroup[] = [];
  if (!readOnly) {
    groups.push({ title: "Tools", rows: tools.filter((t) => t.key).map((t) => ({ label: t.label, keys: [t.key.toUpperCase()] })) });
    groups.push({ title: "Edit", rows: [
      { label: "Undo", keys: ["Mod+Z"] },
      { label: "Redo", keys: ["Mod+Shift+Z", "Mod+Y"] },
      { label: "Copy", keys: ["Mod+C"] },
      { label: "Cut", keys: ["Mod+X"] },
      { label: "Paste", keys: ["Mod+V"] },
      { label: "Copy how the selected shape looks", keys: ["Mod+Alt+C"] },
      { label: "Give the selection the copied look", keys: ["Mod+Alt+V"] },
      { label: "Duplicate; again to repeat the step", keys: ["Mod+D"] },
      { label: "Delete", keys: ["Delete", "Backspace"] },
      { label: "Type in the selected shape, or name a frame", keys: ["Enter"] },
      { label: "While typing in a sticky note, start the next one", keys: ["Tab"] },
      { label: "Tick the line you are typing in a checklist", keys: ["Mod+Enter"] },
      { label: "Rename a row in Layers", keys: ["F2"] },
      { label: "Move a row up or down in Layers", keys: ["Alt+Up", "Alt+Down"] },
      { label: "Place the picked tool's shape in the middle of the view", keys: ["Enter"] },
      { label: "Join two selected shapes, with the Connector tool", keys: ["Enter"] },
    ] });
  }
  const selection: KeyRow[] = [
    { label: "Select the next shape", keys: ["PageDown"] },
    { label: "Select the previous shape", keys: ["PageUp"] },
    { label: "Select all", keys: ["Mod+A"] },
    { label: "Clear the selection", keys: ["Escape"] },
  ];
  if (readOnly) selection.push({ label: "Copy", keys: ["Mod+C"] });
  else {
    selection.push(
      { label: "Move a little", keys: [ARROWS] },
      { label: "Move further", keys: [`Shift+${ARROWS}`] },
      { label: "Make wider, narrower, taller or shorter", keys: [`Mod+Shift+${ARROWS}`] },
      { label: "Add a connected shape", keys: [`Alt+${ARROWS}`] },
      { label: "Make the text larger", keys: [SIZE_KEYS.larger] },
      { label: "Make the text smaller", keys: [SIZE_KEYS.smaller] },
      ...MARKS.map((m) => ({ label: `${MARK_NAME[m]} text`, keys: [MARK_KEYS[m]] })),
      ...(["bullet", "number"] as const).map((l) => ({ label: LIST_NAME[l], keys: [LIST_KEYS[l]] })),
      { label: "Put in a new frame", keys: ["Mod+G"] },
      { label: "Make a stack that keeps its spacing", keys: ["Shift+A"] },
      { label: "In a stack, move along it", keys: [ARROWS] },
      { label: "Make a part", keys: ["Mod+Alt+K"] },
      { label: "Bring to front", keys: ["]"] },
      { label: "Send to back", keys: ["["] },
      { label: "Bring forward", keys: ["Shift+]"] },
      { label: "Send backward", keys: ["Shift+["] },
      { label: "Lock in place, or unlock", keys: [FLAG_KEYS.locked] },
      { label: "Hide, or show again", keys: [FLAG_KEYS.hidden] },
      { label: "Tidy up in even rows", keys: [TIDY_UP_KEY] },
      ...TIDY_ITEMS.map((it) => ({ label: it.label, keys: [it.keys] })),
    );
    if (dates) selection.push({ label: "Move earlier or later on a timeline", keys: ["Mod+Left", "Mod+Right"] });
    if (comment) selection.push({ label: "Comment for the Agent", keys: ["C"] });
  }
  if (vote) selection.push({ label: "In a dot vote, give the selected shape a dot or take it back", keys: ["."] });
  groups.push({ title: "Selection", rows: selection });
  const view: KeyRow[] = [
    { label: "Command menu", keys: [MENU_SHORTCUT, "/"] },
    { label: "Keyboard shortcuts", keys: [HELP_KEY] },
    { label: "Menu for the selection or the board", keys: ["Shift+F10"] },
    { label: "Move around the board, with nothing selected", keys: [ARROWS] },
    { label: "Go through the rows of Layers", keys: [ARROWS] },
    { label: "Drag to move around the board", keys: ["Space"], hold: true },
    ...(find ? [{ label: "Find words on the board", keys: ["Mod+F"] }] : []),
    { label: "Zoom in", keys: ["Mod+="] },
    { label: "Zoom out", keys: ["Mod+-"] },
    { label: "Zoom to fit", keys: ["Shift+1"] },
    { label: "Zoom to 100%", keys: ["Shift+0", "Mod+0"] },
    { label: "Zoom to selection", keys: ["Shift+2"] },
  ];
  if (!readOnly) {
    view.push(
      // Read by the pointer too: the shapes stay where they are and a copy goes where the drag ends (leaveCopy.ts).
      { label: "While dragging, leave a copy behind", keys: [ALT], hold: true },
      { label: "While dragging, move straight across or down", keys: [SHIFT], hold: true },
      { label: "While dragging, snap to the grid only", keys: ["Mod"], hold: true },
      { label: "While dragging, turn snapping off", keys: ["`"], hold: true },
      // Read by the pointer, not the key map (tools.ts `step`): Shift at a press or move squares the box or turns the line.
      { label: "While drawing, keep a square or a straight line", keys: [SHIFT], hold: true },
      { label: "While resizing, keep the proportions", keys: [SHIFT], hold: true },
      { label: "While resizing, keep the middle where it is", keys: [ALT], hold: true },
    );
  }
  groups.push({ title: "View", rows: view });
  return groups;
}

/** Whether the sheet is open, and the "?" key and the command menu row that open it. Off while presenting. */
export function useKeyboardHelp(enabled: boolean): { open: boolean; show: () => void; close: () => void } {
  const [open, setOpen] = useState(false);
  const live = useRef(enabled);
  live.current = enabled;
  useEffect(() => { if (!enabled) setOpen(false); }, [enabled]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== HELP_KEY || e.isComposing || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      // In the sheet's own box it is a letter only once something is typed there.
      if (isTyping(t) && !(t instanceof HTMLInputElement && !t.value && t.closest(".canvas-keys"))) return;
      const dialog = t?.closest?.('[role="dialog"], [role="alertdialog"]');
      // Another dialog keeps its keys; in this one, "?" closes it again.
      if (dialog && !dialog.classList.contains("canvas-keys")) return;
      if (!live.current && !dialog) return;
      e.preventDefault();
      setOpen(!dialog);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => commands.register({
    id: "help.keys", label: "Keyboard shortcuts", shortcut: HELP_KEY, keywords: ["keys", "help", "hotkeys", "list"],
    enabled: (ctx) => !ctx.presenting, run: () => setOpen(true),
  }), []);
  return { open, show: () => setOpen(true), close: () => setOpen(false) };
}

const plain = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * The rows that hold every word typed: in what they do, in the name of their group, or in their keys, as they are read
 * here ("ctrl d") or drawn ("⌘D"). A single letter is a key: "d" is Diamond and Duplicate, not every row with a d in it.
 */
export function findKeys(groups: readonly KeyGroup[], query: string): KeyGroup[] {
  const typed = plain(query).trim(), words = typed.split(/\s+/).filter(Boolean);
  if (!words.length) return [...groups];
  const holds = (g: KeyGroup, r: KeyRow) => {
    const says = plain(`${r.label} ${g.title}`), drawn = r.keys.map((k) => plain(hintText(k)));
    const parts = [...drawn, ...r.keys.map(plain)].flatMap((k) => k.split(/[+\s]+/)).filter(Boolean);
    return drawn.includes(typed) || words.every((w) => (w.length === 1 ? parts.includes(w) || drawn.some((k) => k.endsWith(w) && !/[a-z]/.test(k.slice(0, -1))) : says.includes(w) || parts.some((k) => k.startsWith(w)) || drawn.some((k) => k.includes(w))));
  };
  return groups.map((g) => ({ ...g, rows: g.rows.filter((r) => holds(g, r)) })).filter((g) => g.rows.length);
}

export function KeyboardHelpSheet({ groups, onClose }: { groups: readonly KeyGroup[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const shown = findKeys(groups, query), count = shown.reduce((n, g) => n + g.rows.length, 0);
  return (
    <Dialog title="Keyboard shortcuts" sub="These work while the board has focus." width={440} onClose={onClose} class="canvas-keys">
      <div class="canvas-keys-find">
        <Field type="search" emptiesFirst icon="search" ariaLabel="Search shortcuts" placeholder="Search shortcuts" value={query} onInput={setQuery} />
      </div>
      {shown.map((g) => (
        <section key={g.title} class="canvas-keys-group" aria-label={g.title}>
          <h3>{g.title}</h3>
          <dl>
            {g.rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>
                  {r.hold && <span class="canvas-keys-or">Hold</span>}
                  {r.keys.map((k, i) => (
                    <Fragment key={k}>{i > 0 && <span class="canvas-keys-or">or</span>}<Kbd>{hintText(k)}</Kbd></Fragment>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!count && <p class="canvas-keys-none">No shortcut matches "{query.trim()}". Try another word.</p>}
      <div class="sr-only" role="status" aria-live="polite">{query.trim() ? (count === 1 ? "1 shortcut" : `${count} shortcuts`) : ""}</div>
    </Dialog>
  );
}
