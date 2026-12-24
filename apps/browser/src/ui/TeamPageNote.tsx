// The line over a page a teammate put on the team reading list: who, and why. It stands until the person says they have read the page
// or puts it away. That they see it, or have the page open, is told to nobody (../teamPages.ts).
import { Avatar, Button, IconButton } from "@mini/kit";
import type { TeamRow } from "../core/teamPages";
import { mini } from "../mini";
import { discussTeamPage, hideNote, markTeamPage, teamPlace } from "../teamPages";
import "./TeamPages.css";

export function TeamPageNote({ row, onDone }: { row: TeamRow; /** The line has gone with the button that was pressed: focus belongs on the page. */ onDone(): void }) {
  const who = row.by.name || "A teammate";
  const read = async () => { const sorry = await markTeamPage(row.id, true); if (sorry) mini.ui.toastError(sorry); else onDone(); };
  return (
    <section class="prompt-bar tp-note" aria-label={`From ${who}, on the team reading list`}>
      <Avatar name={who} size={22} />
      <span class="prompt-t" dir="auto"><b>{who}</b>{row.why ? <>{": "}{row.why}</> : " put this page on the team reading list."}</span>
      <span class="tp-acts">
        <Button size="sm" kind="ghost" icon="chat" onClick={() => void discussTeamPage(row)}>Discuss</Button>
        {!teamPlace.value.readOnly && <Button size="sm" kind="ghost" icon="check" onClick={() => void read()}>Mark as read</Button>}
        <IconButton icon="x" label="Hide this note" onClick={() => { hideNote(row.id); onDone(); }} />
      </span>
    </section>
  );
}
