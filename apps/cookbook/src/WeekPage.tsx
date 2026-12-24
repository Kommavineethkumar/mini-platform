// Seven days, each with what is planned. Things move by their menu, or by the keyboard: Alt with the up and down arrows takes
// one to the day before or after, Delete takes it off, and the plain arrows go from row to row.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Icon, IconButton, NumberField, Skeleton, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, type Desk, type ToastExtra, words } from "./api";
import { addDays, dayAndMonth, rangeWords, weekName } from "./days";
import { type DishRow, LIMITS } from "./dish";
import { More, type MoreItem, Words } from "./parts";
import { weekNote } from "./note";
import type { MealOut } from "./plan";
import { PlanDialog } from "./PlanDialog";
import { counted, leftOutText } from "./sentences";
import { capital } from "./shopping";
import type { NeededMeal, WeekOut } from "./worker";

export function WeekPage({ week, dishes, away, onWeek, desk, showList }: { week: WeekOut; dishes: DishRow[]; away: number; onWeek: (away: number) => void; desk: Desk; showList: ToastExtra }) {
  const [adding, setAdding] = useState<string | null>(null), [serving, setServing] = useState<MealOut | null>(null), [shopping, setShopping] = useState(false);
  const box = useRef<HTMLDivElement>(null), shown = weekName(week.from, desk.today), planned = week.to >= desk.today && week.days.some((d) => d.meals.some((m) => m.dish));
  // A dish given another day travels there, and the days between make room. Other days are another view.
  useListMotion(box, week.days.flatMap((d) => d.meals.map((m) => m.id)), { view: week.from, layout: week.days.map((d) => d.meals.length).join(" ") });
  /** What was just moved or changed: the focus goes with it once it is drawn in its new place. */
  const [moved, setMoved] = useState<{ id: string } | null>(null);
  useEffect(() => { if (moved) box.current?.querySelector<HTMLElement>(`[data-meal="${CSS.escape(moved.id)}"] .meal-main`)?.focus(); }, [moved]);

  async function run(work: () => Promise<{ message: string; undo?: Parameters<Desk["tell"]>[1] }>, focus?: string): Promise<void> {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo); if (focus) setMoved({ id: focus }); } catch (e) { desk.fail(e); await desk.refresh(); }
  }
  const remove = (m: MealOut): Promise<void> => run(() => call("cookbook.week.remove.v1", { meal: m.id, date: m.date }));
  const move = (m: MealOut, to: string): Promise<void> => run(() => call("cookbook.week.change.v1", { meal: m.id, date: m.date, to }), m.id);

  function onKeyDown(e: KeyboardEvent): void {
    const main = (e.target as HTMLElement).closest<HTMLElement>("[data-stop]");
    if (!main || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const m = week.days.flatMap((d) => d.meals).find((x) => x.id === main.closest<HTMLElement>("[data-meal]")?.dataset.meal);
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (m && by && e.altKey) {
      const to = addDays(m.date, by);
      e.preventDefault();
      if (to >= week.from && to <= week.to) void move(m, to);
    } else if (m && e.key === "Delete") { e.preventDefault(); void remove(m); }
    else if (by && !e.altKey) {
      const stops = [...(box.current?.querySelectorAll<HTMLElement>("[data-stop]") ?? [])], next = stops[stops.indexOf(main) + by];
      if (next) { e.preventDefault(); next.focus(); }
    }
  }
  const menu = (m: MealOut): MoreItem[] => [
    ...(m.dish ? [{ label: "Cook", icon: "play" as const, onSelect: () => desk.cook(m.dish ?? "", m.servings ?? undefined) }, { label: "Change servings", icon: "users" as const, sub: `${m.servings ?? ""}`, onSelect: () => setServing(m) }] : []),
    { label: "Move to…", icon: "move", shortcut: "Alt+Down", onSelect: () => {}, rows: week.days.filter((d) => d.date !== m.date).map((d) => ({ label: d.when === "today" || d.when === "tomorrow" ? capital(d.when) : d.weekday, sub: dayAndMonth(d.date, desk.today), onSelect: () => void move(m, d.date) })) },
    { label: "Take off the plan", icon: "x", shortcut: "Delete", onSelect: () => void remove(m) },
  ];

  return (
    <>
      <header class="head">
        <div class="week-nav">
          <IconButton icon="left" label="Seven days earlier" onClick={() => onWeek(away - 1)} />
          <div class="head-text" aria-live="polite"><h1>{shown || rangeWords(week.from, week.to, desk.today)}</h1>{shown && <p class="muted">{rangeWords(week.from, week.to, desk.today)}</p>}</div>
          <IconButton icon="right" label="Seven days later" onClick={() => onWeek(away + 1)} />
          {away !== 0 && <Button size="sm" kind="ghost" onClick={() => onWeek(0)}>Today</Button>}
        </div>
        {planned && <Button kind="primary" label="Add this week to shopping" onClick={() => setShopping(true)}><span>Add <span class="wide">this week </span>to shopping</span></Button>}
        {desk.toNote && week.days.some((d) => d.meals.length) && <More label="More" items={[{ label: "Put this week in a note", icon: "note", onSelect: () => desk.toNote?.(weekNote(week), "These days are in a note now.") }]} />}
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside; nothing here is pressed */}
      <div class="week" ref={box} onKeyDown={onKeyDown}>
        {week.days.map((d) => (
          <section key={d.date} class="day" data-today={d.date === desk.today || undefined} data-past={d.date < desk.today || undefined} aria-label={`${d.weekday} ${dayAndMonth(d.date, desk.today)}`}>
            <h2><span>{d.date === desk.today ? "Today" : d.weekday}</span> <span class="muted">{d.date === desk.today ? `${d.weekday} ${dayAndMonth(d.date, desk.today)}` : dayAndMonth(d.date, desk.today)}</span></h2>
            <div class="day-meals">
              {d.meals.length > 0 && (
                // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
                <ul class="meals" role="list">
                  {d.meals.map((m) => (
                    <li key={m.id} class="meal" data-meal={m.id} data-flip-key={m.id}>
                      <button type="button" class="meal-main" data-stop data-dish={m.dish ?? undefined} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete" title={m.dish ? `Open ${m.name}` : m.name} onClick={() => (m.dish ? desk.openDish(m.dish, m.servings ?? undefined) : undefined)}>
                        <Words class="meal-name">{m.name}</Words>
                        {m.servings !== null && <span class="muted num">{`for ${m.servings}`}</span>}
                        {m.shoppedFor !== null && <span class="meal-shopped muted" title="Its ingredients were put on the shopping list"><Icon name="check" size={13} />Added to shopping</span>}
                      </button>
                      <More label={`More for ${m.name}`} items={menu(m)} />
                    </li>
                  ))}
                </ul>
              )}
              <Button kind="ghost" size="sm" icon="plus" class="day-add" label={`Plan something for ${d.when}`} onClick={() => setAdding(d.date)}>{d.meals.length || d.date < desk.today ? "Add" : "Plan something"}</Button>
            </div>
          </section>
        ))}
      </div>
      {adding && <PlanDialog day={adding} dishes={dishes} desk={desk} onClose={() => setAdding(null)} />}
      {serving && <ServingsDialog meal={serving} onClose={() => setServing(null)} onSave={(n) => { const m = serving; setServing(null); void run(() => call("cookbook.week.change.v1", { meal: m.id, date: m.date, servings: n }), m.id); }} />}
      {shopping && <ShopDialog from={week.from} title={shown === "This week" ? "Add this week to shopping" : `Add ${rangeWords(week.from, week.to, desk.today)} to shopping`} desk={desk} showList={showList} onClose={() => setShopping(false)} />}
    </>
  );
}

