// The small menu on another app's date ("Time for your dates", Labs, dateTime.ts): open it in its app, open a time that is
// already set aside for it, or set aside one of a few open hours before it with one press. With "Tick off from Schedule" (Labs) a
// chore or a bill is marked done here too, and a record of an app the team made goes to another day.
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Occurrence, Span, Stored } from "./model";
import { overlayApp, overlayIcon, type OverlayItem } from "./overlays";
import { whenSaid } from "./taskBlocks";
import { daySaid } from "./dateTime";
import { isWholeDays, wholeSaid } from "./wholeDays";

export const DATE_MENU_WIDTH = 270;

export interface DateMenuProps {
  item: OverlayItem;
  at: { x: number; y: number };
  now: number;
  hour12: boolean;
  /** The times already set aside for it, and the open hours to offer; null when none are offered. */
  kept: Stored[];
  times: Span[] | null;
  /** The person's own events on its days, when it runs over several, and how many more there are. */
  during: { shown: Occurrence[]; more: number };
  onOpenEvent: (o: Occurrence) => void;
  /** Goes to its first day, where the rest can be seen. */
  onShowDays: () => void;
  /** Opens the form for an "Away" event on its days; left out where nobody else would see it. */
  onAway?: (() => void) | undefined;
  /** Marks it done in its app; left out when that cannot be done from here. */
  onDone?: (() => void) | undefined;
  /** Opens the form to put it on another day; left out where that cannot be done from here. */
  onMove?: (() => void) | undefined;
  onOpenApp: () => void;
  onOpenKept: (s: Stored) => void;
  onKeep: (at: Span) => void;
  onOther: () => void;
  onClose: () => void;
}

export function DateMenu({ item, at, now, hour12, kept, times, during, onOpenEvent, onShowDays, onAway, onDone, onMove, onOpenApp, onOpenKept, onKeep, onOther, onClose }: DateMenuProps) {
  const then = (run: () => void) => () => { onClose(); run(); };
  return (
    <Popover x={at.x} y={at.y} width={DATE_MENU_WIDTH} label={`${item.title}, ${daySaid(item.day)}`} onClose={onClose}>
      <div class="date-menu-top" role="presentation">
        <span class="date-menu-icon"><Icon name={overlayIcon(item)} size={14} /></span>
        <span class="date-menu-words"><span class="date-menu-name">{item.title}</span><span class="date-menu-said">{[daySaid(item.day), item.until && `to ${daySaid(item.until)}`].filter(Boolean).join(" ")}{item.detail ? ` · ${item.detail}` : ""}</span></span>
      </div>
      {onDone && <MenuItem icon="check" onClick={then(onDone)}>{item.done?.label}</MenuItem>}
      {onMove && <MenuItem icon="cal" onClick={then(onMove)}>Move to…</MenuItem>}
      <MenuItem icon={overlayIcon(item)} onClick={then(onOpenApp)}>{`Open in ${overlayApp(item)}`}</MenuItem>
      {onAway && <MenuItem icon="user" onClick={then(onAway)}>Say you’re away…</MenuItem>}
      {kept.map((s) => <MenuItem key={`${s.private}${s.id}`} icon="lock" onClick={then(() => onOpenKept(s))}>{`Your time for it: ${whenSaid(s.value, now, hour12)}`}</MenuItem>)}
      {during.shown.length > 0 && <><MenuSep />
      {/* biome-ignore lint/a11y/useSemanticElements: a menu holds groups, not fieldsets. */}
      <div role="group" aria-label="Your events on these days">
        <p class="date-menu-head" aria-hidden="true">Your events on these days</p>
        {during.shown.map((o) => <MenuItem key={o.id} icon={o.private ? "lock" : "cal"} onClick={then(() => onOpenEvent(o))}>{`${o.value.title}, ${isWholeDays(o.value) ? wholeSaid(o.value) : whenSaid(o.value, now, hour12)}`}</MenuItem>)}
        {during.more > 0 && <MenuItem icon="right" onClick={then(onShowDays)}>{`${during.more} more, show these days`}</MenuItem>}
      </div></>}
      {times && <><MenuSep />
      {/* biome-ignore lint/a11y/useSemanticElements: a menu holds groups, not fieldsets. */}
      <div role="group" aria-label="Set aside an hour, seen only by you">
        <p class="date-menu-head" aria-hidden="true">{kept.length ? "Set aside another hour" : "Set aside an hour"}</p>
        {times.map((s) => <MenuItem key={s.start} icon="plus" onClick={then(() => onKeep(s))}>{whenSaid(s, now, hour12)}</MenuItem>)}
        <MenuItem icon="clock" onClick={then(onOther)}>{times.length ? "Another time…" : "Pick a time…"}</MenuItem>
      </div></>}
    </Popover>
  );
}

/** Under the time in the event dialog, beside what other workspaces have then (AlsoThen): a trip on that day, a flight at that hour. */
export const DuringLine = ({ words }: { words: string | null }) => (
  // Always there to be heard from; out of the way while it has nothing to say.
  <p class={words ? "when-said also-then" : "sr-only"} role="status">{words && <><Icon name="map" size={12} /><span>{words}</span></>}</p>
);
