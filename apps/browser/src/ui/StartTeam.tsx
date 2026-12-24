// What is new from the team, on the new tab page: a line for each walkthrough that can be joined now, and one quiet line while there is
// something new, with the way there. No line when everything was read or seen, outside a team, or in a private or an agent's tab (ui/Pages.tsx leaves it out there).
import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { neededWords, toReadBy } from "../core/teamNeeded";
import { teamPageName } from "../core/teamPages";
import { newTeamGroups } from "../teamGroups";
import { laterSide, teamWalks } from "../teamPages";
import { teamNews } from "../teamPassages";
import { walksNow, watchCalls } from "../walkthroughCall";
import { joinWalkthrough, walkthroughOn } from "./walkthroughState";

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const many = (n: number, what: string) => `${n} new ${what}${n === 1 ? "" : "s"}`;
/** What is new, in one line: a tab group or a passage by name while it is the only news, the rest by their number. */
function words({ pages, passages }: typeof teamNews.value, groups: readonly { name: string; by: { name: string } }[]): string {
  const now = Date.now(), [due] = toReadBy(pages, now);
  // What somebody waits for comes before all other news.
  if (due) {
    const more = pages.length - 1 + passages.length + groups.length, day = neededWords(due.needed, now);
    return `“${cut(teamPageName(due))}” from ${due.by.name || "a teammate"}, ${day[0]!.toLowerCase()}${day.slice(1)}${more ? `, and ${more} more from the team` : ""}`;
  }
  const [g] = groups, [p] = passages;
  if (!g && !pages.length && p && passages.length === 1) return `${p.passage.by.name || "A teammate"} points out a passage in “${cut(teamPageName(p.page))}”`;
  const list = [pages.length ? many(pages.length, "page") : "", passages.length ? many(passages.length, "passage") : ""].filter(Boolean).join(" and ");
  if (!g) return `${list} on the team reading list`;
  const shared = groups.length === 1 ? `${g.by.name || "A teammate"} shared the tab group “${cut(g.name)}”` : `${groups.length} new tab groups from the team`;
  return list ? `${shared}, and ${list} to read` : shared;
}

export function StartTeam({ onAll }: { onAll(): void }) {
  return <><StartWalks /><StartNews onAll={onAll} /></>;
}

/** The live walkthroughs teammates have open to everybody, one line each while they last. */
function StartWalks() {
  const some = teamWalks.value.length > 0, walks = walksNow.value, busy = walkthroughOn();
  useEffect(() => (some ? watchCalls() : undefined), [some]);
  if (!walks.length || busy) return null;
  return (
    <ul class="start-picks start-walks" aria-label="Live walkthroughs" data-flip-key="team-walks">
      {walks.map((c) => (
        <li key={c.id}>
          <Icon name="present" size={14} /><span class="t" dir="auto">{c.by.name || "A teammate"} is showing pages live: “{cut(c.title)}”</span>
          <Button size="sm" label={`Join ${c.by.name || "a teammate"}`} onClick={() => void joinWalkthrough({ room: c.room, presenter: c.by.id })}>Join</Button>
        </li>
      ))}
    </ul>
  );
}

function StartNews({ onAll }: { onAll(): void }) {
  const news = teamNews.value, groups = newTeamGroups.value;
  if (!news.pages.length && !news.passages.length && !groups.length) return null;
  return (
    <div class="start-picks" data-flip-key="team-pages">
      <div class="start-picks-head">
        <button type="button" class="start-link lead" onClick={() => { laterSide.value = "team"; onAll(); }}>
          <Icon name="users" size={14} /><span dir="auto">{words(news, groups)}</span><Icon name="right" size={12} />
        </button>
      </div>
    </div>
  );
}
