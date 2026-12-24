// "My working hours" (Labs, workHours.ts): the week as a picture whose days are pressed on and off, the hours most days share, the
// days that have their own, and lunch. Nothing changes until Save; the setting is Schedule's own, on this device.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, MenuItem, MenuSep, Popover, Select, Toggle } from "@mini/kit";
import { DAY_MINUTES, type WeekStart } from "./model";
import {
  SHORTEST_DAY, SHORTEST_LUNCH, dayName, daysSaid, draftHours, dropGroup, hoursIn, hoursProblem, hoursSaid, joinGroup, lunchIdle, minuteSaid, ownHours, pictureOf, pressDay,
  pressLunch, reachSaid, reachesOn, sameHours, setGroup, timesBetween, weekOrder, withFrom, withTo, type Reach, type WorkHours,
} from "./workHours";

const MENU_WIDTH = 240;
const shortFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const shortName = (weekday: number): string => shortFmt.format(new Date(2000, 0, 2 + weekday));

export interface WorkHoursProps {
  /** The hours that are set; null when none are. */
  hours: WorkHours | null;
  hour12: boolean;
  weekStart: WeekStart;
  /** Keeps other hours, or none. Rejects when they could not be kept. */
  onSave: (next: WorkHours | null) => Promise<void>;
  onClose: () => void;
}

/** From and to. The end offers only times after the start, so there is no wrong pair to choose. */
function Times({ at, of, hour12, from = 0, to = DAY_MINUTES, least, disabled, onChange }: { at: Reach; of: string; hour12: boolean; from?: number; to?: number; least: number; disabled: boolean; onChange: (r: Reach) => void }) {
  const said = (m: number) => ({ value: String(m), label: m === DAY_MINUTES ? "Midnight" : minuteSaid(m, hour12) });
  return (
    <div class="wh-times">
      <Select ariaLabel={`${of} from`} disabled={disabled} value={String(at.from)} options={timesBetween(from, to - least, at.from).map(said)} onChange={(v) => onChange(withFrom(at, Number(v), least))} />
      <span class="wh-to" aria-hidden="true">to</span>
      <Select ariaLabel={`${of} to`} disabled={disabled} value={String(at.to)} options={timesBetween(Math.max(from, at.from) + least, to, at.to).map(said)} onChange={(v) => onChange(withTo(at, Number(v), least))} />
    </div>
  );
}

