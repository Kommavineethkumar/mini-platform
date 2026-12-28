// "What do you want to do?": the first card on a new Dashboard. Four things to get done, each one press that opens the
// right apps ready to work; the rest behind More; and under them one quiet line with the setup steps. After the first it offers the
// one thing that goes well with it. After two of them it steps back to one line, once setup is done too it is gone, and dismissing it hides it for good in this workspace.
import { Button, Disclosure, Icon, IconButton, useExit, useMakesRoom, useUnfold } from "@mini/kit";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { goalsFor } from "@mini/types";
import { FIRST_GOALS, cardGoals, cardGroups, goalAppName, goalOpens, nextGoal, underWay, type CardGoal } from "../core/firstCard";
import { agentTried, setupSteps, type SetupFlags, type SetupStep } from "../core/setup";
import type { Store } from "../store";
import { toBar } from "./ctx";

/** The Ask box on the Greeting tile, when the layout has one. */
const askBox = () => document.querySelector<HTMLTextAreaElement>(".greet .cap-in");

/** Ask the agent: the Greeting's Ask box, or the Agent's panel when the layout has none (going there to ask counts). */
function tryAgent(store: Store): void {
  const box = askBox();
  if (box) { box.scrollIntoView?.({ block: "center" }); box.focus(); return; }
  try { store.host.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { source: "dashboard" } }); store.noteSetup("asked"); }
  catch { store.say("Couldn't open the Agent."); }
}

function start(store: Store, g: CardGoal): void {
  try { store.host.openView(goalOpens(g)); }
  catch { store.say(`Couldn't open ${goalAppName(g.gets ?? g.goal.open[0].app)}.`); return; }
  // One that needs an app counts once the app is here (below).
  if (!g.gets) store.noteGoal(g.goal.id);
}

function Step({ store, s }: { store: Store; s: SetupStep }) {
  return (
    <li class="fc-step" data-id={s.id} data-done={s.done ? "" : undefined}>
      {s.known && <span class="fc-mark" aria-hidden="true">{s.done && <Icon name="check" size={11} stroke={1.8} />}</span>}
      <span class="fc-step-text">
        <span>{s.title}{s.known && <span class="mk-sr">{s.done ? " (done)" : " (to do)"}</span>}</span>
        <span class="muted">{s.detail}</span>
      </span>
      {!s.done && <Button size="sm" label={`${s.actionLabel}: ${s.title}`} onClick={() => { if (s.open) store.open(s.open); else tryAgent(store); }}>{s.actionLabel}</Button>}
    </li>
  );
}

/** The card's place at the top. It stays while the card is hidden and brought back, so what stands under it slides instead of jumping. */
export function FirstCard({ store }: { store: Store }) {
  const flags = store.setup.value;
  const box = useRef<HTMLDivElement>(null);
  const on = !!flags && !flags.dismissed;
  /** The goal whose app the shell is adding: it is under way once that app is here. */
  const waits = useRef<string | null>(null);
  const have = store.installed.value;
  useEffect(() => {
    if (!waits.current || !have || !cardGoals(have).some((g) => g.goal.id === waits.current && !g.gets)) return;
    store.noteGoal(waits.current);
    waits.current = null;
  }, [have]);
  // What it can open, and whether there is a model; read again when an app came or went. A hidden card reads nothing.
  const decls = store.decls.value;
  useEffect(() => { if (on) void store.loadFirst(); }, [store, on, decls]);
  // While the widgets are being arranged it steps aside, as the other cards above them do.
  const ready = on && !store.editing.value && !!store.doc.value && store.firstRead.value;
  const pulse = store.pulse.value;
  const seen = { flags: flags ?? { asked: false, explored: false, dismissed: false, goals: [] }, runs: pulse?.runs ?? null, activity: pulse?.activity ?? null };
  const steps = setupSteps({ ...seen, inOrg: store.orgWorkspace(), model: store.agentModel.value });
  const quiet = underWay(seen.flags, agentTried(seen));
  const shows = ready && !(quiet && steps.every((s) => !s.known || s.done));
  useMakesRoom(box, shows ? "card" : "");
  return (
    <div class="setup-wrap" ref={box} {...(shows ? { "data-mini-region": "setup", "data-mini-region-label": "First steps" } : {})}>
      {shows && <Card store={store} flags={seen.flags} have={have} steps={steps} quiet={quiet} waitFor={(goal) => { waits.current = goal; }} />}
    </div>
  );
}

