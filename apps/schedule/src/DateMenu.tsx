// The small menu on another app's date ("Time for your dates", Labs, dateTime.ts): open it in its app, open a time that is
// already set aside for it, or set aside one of a few open hours before it with one press. With "Tick off from Schedule" (Labs) a
// chore or a bill is marked done here too.
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Span, Stored } from "./model";
import { overlayApp, overlayIcon, type OverlayItem } from "./overlays";
import { whenSaid } from "./taskBlocks";
import { daySaid } from "./dateTime";

export const DATE_MENU_WIDTH = 270;

export interface DateMenuProps {
  item: OverlayItem;
  at: { x: number; y: number };
  now: number;
  hour12: boolean;
  /** The times already set aside for it, and the open hours to offer; null when none are offered. */
  kept: Stored[];
  times: Span[] | null;
  /** Marks it done in its app; left out when that cannot be done from here. */
  onDone?: (() => void) | undefined;
  onOpenApp: () => void;
  onOpenKept: (s: Stored) => void;
  onKeep: (at: Span) => void;
  onOther: () => void;
  onClose: () => void;
}

export function DateMenu({ item, at, now, hour12, kept, times, onDone, onOpenApp, onOpenKept, onKeep, onOther, onClose }: DateMenuProps) {
  const then = (run: () => void) => () => { onClose(); run(); };
  return (
    <Popover x={at.x} y={at.y} width={DATE_MENU_WIDTH} label={`${item.title}, ${daySaid(item.day)}`} onClose={onClose}>
      <div class="date-menu-top" role="presentation">
        <span class="date-menu-icon"><Icon name={overlayIcon(item)} size={14} /></span>
        <span class="date-menu-words"><span class="date-menu-name">{item.title}</span><span class="date-menu-said">{[daySaid(item.day), item.until && `to ${daySaid(item.until)}`].filter(Boolean).join(" ")}{item.detail ? ` · ${item.detail}` : ""}</span></span>
      </div>
      {onDone && <MenuItem icon="check" onClick={then(onDone)}>{item.done?.label}</MenuItem>}
      <MenuItem icon="popout" onClick={then(onOpenApp)}>{`Open in ${overlayApp(item)}`}</MenuItem>
      {kept.map((s) => <MenuItem key={`${s.private}${s.id}`} icon="lock" onClick={then(() => onOpenKept(s))}>{`Your time for it: ${whenSaid(s.value, now, hour12)}`}</MenuItem>)}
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
