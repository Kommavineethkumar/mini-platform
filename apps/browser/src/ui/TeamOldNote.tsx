// The line over a page a teammate says is out of date: who, what is wrong with it, and one press to the page to use instead. "Got it"
// puts it away on this computer until somebody changes it. That the page is open is told to nobody (../teamOld.ts).
import { Avatar, Button } from "@mini/kit";
import type { TeamOldRow } from "../core/teamOld";
import { teamPageName } from "../core/teamPages";
import { displayHost } from "../core/url";
import { gotOldNote, newerOf, openNewer } from "../teamOld";
import "./TeamPages.css";

export function TeamOldNote({ row, onDone }: { row: TeamOldRow; /** The line has gone with the button that was pressed: focus belongs on the page. */ onDone(): void }) {
  const who = row.by.name || "A teammate", to = newerOf(row);
  return (
    <section class="prompt-bar tp-note" aria-label={`From ${who}, about this page`}>
      <Avatar name={who} size={22} />
      <span class="prompt-t" dir="auto"><b>{who}</b>{" says this page is out of date"}{row.why ? <>{": "}{row.why}</> : "."}</span>
      <span class="tp-acts">
        {to && <Button size="sm" title={`${teamPageName(to)}\n${displayHost(to.url)}`} onClick={() => void openNewer(row)}>Open the newer page</Button>}
        <Button size="sm" kind="ghost" icon="check" title="Put this note away" onClick={() => { gotOldNote(row); onDone(); }}>Got it</Button>
      </span>
    </section>
  );
}
