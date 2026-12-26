// Who runs a shared recipe for the team (../teamRuns.ts): the lines on the shared recipe, the dialog that shows this person's own
// line before it goes, the offer under Routines when that line no longer fits, and a quiet word beside a new routine.
import { Button, Dialog, Icon, SETTLE_SM, personActed, settle, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type ComponentChildren, Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe, Routine } from "../core";
import { type Cover, timesWords } from "../teamCover";
import type { TeamRecipe } from "../teamRecipes";
import { namesOf } from "../runDid";
import { type TeamRunner, inside, myWhen } from "../teamRuns";
import type { ReadyResult } from "../teamReady";
import type { RoutineRow } from "./api";
import { Offline, RunsNow, coverOf, useCovering } from "./Cover";
import { useFocusStays } from "./focus";
import { ReadyLines, type ShareRun } from "./Ready";
import { useTrying } from "./Suggest";
import type { Team } from "./useTeam";

const runsLine = (r: Pick<TeamRunner, "by" | "when">): string => `${r.by} runs this ${inside(r.when)}.`;
/** So many teammates are named before the rest is only counted. */
const NAMED = 4;

/** Tell the team, say that it is over, or take back what still holds. */
type Press = "tell" | "stop" | "hide";

/** Teammates who run it; one who asks for cover does, also once their own line is taken away. */
const others = (team: Team, item: TeamRecipe): TeamRunner[] => {
  const rows = team.runners.filter((r) => r.item === item.key && !r.mine);
  return [...rows, ...team.covers.filter((c) => c.item === item.key && !c.mine && !rows.some((r) => r.person === c.person)).map((c) => ({ item: c.item, person: c.person, by: c.by, when: timesWords(c), mine: false, at: 0 }))];
};
const own = (team: Team, item: TeamRecipe): TeamRunner | undefined => team.runners.find((r) => r.item === item.key && r.mine);

/** This person's own line beside their routines: what to say of it, and what they could press. Null when there is nothing to say. */
function standingOf(team: Team, item: TeamRecipe, when: string): { say: string; press?: Press } | null {
  const line = own(team, item);
  if (!line) return when && team.canWrite ? { say: `You run this ${inside(when)}. The team can’t see that.`, press: "tell" } : null;
  if (!when) return { say: `The team still sees that you run this ${inside(line.when)}, but no routine on this computer does.`, press: "stop" };
  if (line.when !== when) return { say: `The team still sees that you run this ${inside(line.when)}. Your routine now runs ${inside(when)}.`, press: "tell" };
  return { say: line.waiting && team.offline ? `The team sees that you run this ${inside(when)} once you are back online.` : `You run this ${inside(when)}, and the team can see it.`, press: "hide" };
}

/** When this person runs it, where that is not what the team sees and they may say so; else empty. */
export function tellable(team: Team, item: TeamRecipe, recipes: readonly Recipe[], routines: readonly Routine[]): string {
  const when = team.canWrite ? myWhen(item, recipes, team.links, routines) : "";
  return own(team, item)?.when === when ? "" : when;
}

/** Telling the team, and taking it back. Held by whatever lists the lines, since a line goes from its list before the portal has answered. */
export function useOwnLine(team: Team | null | undefined): { ask: (item: TeamRecipe, when: string) => void; button: (item: TeamRecipe, when: string, press: Press, what?: string) => ComponentChildren; error: ComponentChildren; dialog: ComponentChildren } {
  const [asked, setAsked] = useState<{ team: string; item: TeamRecipe; when: string } | null>(null);
  const { busy, trying, error } = useTrying();
  const ask = (item: TeamRecipe, when: string) => { if (team) setAsked({ team: team.id, item, when }); };
  const stop = (item: TeamRecipe) => trying(async () => {
    if (!team) return;
    const { title } = item.opened.recipe;
    await team.stopRuns(item);
    mini.ui.toast(team.offline ? `${team.name} stops seeing that you run “${title}” once you are back online` : `${team.name} no longer sees that you run “${title}”`);
  });
  return {
    ask, error,
    button: (item, when, press, what) => {
      const words = press === "stop" ? "Tell the team you stopped" : press === "hide" ? "Stop showing this" : team && own(team, item) ? "Tell the team the new time…" : "Tell the team I run this…";
      return <Button size="sm" kind={press === "hide" ? "ghost" : undefined} label={what && `${words}: ${what}`} disabled={busy} onClick={() => (press === "tell" ? ask(item, when) : void stop(item))}>{words}</Button>;
    },
    // A question asked in one workspace is not answered in another.
    dialog: team && asked?.team === team.id && <TellDialog team={team} item={asked.item} when={asked.when} onDone={() => setAsked(null)} />,
  };
}

