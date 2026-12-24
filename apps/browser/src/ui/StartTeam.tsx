// The team's reading list and tab groups, on the new tab page: one quiet line while there is something new, and the way there. No line
// when everything was read or seen, outside a team, or in a private or an agent's tab (ui/Pages.tsx leaves it out there).
import { Icon } from "@mini/kit";
import { newTeamGroups } from "../teamGroups";
import { laterSide, newTeamPages } from "../teamPages";

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
/** What is new, in one line: a tab group by name while it is the only news of its kind, pages by their number. */
function words(pages: number, groups: readonly { name: string; by: { name: string } }[]): string {
  const [g] = groups, p = pages ? `${pages} new ${pages === 1 ? "page" : "pages"}` : "";
  if (!g) return `${p} on the team reading list`;
  const shared = groups.length === 1 ? `${g.by.name || "A teammate"} shared the tab group “${cut(g.name)}”` : `${groups.length} new tab groups from the team`;
  return p ? `${shared}, and ${p} to read` : shared;
}

export function StartTeam({ onAll }: { onAll(): void }) {
  const fresh = newTeamPages.value, groups = newTeamGroups.value;
  if (!fresh && !groups.length) return null;
  return (
    <div class="start-picks" data-flip-key="team-pages">
      <div class="start-picks-head">
        <button type="button" class="start-link lead" onClick={() => { laterSide.value = "team"; onAll(); }}>
          <Icon name="users" size={14} /><span dir="auto">{words(fresh, groups)}</span><Icon name="right" size={12} />
        </button>
      </div>
    </div>
  );
}
