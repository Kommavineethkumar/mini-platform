// Recently closed, on the new tab page: up to five pages closed today, newest first, each one press from coming back the way
// Shift+Cmd+T brings a tab back (its group, its scroll); with two or more, "Reopen all" brings back the ones shown. Only what this
// view's ring of closed tabs already holds (nothing new is stored or read). Pages.tsx leaves it out of a private or an agent's tab.
import { Icon } from "@mini/kit";
import { closedToday } from "../core/closed";
import { hostOf, pageTitle } from "../core/url";
import { closedList, reopenClosed } from "../tabActions";
import { mini } from "../mini";
import { StartRow } from "./StartRow";

export const START_CLOSED_MAX = 5;

/** "Just now", "5 min ago", "2 hr ago": how long ago a page was closed, in plain words. */
export function closedAgo(closedAt: number, now: number): string {
  const min = Math.floor(Math.max(0, now - closedAt) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} hr ago`;
}

/** The pages to show; none when nothing was closed today. */
export const closedRows = () => closedToday(closedList.value, Date.now()).filter((r) => !r.tab.url.startsWith("mini://")).slice(0, START_CLOSED_MAX);

async function reopen(ids: string[]): Promise<void> {
  try {
    const back = await reopenClosed(ids);
    if (!back.length) mini.ui.toastError(ids.length > 1 ? "Those pages are no longer kept. Find them in History." : "That page is no longer kept. Find it in History.");
    else if (back.length < ids.length) mini.ui.toast(`Reopened ${back.length} of ${ids.length} tabs.`);
  } catch {
    mini.ui.toastError("Couldn't reopen that page. Try again.");
  }
}

export function StartClosedAll() {
  const rows = closedRows();
  if (rows.length < 2) return null;
  return (
    <button type="button" class="start-link" aria-label={`Reopen all ${rows.length} recently closed pages`} onClick={() => { void reopen(rows.map((r) => r.id)); }}>
      Reopen all<Icon name="right" size={12} />
    </button>
  );
}

export function StartClosed() {
  const now = Date.now();
  return (
    <ul class="start-rows">
      {closedRows().map(({ id, tab }) => {
        const name = pageTitle(tab), ago = closedAgo(tab.closedAt, now), place = tab.name || tab.title ? hostOf(tab.url) : "";
        return (
          <li key={id}>
            <StartRow class="start-closed-row" url={tab.url} title={name} aria-label={`Reopen ${name}, closed ${ago.toLowerCase()}`} onClick={() => { void reopen([id]); }}
              detail={<>{place && <span>{place}</span>}<span class="m">{place ? ` · ${ago}` : ago}</span></>} />
          </li>
        );
      })}
    </ul>
  );
}
