// Recently closed, on the new tab page: up to five pages closed today, newest first, each one press from coming back the way
// Shift+Cmd+T brings a tab back (its group, its scroll); with two or more, "Reopen all" brings back the ones shown. Quiet: no row when nothing was closed today, never in a private or an
// agent's tab, and only what this view's ring of closed tabs already holds (nothing new is stored or read).
import { Chip, ChipGroup, Icon } from "@mini/kit";
import { closedToday } from "../core/closed";
import { hostOf, pageTitle } from "../core/url";
import { closedList, reopenClosed } from "../tabActions";
import { mini } from "../mini";
import { SiteBadge } from "./common";
import "./StartClosed.css";

export const START_CLOSED_MAX = 5;
/** A title longer than this gets a tiny host label beside it, so two long titles from different sites still tell apart. */
export const START_CLOSED_LONG = 28;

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
  const reopen = async (ids: string[]) => {
    try {
      const back = await reopenClosed(ids);
      if (!back.length) mini.ui.toastError(ids.length > 1 ? "Those pages are no longer kept. Find them in History." : "That page is no longer kept. Find it in History.");
      else if (back.length < ids.length) mini.ui.toast(`Reopened ${back.length} of ${ids.length} tabs.`);
    } catch {
      mini.ui.toastError("Couldn't reopen that page. Try again.");
    }
  };
  return (
    <section class="start-picks start-closed" aria-labelledby="start-closed-title">
      <div class="start-picks-head">
        <span id="start-closed-title" class="start-closed-title">Recently closed</span>
        {rows.length > 1 && (
          <button type="button" class="start-link" aria-label={`Reopen all ${rows.length} recently closed pages`} onClick={() => { void reopen(rows.map((r) => r.id)); }}>
            Reopen all <Icon name="right" size={12} />
          </button>
        )}
      </div>
      <ChipGroup labelledBy="start-closed-title" class="start-closed-row">
        {rows.map(({ id, tab }) => {
          const host = hostOf(tab.url) || tab.url;
          const name = pageTitle(tab);
          const ago = closedAgo(tab.closedAt, now).toLowerCase();
          const showHost = !!(tab.name || tab.title) && !!hostOf(tab.url) && name.length > START_CLOSED_LONG;
          return (
            <Chip key={id} class="start-closed-chip" lead={<SiteBadge url={tab.url} title={tab.title} />}
              label={`Reopen ${name}, closed ${ago}`}
              title={`${name}\n${host} · closed ${ago}`} onClick={() => { void reopen([id]); }}>
              <span class="start-closed-name">{name}</span>
              {showHost && <span class="start-closed-host" aria-hidden="true">{host}</span>}
            </Chip>
          );
        })}
      </ChipGroup>
    </section>
  );
}
