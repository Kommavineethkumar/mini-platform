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
  onSelect: () => void;
};

/**
 * The ⋯ button that holds the actions that do not need to sit on screen all the time. Groups are split by a line;
 * `extra` rows wait behind one "More…" row and open in place, in the same menu, so the menu stays short. A single one shows at once: it
 * takes the same room as "More…" would.
 */
export function MoreMenu({ label, menuLabel, groups, extra = [], width = 272 }: { label: string; menuLabel: string; groups: MoreRow[][]; extra?: MoreRow[]; width?: number }) {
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
  const row = (r: MoreRow) => <MenuItem key={r.key} icon={r.icon} sub={r.sub} check={r.selected} disabled={r.disabled} shortcut={r.shortcut}
    onClick={() => { close(); r.onSelect(); }}>{r.label}</MenuItem>;
  const shownGroups = groups.filter((g) => g.length > 0);

  return <>
    <IconButton icon="more" label={label} haspopup="menu" expanded={!!at} onClick={(e) => {
      const el = e.currentTarget as HTMLElement;
      trigger.current = el;
      if (at) { close(); return; }
      const rect = el.getBoundingClientRect();
      setShowAll(false);
      setAt({ x: Math.max(0, rect.right - width), y: rect.bottom + 4 });
    }} />
    {at && <Popover x={at.x} y={at.y} width={width} role="menu" label={menuLabel} onClose={close}>
      <div ref={list} style={{ display: "contents" }}>
        {shownGroups.map((g, i) => <Fragment key={g[0]?.key ?? i}>{i > 0 && <MenuSep />}{g.map(row)}</Fragment>)}
        {extra.length > 0 && (showAll || extra.length === 1 ? extra.map(row)
          : <MenuItem icon="more" onClick={() => { firstExtra.current = true; setShowAll(true); }}>More…</MenuItem>)}
      </div>
    </Popover>}
  </>;
}
