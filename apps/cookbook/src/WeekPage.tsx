// Seven days, each with what is planned. Things move by their menu, or by the keyboard: Alt with the up and down arrows takes
// one to the day before or after, Delete takes it off, and the plain arrows go from row to row. The person's own week and the
// team's are drawn by this same page (WeekTab.tsx): on the team's each dinner also says who cooks and who eats along.
import { Avatar, BusyButton, Button, Checkbox, Dialog, ErrorNote, Icon, IconButton, NumberField, Skeleton, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { BringDialog } from "./BringDialog";
import { type Desk, type Done, type ToastExtra, type WeekPlan, words } from "./api";
import { copying } from "./DishPage";
import { CountDialog } from "./CountDialog";
import { addDays, dayAndMonth, dayInWords, rangeWords, weekName } from "./days";
import { GUESTS_MAX, isEatingOut, LEFT_DAYS, LEFT_MAX, type LeftOver, type Planned } from "./dinners";
import { type DishRow, LIMITS } from "./dish";
import { More, type MoreItem, Words } from "./parts";
import { LeftLine } from "./LeftOver";
import { weekNote, weekText } from "./note";
import type { NotFor } from "./notEaten";
import { PlanDialog } from "./PlanDialog";
import { ReadyDialog } from "./ReadyDialog";
import { ThanksLine } from "./ThanksLine";
import { atHomeText, counted, leftOutText } from "./sentences";
import { capital } from "./shopping";
import type { NeededMeal } from "./worker";

/** Faces beside "Asha and Ben cook"; the words name everyone. */
const FACES = 3;
/** What the team said about a dinner, on one line: who is in, who brings what, and thanks. */
const said = (m: Planned): string => [m.eats?.text, m.brings?.text, m.thanks?.text].filter(Boolean).join(" · ");

export function WeekPage({ plan, place, more, hint, dishes, away, onWeek, desk, showList, notFor }: { plan: WeekPlan; /** Whose week it is, when it is a team's. */ place?: string; more: MoreItem[]; /** Under the heading while nothing is planned. */ hint?: ComponentChildren; dishes: DishRow[]; away: number; onWeek: (away: number) => void; desk: Desk; showList: ToastExtra; notFor?: NotFor }) {
  const { week, mayWrite, takeOn, readyAt, eat, guests, bring, left, thanks } = plan;
  const [adding, setAdding] = useState<string | null>(null), [serving, setServing] = useState<Planned | null>(null), [bringing, setBringing] = useState<Planned | null>(null), [inviting, setInviting] = useState<Planned | null>(null), [timing, setTiming] = useState<Planned | null>(null), [leaving, setLeaving] = useState<Pick<LeftOver, "id" | "name" | "date"> & { portions?: number } | null>(null), [shopping, setShopping] = useState(false);
  const box = useRef<HTMLDivElement>(null), shown = weekName(week.from, desk.today), planned = week.to >= desk.today && week.days.some((d) => d.meals.some((m) => m.dish));
  // Once everything ahead is on the list as it is planned, there is nothing to add: the button goes to the list, and adding again waits in the menu.
  const coming = week.days.flatMap((d) => d.meals.filter((m) => m.dish && m.date >= desk.today)), allOn = coming.length > 0 && coming.every((m) => m.shoppedFor !== null && m.shoppedFor === m.servings);
  // A dish given another day travels there, and the days between make room. Other days are another view.
  useListMotion(box, week.days.flatMap((d) => d.meals.map((m) => m.id)), { view: week.from, layout: week.days.map((d) => d.meals.length).join(" ") });
  /** What was just moved or changed: the focus goes with it once it is drawn in its new place. */
  const [moved, setMoved] = useState<{ id: string } | null>(null);
  useEffect(() => { if (moved) box.current?.querySelector<HTMLElement>(`[data-meal="${CSS.escape(moved.id)}"] .meal-main`)?.focus(); }, [moved]);

  /** The shared week shows a change as soon as it is made; one's own is read again first. */
  async function run(work: () => Promise<Done>, focus?: string): Promise<void> {
    try { const r = await work(); if (place === undefined) await desk.refresh(); desk.tell(r.message, r.undo); if (focus) setMoved({ id: focus }); } catch (e) { desk.fail(e); await desk.refresh(); }
  }
  const remove = (m: Planned): Promise<void> => run(() => plan.remove(m));
  const move = (m: Planned, to: string): Promise<void> => run(() => plan.change(m, { date: to }), m.id);
  const say = (m: Planned, on: boolean): Promise<void> => run(() => takeOn?.(m, on) ?? Promise.reject(new Error("That did not work. Try again.")), m.id);

  // The button stays under the pointer and the focus, so nothing is moved there.
  const eats = (m: Planned, yes: boolean | null): Promise<void> => run(() => eat?.(m, yes) ?? Promise.reject(new Error("That did not work. Try again.")));
  const ahead = (m: Planned): boolean => mayWrite && m.date >= desk.today;
  /** One question to a row: first who cooks, then who eats along. Whoever cooks is in already. */
  const asksCook = (m: Planned): boolean => !!takeOn && ahead(m) && !m.cooks?.people.length && !isEatingOut(m.name);
  const asksEat = (m: Planned): boolean => !!eat && ahead(m) && !asksCook(m) && !m.cooks?.mine;
  /** More are in than it is for: whoever cooks has this in the row, everyone else in the menu. */
  const enough = (m: Planned): number | null => (m.eats?.tooFew && mayWrite ? Math.min(m.eats.count, LIMITS.serves) : null);
  const makeFor = (m: Planned, n: number): Promise<void> => run(() => plan.change(m, { servings: n }), m.id);

  function onKeyDown(e: KeyboardEvent): void {
    const main = (e.target as HTMLElement).closest<HTMLElement>("[data-stop]");
    if (!main || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const m = week.days.flatMap((d) => d.meals).find((x) => x.id === main.closest<HTMLElement>("[data-meal]")?.dataset.meal);
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (m && by && e.altKey && mayWrite) {
      const to = addDays(m.date, by);
      e.preventDefault();
      if (to >= week.from && to <= week.to) void move(m, to);
    } else if (m && e.key === "Delete" && mayWrite) { e.preventDefault(); void remove(m); }
    else if (by && !e.altKey) {
      const stops = [...(box.current?.querySelectorAll<HTMLElement>("[data-stop]") ?? [])], next = stops[stops.indexOf(main) + by];
      if (next) { e.preventDefault(); next.focus(); }
    }
  }
  const menu = (m: Planned, more = m.cooks?.mine ? null : enough(m)): MoreItem[] => [
    ...(m.dish ? [{ label: "Cook", icon: "play" as const, onSelect: () => plan.cook(m) }] : []),
    ...(!mayWrite ? [] : [
      ...(takeOn && m.date >= desk.today && (m.cooks?.mine || m.cooks?.people.length) ? [m.cooks.mine ? { label: "Let someone else cook", icon: "undo" as const, onSelect: () => void say(m, false) } : { label: "Cook together", icon: "users" as const, onSelect: () => void say(m, true) }] : []),
      ...(readyAt && ahead(m) && m.cooks?.mine ? [{ label: m.cooks.ready ? "Change when it is ready" : "Say when it is ready", icon: "clock" as const, onSelect: () => setTiming(m) }] : []),
      ...(eat && ahead(m) && !m.cooks?.mine ? [...(asksCook(m) && !m.eats?.mine ? [{ label: "I’m in", icon: "check" as const, onSelect: () => void eats(m, true) }] : []), ...(m.eats?.mine !== false ? [{ label: "Not this time", icon: "minus" as const, onSelect: () => void eats(m, false) }] : [])] : []),
      ...(guests && ahead(m) ? [{ label: m.eats?.guests ? "Change your guests" : "Bring guests", icon: "usercopy" as const, onSelect: () => setInviting(m) }] : []),
      ...(bring && ahead(m) && !isEatingOut(m.name) ? [{ label: m.brings?.mine ? "Change what you bring" : "Bring something", icon: "bag" as const, onSelect: () => setBringing(m) }] : []),
      // While more has to be cooked it is early for that, and the menu is long enough.
      ...(thanks && (m.thanks?.mine || (m.thanks?.may && !more)) ? [{ label: m.thanks.mine ? "Take back your thanks" : "Say thanks", icon: "check" as const, onSelect: () => void run(() => thanks.say(m, !m.thanks?.mine), m.id) }] : []),
      ...(left && m.date <= desk.today && m.date >= addDays(desk.today, -LEFT_DAYS) && !isEatingOut(m.name) ? [{ label: m.left ? "Change what is left over" : "Say what is left over", icon: "folder" as const, onSelect: () => setLeaving({ id: m.id, name: m.name, date: m.date, portions: m.left }) }] : []),
      ...(more ? [{ label: `Make it for ${more}`, icon: "plus" as const, onSelect: () => void makeFor(m, more) }] : []),
      ...(m.dish ? [{ label: "Change servings", icon: "sliders" as const, sub: `${m.servings ?? ""}`, onSelect: () => setServing(m) }] : []),
      { label: "Move to…", icon: "move" as const, shortcut: "Alt+Down", onSelect: () => {}, rows: week.days.filter((d) => d.date !== m.date).map((d) => ({ label: d.when === "today" || d.when === "tomorrow" ? capital(d.when) : d.weekday, sub: dayAndMonth(d.date, desk.today), onSelect: () => void move(m, d.date) })) },
      { label: "Take off the plan", icon: "trash" as const, shortcut: "Delete", onSelect: () => void remove(m) },
    ]),
  ];
  const extras: MoreItem[] = [...(allOn && mayWrite ? [{ label: "Add to shopping again", icon: "plus" as const, onSelect: () => setShopping(true) }] : []), ...(week.days.some((d) => d.meals.length) ? [{ label: "Copy this week as text", icon: "copy" as const, onSelect: () => void copying(desk)(weekText(week, place), "Copied these days.") }] : []), ...(desk.toNote && week.days.some((d) => d.meals.length) ? [{ label: "Put this week in a note", icon: "note" as const, onSelect: () => desk.toNote?.(weekNote(week), "These days are in a note now.") }] : []), ...more];

  return (
    <>
      <header class="head">
        <div class="week-nav">
          <IconButton icon="left" label="Seven days earlier" onClick={() => onWeek(away - 1)} />
          <div class="head-text" aria-live="polite"><h1 class="mini-home-figure">{shown || rangeWords(week.from, week.to, desk.today)}</h1>{shown && <p class="muted">{rangeWords(week.from, week.to, desk.today)}</p>}</div>
          <IconButton icon="right" label="Seven days later" onClick={() => onWeek(away + 1)} />
          {away !== 0 && <Button size="sm" kind="ghost" onClick={() => onWeek(0)}>Today</Button>}
        </div>
        {/* Together, so a narrow page takes both to the next line. */}
        <div class="top-acts">
          {planned && mayWrite && <Button kind={allOn ? "" : "primary"} label={allOn ? "Show shopping list" : "Add this week to shopping"} onClick={() => (allOn ? showList.run() : setShopping(true))}>{allOn ? <span>Show <span class="wide">shopping </span>list</span> : <span>Add <span class="wide">this week </span>to shopping</span>}</Button>}
          {extras.length > 0 && <More label="More" items={extras} />}
        </div>
      </header>
      {hint}
      {thanks && away === 0 && <ThanksLine thanks={thanks} mayWrite={mayWrite} desk={desk} />}
      {left && away === 0 && <LeftLine left={left} place={place ?? ""} mayWrite={mayWrite} desk={desk} onChange={setLeaving} />}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside; nothing here is pressed */}
      <div class="week mini-home-list" ref={box} onKeyDown={onKeyDown}>
        {week.days.map((d) => (
          <section key={d.date} class="day" data-today={d.date === desk.today || undefined} data-past={d.date < desk.today || undefined} aria-label={`${d.weekday} ${dayAndMonth(d.date, desk.today)}`}>
            <h2><span>{d.date === desk.today ? "Today" : d.weekday}</span> <span class="muted">{d.date === desk.today ? `${d.weekday} ${dayAndMonth(d.date, desk.today)}` : dayAndMonth(d.date, desk.today)}</span></h2>
            <div class="day-meals">
              {d.meals.length > 0 && (
                // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
                <ul class="meals" role="list">
                  {d.meals.map((m) => (
                    <li key={m.id} class="meal" data-meal={m.id} data-flip-key={m.id}>
                      <button type="button" class="meal-main" data-stop data-dish={m.dish ?? undefined} aria-keyshortcuts={mayWrite ? "Alt+ArrowUp Alt+ArrowDown Delete" : undefined} title={m.dish ? `Open ${m.name}` : m.name} onClick={() => (m.dish ? plan.open(m) : undefined)}>
                        <Words class="meal-name">{m.name}</Words>
                        {m.servings !== null && <span class="muted num">{`for ${m.servings}`}</span>}
                        {m.shoppedFor !== null && <span class="meal-shopped muted" title="Its ingredients were put on the shopping list"><Icon name="check" size={13} />{m.shoppedFor === m.servings ? "Added to shopping" : `Added to shopping for ${m.shoppedFor}`}</span>}
                        {m.cooks?.text && <span class="meal-cooks" data-mine={m.cooks.mine || undefined}><span class="faces">{m.cooks.people.slice(0, FACES).map((c) => <Avatar key={c.id} name={c.name} size={18} />)}</span><Words>{m.cooks.text}</Words></span>}
                        {said(m) && <Words class="meal-eats">{said(m)}</Words>}
                        {m.eats?.tooFew && <span class="meal-not"><Icon name="info" size={13} /><Words>{m.eats.tooFew}</Words></span>}
                        {m.notFor && <span class="meal-not"><Icon name="info" size={13} /><Words>{m.notFor}</Words></span>}
                      </button>
                      {asksCook(m) && <Button size="sm" label={`I’ll cook ${m.name}`} onClick={() => void say(m, true)}>I’ll cook</Button>}
                      {asksEat(m) && <Button size="sm" pressed={m.eats?.mine === true} label={`I’m in for ${m.name}`} onClick={() => void eats(m, m.eats?.mine ? null : true)}>I’m in</Button>}
                      {m.cooks?.mine && enough(m) && <Button size="sm" label={`Make ${m.name} for ${enough(m)}`} onClick={() => void makeFor(m, enough(m) as number)}>{`Make it for ${enough(m)}`}</Button>}
                      {(mayWrite || m.dish) && <More label={`More for ${m.name}`} items={menu(m)} />}
                    </li>
                  ))}
                </ul>
              )}
              {mayWrite ? <Button kind="ghost" size="sm" icon="plus" class="day-add" label={`Plan something for ${d.when}`} onClick={() => setAdding(d.date)}>{d.meals.length || d.date < desk.today ? "Add" : "Plan something"}</Button> : !d.meals.length && <p class="day-none muted">Nothing planned</p>}
            </div>
          </section>
        ))}
      </div>
      {adding && <PlanDialog day={adding} next={(day) => week.days.find((d) => d.date > day && !d.meals.length)?.date} weeks={{ [place === undefined ? "yours" : "shared"]: { plan: plan.plan, place, notFor } }} side={place === undefined ? "yours" : "shared"} dishes={dishes} desk={desk} onClose={() => setAdding(null)} />}
      {bringing && bring && <BringDialog meal={bringing} place={place ?? ""} onClose={() => setBringing(null)} onSave={async (what) => { const m = bringing, r = await bring(m, what); setBringing(null); desk.tell(r.message, r.undo); setMoved({ id: m.id }); }} />}
      {inviting && guests && <CountDialog title={`Bring guests to ${inviting.name}`} sub={`People from outside ${place}. Everyone here sees how many come, not who.`} label="Guests" hint={inviting.eats?.mine || inviting.cooks?.mine ? undefined : "You are in too, then."} was={inviting.eats?.guests ?? 0} max={GUESTS_MAX} none="No guests" onClose={() => setInviting(null)} onSave={async (n) => { const m = inviting, r = await guests(m, n); setInviting(null); desk.tell(r.message, r.undo); setMoved({ id: m.id }); }} />}
      {timing && readyAt && <ReadyDialog meal={timing} place={place ?? ""} onClose={() => setTiming(null)} onSave={async (at) => { const m = timing, r = await readyAt(m, at); setTiming(null); desk.tell(r.message, r.undo); setMoved({ id: m.id }); }} />}
      {leaving && left && <CountDialog title={`Left over of ${leaving.name}`} sub={`Everyone in ${place} sees it above the week until ${LEFT_DAYS} days after the dinner, and can say that they have some.`} label="Portions" hint={`Of the dinner ${dayInWords(leaving.date, desk.today)}.`} was={leaving.portions ?? 0} max={LEFT_MAX} none="Nothing left" onClose={() => setLeaving(null)} onSave={async (n) => { const m = leaving, r = await left.say(m, n); setLeaving(null); desk.tell(r.message, r.undo); }} />}
      {serving && <ServingsDialog meal={serving} onClose={() => setServing(null)} onSave={(n) => { const m = serving; setServing(null); void run(() => plan.change(m, { servings: n }), m.id); }} />}
      {shopping && <ShopDialog plan={plan} list={place === undefined ? "your list" : "the shared list"} title={shown === "This week" ? "Add this week to shopping" : `Add ${rangeWords(week.from, week.to, desk.today)} to shopping`} desk={desk} showList={showList} onClose={() => setShopping(false)} />}
    </>
  );
}

function ServingsDialog({ meal, onSave, onClose }: { meal: Planned; onSave: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState<number | null>(meal.servings), [error, setError] = useState("");
  const save = (): void => { if (n !== null && Number.isInteger(n) && n >= 1 && n <= LIMITS.serves) onSave(n); else setError(`Choose a whole number from 1 to ${LIMITS.serves}.`); };
  return (
    <Dialog title={meal.name} width={340} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <form class="fields" noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
        <NumberField label="For how many" value={n} min={1} max={LIMITS.serves} steppers hint={meal.eats?.count ? `${counted(meal.eats.count, "person is", "people are")} in so far.` : undefined} error={error} onInput={(v) => { setN(v); setError(""); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

const about = (m: NeededMeal, list: string): string => {
  const people = `${capital(m.when)}, for ${m.servings ?? ""}`;
  return m.state === "there" ? `${people}. Added to ${list} already` : m.state === "changed" ? `${people}. Added to ${list} already, for ${m.shoppedFor}` : m.state === "nothing" ? `${people}. No ingredients written down` : people;
};

/** What goes on the list: what is new is ticked, what is there already says so and stays off unless the person wants it. */
function ShopDialog({ plan, list, title, desk, showList, onClose }: { plan: WeekPlan; list: string; title: string; desk: Desk; showList: ToastExtra; onClose: () => void }) {
  const [needs, setNeeds] = useState<{ meals: NeededMeal[]; leftOut: string[]; atHome?: string[] } | null>(null), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    plan.needs().then((r) => { setNeeds(r); setChosen(new Set(r.meals.filter((m) => m.state === "new").map((m) => m.id))); }, (e: unknown) => setError(words(e)));
  }, []);
  const there = needs?.meals.filter((m) => m.state === "there" || m.state === "changed") ?? [], can = needs?.meals.filter((m) => m.state !== "nothing") ?? [];
  const toggle = (id: string, on: boolean): void => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next); };
  async function add(): Promise<void> {
    setBusy(true);
    try {
      const r = await plan.shop([...chosen]);
      onClose();
      await desk.refresh();
      desk.tell(r.message, r.undo, showList);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  const all = can.length > 0 && there.length === can.length;
  /** Ticked or unticked by the person: the ticks that come with the list are not theirs. */
  const flipped = can.filter((m) => chosen.has(m.id) !== (m.state === "new")).map((m) => m.id);
  return (
    <Dialog title={title} width={440} typed={flipped} onClose={onClose} footer={
      <><Button onClick={onClose}>{chosen.size ? "Cancel" : "Close"}</Button>{can.length > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!chosen.size} onClick={() => void add()}>{chosen.size && !all ? `Add ${there.length ? "the rest: " : ""}${counted(chosen.size, "dish", "dishes")}` : chosen.size ? `Add ${counted(chosen.size, "dish", "dishes")} again` : "Add"}</BusyButton>}</>
    }>
      <div class="fields">
        {!needs && !error && <Skeleton height={60} radius={8} />}
        {all && <p>{`Everything planned here was added to ${list} already.`}</p>}
        {needs && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="ticks" role="list">
            {needs.meals.map((m) => <li key={m.id}><Checkbox checked={chosen.has(m.id)} disabled={m.state === "nothing"} onChange={(on) => toggle(m.id, on)} label={<Words>{m.name}</Words>} sub={about(m, list)} /></li>)}
          </ul>
        )}
        {there.some((m) => chosen.has(m.id)) && <p class="muted">What was on the list for it is replaced, not doubled.</p>}
        {needs && needs.leftOut.length > 0 && chosen.size > 0 && <p class="muted">{leftOutText(needs.leftOut)}</p>}
        {!!needs?.atHome?.length && chosen.size > 0 && <p class="muted">{atHomeText(needs.atHome)}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
