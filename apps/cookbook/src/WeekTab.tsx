// The This week tab. In a team workspace there are two weeks: the person's own, and one that everyone there plans and cooks from.
// One's own plan stays on this device until it is moved.
import { mini } from "@mini/sdk";
import { AskForAccess, askTheAgent, BusyButton, Button, Dialog, EmptyPanel, ErrorNote, Skeleton, Waiting } from "@mini/kit";
import { useState } from "preact/hooks";
import { AgainDialog } from "./AgainDialog";
import { call, type Desk, type ToastExtra, type WeekPlan, words } from "./api";
import { between, WEEK } from "./days";
import type { Planned } from "./dinners";
import type { DishRow } from "./dish";
import { FillDialog } from "./FillDialog";
import { LeaveOutDialog } from "./LeaveOutDialog";
import { canFill, emptyDays } from "./fill";
import type { Side } from "./PlanDialog";
import { namedText } from "./notEaten";
import { counted } from "./sentences";
import { SideSwitch } from "./SideSwitch";
import { RemindDialog, type useReminder } from "./RemindDialog";
import { clock } from "./remind";
import type { TeamRow } from "./teamDishes";
import { useOnShow } from "./told";
import type { SharedDinners } from "./useDinners";
import { NotEatenDialog } from "./NotEatenDialog";
import type { NotEaten } from "./useNotEaten";
import { WeekPage } from "./WeekPage";
import type { WeekOut } from "./worker";

/** The person's own week, kept by the worker. */
export const ownWeek = (week: WeekOut, desk: Desk): WeekPlan => ({
  week, mayWrite: true,
  plan: (date, what) => call("cookbook.week.plan.v1", { date, ...what }),
  change: (m, { date, servings }) => call("cookbook.week.change.v1", { meal: m.id, date: m.date, ...(date ? { to: date } : {}), ...(servings ? { servings } : {}) }),
  remove: (m) => call("cookbook.week.remove.v1", { meal: m.id, date: m.date }),
  open: (m) => { if (m.dish) desk.openDish(m.dish, m.servings ?? undefined); },
  cook: (m) => { if (m.dish) desk.cook(m.dish, m.servings ?? undefined); },
  needs: () => call("cookbook.week.needs.v1", { from: week.from }),
  shop: (meals) => call("cookbook.shopping.add.v1", { from: week.from, meals, again: true }),
});

const notice = (s: SharedDinners): string => (s.offline ? "You are offline. What you change is sent when you are back." : s.plan && !s.plan.mayWrite ? "You can look at this week but not change it." : "");

