// When a session's follow-up is, and when what a card says is planned (plans.ts): a quiet chip beside the Board's in the header and
// in the recap's foot, and one under a card's words. Each opens Schedule at the event. Schedule is asked when the session opens and
// each time the person comes back, which is also how one just planned shows up; never on a timer.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { offered, taskPlace } from "./cardTasks";
import type { Item, Person } from "./model";
import { ListChip } from "./OnTasks";
import { askPlans, keptPlans, openPlan, ORIGIN_EVENTS, planTime, plansOf, planWrites, toAsk, type Plan, type PlanAnswer } from "./plans";
import type { Room } from "./rooms";

const PLAN_ICON = "cal";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;

export interface CardPlans { of: ReadonlyMap<string, readonly Plan[]>; open(p: Plan): void }
const Plans = createContext<CardPlans | null>(null);
export const PlansProvider = Plans.Provider;

/** What the event is, for the chip's title: the time is on the chip itself. */
const about = (p: Plan): string => [p.title && `${p.title}.`, p.mine && "Only you can see it.", "Open it in Schedule"].filter(Boolean).join(" ");

/** When a card is planned, beside its task. Nothing on a card that is not. */
export function CardPlanChip({ id }: { id: string }) {
  const b = useContext(Plans), all = b?.of.get(id), p = all?.[0];
  if (!b || !all || !p) return null;
  const when = planTime(p.start), more = all.length > 1 ? ` and ${all.length - 1} more` : "";
  return (
    <button type="button" class="card-task card-plan" title={about(p)} aria-label={`Planned for ${when}${more}. Open it in Schedule`} onClick={() => b.open(p)}>
      <Icon name={PLAN_ICON} size={12} /><span class="ell">{when}{more}</span>
    </button>
  );
}

export const planRows = (plans: readonly Plan[], open: (p: Plan) => void, pick: (run: () => void) => () => void) =>
  plans.map((x) => <MenuItem key={x.event} icon={PLAN_ICON} sub={x.title ?? "Only you can see it"} onClick={pick(() => open(x))}>{planTime(x.start)}</MenuItem>);

/** The session's follow-up; `up`: its list opens above it, for the recap's foot. */
export function FollowUpChip({ plans, open, up = false }: { plans: readonly Plan[]; open: (p: Plan) => void; up?: boolean }) {
  const [p] = plans;
  if (!p) return null;
  const words = `Follow-up ${planTime(p.start)}`;
  if (plans.length === 1) return <Button class="on-tasks follow-up" kind="ghost" size="sm" icon={PLAN_ICON} title={about(p)} label={`${words}. ${about(p)}`} onClick={() => open(p)}><span class="on-tasks-words">{words}</span></Button>;
  return (
    <ListChip class="follow-up" icon={PLAN_ICON} title="Follow-ups on the Schedule" words={`${words} and ${plans.length - 1} more`} up={up}
      rows={(pick) => planRows(plans, open, pick)} />
  );
}

export interface UsePlans {
  room: Room<Item> | null;
  /** Everything the room holds, once `ready`. */
  entries: ReturnType<Room<Item>["entries"]>; ready: boolean;
  session: string; me: Person; readonly: boolean;
  failed(text: string): void;
}

/** The events the open session led to: its own (`followUps`, soonest first) and its cards' (`value`, for `PlansProvider` around the board). */
export function usePlans(o: UsePlans): { followUps: readonly Plan[]; value: CardPlans } {
  const { room, session } = o, scope = room?.scope as CollabScope | undefined;
  const place = useMemo(() => (o.ready ? taskPlace(scope) : undefined), [scope?.key, scope?.account, o.ready]);
  const kept = useMemo(() => (o.ready ? keptPlans(o.entries) : []), [o.entries, o.ready]);
  const at = place ? JSON.stringify([place.key, session]) : "";
  const [said, setSaid] = useState<{ at: string; answer: PlanAnswer | null } | null>(null);
  const now = useRef({ ...o, place, kept });
  now.current = { ...o, place, kept };

  useEffect(() => {
    if (!at) return;
    let turn = 0, last = 0;
    const look = async () => {
      const { place: where, kept: plans, room: r } = now.current;
      if (!where || Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn;
      // An action nobody offers is a failed request in Mini's log, so the list is read first.
      const here = (await offered())?.has(ORIGIN_EVENTS);
      if (mine !== turn) return;
      const answer = here ? await askPlans(where, session, toAsk(plans)).catch(() => undefined) : null;
      // An answer that did not come says nothing: what was read before stays.
      if (mine !== turn || answer === undefined) return;
      setSaid({ at, answer });
      const { room: still, readonly, me } = now.current;
      // Only where others are, and only by someone who can write there now; else the next look does it.
      if (!answer || !r || r !== still || readonly || !where.context || r.status !== "live") return;
      for (const w of planWrites(answer, (id) => r.get(id), me, Date.now())) void r.update(w.id, w.value, { ifSeq: w.ifSeq }).catch(() => { /* someone else did, or the next look will */ });
    };
    let off = () => {};
    const back = () => { void look(); };
    try { off = mini.onActive((active) => { if (active) back(); }); } catch { back(); /* a host that does not say */ }
    window.addEventListener("focus", back);
    return () => { turn++; off(); window.removeEventListener("focus", back); };
  }, [at]);

  // The same list as before while nothing in it changed, so a vote draws no chip again.
  const seen = useRef<{ key: string; plans: readonly Plan[] }>({ key: "[]", plans: [] });
  const list = kept.length || said ? plansOf(kept, said?.at === at ? said.answer : null, (card) => room?.get(card)?.value.t === "card", Date.now()) : [];
  const key = JSON.stringify(list);
  if (key !== seen.current.key) seen.current = { key, plans: list };
  const plans = seen.current.plans;
  return useMemo(() => {
    const of = new Map<string, Plan[]>();
    for (const p of plans) if (p.card) of.set(p.card, [...(of.get(p.card) ?? []), p]);
    const open = (p: Plan) => { const { place: where, failed } = now.current; if (where && !openPlan(where, p)) failed("Schedule could not be opened. Try again."); };
    return { followUps: plans.filter((p) => !p.card), value: { of, open } };
  }, [plans]);
}
