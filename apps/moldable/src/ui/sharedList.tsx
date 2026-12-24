// What the page list says about the pages a team shares.
import { Button, CollabStatusPill, Spinner } from "@mini/kit";
import type { TeamBook } from "../teamBook";
import type { SharedPages } from "./PageList";
import type { Team } from "./useTeam";

function here(book: TeamBook, id: string): string | undefined {
  if (book.waiting(id)) return "Waiting for a connection";
  const people = book.people(id);
  return !people.length ? undefined : people.length === 1 ? `${people[0].name} is here` : `${people[0].name} and ${people.length - 1} more are here`;
}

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
    team: team.name, pages: book.pages, about: (id) => here(book, id), onNew: look ? undefined : onNew,
    status: (offline || look) && (
      <div class="sf-group-say">
        <CollabStatusPill compact scope={book.scope} peers={book.others} status={status} readOnly={look} />
        <p class="sf-muted" role="status">{look ? (offline ? "No connection. You can read these pages." : "You can read these pages, not change them.") : "No connection. What you change waits on this device."}</p>
      </div>
    ),
    empty: <p class="sf-muted">{look ? "Nothing shared yet." : "Nothing shared yet. Start a page here, or share a copy of one of yours from its More menu."}</p>,
  };
}
