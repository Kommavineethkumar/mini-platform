// The sources rail beside the notes list (wide views), and the same choices as one menu button above the list where
// there is no room for a rail (a narrow pane, Mini's sidebar). Notes' own groupings first, then a group per app that
// keeps things, named after the app Notes asked. Text from an answer is drawn as text.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, MenuSep, Popover, Skeleton } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { countWords, type RailEntry, type RailGroup } from "./model";
import "./shelf.css";

export const PRIVATE_WORDS = "Only you can see this";

export interface RailProps {
  groups: RailGroup[];
  /** The entry in view, by `RailEntry.id`. */
  current: string;
  /** Still asking which apps keep things here (the first time only). */
  loading: boolean;
  onPick: (entry: RailEntry) => void;
  /** Ask every app again now (the person pressed Refresh). Left out, or with nothing of theirs here: no Refresh is offered. */
  onRefresh?: () => void;
  /** The person's kept lists (labs, lists/ListRows.tsx), after Notes' own groupings. */
  lists?: ComponentChildren;
}

/** Arrow keys walk the rows of a list of buttons; Home and End go to the first and the last. */
export function walkRows(e: KeyboardEvent, root: HTMLElement | null, selector: string) {
  if (!root || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const rows = [...root.querySelectorAll<HTMLElement>(selector)].filter((r) => !r.closest("details:not([open])"));
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
  const row = rows[to];
  if (!row) return;
  e.preventDefault();
  row.focus(BY_KEY);
}

const isApp = (g: RailGroup) => g.id.startsWith("app:");
const countOf = (e: RailEntry) => (e.count !== undefined ? countWords(e.count) : "");

/** Whether the person left "From other apps" open, on this device. */
const OPEN_KEY = "notes.otherApps.open";
const wasOpen = () => { try { return localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; } };

export function ShelfRail({ groups, current, loading, onPick, onRefresh, lists }: RailProps) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(wasOpen);
  const apps = groups.filter(isApp);
  // What is in view is never missing from the rail, so the fold is open while one of its rows is.
  const unfolded = open || apps.some((g) => g.entries.some((e) => e.id === current));
  const toggled = (now: boolean) => { if (now === unfolded) return; setOpen(now); try { localStorage.setItem(OPEN_KEY, now ? "1" : "0"); } catch { /* this visit only */ } };
  const draw = (g: RailGroup) => (
    // biome-ignore lint/a11y/useSemanticElements: a captioned group of source buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div key={g.id} class="rail-group" role="group" aria-labelledby={g.label ? `rail-${g.id.replace(/[^a-zA-Z0-9-]/g, "-")}` : undefined} aria-label={g.label ? undefined : "Notes"}>
      {g.label && <div class="rail-cap" id={`rail-${g.id.replace(/[^a-zA-Z0-9-]/g, "-")}`}>{g.label}</div>}
      {g.entries.map((e) => (
        <button key={e.id} type="button" class="rail-row" aria-current={e.id === current ? "page" : undefined} data-entry={e.id} onClick={() => onPick(e)}>
          <Icon name={e.icon} size={14} />
          <span class="rail-label">{e.label}</span>
          {e.kind === "kept" && e.private && <span class="lock" role="img" aria-label={PRIVATE_WORDS} title={PRIVATE_WORDS}><Icon name="lock" size={11} /></span>}
          <span class="rail-count">{countOf(e)}</span>
        </button>
      ))}
    </div>
  );
  return (
    <nav ref={ref} class="shelf-rail" aria-label="Sources" onKeyDown={(e) => walkRows(e, ref.current, "button.rail-row")}>
      {groups.filter((g) => !isApp(g)).map(draw)}
      {lists}
      {loading && <div class="rail-wait" role="status" aria-label="Looking for other apps' things"><Skeleton width="50%" height={9} /><Skeleton width="70%" height={9} /></div>}
      {/* Other apps' shelves are not what someone opens Notes for: they wait under one line. */}
      {apps.length > 0 && (
        <details class="rail-others" open={unfolded} onToggle={(e) => toggled(e.currentTarget.open)}>
          <summary>From other apps</summary>
          {apps.map(draw)}
          <p class="rail-foot">Notes shows these here and keeps no copy.</p>
          {onRefresh && <div class="rail-refresh"><Button size="sm" kind="ghost" icon="refresh" onClick={onRefresh} label="Refresh what other apps keep">Refresh</Button></div>}
        </details>
      )}
    </nav>
  );
}

/** Where there is no room for the rail: one button naming what is shown, opening the same choices as a menu. */
export function ShelfPicker({ groups, current, onPick, list, lists, beside }: Omit<RailProps, "lists"> & {
  /** The kept list that is on (labs), and the items for all of them; `close` shuts the menu. */
  list?: { name: string; icon: string } | undefined; lists?: (close: () => void) => ComponentChildren;
  /** What goes with it, at the end of the row. */
  beside?: ComponentChildren;
}) {
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(null);
  const shown = groups.flatMap((g) => g.entries).find((e) => e.id === current);
  const group = groups.find((g) => g.entries.some((e) => e.id === current));
  const name = shown ? (shown.kind === "kept" && group?.label ? `${group.label} · ${shown.label}` : shown.label) : list?.name ?? "All notes";
  const draw = (g: RailGroup) => (
    // biome-ignore lint/a11y/useSemanticElements: a group of menu items, not a form; a fieldset brings a form's box and disabled semantics
    <div key={g.id} role="group" aria-label={g.label || "Notes"}>
      {g !== groups[0] && <MenuSep />}
      {g.label && <div class="mi-cap" aria-hidden="true">{isApp(g) ? `From ${g.label}` : g.label}</div>}
      {g.entries.map((e) => (
        <MenuItem key={e.id} icon={e.icon} check={e.id === current} shortcut={countOf(e) || undefined} sub={e.kind === "kept" && e.private ? "Only you" : undefined}
          onClick={() => { setAt(null); onPick(e); }}>{e.label}</MenuItem>
      ))}
    </div>
  );
  return (
    <div class="shelf-picker">
      <Button size="sm" kind="ghost" class="picker-btn" icon={shown?.icon ?? list?.icon ?? "layers"} label={`Showing ${name}. Choose what to show`} haspopup="menu" expanded={!!at}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.left, y: b.bottom + 4, w: Math.max(220, Math.min(300, b.width)) }); }}>
        <span class="picker-name">{name}</span>
        {shown?.kind === "kept" && shown.private && <span class="lock" role="img" aria-label={PRIVATE_WORDS}><Icon name="lock" size={11} /></span>}
        <Icon name="down" size={12} />
      </Button>
      {beside}
      {at && (
        <Popover x={at.x} y={at.y} width={at.w} label="Show" onClose={() => setAt(null)}>
          {groups.filter((g) => !isApp(g)).map(draw)}
          {lists?.(() => setAt(null))}
          {groups.filter(isApp).map(draw)}
        </Popover>
      )}
    </div>
  );
}
