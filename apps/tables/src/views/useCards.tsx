// What a view of cards does to rows: moving one under another value, adding, duplicating and removing, the menus for it, and where the
// keyboard is after. Every change of a cell is the desk's, so Undo and Save know of it. Which column is chosen and kept is the view's.
import { canHold } from "../parts";
import { Icon } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";
import { CardMenu, type CardActs, type Deck, laneOfRow, MoveMenu, shortTitle } from "./cardParts";
import { type Lane, REST } from "./lanes";
import type { ViewProps } from "./registry";

interface How {
  deck: Deck;
  /** The column whose values the cards stand under, or -1. */
  by: number;
  lanes: readonly Lane[];
  hue(value: string): number | null;
  /** The column that was found, and its values, stay the ones from the first change on: emptying a value must not take its place away. */
  pin(): void;
  /** Brings a card on screen, where not every one is drawn. */
  seek?(row: number): void;
}
export interface CardWork {
  acts: CardActs;
  /** The card that was just moved or made. */
  held: number | undefined;
  movable(row: number): boolean;
  /** A row can be added, under a value where there are any: their column can be typed into. */
  adds: boolean;
  put(row: number, key: string, follow: boolean): void;
  cannot(): void;
  add(key: string): void;
  /** Takes the keyboard to a card, also to one that is not drawn yet. */
  focusOn(row: number): void;
  /** Says something to a screen reader. */
  tell(words: string): void;
  /** The one line about cards that can't be moved, once it was tried. */
  line: ComponentChildren;
  /** The menus that are open, and what is only heard. */
  over: ComponentChildren;
}