/** Just what goes, before it goes. */
function TellDialog({ team, item, when, onDone }: { team: Team; item: TeamRecipe; when: string; onDone: () => void }) {
  const { busy, trying, error } = useTrying();
  const tell = () => trying(async () => {
    await team.tellRuns(item, when);
    mini.ui.toast(team.offline ? `${team.name} will see that you run “${item.opened.recipe.title}” once you are back online` : `${team.name} can see that you run “${item.opened.recipe.title}”`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Tell ${team.name} that you run this`} label="Tell the team I run this" width={440} onClose={cancel}
      sub={`Everyone in ${team.name} sees this line on “${item.opened.recipe.title}”, also when they are about to schedule it. Nothing else of your routine is shared.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="users" onClick={() => void tell()} disabled={busy}>{busy ? "Telling…" : "Tell the team"}</Button></>}>
      <div class="rf">
        <section class="rc-group" aria-label="What teammates see">
          <div class="lbl rf-lbl">What teammates see</div>
          <div class="rv-text">{runsLine({ by: team.me, when })}</div>
        </section>
        <div class="rc-sub">The line does not change by itself. If you change, pause or delete the routine, Recipes offers to update it, here and under Routines.</div>
        {error}
      </div>
    </Dialog>
  );
}

/** On a shared recipe: everyone who runs it, who covers for them, this person's own line, and the result of theirs that is ready to share. */
export function WhoRuns({ team, item, recipes, routines, ready, onShareRun, onChanged, onCover }: { team: Team; item: TeamRecipe; recipes: readonly Recipe[]; /** Null until they are read. */ routines: readonly RoutineRow[] | null; ready: readonly ReadyResult[]; onShareRun: ShareRun; onChanged: () => unknown; /** Look over what covering would run here. */ onCover: (copy: Recipe, c: Cover) => void }) {
  // Whoever asks for cover, or has it from this person, is in sight however many run it.
  const rows = others(team, item).sort((a, b) => Number(!!coverOf(team, item.key, b.person)) - Number(!!coverOf(team, item.key, a.person)));
  const when = routines ? myWhen(item, recipes, team.links, routines) : "";
  const mine = routines && team.linked ? standingOf(team, item, when) : null;
  const line = useOwnLine(team), cover = useCovering({ team, recipes, routines, onChanged, onYes: onCover });
  const asked = cover.mine(item), left = cover.leftOn(item), offers = cover.offers(item);
  useFocusStays(`${mine?.press ?? ""} ${asked?.key ?? ""} ${left.length} ${offers.length}`, ".mini-sheet button");
  // Told, or taken back: the line says the other thing now.
  const said = useRef<HTMLDivElement>(null), stands = mine?.press ?? "", stood = useRef(stands);
  useLayoutEffect(() => { if (stood.current !== stands && said.current && personActed()) settle(said.current, SETTLE_SM); stood.current = stands; }, [stands]);
  return <>{line.dialog}{cover.dialog}{(rows.length > 0 || mine || asked || left.length > 0 || line.error || cover.error || ready.length > 0) && (
    <section class="rc-group" aria-label="Who runs this">
      <div class="lbl rf-lbl">Who runs this</div>
      {rows.slice(0, NAMED).map((r) => {
        const { say, acts } = cover.beside(item, r);
        return <div key={r.person} class="rt-line"><span class="rt-say"><RunsNow r={r} c={coverOf(team, item.key, r.person)} />{say && <> {say}</>}</span>{acts}</div>;
      })}
      {rows.length > NAMED && <div class="rc-sub">{rows.length - NAMED} more {rows.length - NAMED === 1 ? "teammate runs" : "teammates run"} this.</div>}
      {mine && (
        <div ref={said} class="rt-line">
          <span class="rt-say">{mine.say}{mine.press === "hide" && offers.length > 0 && <> <bdi>{namesOf(offers)}</bdi> {offers.length === 1 ? "offers" : "offer"} to cover for you.</>}</span>
          {mine.press === "hide" && cover.ask(item, when)}
          {mine.press && team.canWrite && !(asked && mine.press === "hide") && line.button(item, when, mine.press)}
        </div>
      )}
      {[...(asked ? [asked] : []), ...left].map((r) => <div key={r.key} class="rt-line" role="status"><span class="rt-say">{r.say}</span>{r.acts}</div>)}
      {team.canWrite && (rows.length > 0 || mine) && <Offline team={team} />}
      {line.error}{cover.error}
      <ReadyLines team={team} ready={ready} onShare={onShareRun} />
    </section>
  )}</>;
}

/** Under Routines: what this person told the team from this computer and what no longer fits their routines. */
export function RunsToTell({ team, recipes, routines, onChanged }: { team: Team; recipes: readonly Recipe[]; routines: readonly RoutineRow[]; onChanged: () => unknown }) {
  const rows = !team.canWrite ? [] : team.items.flatMap((item) => {
    const line = team.told.has(item.key) ? own(team, item) : undefined, when = line ? myWhen(item, recipes, team.links, routines) : "";
    return line && line.when !== when ? [{ item, line, when }] : [];
  });
  const tell = useOwnLine(team), cover = useCovering({ team, recipes, routines, onChanged });
  const wrong = team.linked ? team.items.flatMap(cover.wrong) : [];
  useFocusStays([...rows.map((r) => r.item.key), ...wrong.map((r) => r.key)].join(" "), ".rc-tab button");
  const lines = useRef<HTMLElement>(null);
  useListMotion(lines, [...rows.map((r) => r.item.key), ...wrong.map((r) => r.key)]);
  return <>{tell.dialog}{cover.dialog}{(rows.length + wrong.length > 0 || tell.error || cover.error) && (
    <section ref={lines} class="rc-group" aria-label="What the team sees">
      {rows.map(({ item, line, when }) => (
        <div key={item.key} data-flip-key={item.key} class="rt-line" role="status">
          <Icon name="users" size={13} />
          <span class="rt-say">{team.name} still sees that you run “{item.opened.recipe.title}” {inside(line.when)}. {when ? `Your routine now runs ${inside(when)}.` : "No routine on this computer runs it now."}</span>
          {tell.button(item, when, when ? "tell" : "stop", item.opened.recipe.title)}
        </div>
      ))}
      {wrong.map((r) => <div key={r.key} class="rt-line" role="status"><Icon name="users" size={13} /><span class="rt-say">{r.say}</span>{r.acts}</div>)}
      {tell.error}{cover.error}
    </section>
  )}</>;
}

/** Beside a new routine: who already runs the shared recipe it is for. It says so, and stops nobody. */
export function RunBeside({ team, recipe }: { team?: Team | null; recipe: Recipe }) {
  const item = team && !recipe.builtin ? team.own(recipe.id) ?? team.origin(recipe.id) : undefined;
  const rows = team && item ? others(team, item) : [];
  return rows.length === 0 ? null : (
    <div class="rf-note quiet" role="note"><Icon name="users" size={13} /><span class="rt-say">{rows.slice(0, 2).map((r, i) => <Fragment key={r.person}>{i > 0 && " "}<RunsNow r={r} c={coverOf(team as Team, r.item, r.person)} /></Fragment>)}{rows.length > 2 ? ` ${rows.length - 2} more ${rows.length === 3 ? "teammate runs" : "teammates run"} it too.` : ""}</span></div>
  );
}
