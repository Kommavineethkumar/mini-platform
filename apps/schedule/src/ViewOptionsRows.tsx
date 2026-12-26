// "View options" in the More menu (viewOptions.ts): only what changes the view on screen, under one name that opens in place.
import { Icon, MenuGroup, MenuItem } from "@mini/kit";
import type { ComponentProps } from "preact";
import { HOUR_SAID, HOUR_SIZES, type ViewChoice } from "./viewOptions";

export function ViewOptionsRows({ view, options, groups, run }: { view: "week" | "day" | "month"; options: ViewChoice; groups: ComponentProps<typeof MenuGroup>["groups"]; /** Closes the menu, then does it. */ run: (what: () => void) => void }) {
  const { few, weekend, weekNumbers, lines, hour, change } = options;
  return (
    <MenuGroup id="view" label="View options" icon="eye" groups={groups}>
      {(view === "month" || (view === "week" && !few)) && <MenuItem icon="cal" check={weekend} onClick={() => run(() => change({ weekend: !weekend }))}>Show weekends</MenuItem>}
      {view === "week" && <MenuItem icon="columns" check={few} onClick={() => run(() => change({ few: !few }))}>Three days at a time</MenuItem>}
      {view === "month" && <MenuItem icon="list" check={weekNumbers} onClick={() => run(() => change({ weekNumbers: !weekNumbers }))}>Week numbers</MenuItem>}
      <MenuItem icon="edit" check={lines} onClick={() => run(() => change({ lines: !lines }))}>A line for each day</MenuItem>
      {view !== "month" && HOUR_SIZES.map((h) => <MenuItem key={h} icon="clock" check={hour === h} onClick={() => run(() => change({ hour: h }))}>{HOUR_SAID[h]}</MenuItem>)}
    </MenuGroup>
  );
}

/** What the hidden weekend holds, and the way to it. Nothing where it holds nothing. */
export function AtTheWeekend({ count, onShow }: { count: number; onShow: () => void }) {
  if (count === 0) return null;
  return (
    <button type="button" class="at-weekend" title="Show Saturday and Sunday" onClick={onShow}>
      <Icon name="eye" size={12} /><span>{`${count} at the weekend`}</span>
    </button>
  );
}
