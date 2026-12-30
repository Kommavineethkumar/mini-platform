// The rows of a long menu, the same way in the session's More and in a card's: at most ten in sight. When more of them apply
// (several Labs on, a session that runs), the ones people use most stay where they are, and the rest wait one step behind,
// in a second view of the same menu. With most of Labs on that view was itself some thirty rows long: once it holds more than
// ten, its rows stand under a few names that open in place, one at a time (the kit's MenuGroup).
import type { ComponentChild, ComponentChildren, Ref } from "preact";
import { MenuGroup, MenuItem, MenuSep, type MenuGroups } from "@mini/kit";

/** The most rows a menu shows at once, the one that opens the rest included (docs/dev/SIMPLE_FIRST.md). */
export const MENU_ROWS = 10;

export interface MenuRow {
  key: string;
  /** 1 stays in sight (what most people came for, and what is running now), 2 stays while there is room, 3 goes first. */
  rank: 1 | 2 | 3;
  /** Belongs at the foot of the menu, under the row that opens the rest. */
  foot?: boolean;
  /** A line stands before it. */
  sep?: boolean;
  /** Which name it stands under when too many rows wait (`RestRows`). */
  group?: string;
  row: ComponentChild;
}

/** A name in a long second view, for the rows whose `group` it is. */
export interface RowGroup { id: string; label: string; icon: string }

/** The rows that apply, from a list where the others are left out. */
export const rowsOf = (rows: readonly (MenuRow | false | null | undefined | "")[]): MenuRow[] => rows.filter((r): r is MenuRow => !!r);

/** Which rows stay in sight and which wait, each in the order they came in. Never a "more" that holds a single row. */
export function foldRows<T extends { rank: number }>(rows: readonly T[], max = MENU_ROWS): { front: T[]; rest: T[] } {
  if (rows.length <= max) return { front: [...rows], rest: [] };
  const kept = new Set(rows.map((r, i) => ({ r, i })).sort((a, b) => a.r.rank - b.r.rank || a.i - b.i).slice(0, max - 1).map((x) => x.i));
  return { front: rows.filter((_, i) => kept.has(i)), rest: rows.filter((_, i) => !kept.has(i)) };
}

const drawn = (rows: readonly MenuRow[]): ComponentChildren => rows.flatMap((r, i) => [r.sep && i > 0 && <MenuSep key={`${r.key}-line`} />, <Row key={r.key}>{r.row}</Row>]);
const Row = ({ children }: { children: ComponentChild }) => <>{children}</>;

/** The menu's first view: the rows in sight, and the row that opens the rest while there are any. */
export function FrontRows({ rows, more, moreRef, onMore }: { rows: readonly MenuRow[]; more: string; moreRef: Ref<HTMLSpanElement>; onMore: () => void }) {
  const { front, rest } = foldRows(rows), foot = front.filter((r) => r.foot);
  return (
    <>
      {drawn(front.filter((r) => !r.foot))}
      {rest.length > 0 && <MenuItem icon="more" onClick={onMore}><span ref={moreRef}>{more}</span></MenuItem>}
      {foot[0]?.sep && <MenuSep />}
      {drawn(foot)}
    </>
  );
}

/** The rows that wait, by the names they stand under; null while they fit in one list. A row without a name of its own stands after them. */
export function restGroups(rest: readonly MenuRow[], names: readonly RowGroup[], max = MENU_ROWS): { groups: { name: RowGroup; rows: MenuRow[] }[]; loose: MenuRow[] } | null {
  // Back is a row too.
  if (rest.length + 1 <= max) return null;
  const groups = names.map((name) => ({ name, rows: rest.filter((r) => r.group === name.id) })).filter((g) => g.rows.length > 0);
  return groups.length > 1 ? { groups, loose: rest.filter((r) => !names.some((n) => n.id === r.group)) } : null;
}

/** The second view: the rows that waited, under Back; under a few names when they are many and `open` says which name is open. */
export function RestRows({ rows, backRef, onBack, names = [], open }: { rows: readonly MenuRow[]; backRef?: Ref<HTMLSpanElement>; onBack: () => void; names?: readonly RowGroup[]; open?: MenuGroups }) {
  const { rest } = foldRows(rows), by = open ? restGroups(rest, names) : null;
  return (
    <>
      <MenuItem icon="left" onClick={onBack}><span ref={backRef}>Back</span></MenuItem>
      <MenuSep />
      {!by || !open ? drawn(rest) : (
        <>
          {by.groups.map(({ name, rows: under }) => (
            <MenuGroup key={name.id} id={name.id} label={name.label} icon={name.icon} groups={open} flat={under.length === 1}>{drawn(under)}</MenuGroup>
          ))}
          {drawn(by.loose)}
        </>
      )}
    </>
  );
}
