// Team goals: a card under Team today and Coming up with the few things the team works toward together. One press moves a goal on,
// for everyone at once; its name opens it, with the number to type and its last steps (GoalPanel.tsx). One that counts itself from
// tasks on Board has nothing to press, and its name opens the tasks (GoalTasks.tsx). A goal that is reached
// folds away after its day. Without a goal there is no card at all; the first one is added from Team today's menu (MoreMenu.tsx).
// What counts is in core/goals.ts, the room in goalsState.ts, writing one in GoalDialog.tsx.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, MenuItem, SETTLE_SM, personActed, settle, useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import { ONE_MORE } from "../core/amounts";
import { lookWords } from "../core/goalTasks";
import { foldsAway, movedWords, type Goal } from "../core/goals";
import { teamGoals, type TeamGoals } from "../goalsState";
import type { Store } from "../store";
import { modal, toBar } from "./ctx";
import { useWanted } from "./goto";
import { GoalBar, GoalWords } from "./GoalWay";
import { MoreMenu } from "./MoreMenu";
import { audience, showsAll } from "./Redacted";

export function TeamGoalsCard({ store }: { store: Store }) {
  const team = useMemo(() => teamGoals(store), [store]);
  useEffect(() => team.hold(), [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, list = team.list();
  useEffect(() => team.tick(), [team, team.rows.value, now, team.failed.value]);
  return team.scope.value && !team.shut.value && list.length && showsAll("private") ? <Card store={store} team={team} list={list} now={now} /> : null;
}

function Card({ store, team, list, now }: { store: Store; team: TeamGoals; list: Goal[]; now: number }) {
  const [unfolded, setUnfolded] = useState(false);
  const box = useRef<HTMLElement>(null), rows = useRef<HTMLUListElement>(null);
  const folded = list.filter((g) => foldsAway(g, now)), open = list.filter((g) => !folded.includes(g)), writes = team.canWrite.value;
  useListMotion(rows, open.map((g) => g.key), { layout: open.map((g) => (team.refused.value[g.key] ? 1 : 0)).join("") });
  useMakesRoom(box, unfolded && folded.length ? "reached" : "", ".tt-all ~ .gl-list");
  // The first goal brings the card.
  useLayoutEffect(() => { if (box.current && personActed()) settle(box.current, SETTLE_SM); }, []);
  useEffect(() => { if (!folded.length) setUnfolded(false); }, [folded.length]);
  useWanted("goals", (key) => { if (folded.some((g) => g.key === key)) setUnfolded(true); });
  // A goal can go under the keyboard: removed here or by somebody else. The next one takes it over, and after the last one the bar.
  useKeepFocus(box);
  useLayoutEffect(() => {
    const card = box.current;
    return () => { if (card?.contains(document.activeElement)) setTimeout(() => { const on = document.activeElement; if (!on || on === document.body) toBar(); }, 0); };
  }, []);
  const hide = () => {
    store.showGoals(false);
    store.say(`Team goals are hidden for you. To show them again, press ${store.fixed.value ? "More at the top" : "Edit, then More"}.`, "info");
    toBar();
  };
  const note = team.offline.value ? `Offline. This is as you last saw it.${writes ? " What you do is sent when Mini is back online." : ""}` : team.failed.value ? "This is as you last saw it." : "";
  const row = (g: Goal) => <Row key={g.key} store={store} team={team} g={g} now={now} writes={writes} />;
  return (
    <section ref={box} class="tt gl" aria-labelledby="gl-title" data-testid="team-goals" data-mini-region="team-goals" data-mini-region-label="Team goals">
      <div class="cu-head">
        <h2 id="gl-title" class="tt-title">Team goals</h2>
        <MoreMenu label="More for Team goals">{(pick) => (
          <>
            {writes && <MenuItem icon="plus" onClick={pick(() => { modal.value = { t: "goal-edit" }; })}>Add a goal…</MenuItem>}
            <MenuItem icon="eyeoff" onClick={pick(hide)}>Hide Team goals</MenuItem>
          </>
        )}</MoreMenu>
      </div>
      {open.length > 0 && <ul ref={rows} class="gl-list" aria-labelledby="gl-title">{open.map(row)}</ul>}
      {folded.length > 0 && (
        <>
          <span class="tt-all"><Button size="sm" kind="ghost" icon={unfolded ? "down" : "right"} expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>{folded.length === 1 ? "1 reached goal" : `${folded.length} reached goals`}</Button></span>
          {unfolded && <ul class="gl-list" aria-label="Reached goals">{folded.map(row)}</ul>}
        </>
      )}
      {note && <p class="cu-note" role="status">{note}</p>}
    </section>
  );
}

function Row({ store, team, g, now, writes }: { store: Store; team: TeamGoals; g: Goal; now: number; writes: boolean }) {
  const id = `gl-${g.key}`, me = team.me(), last = g.log[0], why = team.refused.value[g.key], waits = team.offline.value && (last?.pending || g.pending);
  const say = (p: Promise<string | null>) => void p.then((no) => { if (no) store.say(no, "warn"); });
  const open = () => { modal.value = { t: "goal", key: g.key }; };
  return (
    <li class="gl-row line-in" data-goal={g.key} data-flip-key={g.key} data-reached={g.reached ? "" : undefined}>
      <div class="gl-top">
        <button type="button" class="gl-open" aria-haspopup="dialog" aria-describedby={`${id}-n ${id}-m`} onClick={open}><span id={`${id}-t`} class="tt-text" dir="auto">{g.title}</span></button>
        {writes && (
          <span class="cu-more">
            <MoreMenu label={`More for ${g.title}`} width={220}>{(pick) => (
              <>
                <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "goal-edit", key: g.key }; })}>Change…</MenuItem>
                {g.reached && <MenuItem icon="pin" onClick={pick(() => say(team.keep(g, !g.keep)))}>{g.keep ? "Let it fold away" : "Keep in sight"}</MenuItem>}
                <MenuItem icon="trash" danger onClick={pick(() => say(team.remove(g)))}>Remove for everyone</MenuItem>
              </>
            )}</MoreMenu>
          </span>
        )}
      </div>
      <div class="gl-mid">
        <GoalWords g={g} now={now} id={`${id}-n`} />
        {writes && !g.tasks && (g.target === null
          ? <Checkbox checked={g.reached} label={<>Done<span class="sr">: {g.title}</span></>} onChange={(done) => void team.pressed(g, () => team.set(g, { done }))} />
          : <Button size="sm" icon={g.down ? "minus" : "plus"} describedBy={`${id}-t`} onClick={() => void team.pressed(g, () => team.add(g, g.down ? -ONE_MORE : ONE_MORE))}>{g.down ? "One less" : "One more"}</Button>)}
      </div>
      <GoalBar g={g} />
      <p id={`${id}-m`} class="gl-meta"><span class="num" dir="auto">{g.tasks && g.look ? lookWords(g.tasks, g.look, now) : movedWords(g, me, now)}</span>{waits && ", not sent yet"}{last?.note && <>: <span class="gl-note" dir="auto">{last.note}</span></>}</p>
      {why && <p class="tt-problem" role="alert">{why}</p>}
    </li>
  );
}
