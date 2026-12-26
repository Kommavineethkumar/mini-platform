import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";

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
  onSelect: () => void;
};

/** About how many rows a menu shows before the rest wait behind "More…" (docs/dev/SIMPLE_FIRST.md). */
export const MENU_ROWS = 10;
/** Whether `rows` more fit in a menu of `groups`, which also shows its "More…" row when `folded`. */
export const roomFor = (rows: number, groups: MoreRow[][], folded: boolean): boolean => groups.reduce((n, g) => n + g.length, folded ? 1 : 0) + rows <= MENU_ROWS;

/** Rows of a menu in groups with a line between them. `close` runs before the row's own act. */
export function MenuGroups({ groups, close }: { groups: MoreRow[][]; close: () => void }) {
  return <>{groups.filter((g) => g.length > 0).map((g, i) => <Fragment key={g[0]?.key ?? i}>{i > 0 && <MenuSep />}{g.map((r) => <MenuRow key={r.key} row={r} close={close} />)}</Fragment>)}</>;
}
const MenuRow = ({ row: r, close }: { row: MoreRow; close: () => void }) => <MenuItem icon={r.icon} sub={r.sub} check={r.selected} disabled={r.disabled} shortcut={r.shortcut} agent={r.agent}
  onClick={() => { close(); r.onSelect(); }}>{r.label}</MenuItem>;

/**
 * The ⋯ button that holds the actions that do not need to sit on screen all the time. Groups are split by a line;
 * `extra` rows wait behind one "More…" row and open in place, in the same menu, so the menu stays short. A single one shows at once: it
 * takes the same room as "More…" would. `news` says what is new behind the button: a dot on it, and the words in its tooltip,
 * which a screen reader says after its name. Leave it out where there never is any.
 */
export function MoreMenu({ label, menuLabel, groups, extra = [], width = 272, news }: { label: string; menuLabel: string; groups: MoreRow[][]; extra?: MoreRow[]; width?: number; news?: string }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const [showAll, setShowAll] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const firstExtra = useRef(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showAll || !firstExtra.current) return;
    firstExtra.current = false;
    const frame = requestAnimationFrame(() => {
      // The revealed rows are the last ones in the menu.
      const rows = list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
      rows?.[rows.length - extra.length]?.focus();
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
        {extra.length > 0 && (showAll || extra.length === 1 ? extra.map((r) => <MenuRow key={r.key} row={r} close={close} />)
          : <MenuItem icon="more" onClick={() => { firstExtra.current = true; setShowAll(true); }}>More…</MenuItem>)}
      </div>
    </Popover>}
  </>;
}
