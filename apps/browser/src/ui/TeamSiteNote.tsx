// The line over a page on a site the team has a note on: who wrote it and what, one note at a time. "Got it" puts it away on this
// computer until its writer changes it. That it was seen, or that the site is open, is told to nobody (../teamSites.ts).
import { useState } from "preact/hooks";
import { Avatar, Button } from "@mini/kit";
import { siteName, type TeamSiteRow } from "../core/teamSites";
import { gotSiteNote } from "../teamSites";
import "./TeamPages.css";

export function TeamSiteNote({ rows, onDone }: { rows: readonly TeamSiteRow[]; /** The line has gone with the button that was pressed: focus belongs on the page. */ onDone(): void }) {
  // By id: a note that comes or goes while the line stands does not change which one is read.
  const [at, setAt] = useState(rows[0]?.id), i = Math.max(0, rows.findIndex((r) => r.id === at)), now = rows[i], n = rows.length;
  if (!now) return null;
  const who = now.by.name || "A teammate";
  return (
    <section class="prompt-bar tp-note" aria-label={`The team’s note on ${siteName(now.site)}`}>
      <Avatar name={who} size={22} />
      <span class="prompt-t" dir="auto" aria-live="polite"><b>{who}</b>{" on "}{siteName(now.site)}{": "}{now.text}</span>
      <span class="tp-acts">
        {n > 1 && <><span class="tp-at muted">{`${i + 1} of ${n}`}</span><Button size="sm" kind="ghost" title="Go to the next note" onClick={() => setAt(rows[(i + 1) % n]?.id)}>Next</Button></>}
        <Button size="sm" kind="ghost" icon="check" title="Put this note away" onClick={() => { setAt(rows[(i + 1) % n]?.id); gotSiteNote(now); if (n === 1) onDone(); }}>Got it</Button>
      </span>
    </section>
  );
}