function Card({ store, flags, have, steps, quiet, waitFor }: { store: Store; flags: SetupFlags; have: string[] | null; steps: SetupStep[]; quiet: boolean; waitFor(goal: string | null): void }) {
  const [more, setMore] = useState(false);
  const [again, setAgain] = useState(false);
  const root = useRef<HTMLElement>(null);
  const id = useId();
  const moreUnfold = useUnfold(root, more);
  const againUnfold = useUnfold(root, again);
  useExit(root);
  // The list was opened to choose from: with one chosen it folds, so the way back finds the next step and not all of them again.
  const press = (g: CardGoal) => { waitFor(g.gets ? g.goal.id : null); start(store, g); if (more) { moreUnfold(); setMore(false); } };
  const known = steps.filter((s) => s.known), links = steps.filter((s) => !s.known);
  const done = known.filter((s) => s.done).length;
  const { next, rest: goals } = nextGoal(cardGoals(have, goalsFor(store.mayWrite.value)), flags.goals);
  // One fitting thing after the first; the list comes when it is asked for.
  const one = !quiet && !more ? next : undefined, listed = next && !one ? [next, ...goals] : goals;
  const tile = (g: CardGoal) => (
    <li key={g.goal.id}>
      <button type="button" class="fc-goal" data-goal={g.goal.id} title={g.gets ? `Adds ${goalAppName(g.gets)} first` : undefined} onClick={() => press(g)}>
        <span class="fc-icon" aria-hidden="true"><Icon name={g.goal.icon} size={16} /></span>
        <span class="fc-goal-text"><b>{g.goal.title}</b><span class="muted">{g.goal.sub}</span></span>
      </button>
    </li>
  );
  const open = !quiet || again;
  return (
      <section class="fc" ref={root} aria-labelledby={open ? `${id}-h` : undefined} aria-label={open ? undefined : "First steps"} data-quiet={quiet ? "" : undefined}>
        {open && (
          <>
            <h2 class="fc-h" id={`${id}-h`}>{one ? "What you could do next" : flags.goals.length ? "What do you want to do next?" : "What do you want to do?"}</h2>
            <ul class="fc-goals" data-one={one ? "" : undefined}>{one ? tile(one) : listed.slice(0, FIRST_GOALS).map(tile)}</ul>
            {more && cardGroups(listed.slice(FIRST_GOALS)).map((x) => (
              <div class="fc-group" key={x.title ?? "all"}>
                {x.title && <h3 class="fc-cap muted">{x.title}</h3>}
                <ul class="fc-goals" aria-label={x.title ?? "More to do"}>{x.goals.map(tile)}</ul>
              </div>
            ))}
          </>
        )}
        <span class="fc-x"><IconButton icon="x" size={13} label="Hide this card" onClick={() => { store.dismissSetup(); toBar(); }} /></span>
        <div class="fc-foot">
          <Disclosure title="Finish setting up" sub={store.modelRead.value && <span class="num">{`${done} of ${known.length} done`}</span>} class="fc-setup">
            <ul class="fc-steps">{known.map((s) => <Step key={s.id} store={store} s={s} />)}</ul>
            {links.length > 0 && <><p class="fc-cap muted">When you need it</p><ul class="fc-steps">{links.map((s) => <Step key={s.id} store={store} s={s} />)}</ul></>}
          </Disclosure>
          {open && (one ? goals.length > 0 : listed.length > FIRST_GOALS) && <Button size="sm" kind="ghost" class="fc-more" expanded={more} onClick={() => { moreUnfold(); setMore(!more); }}>{more ? "Show less" : "More to do"}</Button>}
          {!open && goals.length > 0 && <Button size="sm" kind="ghost" class="fc-more" expanded={false} onClick={() => { againUnfold(); setAgain(true); }}>Start something else</Button>}
        </div>
      </section>
  );
}
