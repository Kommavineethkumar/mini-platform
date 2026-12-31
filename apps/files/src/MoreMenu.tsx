import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuGroup, MenuItem, MenuSep, Popover, useMenuGroups } from "@mini/kit";

/** One row of a More menu. Its text is its name (menu rows carry no aria-label). */
export type MoreRow = {
  key: string;
  label: string;
  icon?: string;
  sub?: string;
  /** The current one: a check mark and aria-current. */
  selected?: boolean;
  disabled?: boolean;
  shortcut?: string;
  /** It hands something to the Agent, which its colour says too. */
  agent?: boolean;
  /** The name it waits under behind "More…" when many rows do (`inGroups`). */
  under?: string;
  onSelect: () => void;
};
/** The same rows, waiting under `name`. */
export const under = (name: string, rows: readonly MoreRow[]): MoreRow[] => rows.map((r) => ({ ...r, under: name }));

/** About how many rows a menu shows before the rest wait behind "More…" (docs/dev/SIMPLE_FIRST.md). */
export const MENU_ROWS = 10;
/** More rows than this that have a name to wait under stand in their groups, which open in place behind "More…". */
const FOLDED_FLAT = 10;
export const inGroups = (rows: readonly MoreRow[]): boolean => rows.filter((r) => r.under).length > FOLDED_FLAT;
/** Whether `rows` more fit in a menu of `groups`, which also shows its "More…" row when `folded`. */
export const roomFor = (rows: number, groups: MoreRow[][], folded: boolean): boolean => groups.reduce((n, g) => n + g.length, folded ? 1 : 0) + rows <= MENU_ROWS;

/** Rows of a menu in groups with a line between them. `close` runs before the row's own act. */
export function MenuGroups({ groups, close }: { groups: MoreRow[][]; close: () => void }) {
  return <>{groups.filter((g) => g.length > 0).map((g, i) => <Fragment key={g[0]?.key ?? i}>{i > 0 && <MenuSep />}{g.map((r) => <MenuRow key={r.key} row={r} close={close} />)}</Fragment>)}</>;
}
/** The rows behind "More…": as they are while they are few, else in their groups, each where its first row stands. */
function FoldedRows({ rows, menu, icons, close }: { rows: MoreRow[]; menu: string; icons: Readonly<Record<string, string>>; close: () => void }) {
  const open = useMenuGroups(menu), grouped = inGroups(rows);
  const parts: { name?: string; rows: MoreRow[] }[] = [];
  for (const r of rows) {
    const name = grouped ? r.under : undefined, held = name ? parts.find((p) => p.name === name) : undefined;
    if (held) held.rows.push(r); else parts.push({ name, rows: [r] });
  }
  return <>{parts.map((p) => { const items = p.rows.map((r) => <MenuRow key={r.key} row={r} close={close} />); return p.name ? <MenuGroup key={p.name} id={p.name} label={p.name} icon={icons[p.name] ?? p.rows[0]?.icon} groups={open} flat={p.rows.length === 1}>{items}</MenuGroup> : items; })}</>;
}
const MenuRow = ({ row: r, close }: { row: MoreRow; close: () => void }) => <MenuItem icon={r.icon} sub={r.sub} check={r.selected} disabled={r.disabled} shortcut={r.shortcut} agent={r.agent}
  onClick={() => { close(); r.onSelect(); }}>{r.label}</MenuItem>;

/**
 * The ⋯ button that holds the actions that do not need to sit on screen all the time. Groups are split by a line;
 * `extra` rows wait behind one "More…" row and open in place, in the same menu, so the menu stays short. A single one shows at once: it
 * takes the same room as "More…" would. Many of them stand in the groups they name (`under`). `news` says what is new behind the button: a dot on it, and the words in its tooltip,
 * which a screen reader says after its name. Leave it out where there never is any.
 */
export function MoreMenu({ label, menuLabel, groups, extra = [], icons = {}, width = 272, news }: { label: string; menuLabel: string; groups: MoreRow[][]; extra?: MoreRow[]; /** A picture for each name rows wait under. */ icons?: Readonly<Record<string, string>>; width?: number; news?: string }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const [showAll, setShowAll] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const firstExtra = useRef(false);
  const list = useRef<HTMLDivElement>(null), stood = useRef(0);

  useEffect(() => {
    if (!showAll || !firstExtra.current) return;
    firstExtra.current = false;
    const frame = requestAnimationFrame(() => {
      // The revealed rows are the last ones in the menu: the first of them stands where "More…" stood.
      list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[stood.current]?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [showAll, extra.length]);

  const close = () => {
    setAt(undefined);
    setShowAll(false);
    const el = trigger.current;
    if (el?.isConnected) el.focus({ preventScroll: true });
  };

  const button = <IconButton icon="more" label={label} title={news || undefined} haspopup="menu" expanded={!!at} onClick={(e) => {
      const el = e.currentTarget as HTMLElement;
      trigger.current = el;
      if (at) { close(); return; }
      const rect = el.getBoundingClientRect();
      setShowAll(false);
      setAt({ x: Math.max(0, rect.right - width), y: rect.bottom + 4 });
    }} />;
  return <>
    {news === undefined ? button : <span class="more-news">{button}{news && <i aria-hidden="true" />}</span>}
    {at && <Popover x={at.x} y={at.y} width={width} role="menu" label={menuLabel} onClose={close}>
      <div ref={list} style={{ display: "contents" }}>
        <MenuGroups groups={groups} close={close} />
        {extra.length > 0 && (showAll || extra.length === 1 ? <FoldedRows rows={extra} menu={`files:${menuLabel}`} icons={icons} close={close} />
          : <MenuItem icon="more" onClick={() => { firstExtra.current = true; stood.current = (list.current?.querySelectorAll('[role="menuitem"]').length ?? 1) - 1; setShowAll(true); }}>More…</MenuItem>)}
      </div>
    </Popover>}
  </>;
}
