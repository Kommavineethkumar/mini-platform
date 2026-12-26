// What the team has for the new tab page: a line for each walkthrough that can be joined now (StartWalks), and in one line what is new
// (`teamNewsLine`, drawn by ui/StartUpdates.tsx). Nothing when everything was read or seen, or outside a team; ui/Pages.tsx leaves both
// out of a private or an agent's tab.
import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { neededWords, toReadBy } from "../core/teamNeeded";
import { addedToWords } from "../core/teamGroupNews";
import { teamPageName } from "../core/teamPages";
import { newTeamGroups, teamGroupUntold } from "../teamGroups";
import { teamWalks } from "../teamPages";
import { teamNews } from "../teamPassages";
import { wantNewsWords } from "../core/teamWants";
import { teamWantNews } from "../teamWants";
import { walksNow, watchCalls } from "../walkthroughCall";
import { joinWalkthrough, walkthroughOn } from "./walkthroughState";

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const many = (n: number, what: string) => `${n} new ${what}${n === 1 ? "" : "s"}`;
const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0] ?? "");
/** What is new, in one line: a tab group, a passage or pages added to a group by name while they are the only news, the rest by their number. */
function words({ pages, passages, replies }: typeof teamNews.value, groups: readonly { name: string; by: { name: string } }[], added: typeof teamGroupUntold.value): string {
  const now = Date.now(), [due] = toReadBy(pages, now), late = added.reduce((n, a) => n + a.pages.length, 0);
  // What somebody waits for comes before all other news.
  if (due) {
    const more = pages.length - 1 + passages.length + replies.length + groups.length + late, day = neededWords(due.needed, now);
    return `“${cut(teamPageName(due))}” from ${due.by.name || "a teammate"}, ${day.charAt(0).toLowerCase()}${day.slice(1)}${more ? `, and ${more} more from the team` : ""}`;
  }
  const [g] = groups, [p] = passages, [r] = replies;
  if (!g && !pages.length && !passages.length && !replies.length) return addedToWords(added);
  if (!g && !pages.length && !late && !p && r && replies.length === 1) return `${r.reply.by.name || "A teammate"} replied about a passage in “${cut(teamPageName(r.page))}”`;
  if (!g && !pages.length && !late && !r && p && passages.length === 1) return `${p.passage.by.name || "A teammate"} points out a passage in “${cut(teamPageName(p.page))}”`;
  const list = and([pages.length ? many(pages.length, "page") : "", passages.length ? many(passages.length, "passage") : "", replies.length ? (replies.length === 1 ? "1 new reply" : `${replies.length} new replies`) : ""].filter(Boolean));
  if (!g) return `${list} on the team reading list${late ? `, and ${late} more in shared tab groups` : ""}`;
  const shared = groups.length === 1 ? `${g.by.name || "A teammate"} shared the tab group “${cut(g.name)}”` : `${groups.length} new tab groups from the team`;
  const rest = [list, late ? `${late} more in ${added.length === 1 ? "another group" : "other groups"}` : ""].filter(Boolean).join(", ");
  return rest ? `${shared}, and ${rest} to read` : shared;
}

/** The live walkthroughs teammates have open to everybody, one line each while they last. */
export function StartWalks() {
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

export function teamNewsLine(): string | null {
  const news = teamNews.value, groups = newTeamGroups.value, added = teamGroupUntold.value;
  const rest = news.pages.length || news.passages.length || news.replies.length || groups.length || added.length ? words(news, groups, added) : null;
  const { finds, wants } = teamWantNews.value, asked = wantNewsWords(finds, wants);
  // A page somebody found for the person is an answer to them, so it is said first; what others look for comes after the rest.
  if (!rest || !asked) return rest ?? asked;
  return finds.length ? `${asked}, and there is more from the team` : `${rest}. ${asked}`;
}