function ServingsDialog({ meal, onSave, onClose }: { meal: MealOut; onSave: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState<number | null>(meal.servings), [error, setError] = useState("");
  const save = (): void => { if (n !== null && Number.isInteger(n) && n >= 1 && n <= LIMITS.serves) onSave(n); else setError(`Choose a whole number from 1 to ${LIMITS.serves}.`); };
  return (
    <Dialog title={meal.name} width={340} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <NumberField label="For how many" value={n} min={1} max={LIMITS.serves} steppers error={error} onInput={(v) => { setN(v); setError(""); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

const about = (m: NeededMeal): string => {
  const people = `${capital(m.when)}, for ${m.servings ?? ""}`;
  return m.state === "there" ? `${people}. Added already` : m.state === "changed" ? `${people}. Added already, for ${m.shoppedFor}` : m.state === "nothing" ? `${people}. No ingredients written down` : people;
};

/** What goes on the list: what is new is ticked, what is there already says so and stays off unless the person wants it. */
function ShopDialog({ from, title, desk, showList, onClose }: { from: string; title: string; desk: Desk; showList: ToastExtra; onClose: () => void }) {
  const [needs, setNeeds] = useState<{ meals: NeededMeal[]; leftOut: string[] } | null>(null), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    call("cookbook.week.needs.v1", { from }).then((r) => { setNeeds(r); setChosen(new Set(r.meals.filter((m) => m.state === "new").map((m) => m.id))); }, (e: unknown) => setError(words(e)));
  }, [from]);
  const there = needs?.meals.filter((m) => m.state === "there" || m.state === "changed") ?? [], can = needs?.meals.filter((m) => m.state !== "nothing") ?? [];
  const toggle = (id: string, on: boolean): void => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next); };
  async function add(): Promise<void> {
    setBusy(true);
    try {
      const r = await call("cookbook.shopping.add.v1", { from, meals: [...chosen], again: true });
      onClose();
      await desk.refresh();
      desk.tell(r.message, r.undo, showList);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  const all = can.length > 0 && there.length === can.length;
  return (
    <Dialog title={title} width={440} onClose={onClose} footer={
      <><Button onClick={onClose}>{chosen.size ? "Cancel" : "Close"}</Button>{can.length > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!chosen.size} onClick={() => void add()}>{chosen.size && !all ? `Add ${there.length ? "the rest: " : ""}${counted(chosen.size, "dish", "dishes")}` : chosen.size ? `Add ${counted(chosen.size, "dish", "dishes")} again` : "Add"}</BusyButton>}</>
    }>
      <div class="fields">
        {!needs && !error && <Skeleton height={60} radius={8} />}
        {all && <p>Everything planned here was added already.</p>}
        {needs && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="ticks" role="list">
            {needs.meals.map((m) => <li key={m.id}><Checkbox checked={chosen.has(m.id)} disabled={m.state === "nothing"} onChange={(on) => toggle(m.id, on)} label={<Words>{m.name}</Words>} sub={about(m)} /></li>)}
          </ul>
        )}
        {there.some((m) => chosen.has(m.id)) && <p class="muted">What was on the list for it is replaced, not doubled.</p>}
        {needs && needs.leftOut.length > 0 && chosen.size > 0 && <p class="muted">{leftOutText(needs.leftOut)}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
