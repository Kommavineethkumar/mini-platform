// "Tables that are easy to fill in" (labs, `labsNoteTables`): a small bar by the Markdown table the caret is in, and Tab
// between its cells. Drawn only while the switch is on and the note's text box is there; it listens to that box and lets go of
// it when it leaves. The rules are in model.ts; every change goes in as typing does (insert/textEdit.ts), one Undo step each.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, MenuItem, Popover, Portal } from "@mini/kit";
import { reveal } from "../insert/QuickInsert";
import { applyEdit } from "../insert/textEdit";
import { caretBox } from "../placeView";
import { MAKE_APP_FROM_TABLE } from "../makeAppThis";
import type { Ref } from "../ui/types";
import { can, editFor, spotAt, step, tableName, type Measure, type Spot, type Table, type TableAct } from "./model";
import "./tables.css";

// The gap is small so that the bar fits in the empty line a table has over it.
const EDGE = 4, GAP = 1, MENU = 190, WIDER = 250;
const KEYS = "Tab moves between cells. Escape gives Tab its usual meaning back. Alt+F10 goes to the table's buttons.";
const DONE: Record<TableAct, string> = { "add-row": "Row added.", "add-column": "Column added. Type its name.", "line-up": "Columns lined up.", "delete-row": "Row deleted.", "delete-column": "Column deleted." };

export interface TableBarProps {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** The note's text: a change that came from somewhere else than typing moves the table too. */
  text: string;
  noteId: string | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  blocked: boolean;
  /** Hands this table to Builder. Left out while Mini does not offer it. */
  onMakeApp?: (text: string, table: Table) => void;
}

/** The cell the whole selection is in; null when it is in none, or in more than one. */
function spotOf(ta: HTMLTextAreaElement): Spot | null {
  const { value, selectionStart: a, selectionEnd: b } = ta;
  const s = spotAt(value, a);
  if (!s || a === b) return s;
  const e = spotAt(value, b);
  return e && e.table.from === s.table.from && e.row === s.row && e.col === s.col && e.onRule === s.onRule ? s : null;
}

