// What is new from the team, on the new tab page: one quiet line while there is something, and the way there. No line when everything
// was read or seen, outside a team, or in a private or an agent's tab (ui/Pages.tsx leaves it out there).
import { Icon } from "@mini/kit";
import { teamPageName } from "../core/teamPages";
import { newTeamGroups } from "../teamGroups";
import { laterSide } from "../teamPages";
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

export function StartTeam({ onAll }: { onAll(): void }) {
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
