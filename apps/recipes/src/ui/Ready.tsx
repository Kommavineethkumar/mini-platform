// "The result from this morning is ready to share" (../teamReady.ts), on the Shared tab and on the shared recipe, for the person who
// said that they run it for the team. Its one button opens the dialog that shows what would go; nothing goes without that.
import { Button } from "@mini/kit";
import { useMemo } from "preact/hooks";
import type { Recipe, RunRecord } from "../core";
import { type ReadyResult, fromWhen, readyResults } from "../teamReady";
import type { RoutineRow } from "./api";
import { useFocusStays } from "./focus";
import { useTrying } from "./Suggest";
import type { Team } from "./useTeam";

/** So many are asked about at once; the next ones take their place. */
const MOST = 3;
export type ShareRun = (recipe: Recipe, run: RunRecord) => void;

const NOTHING: ReadyResult[] = [];
export function useReady(team: Team | null, recipes: readonly Recipe[] | null, routines: readonly RoutineRow[] | null): ReadyResult[] {
  return useMemo(() => (team?.canWrite && team.phase === "open" && recipes && routines
    ? readyResults({ items: team.items, runners: team.runners, told: team.told, dealt: team.dealt, results: team.results, recipes, routines, sharedAs: (r) => team.own(r.id) ?? team.origin(r.id) }) : NOTHING),
  [team?.id, team?.canWrite, team?.phase, team?.items, team?.runners, team?.told, team?.dealt, team?.results, team?.links, recipes, routines]);
}

/** `onTab`: under no recipe's name, so each line says which it is of. */
export function ReadyLines({ team, ready, onTab, onShare }: { team: Team; ready: readonly ReadyResult[]; onTab?: boolean; onShare: ShareRun }) {
  const { busy, trying, error } = useTrying();
  const rows = ready.slice(0, MOST), more = ready.length - rows.length;
  useFocusStays(ready.map((r) => r.run.id).join(" "), onTab ? ".rc-tab button, .rc-tab [data-grid-cell]" : ".mini-sheet button");
  if (!rows.length && !error) return null;
  const lines = <>
    {rows.map(({ item, recipe, run }) => {
      const { title } = item.opened.recipe, of = (words: string) => (onTab ? `${words}: ${title}` : undefined);
      return (
        <div key={item.key} class="rt-line">
          <span class="rt-say">{onTab ? <>“<bdi>{title}</bdi>” has a result from {fromWhen(run.at)} that is ready to share.</> : <>The result from {fromWhen(run.at)} is ready to share.</>}</span>
          <Button size="sm" kind="ghost" label={of("Not this one")} disabled={busy} onClick={() => void trying(() => team.putAway(item, run.at))}>Not this one</Button>
          <Button size="sm" icon="share" label={of("Share result…")} disabled={busy} onClick={() => onShare(recipe, run)}>Share result…</Button>
        </div>
      );
    })}
    {more > 0 && <div class="rc-sub">{more} more {more === 1 ? "is" : "are"} ready after {rows.length === 1 ? "this" : "these"}.</div>}
    {error}
  </>;
  return onTab ? <section class="rc-group" aria-label="Ready to share">{lines}</section> : lines;
}
