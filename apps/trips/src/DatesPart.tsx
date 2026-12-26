// A shared trip without dates: the ones people suggest, a button on each to say that they suit, and the way to make one the trip's own.
import { BusyButton, Button, DateField, Dialog, ErrorNote, IconButton, ListRow, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import { plural } from "./core";
import { bestOf, type DatesOut } from "./dates";
import { addDays, isDay } from "./days";
import { dots, enterSaves, useSaving, useTicks } from "./parts";
import { attempt, dates, moveRows, trips, under, type Desk } from "./shared";
import { names } from "./people";
import { Votes } from "./Wants";
import type { TripOut } from "./worker";

const MENU = 210;

export function DatesPart({ data, desk, onDates }: { data: TripOut; desk: Desk; /** Opens the trip's own form. */ onDates: () => void }) {
  const { trip, dates: all = [] } = data, { fixed } = desk, best = bestOf(all);
  const ticks = useTicks(data, desk, (d: DatesOut) => d.iCan, (d, on) => dates.can(trip.id, d.id, on));
  const [asking, setAsking] = useState(false), [menu, setMenu] = useState<{ x: number; y: number; at: DatesOut } | null>(null);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const use = (d: DatesOut) => attempt(desk, async () => {
    const r = await trips.call("trips.update.v1", { trip: trip.id, from: d.from, to: d.to });
    await desk.reload();
    desk.tell(`The dates are set: ${d.text}`, r.undo);
  });
  const remove = (d: DatesOut) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [d.id] });
    await desk.reload();
    desk.tell(`Deleted: ${d.text}`, r.undo);
  });
  const form = asking && <SuggestDates days={all.at(-1)?.days} onClose={() => setAsking(false)} onSave={async (from, to) => {
    const r = await dates.suggest(trip.id, from, to);
    setAsking(false);
    await desk.reload();
    desk.tell(`Suggested: ${r.text}`, r.undo);
  }} />;
  const none = !fixed && <p class="tr-tip">Suggest dates, and everyone can say which suit them. <Button size="sm" haspopup="dialog" onClick={() => setAsking(true)}>Suggest dates</Button><Button size="sm" kind="ghost" haspopup="dialog" onClick={onDates}>Set the dates</Button></p>;
  // The answer in words, once there is one: whom the best dates suit.
  const who = best ? names([...(best.iCan ? ["you"] : []), ...best.can]) : "", { iGo = false, going = [] } = trip.shared ?? {};
  const everyone = !!best && going.length + (iGo ? 1 : 0) > 1 && (!iGo || best.iCan) && going.every((n) => best.can.includes(n));
  // The form keeps its place, and what is typed in it, when the first dates come from a teammate.
  return <>
    {!all.length ? none : <section class="tr-part" aria-label="Which dates suit you?">
      <header class="tr-part-head">
        <h3>Which dates suit you?</h3><span class="tr-grow" />
        {!fixed && <Button size="sm" kind="ghost" icon="plus" label="Suggest dates" haspopup="dialog" onClick={() => setAsking(true)}>Suggest</Button>}
      </header>
      <ul class="tr-card mini-home-list" onKeyDown={moveRows}>
        {all.map((d) => { const mine = fixed ? d.iCan : ticks.on(d); return <li key={d.id} data-id={d.id}>
          <ListRow size="lg" wrap title={d.text} sub={dots(plural(d.days, "day"), d.addedBy && `Suggested by ${d.addedBy}`)} actions={<span class="tr-menu">
            <Votes icon={fixed ? "check" : undefined} others={d.can} mine={mine} say={["can", "can"]} label={`I can: ${d.text}`} hint="I can" words={fixed ? undefined : "I can"} onTick={fixed ? undefined : () => ticks.tick(d, !mine)} />
            {!fixed && <span data-col="menu"><IconButton icon="more" label={`More for ${d.text}`} haspopup="menu" onClick={(e) => setMenu({ ...under(e, MENU), at: d })} /></span>}
          </span>} />
        </li>; })}
      </ul>
      <p class={best ? "tr-tip tr-best" : undefined}><span aria-live="polite">{best && `${best.text} suits ${everyone ? "everyone who is going" : who}.`}</span>{best && !fixed && <Button size="sm" onClick={() => void use(best)}>Use these dates</Button>}</p>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${menu.at.text}`} onClose={() => setMenu(null)}>
        <MenuItem icon="cal" onClick={pick(() => void use(menu.at))}>Use these dates</MenuItem>
        <MenuSep />
        <MenuItem icon="trash" danger onClick={pick(() => void remove(menu.at))}>Delete</MenuItem>
      </Popover>}
    </section>}
    {form}
  </>;
}

/** `days`: how many days the suggestion before it has. The next one is likely as long. */
export function SuggestDates({ days = 1, onSave, onClose }: { days?: number; onSave: (from: string, to: string) => Promise<void>; onClose: () => void }) {
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), { busy, error, save } = useSaving(() => onSave(from, to));
  return (
    <Dialog title="Suggest dates" sub="Everyone on the trip can say if they suit." width={400} typed={[from, to]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Suggesting…" onClick={save}>Suggest</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <div class="tr-row">
          <DateField label="First day" value={from} onInput={(v) => { setFrom(v); if (!to || to < v) setTo(isDay(v) ? addDays(v, days - 1) : v); }} />
          <DateField label="Last day" value={to} min={from || undefined} onInput={setTo} />
        </div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
