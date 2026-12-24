// What the page list says about the pages a team shares.
import { mini } from "@mini/sdk";
import { Button, Spinner, LinkButton } from "@mini/kit";
import type { SharedPages } from "./PageList";
import type { Team } from "./useTeam";

export function sharedList(team: Team, onNew: () => void): SharedPages {
  const { book } = team, status = book?.status;
  if (team.state === "failed") {
    return {
      team: team.name, pages: [], about: () => undefined,
      status: <div class="sf-group-say" role="alert"><p class="sf-muted">The shared pages could not be opened.</p><Button size="sm" onClick={team.retry}>Try again</Button></div>,
    };
  }
  if (!book || status === "loading") return { team: team.name, pages: [], about: () => undefined, status: <p class="sf-muted" role="status"><Spinner size={12} /> Opening…</p> };
  if (status === "access-removed" || status === "closed") {
    return { team: team.name, pages: [], about: () => undefined, status: <p class="sf-muted" role="status">You no longer have access to these pages.</p> };
  }
  const offline = status === "offline", look = !book.canWrite;
  return {
    team: team.name, pages: book.pages, about: (id) => (book.waiting(id) ? "Waiting for a connection" : undefined), onNew: look ? undefined : onNew,
    status: (offline || look) && (
      <p class="sf-muted" role="status">{!look ? "You are offline. Your changes are kept on this device." : offline ? "You are offline. You can still read these pages." : <>You can read these pages. Your access is view only. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></>}</p>
    ),
    empty: <p class="sf-muted">{look ? "Nothing shared yet." : "Nothing shared yet. Start a page here, or share a copy of one of yours from its More menu."}</p>,
  };
}
