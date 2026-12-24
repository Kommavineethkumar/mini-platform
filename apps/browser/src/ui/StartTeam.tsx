// What is new from the team, for the new tab page (ui/StartUpdates.tsx): one line while there is something, null when everything was
// read or seen, or outside a team.
import { teamPageName } from "../core/teamPages";
import { newTeamGroups } from "../teamGroups";
import { teamNews } from "../teamPassages";

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const many = (n: number, what: string) => `${n} new ${what}${n === 1 ? "" : "s"}`;
/** What is new, in one line: a tab group or a passage by name while it is the only news, the rest by their number. */
function words({ pages, passages }: typeof teamNews.value, groups: readonly { name: string; by: { name: string } }[]): string {
  const [g] = groups, [p] = passages;
  if (!g && !pages.length && p && passages.length === 1) return `${p.passage.by.name || "A teammate"} points out a passage in “${cut(teamPageName(p.page))}”`;
  const list = [pages.length ? many(pages.length, "page") : "", passages.length ? many(passages.length, "passage") : ""].filter(Boolean).join(" and ");
  if (!g) return `${list} on the team reading list`;
  const shared = groups.length === 1 ? `${g.by.name || "A teammate"} shared the tab group “${cut(g.name)}”` : `${groups.length} new tab groups from the team`;
  return list ? `${shared}, and ${list} to read` : shared;
}

export function teamNewsLine(): string | null {
  const news = teamNews.value, groups = newTeamGroups.value;
  return news.pages.length || news.passages.length || groups.length ? words(news, groups) : null;
}
