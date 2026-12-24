// Who runs a shared recipe for the team (../teamRuns.ts): the lines on the shared recipe, the dialog that shows this person's own
// line before it goes, the offer under Routines when that line no longer fits, and a quiet word beside a new routine.
import { Button, Dialog, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe, Routine } from "../core";
import type { TeamRecipe } from "../teamRecipes";
import { type TeamRunner, inside, myWhen, newestOf } from "../teamRuns";
import { focusFell } from "./focus";
import { useTrying } from "./Suggest";
import type { Team } from "./useTeam";

const runsLine = (r: Pick<TeamRunner, "by" | "when">): string => `${r.by} runs this ${inside(r.when)}.`;
/** So many teammates are named before the rest is only counted. */
const NAMED = 4;

/** A press takes its own button away: focus goes to the first button left there, `where`. */
function useFocusStays(offers: string, where: string): void {
  const was = useRef(offers);
  useLayoutEffect(() => { if (was.current && was.current !== offers && focusFell()) document.querySelector<HTMLElement>(where)?.focus({ preventScroll: true }); was.current = offers; }, [offers]);
}

/** Tell the team, say that it is over, or take back what still holds. */
type Press = "tell" | "stop" | "hide";

const others = (team: Team, item: TeamRecipe): TeamRunner[] => team.runners.filter((r) => r.item === item.key && !r.mine);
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

/** On a shared recipe: everyone who runs it, with the newest result each shared from it, and this person's own line. */
export function WhoRuns({ team, item, recipes, routines, onResult }: { team: Team; item: TeamRecipe; recipes: readonly Recipe[]; /** Null until they are read. */ routines: readonly Routine[] | null; onResult: (key: string) => void }) {
  const rows = others(team, item);
  const when = routines ? myWhen(item, recipes, team.links, routines) : "";
  const mine = routines && team.linked ? standingOf(team, item, when) : null;
  const line = useOwnLine(team);
  useFocusStays(mine?.press ?? "", ".mini-sheet button");
  return <>{line.dialog}{(rows.length > 0 || mine || line.error) && (
    <section class="rc-group" aria-label="Who runs this">
      <div class="lbl rf-lbl">Who runs this</div>
      {rows.slice(0, NAMED).map((r) => {
        const result = newestOf(r, team.results);
        return (
          <div key={r.person} class="rt-line">
            <span class="rt-say">{runsLine(r)}{result && <span class="rc-sub"> Newest result: {result.title}</span>}</span>
            {result && <Button size="sm" label={`See the result ${r.by} shared: ${result.title}`} onClick={() => onResult(result.key)}>See the result</Button>}
          </div>
        );
      })}
      {rows.length > NAMED && <div class="rc-sub">{rows.length - NAMED} more {rows.length - NAMED === 1 ? "teammate runs" : "teammates run"} this.</div>}
      {mine && (
        <div class="rt-line">
          <span class="rt-say">{mine.say}</span>
          {mine.press && team.canWrite && line.button(item, when, mine.press)}
        </div>
      )}
      {line.error}
    </section>
  )}</>;
}

/** Under Routines: what this person told the team from this computer and what no longer fits their routines. */
export function RunsToTell({ team, recipes, routines }: { team: Team; recipes: readonly Recipe[]; routines: readonly Routine[] }) {
  const rows = !team.canWrite ? [] : team.items.flatMap((item) => {
    const line = team.told.has(item.key) ? own(team, item) : undefined, when = line ? myWhen(item, recipes, team.links, routines) : "";
    return line && line.when !== when ? [{ item, line, when }] : [];
  });
  const tell = useOwnLine(team);
  useFocusStays(rows.map((r) => r.item.key).join(" "), ".rc-tab button");
  return <>{tell.dialog}{(rows.length > 0 || tell.error) && (
    <section class="rc-group" aria-label="What the team sees">
      {rows.map(({ item, line, when }) => (
        <div key={item.key} class="rt-line" role="status">
          <Icon name="users" size={13} />
          <span class="rt-say">{team.name} still sees that you run “{item.opened.recipe.title}” {inside(line.when)}. {when ? `Your routine now runs ${inside(when)}.` : "No routine on this computer runs it now."}</span>
          {tell.button(item, when, when ? "tell" : "stop", item.opened.recipe.title)}
        </div>
      ))}
      {tell.error}
    </section>
  )}</>;
}

/** Beside a new routine: who already runs the shared recipe it is for. It says so, and stops nobody. */
export function RunBeside({ team, recipe }: { team?: Team | null; recipe: Recipe }) {
  const item = team && !recipe.builtin ? team.own(recipe.id) ?? team.origin(recipe.id) : undefined;
  const rows = team && item ? others(team, item) : [];
  return rows.length === 0 ? null : (
    <div class="rf-note quiet" role="note"><Icon name="users" size={13} /><span class="rt-say">{rows.slice(0, 2).map((r) => runsLine(r)).join(" ")}{rows.length > 2 ? ` ${rows.length - 2} more ${rows.length === 3 ? "teammate runs" : "teammates run"} it too.` : ""}</span></div>
  );
}