export function useCards(p: ViewProps, root: RefObject<HTMLElement>, { deck, by, lanes, hue, pin, seek }: How): CardWork {
  const { desk, canType, view: { shown, rows } } = p, column = shown.columns[by], works = !!column?.work;
  const [held, setHeld] = useState<number>(), [told, tell] = useState(""), [still, setStill] = useState<"" | "say" | "said">("");
  const [menu, setMenu] = useState<{ row: number; at: { x: number; y: number }; from: HTMLElement }>(), [moving, setMoving] = useState<{ row: number; at: { x: number; y: number } }>();
  const [, draw] = useReducer((n: number) => n + 1, 0), want = useRef<{ row: number; focus: boolean; left: number } | null>(null), mine = useRef(false);
  const adds = canType && !works, movable = (row: number): boolean => adds && by >= 0 && canHold(shown, row, by);
  const cannot = () => { if (canType && by >= 0) setStill((s) => s || "say"); };
  /** Under the pointer the view stays where it is; the keyboard goes along with the card. */
  const lookAt = (row: number, focus: boolean) => { want.current = { row, focus, left: 3 }; if (focus) seek?.(row); draw(0); }, goTo = (row: number, focus: boolean) => { setHeld(row); lookAt(row, focus); };

  const put = (row: number, key: string, follow: boolean) => {
    if (!movable(row)) { cannot(); return; }
    const lane = lanes.find((l) => l.key === key), title = shortTitle(deck, row);
    if (key === REST || (!lane && key)) return;
    if (laneOfRow(deck, by, row) !== key) {
      pin();
      if (key) desk.type(row, by, lane?.label ?? ""); else desk.typeSaid([{ row, col: by, text: "" }], `Took ${column.name} off ${title.slice(0, 40)}`);
      tell(`${title} is in ${lane?.name ?? `No ${column.name}`} now.`);
    }
    goTo(row, follow);
  };
  const add = (key: string) => {
    const row = shown.rows, lane = lanes.find((l) => l.key === key);
    if (by >= 0) pin();
    // A cell past the last row makes the row: one step, taken back whole.
    if (key && lane) desk.type(row, by, lane.label); else desk.addRow();
    if ((desk.view()?.shown.rows ?? 0) <= row) return;
    mine.current = true;
    goTo(row, true);
    p.onOpen(row);
  };
  const remove = async (row: number) => {
    // The keyboard goes on to the card after it, which has the number of the one that went when it stood below it.
    const all = [...(root.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].filter((el) => Number(el.dataset.row) >= 0), at = all.findIndex((el) => el.dataset.row === String(row)), next = Number((all[at + 1] ?? all[at - 1])?.dataset.row ?? -1);
    if (await desk.removeRows([row]) && next >= 0) goTo(next > row ? next - 1 : next, true);
  };
  const duplicate = async (row: number) => { const made = await desk.duplicateRows([row]); if (made !== null) { goTo(made, true); tell(`Duplicated ${shortTitle(deck, row)}.`); } };

  // Other rows, or the same ones in another order, have other numbers: the card that was held is let go, but for one that was just added.
  useEffect(() => { if (mine.current) mine.current = false; else setHeld(undefined); }, [rows]);
  useLayoutEffect(() => {
    const w = want.current, el = w && root.current?.querySelector<HTMLElement>(`[data-row="${w.row}"]`);
    // A card that is folded away or left out is not waited for.
    if (w && !el && --w.left <= 0) want.current = null;
    if (!w || !el) return;
    want.current = null;
    if (w.focus) el.focus(); else (el.closest<HTMLElement>("[data-lift]") ?? el).scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });

  const acts: CardActs = { open: p.onOpen, menu: (row, at, from) => setMenu({ row, at, from }) }, movedTo = moving && laneOfRow(deck, by, moving.row);
  const targets = lanes.some((l) => !l.key) || by < 0 ? lanes : [...lanes, { key: "", label: "", name: `No ${column?.name ?? ""}`, rows: [] }];
  return {
    acts, held, movable, adds, put, cannot, add, tell, focusOn: (row) => lookAt(row, true),
    line: still === "say" && <div class="vb-say" role="status"><Icon name="lock" size={13} /><span>{works ? `${column.name} is worked out from other columns, so cards can't be moved here.` : rows.some((r) => shown.joined?.(r, by)) ? `${column?.name ?? "This"} is joined with other rows in Excel there, so its card can't be moved.` : `A formula works out ${column?.name ?? "this"} for that row, so its card can't be moved.`}</span><button type="button" class="vb-link" onClick={() => setStill("said")}>OK</button></div>,
    over: <>
      <span id="rc-keys" class="sr-only">Alt with the left or right arrow key moves it. Shift+F10 has more.</span>
      <span class="sr-only" role="status">{told}</span>
      {menu && <CardMenu at={menu.at} from={menu.from} onClose={() => setMenu(undefined)} onTable={() => p.onRow(menu.row)} onOpen={p.onOpen === p.onRow ? undefined : () => p.onOpen(menu.row)}
        onMove={movable(menu.row) ? () => setMoving({ row: menu.row, at: menu.at }) : undefined} onDuplicate={canType ? () => void duplicate(menu.row) : undefined} onRemove={canType ? () => void remove(menu.row) : undefined} />}
      {moving && <MoveMenu at={moving.at} lanes={targets} now={movedTo ?? ""} hue={hue} onMove={(key) => put(moving.row, key, true)} onClose={() => setMoving(undefined)} />}
    </>,
  };
}

/** One Tab stop for all of a view's `[data-stop]`s: the one the keyboard was on last. The view's own keys go between them. */
export function useOneStop(root: RefObject<HTMLElement>): void {
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    const on = (e: FocusEvent) => { const el = (e.target as Element | null)?.closest<HTMLElement>("[data-stop]"); if (!el) return; for (const x of box.querySelectorAll<HTMLElement>('[data-stop][tabindex="0"]')) x.tabIndex = -1; el.tabIndex = 0; };
    box.addEventListener("focusin", on);
    return () => box.removeEventListener("focusin", on);
  }, []);
  useLayoutEffect(() => {
    const box = root.current;
    if (box && !box.querySelector('[data-stop][tabindex="0"]')) { const el = box.querySelector<HTMLElement>("[data-row][data-stop]") ?? box.querySelector<HTMLElement>("[data-stop]"); if (el) el.tabIndex = 0; }
  });
}
