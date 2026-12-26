// Coming up for the team: a short card beside Team today with the dates everyone in the team keeps together, counted in whole
// days. Without a date there is no card at all; the first one is added from Team today's menu (MoreMenu.tsx). Words and days are
// in core/dates.ts, the room in teamDatesState.ts, writing one in DateDialog.tsx.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, MenuItem, useKeepFocus, useListMotion } from "@mini/kit";
import { dayShown, leftWords, type TeamDate } from "../core/dates";
import type { Store } from "../store";
import { teamDates, type TeamDates } from "../teamDatesState";
import { modal, toBar } from "./ctx";
import { useWanted } from "./goto";
import { MoreMenu } from "./MoreMenu";
import { audience, showsAll } from "./Redacted";
import { SiteLink } from "./SiteLink";

/** Lines before "Show all". */
const SHOWN = 3;

export function TeamDatesCard({ store }: { store: Store }) {
  const team = useMemo(() => teamDates(store), [store]);
  useEffect(() => team.hold(), [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, list = team.list(now);
  useEffect(() => team.tick(), [team, team.rows.value, now, team.failed.value]);
  return team.scope.value && list.length && showsAll("private") ? <Card store={store} team={team} list={list} now={now} /> : null;
}

function Card({ store, team, list, now }: { store: Store; team: TeamDates; list: TeamDate[]; now: number }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLElement>(null), lines = useRef<HTMLUListElement>(null);
  const shown = all ? list : list.slice(0, SHOWN), writes = team.canWrite.value;
  useListMotion(lines, shown.map((d) => d.key));
  useWanted("dates", (key) => { if (!shown.some((d) => d.key === key)) setAll(true); });
  // A date can go under the keyboard: removed here, by somebody else, or at midnight. The next one takes it over, and after the last one the bar.
  useKeepFocus(box);
  useLayoutEffect(() => {
    const card = box.current;
    return () => { if (card?.contains(document.activeElement)) setTimeout(() => { const on = document.activeElement; if (!on || on === document.body) toBar(); }, 0); };
  }, []);
  const hide = () => {
    store.showDates(false);
    store.say(`Coming up is hidden for you. To show it again, press ${store.fixed.value ? "More at the top" : "Edit, then More"}.`, "info");
    toBar();
  };
  const note = team.offline.value ? "Offline. This is as you last saw it." : team.failed.value ? "This is as you last saw it." : "";
  return (
    <section ref={box} class="tt cu" aria-labelledby="cu-title" data-testid="team-dates" data-mini-region="team-dates" data-mini-region-label="Coming up for the team">
      <div class="cu-head">
        <h2 id="cu-title" class="tt-title">Coming up for the team</h2>
        <MoreMenu label="More for Coming up">{(pick) => (
          <>
            {writes && <MenuItem icon="plus" onClick={pick(() => { modal.value = { t: "date" }; })}>Add a date…</MenuItem>}
            <MenuItem icon="eyeoff" onClick={pick(hide)}>Hide Coming up</MenuItem>
          </>
        )}</MoreMenu>
      </div>
      <ul ref={lines} class="tt-lines" id="cu-lines" aria-labelledby="cu-title">
        {shown.map((d) => <Line key={d.key} store={store} team={team} d={d} now={now} writes={writes} />)}
      </ul>
      {list.length > SHOWN && <span class="tt-all"><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</Button></span>}
      {note && <p class="cu-note" role="status">{note}</p>}
    </section>
  );
}

function Line({ store, team, d, now, writes }: { store: Store; team: TeamDates; d: TeamDate; now: number; writes: boolean }) {
  const near = d.left === 0 || d.left === 1;
  return (
    <li class="cu-line line-in" data-date={d.key} data-flip-key={d.key} tabIndex={-1}>
      <span class={near ? "cu-left num cu-near" : "cu-left num"}>{leftWords(d.left)}</span>
      <span class="cu-what">
        <span class="tt-text" dir="auto">{d.title}</span>
        <time class="cu-day num" dateTime={d.day}>{dayShown(d.day, now)}</time>
        {d.url !== undefined && <SiteLink store={store} url={d.url} />}
      </span>
      {writes && (
        <span class="cu-more">
          <MoreMenu label={`More for ${d.title}`} width={220}>{(pick) => (
            <>
              <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "date", key: d.key }; })}>Change…</MenuItem>
              <MenuItem icon="trash" danger onClick={pick(() => void team.remove(d).then((why) => { if (why) store.say(why, "warn"); }))}>Remove for everyone</MenuItem>
            </>
          )}</MoreMenu>
        </span>
      )}
    </li>
  );
}
