// "Dates from your apps" (appDates.ts): the apps that have dates to show, each with a switch. An app this person made or was given
// that shares its records can also stand here for everyone with the schedule. Without the Labs switch for the person's own picks, only
// those apps are listed.
import { AppIcon, Button, Dialog, ErrorNote, Spinner, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { DatesProvider } from "@mini/sdk/dates";
import { useEffect, useRef, useState } from "preact/hooks";
import { dateCount } from "./appDates";
import { MorningNote } from "./MorningNote";
import type { AppDates } from "./useAppDates";

export interface AppDatesDialogProps {
  dates: AppDates;
  /** The person may pick apps for themselves. */
  own: boolean;
  /** Who "everyone" is: the workspace or the project of this schedule, by name. */
  place: string;
  now: number;
  onClose: () => void;
}

export function AppDatesDialog({ dates, own, place, now, onClose }: AppDatesDialogProps) {
  const { picked, items, silent, asking, team } = dates;
  const apps = own ? dates.apps : dates.apps && team.apps;
  const [working, setWorking] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const shares = (id: string) => team.apps.some((a) => a.appId === id);
  const everyone = (id: string) => shares(id) && team.on.has(id);
  /** This person sees them, by their own pick or because they stand here for everyone. */
  const sees = (id: string) => picked.includes(id) || (everyone(id) && !team.hidden.includes(id));
  const see = (id: string, on: boolean) => {
    const all = everyone(id);
    if (all) team.hide(id, !on);
    // Put away, it goes as this person's own pick too.
    if (!all || (!on && picked.includes(id))) dates.pick(id, on);
  };
  const put = async (id: string, on: boolean) => {
    setWorking(id); setProblem(null);
    try { await team.put(id, on); } catch (e) { if (alive.current) setProblem(e instanceof Error ? e.message : String(e)); }
    if (alive.current) setWorking(null);
  };
  // The switch says that an app is off, so its row has words only once it is on.
  const said = (id: string): string =>
    !sees(id) ? "" : silent.has(id) ? "Did not answer. Schedule asks again in a few minutes." : asking.has(id) ? "Reading…" : dateCount(items, id, now);
  const row = (a: DatesProvider) => {
    const by = team.on.get(a.appId), all = everyone(a.appId);
    return (
      <li key={a.appId} class={shares(a.appId) ? "ad-app" : "ad-row"}>
        {shares(a.appId) ? <>
          <div class="ad-row">{line(a, own || all)}</div>
          {(team.canChange || all) && <div class="ad-team">
            <span class="ad-words"><span class="ad-said">{`For everyone in ${place}`}{all && by ? `, put here by ${by}` : ""}</span></span>
            {team.canChange && <Toggle on={all} disabled={working !== null} label={`Show dates from ${a.appName} to everyone in ${place}`} onChange={(v) => void put(a.appId, v)} />}
          </div>}
        </> : line(a, true)}
      </li>
    );
  };
  const line = (a: DatesProvider, mine: boolean) => <>
    <span class="ad-icon" aria-hidden="true"><AppIcon src={`${mini.hostUrl}/api/v1/apps/${encodeURIComponent(a.appId)}/icon`} size={24} fallback="cal" /></span>
    <span class="ad-words"><span class="ad-name">{a.appName}</span><span class="ad-said" role="status">{said(a.appId)}</span></span>
    {mine && <Toggle on={sees(a.appId)} label={`Show dates from ${a.appName}`} onChange={(v) => see(a.appId, v)} />}
  </>;
  return (
    <Dialog title={own ? "Dates from your apps" : "Dates from your team’s apps"} width={440} onClose={onClose}
      sub={own ? `Pick the apps whose dates you want beside your events. ${team.apps.length ? "Only you see your picks." : "Only you see them."}` : "Shared dates from the apps your team made, beside the events."}
      footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      {apps === null ? <p class="ad-by" role="status">{dates.failed ? "Your apps could not be read. Close this and try again in a moment." : <><Spinner /> Looking at your apps…</>}</p>
        : apps.length === 0 ? <p class="ad-by">{own ? "None of your apps has dates to show yet. Trips, Bills, Chores, Keep in touch, Cookbook and Belongings do, once they are installed." : "No app of your team has dates to show any more."}</p>
        : <ul class="ad-list" aria-label="Apps with dates">{apps.map(row)}</ul>}
      {team.failed && <p class="ad-by" role="status">What your team shows here could not be loaded. <Button size="sm" kind="ghost" onClick={team.retry}>Try again</Button></p>}
      {problem && <ErrorNote error={problem} />}
      {own && picked.length > 0 && !!apps?.length && <MorningNote />}
    </Dialog>
  );
}