/** How wide text is in this box. Undefined where nothing is drawn, so letters are counted instead. */
function measureIn(ta: HTMLTextAreaElement): { measure?: Measure; done: () => void } {
  const cs = getComputedStyle(ta), el = document.createElement("span"), known = new Map<string, number>();
  Object.assign(el.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", whiteSpace: "pre", fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, letterSpacing: cs.letterSpacing, wordSpacing: cs.wordSpacing, fontKerning: cs.fontKerning, fontFeatureSettings: cs.fontFeatureSettings });
  document.body.append(el);
  // Forty at once, so the width of one narrow mark is not rounded away.
  const widthOf = (s: string) => { const times = s.length < 2 ? 40 : 1; el.textContent = s.repeat(times); return el.getBoundingClientRect().width / times; };
  const measure: Measure = (s) => { const was = known.get(s); if (was !== undefined) return was; const w = widthOf(s); known.set(s, w); return w; };
  return { measure: measure(" ") > 0 ? measure : undefined, done: () => el.remove() };
}

export function TableBar({ taRef, text, noteId, blocked, onMakeApp }: TableBarProps) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [away, setAway] = useState<string | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [said, setSaid] = useState("");
  const bar = useRef<HTMLDivElement>(null);
  const told = useRef(false);
  const composing = useRef(false);
  const shown = spot !== null && !blocked && away === null;

  /** Do `what` where the caret is now, read again from the box itself. */
  const run = (what: TableAct) => {
    const ta = taRef.current;
    setMenu(null);
    live.current.menu = null;
    if (!ta || blocked || composing.current || ta.readOnly || ta.disabled) return;
    const now = spotOf(ta);
    if (!now) return;
    const ruler = measureIn(ta);
    const edit = editFor(what, ta.value, ta.selectionStart, now, ruler.measure);
    ruler.done();
    if (edit) { applyEdit(ta, edit); reveal(ta); } else ta.focus({ preventScroll: true });
    setSaid(edit ? DONE[what] : what === "line-up" ? "The columns are lined up already." : "");
    live.current.follow();
  };

  // The listeners are put on once per box; what they need of the latest render is here.
  const live = useRef({ shown, away, menu, blocked, run, follow: () => {} });
  live.current = { ...live.current, shown, away, menu, blocked, run };

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    let from = -1;
    const follow = () => {
      // The keyboard is in the text, or in this table's own bar or menu.
      const at = document.activeElement;
      const here = at === ta || !!bar.current?.contains(at) || live.current.menu !== null;
      const now = here && !live.current.blocked && !composing.current ? spotOf(ta) : null;
      setSpot(now);
      if (!now) return;
      // Put away for this table, also while its headings are changed, until the caret is in another one.
      const name = tableName(now.table), same = now.table.from === from;
      from = now.table.from;
      setAway((was) => (was === null || was === name ? was : same ? name : null));
    };
    live.current.follow = follow;
    const onSelection = () => { if (document.activeElement === ta) follow(); };
    const onBlur = (e: FocusEvent) => { if (!bar.current?.contains(e.relatedTarget as Node | null) && !live.current.menu) setSpot(null); };
    const onStart = () => { composing.current = true; setSpot(null); };
    const onEnd = () => { composing.current = false; follow(); };
    const onKey = (e: KeyboardEvent) => {
      // A menu at the caret ("Type / to add") has these keys while it is up.
      if (e.defaultPrevented || live.current.blocked || composing.current || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || ta.hasAttribute("aria-activedescendant")) return;
      if (e.key !== "Tab" && e.key !== "Escape" && e.key !== "F10") return;
      const now = spotOf(ta);
      if (!now) return;
      const hidden = live.current.away !== null;
      if (e.key === "Escape") {
        if (e.shiftKey || e.altKey) return;
        setAway(hidden ? null : tableName(now.table));
        setSpot(now);
        setSaid(hidden ? KEYS : "Table buttons put away. Tab leaves the text again. Press Escape once more to bring them back.");
      } else if (e.key === "F10") {
        if (!e.altKey || hidden) return;
        bar.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
      } else {
        if (e.altKey || hidden) return;
        const to = step(now, e.shiftKey);
        // Before the first cell Shift+Tab leaves the text, as it does everywhere else.
        if (!to) return;
        if (to === "add") {
          // From the last row, whatever cell the caret is in.
          live.current.run("add-row");
        } else {
          ta.setSelectionRange(to.at.from, to.at.to);
          reveal(ta);
          const name = now.table.rows[0]?.[to.col] || `Column ${to.col + 1}`, words = ta.value.slice(to.at.from, to.at.to);
          setSaid(to.row ? `${name}, row ${to.row}: ${words || "empty"}` : `Heading ${to.col + 1}: ${words || "empty"}`);
          follow();
        }
      }
      e.preventDefault();
      e.stopPropagation();
    };
    ta.addEventListener("input", follow);
    ta.addEventListener("focus", follow);
    ta.addEventListener("blur", onBlur);
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("compositionstart", onStart);
    ta.addEventListener("compositionend", onEnd);
    document.addEventListener("selectionchange", onSelection);
    follow();
    return () => {
      ta.removeEventListener("input", follow);
      ta.removeEventListener("focus", follow);
      ta.removeEventListener("blur", onBlur);
      ta.removeEventListener("keydown", onKey);
      ta.removeEventListener("compositionstart", onStart);
      ta.removeEventListener("compositionend", onEnd);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [taRef]);
  useEffect(() => { setAway(null); setMenu(null); told.current = false; }, [noteId]);
  useEffect(() => { live.current.follow(); }, [text, noteId, blocked]);

  // How the keys work is said once in each note, not every time the caret comes to a table.
  useEffect(() => {
    if (!shown || told.current) return;
    told.current = true;
    setSaid(`In a table. ${KEYS}`);
  }, [shown, noteId]);

  // Over the table's first line; under its last where that is cut off; and at the foot of the text when both are.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !shown || !spot) { setPlace(null); return; }
    const put = () => {
      const el = bar.current;
      if (!el) return;
      const { from, to } = spot.table, box = ta.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth;
      const first = caretBox(ta, from), foot = box.bottom - h - EDGE;
      let top = first.top - h - GAP;
      if (top < box.top + EDGE) top = caretBox(ta, to).bottom + GAP;
      if (top > foot) top = caretBox(ta, ta.selectionStart).bottom > foot - GAP ? box.top + EDGE : foot;
      setPlace({ left: Math.max(EDGE, Math.min(first.left, box.right - w - EDGE, window.innerWidth - w - EDGE)), top });
    };
    put();
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { ta.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [shown, spot, taRef]);

  const back = () => { setMenu(null); live.current.menu = null; taRef.current?.focus({ preventScroll: true }); };
  /** In the bar the arrows move between the buttons; Escape and Tab go back to the cell. */
  const onBarKey = (e: KeyboardEvent) => {
    if (menu) return;
    if (e.key === "Escape" || e.key === "Tab") back();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const all = [...(bar.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const openMenu = (e: MouseEvent) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    live.current.menu = { x: b.left, y: b.bottom + EDGE };
    setMenu(menu ? null : live.current.menu);
  };
  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {shown && spot && (
        <Portal>
          <div ref={bar} class="table-bar" role="toolbar" aria-label="Table" tabIndex={-1} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onKeyDown={onBarKey}>
            <Button size="sm" kind="ghost" onClick={() => run("add-row")}>Add row</Button>
            <Button size="sm" kind="ghost" onClick={() => run("add-column")}>Add column</Button>
            <Button size="sm" kind="ghost" onClick={() => run("line-up")}>Line up columns</Button>
            <IconButton icon="more" label="More for this table" haspopup="menu" expanded={!!menu} onClick={openMenu} />
            <span class="table-keys" aria-hidden="true">Esc to hide</span>
          </div>
        </Portal>
      )}
      {shown && spot && menu && (
        <Popover x={menu.x} y={menu.y} width={onMakeApp ? WIDER : MENU} label="More for this table" onClose={back}>
          {onMakeApp && <MenuItem icon="puzzle" onClick={() => { const text = taRef.current?.value ?? ""; back(); onMakeApp(text, spot.table); }}>{MAKE_APP_FROM_TABLE}</MenuItem>}
          <MenuItem icon="eyeoff" shortcut="Esc" onClick={() => { setAway(tableName(spot.table)); back(); }}>Hide buttons</MenuItem>
          <MenuItem icon="trash" danger disabled={!can("delete-row", spot)} onClick={() => run("delete-row")}>Delete row</MenuItem>
          <MenuItem icon="trash" danger disabled={!can("delete-column", spot)} onClick={() => run("delete-column")}>Delete column</MenuItem>
        </Popover>
      )}
    </>
  );
}