export function WorkHoursDialog({ hours, hour12, weekStart, onSave, onClose }: WorkHoursProps) {
  const [draft, setDraft] = useState(() => draftHours(hours));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; of: number | "add" } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // Changed in another window meanwhile: a form nobody has touched follows it, one that was touched stays as the person has it.
  const from = useRef(hours);
  useEffect(() => {
    if (sameHours(from.current, hours)) return;
    if (sameHours(hoursIn(draft), hoursIn(draftHours(from.current)))) setDraft(draftHours(hours));
    from.current = hours;
  }, [hours]);

  // A row that comes or goes takes the keyboard with it: to its start time, or to the button that adds one.
  const body = useRef<HTMLDivElement>(null);
  const goTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!goTo.current) return;
    const el = body.current?.querySelector<HTMLElement>(goTo.current);
    goTo.current = null;
    el?.focus();
  });

  const set = (next: typeof draft) => { setFailed(null); setDraft(next); };
  const now = hoursIn(draft), problem = hoursProblem(now);
  const picture = pictureOf(now), tall = picture.to - picture.from;
  const order = weekOrder(weekStart);
  const inOrder = (days: readonly number[]) => order.filter((d) => days.includes(d));
  const usualDays = order.filter((d) => draft.on[d] && !draft.groups.some((g) => g.days.includes(d)));
  // The lunch menu goes over the working part of the day, whichever day that is on.
  const all = now.days.filter((r): r is Reach => r !== null);
  const earliest = Math.min(draft.usual.from, ...all.map((r) => r.from)), latest = Math.max(draft.usual.to, ...all.map((r) => r.to));
  const late = [draft.usual, ...draft.groups.map((g) => g.at)].some((r) => r.to === DAY_MINUTES);

  const save = async (next: WorkHours | null) => {
    if (saving) return;
    setSaving(true); setFailed(null);
    try { await onSave(next); }
    catch { if (alive.current) { setSaving(false); setFailed("Your hours could not be saved on this device. Try again."); } }
  };
  const openMenu = (e: MouseEvent, of: number | "add") => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(menu ? null : { x: Math.max(8, of === "add" ? r.left : r.right - MENU_WIDTH), y: r.bottom + 4, of });
  };
  const group = menu && menu.of !== "add" ? draft.groups[menu.of] : undefined;
  const closeMenu = () => setMenu(null);

  return (
    <Dialog title="My working hours" sub="Mini offers you time inside these hours. Only you see them." width={480} onClose={onClose} first=".wh-day"
      footer={<>
        {hours && <Button kind="ghost" disabled={saving} title="Go back to Monday to Friday, 8 AM to 6 PM" onClick={() => void save(null)}>Remove my hours</Button>}
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={saving || problem !== null} onClick={() => void save(now)}>{saving ? "Saving…" : "Save hours"}</Button>
      </>}
    >
      <div class="work-hours" ref={body}>
        {/* The week as it will be: each day is its own button, and its block is the time worked. */}
        <div class="wh-week" role="group" aria-label="Working days">
          {order.map((d) => {
            const day = now.days[d] ?? null, parts = reachesOn(now, d);
            const first = parts[0], last = parts[parts.length - 1];
            return (
              <button key={d} type="button" class="wh-day" aria-pressed={!!day} disabled={saving} title={day ? `Make ${dayName(d)} a day off` : `Work on ${dayName(d)}`}
                aria-label={day ? `${dayName(d)}, ${reachSaid(day, hour12)}` : `${dayName(d)}, day off`} onClick={() => set(pressDay(draft, d))}>
                <span class="wh-name" aria-hidden="true">{shortName(d)}</span>
                <span class="wh-track" aria-hidden="true">
                  {parts.map((p) => <span key={p.from} class="wh-part" style={{ top: `${((p.from - picture.from) / tall) * 100}%`, height: `${((p.to - p.from) / tall) * 100}%` }}>
                    {p === first && <span class="wh-at">{minuteSaid(p.from, hour12)}</span>}
                    {p === last && <span class="wh-at end">{minuteSaid(p.to, hour12)}</span>}
                  </span>)}
                  {!day && <span class="wh-off">Off</span>}
                </span>
              </button>
            );
          })}
        </div>
        {problem ? <p class="wh-said wrong" role="alert">{problem}</p>
          : <p class="wh-said" role="status">{hoursSaid(now, { hour12, weekStart, lunch: !lunchIdle(draft) }).replace(/ (?=[AP]M\b)/g, "\u00a0")}</p>}

        <div class="wh-row">
          <span class="wh-label">{draft.groups.length > 0 ? "Most days" : "Every working day"}</span>
          <Times at={draft.usual} of={draft.groups.length > 0 ? "Most days," : "Every working day,"} hour12={hour12} least={SHORTEST_DAY} disabled={saving} onChange={(usual) => set({ ...draft, usual })} />
          <span class="wh-end" />
        </div>
        {draft.groups.map((g, i) => {
          const name = daysSaid(g.days, weekStart).replace(/^every day$/, "Every day");
          return (
            <div class="wh-row" key={g.days[0]} data-own={g.days[0]}>
              <span class="wh-label">{name}{inOrder(g.days).every((d) => !draft.on[d]) && <span class="wh-idle"> (off)</span>}</span>
              <Times at={g.at} of={`${name},`} hour12={hour12} least={SHORTEST_DAY} disabled={saving} onChange={(at) => set(setGroup(draft, i, at))} />
              <span class="wh-end"><IconButton icon="more" label={`More for ${name}`} haspopup="menu" expanded={menu?.of === i} disabled={saving} onClick={(e) => openMenu(e as unknown as MouseEvent, i)} /></span>
            </div>
          );
        })}
        {usualDays.length > 0 && usualDays.length + draft.groups.length > 1 && (
          <div class="wh-add"><Button size="sm" kind="ghost" icon="plus" haspopup="menu" expanded={menu?.of === "add"} disabled={saving} onClick={(e) => openMenu(e as unknown as MouseEvent, "add")}>A day with other hours</Button></div>
        )}

        <div class="wh-row wh-lunch">
          <span class="wh-label">Lunch</span>
          {draft.hasLunch
            ? <Times at={draft.lunch} of="Lunch" hour12={hour12} from={earliest} to={latest} least={SHORTEST_LUNCH} disabled={saving} onChange={(lunch) => set({ ...draft, lunch })} />
            : <span class="wh-none">Not kept free</span>}
          <span class="wh-end"><Toggle label="Keep lunch free" on={draft.hasLunch} disabled={saving} onChange={() => set(pressLunch(draft))} /></span>
        </div>
        {draft.hasLunch && <p class="wh-hint">{lunchIdle(draft) ? "Lunch is outside your hours, so it changes nothing." : "Mini does not offer you this time. No event is made, and nobody is told."}</p>}
        {late && <p class="wh-hint">A day ends at midnight here. A shift that goes on after it cannot be set yet.</p>}
        {failed && <p class="wh-hint wrong" role="alert">{failed}</p>}
      </div>
      {menu?.of === "add" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="A day with other hours" onClose={closeMenu}>
          {usualDays.map((d) => <MenuItem key={d} onClick={() => { closeMenu(); goTo.current = `[data-own="${d}"] select`; set(ownHours(draft, d)); }}>{dayName(d)}</MenuItem>)}
        </Popover>
      )}
      {menu && group && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Days with these hours" onClose={closeMenu}>
          {/* Copying: a tick beside each day that has these hours. The last one goes by the row below. */}
          {order.map((d) => <MenuItem key={d} check={group.days.includes(d)} disabled={group.days.length === 1 && group.days[0] === d} onClick={() => { closeMenu(); set(joinGroup(draft, menu.of as number, d)); }}>{dayName(d)}</MenuItem>)}
          <MenuSep />
          <MenuItem onClick={() => { closeMenu(); goTo.current = ".wh-row select"; set(dropGroup(draft, menu.of as number)); }}>Same as most days</MenuItem>
        </Popover>
      )}
    </Dialog>
  );
}