export function WeekTab({ week, onPick, shared, side, onSide, dishes, rows, away, onWeek, desk, showList, onDinner, eaters, reminding: [reminder, setReminder] }: {
  week: WeekOut; /** While there is no dish at all: to the ones to pick from. */ onPick?: () => void; shared?: SharedDinners; side: Side; onSide: (s: Side) => void; dishes: DishRow[]; /** The dishes the team shares. */ rows: readonly TeamRow[]; away: number; onWeek: (away: number) => void; desk: Desk; showList: (side: Side) => ToastExtra;
  /** Opens the dish of a shared dinner. */
  onDinner: (m: Planned, cook: boolean) => void; /** What people here do not eat. */ eaters?: NotEaten; reminding: ReturnType<typeof useReminder>;
}) {
  const [moving, setMoving] = useState(false), [asking, setAsking] = useState(false), [eating, setEating] = useState(false), [filling, setFilling] = useState(false), [leaving, setLeaving] = useState(false), [repeating, setRepeating] = useState(false);
  const onShared = !!shared && side === "shared", ready = onShared && !!shared.plan;
  const movable = shared?.plan?.mayWrite ? week.days.filter((d) => d.date >= desk.today).flatMap((d) => d.meals) : [];
  // Mini draws who else has it open around the shared week. Nothing of one's own plan has a name for anyone else.
  useOnShow("dinners", ready ? "Dinners" : null);

  /** On the shared week first, then off this one: nothing is lost between the two. */
  async function move(): Promise<void> {
    if (!shared) return;
    const back = await shared.take(movable), undos: NonNullable<Awaited<ReturnType<WeekPlan["remove"]>>["undo"]>[] = [];
    const undo = async (): Promise<void> => { for (const u of undos.reverse()) if (typeof u !== "function") await mini.call(u.action, u.input); await back(); };
    try { for (const m of movable) { const r = await call("cookbook.week.remove.v1", { meal: m.id, date: m.date }); if (r.undo) undos.push(r.undo); } } catch (e) { await undo().catch(() => { /* what a teammate changed since stays there */ }); throw e; }
    setMoving(false);
    onSide("shared");
    await desk.refresh();
    desk.tell(`Moved ${counted(movable.length, "dinner")} to the shared week.`, undo);
  }

  const looks = onShared && !shared.offline && !!shared.plan && !shared.plan.mayWrite;
  const note = onShared ? notice(shared) : "", empty = ready && !shared.plan?.week.days.some((d) => d.meals.length);
  const start = movable.length > 0 ? [{ label: "Move to the shared week", icon: "users" as const, onSelect: () => setMoving(true) }] : [];
  const remind = { label: "Remind me in the morning", icon: "bell" as const, check: reminder.on, onSelect: () => setAsking(true) };
  const people = eaters?.people ? [{ label: "What people do not eat", icon: "users" as const, onSelect: () => setEating(true) }] : [];
  const free = ready && shared.plan?.mayWrite ? emptyDays(shared.plan.week, desk.today) : [], fillable = free.length > 0 && canFill(rows, shared?.all ?? [], desk.today);
  const fill = fillable ? [{ label: "Fill the empty days", icon: "cal" as const, onSelect: () => setFilling(true) }] : [];
  /** One's own empty days are filled at once, with a way back: nobody else is asked. */
  async function fillOwn(): Promise<void> {
    try { const r = await call("cookbook.week.fill.v1", { from: week.from }); await desk.refresh(); desk.tell(!r.planned.length ? r.message : `Planned ${counted(r.planned.length, "dinner")}.${r.empty.length ? ` There was no other dish for ${counted(r.empty.length, "day")}.` : ""}`, r.undo); } catch (e) { desk.fail(e); }
  }
  const ask = { label: "Ask the Agent to plan dinners", icon: "agent" as const, onSelect: () => void askTheAgent((q) => mini.intents.send(q), "plan-dinners", (m) => desk.tell(m)) };
  const own = [
    ...(dishes.length && emptyDays(week, desk.today).length ? [{ label: "Fill the empty days", icon: "cal" as const, onSelect: () => void fillOwn() }, ask] : []),
    { label: "Foods to leave out", icon: "minus" as const, onSelect: () => setLeaving(true) },
  ];
  const again = ready && shared.plan?.mayWrite && !empty ? [{ label: "Plan these again", icon: "refresh" as const, onSelect: () => setRepeating(true) }] : [];
  return (
    <>
      {shared && <SideSwitch label="Whose week" place={shared.place} side={side} onSide={onSide} />}
      {!onShared ? <WeekPage key="yours" plan={ownWeek(week, desk)} more={[...start, ...own, remind]} notFor={namedText(week.avoid ?? [])} dishes={dishes} away={away} onWeek={onWeek} desk={desk} showList={showList("yours")}
          hint={onPick && !week.days.some((d) => d.meals.length) ? <div class="hint"><p class="muted">Pick a few plain dishes, and the week and its shopping list are made for you.</p><Button size="sm" onClick={onPick}>Pick dishes</Button></div> : undefined} />
        : !shared.plan ? (shared.unreachable
          ? <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The shared week shows here once it can. Your own is under Yours." />
          : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></Waiting>)
        : <>
          {note && <p class="muted" role="status">{note}{looks && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>}
          <WeekPage key="shared" plan={{ ...shared.plan, open: (m) => onDinner(m, false), cook: (m) => onDinner(m, true) }} place={shared.place} more={[...fill, ...again, ...people, remind]} notFor={eaters?.notFor} dishes={dishes} away={away} onWeek={onWeek} desk={desk} showList={showList("shared")}
            hint={empty && shared.plan.mayWrite ? <div class="hint"><p class="muted">{`Everyone in ${shared.place} can plan a dinner here and say when they cook.`}</p>{fillable && <Button size="sm" onClick={() => setFilling(true)}>Fill the empty days</Button>}{movable.length > 0 && <Button size="sm" onClick={() => setMoving(true)}>{`Move ${counted(movable.length, "dinner")} from your week`}</Button>}</div> : undefined} />
        </>}
      {filling && shared && <FillDialog days={free} rows={rows} people={eaters?.people ?? []} shared={shared} desk={desk} onClose={() => setFilling(false)} />}
      {leaving && <LeaveOutDialog was={week.avoid ?? []} desk={desk} onClose={() => setLeaving(false)} />}
      {repeating && shared?.plan && <AgainDialog week={shared.plan.week} shared={shared} desk={desk} onClose={() => setRepeating(false)} onPlanned={(from) => onWeek(between(desk.today, from) / WEEK)} />}
      {eating && eaters && <NotEatenDialog eaters={eaters} desk={desk} onClose={() => setEating(false)} />}
      {asking && <RemindDialog was={reminder} team={!!shared && shared.plan?.mayWrite !== false} onClose={() => setAsking(false)} onSave={async (next) => { await setReminder(next); setAsking(false); desk.tell(next.on ? `Reminder on, at ${clock(next.at)}.` : "Reminder off."); }} />}
      {moving && shared && <MoveDialog meals={movable} shared={shared} onMove={move} onClose={() => setMoving(false)} />}
    </>
  );
}

/** Before one's own dinners go to the team: who will see them, and what of them. */
function MoveDialog({ meals, shared, onMove, onClose }: { meals: Planned[]; shared: SharedDinners; onMove: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function go(): Promise<void> {
    if (busy) return;
    setBusy(true); setError("");
    try { await onMove(); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Move to the shared week" width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Moving…" disabled={!shared.live} onClick={() => void go()}>{`Move ${counted(meals.length, "dinner")}`}</BusyButton></>}>
      <div class="fields">
        <p data-tells>{`What you planned for these days moves from your week. Everyone in ${shared.place} sees it, and each dish with its ingredients and steps.`}</p>
        <p class="muted">Your dishes stay in your cookbook, and your notes on them stay with you.</p>
        {!shared.live && <p role="status">{shared.offline ? "You are offline. Move it when you are back online." : "The shared week is still opening."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
