// Planning: a dish and for how many, or a line of the person's own. Opened from a day (the day is known) or from a dish (the dish
// is). In a team a dish can go on either week, and before it goes to the team it is said who sees what.
import { BusyButton, Button, Chip, Dialog, ErrorNote, LinkButton, ListRow, NumberField, Segmented, Select, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { aboutRow } from "./answers";
import { type Desk, type WeekPlan, words } from "./api";
import { dayAndMonth, dayInWords, daysFrom, weekday } from "./days";
import { type DishRow, findDishes, flat, LIMITS } from "./dish";
import { useSettled } from "./motion";
import { Dots, focusSoon, Words } from "./parts";
import type { NotFor } from "./notEaten";
import { firstFree } from "./lately";
import { capital } from "./shopping";
import { MEAL_NAME_MAX } from "./plan";
import type { TeamRow } from "./teamDishes";

const OWN_LINES = ["Leftovers", "Eating out"];
/** Dishes drawn in the list; typing finds the others. */
const SHOWN = 60;
/** Days to choose from when the dish is known. */
const DAYS = 14;

export type Side = "yours" | "shared";
/** The weeks something can go on. `place`: whose the shared one is. */
export type Weeks = Partial<Record<Side, { plan: WeekPlan["plan"]; place?: string; /** What a dish has that is not eaten there. */ notFor?: NotFor; /** What is planned already, by day. */ on?: ReadonlyMap<string, readonly string[]> }>>;
interface Picked { id: string; name: string; serves: number }

export function PlanDialog({ day: first, next, dish, weeks, side, dishes, desk, onClose }: { day?: string; /** The next day after this one that has nothing yet, to go on with. */ next?: (day: string) => string | undefined; dish?: Picked; weeks: Weeks; side: Side; dishes: readonly (DishRow | TeamRow)[]; desk: Desk; onClose: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(dish ?? null), [day, setDay] = useState(first), [chosen, setDate] = useState<string | null>(null), [going, setGoing] = useState(false);
  const [text, setText] = useState(""), [servings, setServings] = useState<number | null>(dish?.serves ?? null);
  const [active, setActive] = useState(0), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [on, setOn] = useState<Side>(weeks[side] ? side : "yours"), place = on === "shared" ? weeks.shared?.place : undefined, taken = weeks[on]?.on;
  // Until the person picks a day: the first that has nothing yet.
  const date = day ?? chosen ?? ((taken && firstFree(taken, desk.today, DAYS)) || desk.today), then = day ? next?.(day) : undefined;
  const input = useRef<HTMLInputElement>(null), people = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), list = useRef<HTMLDivElement>(null);
  const id = useFieldId("plan");
  useSettled(form, !picked);
  const typed = text.trim(), team = dishes.some((d) => d.id === picked?.id && "wishText" in d);
  const found = useMemo(() => (typed ? findDishes(dishes, text) : dishes).slice(0, SHOWN), [dishes, text]);
  const clash = (d: { name: string; items?: readonly string[] } | undefined): string => (d && weeks[on]?.notFor?.({ name: d.name, items: d.items ?? [] })) || "", pickedClash = clash(picked ? (dishes.find((d) => d.id === picked.id) ?? picked) : undefined);
  // The last row writes the words down as they are, unless they are a dish's whole name.
  const own = typed && !found.some((d) => flat(d.name) === flat(typed)) ? typed : "";
  const rows = found.length + (own ? 1 : 0), at = Math.min(active, rows - 1);

  useEffect(() => { focusSoon(() => (picked ? people.current?.querySelector("input") : input.current)); }, [picked]);
  useEffect(() => { list.current?.querySelector(`[id="${id}-${at}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [at]);

  /** `goOn`: the window stays, for the next day that has nothing yet. */
  async function plan(what: { dish: string; servings?: number } | { text: string }, goOn = going): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const week = weeks[on];
      if (!week) throw new Error("This week cannot be changed just now.");
      const r = await week.plan(date, what);
      if (!goOn || !then) onClose();
      await desk.refresh();
      desk.tell(r.message, r.undo);
      if (goOn && then) { setGoing(true); setDay(then); setPicked(null); setText(""); setActive(0); setBusy(false); focusSoon(() => input.current); }
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  const pick = (d: DishRow): void => { setPicked(d); setServings(d.serves); setError(""); };
  const choose = (n: number): void => { const d = found[n]; if (d) pick(d); else if (own) void plan({ text: own }); };
  function submit(goOn = going): void {
    if (!picked) { if (rows && typed) choose(at); else setError("Choose a dish, or type a few words of your own."); return; }
    if (servings === null || !Number.isInteger(servings) || servings < 1 || servings > LIMITS.serves) { setError(`Choose for how many: a whole number from 1 to ${LIMITS.serves}.`); return; }
    void plan({ dish: picked.id, servings }, goOn);
  }
  const dayTitle = (d: string): string => { const near = dayInWords(d, desk.today); return near === "today" || near === "tomorrow" ? `${capital(near)}, ${dayAndMonth(d, desk.today)}` : `${weekday(d)} ${dayAndMonth(d, desk.today)}`; };
  const dayLabel = (d: string): string => { const has = taken?.get(d) ?? []; return has.length ? `${dayTitle(d)}: ${has[0]}${has.length > 1 ? ` and ${has.length - 1} more` : ""}` : dayTitle(d); };

  return (
    <Dialog title={day && place ? `Plan ${dayInWords(day, desk.today)} together` : day ? `Plan ${dayInWords(day, desk.today)}` : `Plan ${dish?.name ?? "a dish"}`} width={440} typed={[text.trim(), picked && [picked.id, servings], chosen, on]} onClose={onClose} footer={
      <><Button onClick={onClose}>{going ? "Done" : "Cancel"}</Button>{picked && then && <Button disabled={busy} onClick={() => submit(true)}>{`Add and plan ${dayInWords(then, desk.today)}`}</Button>}<BusyButton kind="primary" busy={busy} onClick={() => submit(!!picked && going ? false : going)}>{picked ? "Add to plan" : "Choose"}</BusyButton></>
    }>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {picked ? (
          <>
            {!dish && <p class="picked"><Words>{picked.name}</Words> <LinkButton onClick={() => { setPicked(null); setError(""); }}>Choose another</LinkButton></p>}
            {weeks.yours && weeks.shared && <Segmented label="Which week" kind="choice" value={on} onChange={setOn} items={[{ value: "yours", label: "Your week" }, { value: "shared", label: "Shared week" }]} />}
            {!day && <Select label="Day" value={date} options={daysFrom(desk.today, DAYS).map((d) => ({ value: d, label: dayLabel(d) }))} onChange={setDate} />}
            <div ref={people}><NumberField label="For how many" value={servings} min={1} max={LIMITS.serves} steppers invalid={!!error} describedBy={`${id}-error`} onInput={(n) => { setServings(n); setError(""); }} /></div>
            {pickedClash && <p role="status">{`${pickedClash}.`}</p>}
            {place && !team && <p class="muted" data-tells>{`Everyone in ${place} sees this dish as it is now, with its ingredients and steps. Your notes stay with you.`}</p>}
          </>
        ) : (
          <>
            <div>
              <label class="lbl" for={id}>A dish, or a few words of your own</label>
              <input ref={input} id={id} class="inp" type="text" autocomplete="off" maxLength={MEAL_NAME_MAX} value={text} role="combobox" aria-expanded={rows > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} aria-activedescendant={rows > 0 ? `${id}-${at}` : undefined}
                placeholder={dishes.length ? (place ? "Search dishes" : "Search your dishes") : "Pasta at home"} onInput={(e) => { setText(e.currentTarget.value); setActive(0); setError(""); }}
                onKeyDown={(e) => {
                  if (e.isComposing) return;
                  const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                  if (by && rows) { e.preventDefault(); setActive((at + by + rows) % rows); }
                  if (e.key === "Enter") { e.preventDefault(); if (rows) choose(at); else submit(); }
                }} />
            </div>
            {!typed && <div class="chips">{OWN_LINES.map((t) => <Chip key={t} onClick={() => void plan({ text: t })}>{t}</Chip>)}</div>}
            {rows > 0 && (
              <div ref={list} id={`${id}-list`} class="options" role="listbox" aria-label="Dishes">
                {found.map((d, n) => <ListRow key={d.id} id={`${id}-${n}`} role="option" active={n === at} selected={n === at} title={<Words>{d.name}</Words>} tip={d.name} sub={<Dots text={[clash(d), "wishText" in d ? d.wishText || d.lately : "", aboutRow(d)].filter(Boolean).join(" · ")} />} onClick={() => pick(d)} />)}
                {own && <ListRow id={`${id}-${found.length}`} role="option" icon="note" active={at === found.length} selected={at === found.length} title={`Write down “${own}”`} sub={clash({ name: own }) || undefined} onClick={() => void plan({ text: own })} />}
              </div>
            )}
          </>
        )}
        <ErrorNote id={`${id}-error`} error={error} />
        <button type="submit" hidden>Add</button>
      </form>
    </Dialog>
  );
}
