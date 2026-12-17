// Recently closed, on the new tab page: up to five pages closed today, newest first, each one press from coming back the way
// Shift+Cmd+T brings a tab back (its group, its scroll). Quiet: no row when nothing was closed today, never in a private or an
// agent's tab, and only what this view's ring of closed tabs already holds (nothing new is stored or read).
import { Chip, ChipGroup } from "@mini/kit";
import { closedToday } from "../core/closed";
import { hostOf } from "../core/url";
import { closedList, reopenClosed } from "../tabActions";
import { mini } from "../mini";
import { SiteBadge } from "./common";

export const START_CLOSED_MAX = 5;

/** "Just now", "5 min ago", "2 hr ago": how long ago a page was closed, in plain words. */
export function closedAgo(closedAt: number, now: number): string {
  const min = Math.floor(Math.max(0, now - closedAt) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} hr ago`;
}

export function StartClosed({ privateTab }: { privateTab: boolean }) {
  const list = closedList.value;
  if (privateTab) return null;
  const now = Date.now();
  const rows = closedToday(list, now).filter((r) => !r.tab.url.startsWith("mini://")).slice(0, START_CLOSED_MAX);
  if (!rows.length) return null;
  const reopen = async (id: string) => {
    try {
      const back = await reopenClosed([id]);
      if (!back.length) mini.ui.toastError("That page is no longer kept. Find it in History.");
    } catch {
      mini.ui.toastError("Couldn't reopen that page. Try again.");
    }
  };
  return (
    <section class="start-picks start-closed" aria-labelledby="start-closed-title">
      <div class="start-picks-head">
        <span id="start-closed-title" class="start-closed-title">Recently closed</span>
      </div>
      <ChipGroup labelledBy="start-closed-title" class="start-closed-row">
        {rows.map(({ id, tab }) => {
          const host = hostOf(tab.url) || tab.url;
          const name = tab.title || host;
          return (
            <Chip key={id} class="start-closed-chip" lead={<SiteBadge url={tab.url} title={tab.title} />}
              label={`Reopen ${name}, closed ${closedAgo(tab.closedAt, now).toLowerCase()}`}
              title={`${name}\n${host} · ${closedAgo(tab.closedAt, now)}`} onClick={() => { void reopen(id); }}>
              {name}
            </Chip>
          );
        })}
      </ChipGroup>
    </section>
  );
}
