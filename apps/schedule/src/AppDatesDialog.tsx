// "Dates from your apps" (Labs, appDates.ts): the apps that have dates to show, each with a switch.
import { AppIcon, Button, Dialog, Spinner, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { dateCount } from "./appDates";
import { MorningNote } from "./MorningNote";
import type { AppDates } from "./useAppDates";

export function AppDatesDialog({ dates, now, onClose }: { dates: AppDates; now: number; onClose: () => void }) {
  const { apps, picked, items, silent, asking } = dates;
  // The switch says that an app is off, so its row has words only once it is on.
  const said = (id: string): string =>
    !picked.includes(id) ? "" : silent.has(id) ? "Did not answer. Schedule asks again in a few minutes." : asking.has(id) ? "Reading…" : dateCount(items, id, now);
  return (
    <Dialog title="Dates from your apps" sub="Pick the apps whose dates you want beside your events. Only you see them." width={440} onClose={onClose}
      footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      {apps === null ? <p class="ad-by" role="status">{dates.failed ? "Your apps could not be read. Close this and try again in a moment." : <><Spinner /> Looking at your apps…</>}</p>
        : apps.length === 0 ? <p class="ad-by">None of your apps has dates to show yet. Trips, Bills, Chores, Keep in touch, Cookbook and Belongings do, once they are installed.</p>
        : <ul class="ad-list" aria-label="Apps with dates">
            {apps.map((a) => {
              const on = picked.includes(a.appId);
              return (
                <li key={a.appId} class="ad-row">
                  <span class="ad-icon" aria-hidden="true"><AppIcon src={`${mini.hostUrl}/api/v1/apps/${encodeURIComponent(a.appId)}/icon`} size={24} fallback="cal" /></span>
                  <span class="ad-words"><span class="ad-name">{a.appName}</span><span class="ad-said" role="status">{said(a.appId)}</span></span>
                  <Toggle on={on} label={`Show dates from ${a.appName}`} onChange={(v) => dates.pick(a.appId, v)} />
                </li>
              );
            })}
          </ul>}
      {picked.length > 0 && !!apps?.length && <MorningNote />}
    </Dialog>
  );
}
