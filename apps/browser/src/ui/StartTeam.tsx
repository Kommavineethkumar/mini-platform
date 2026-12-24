// The team's reading list, on the new tab page: one quiet line while there is something new on it, and the way there. No line when
// everything was read, outside a team, or in a private or an agent's tab (ui/Pages.tsx leaves it out there).
import { Icon } from "@mini/kit";
import { laterSide, newTeamPages } from "../teamPages";

export function StartTeam({ onAll }: { onAll(): void }) {
  const fresh = newTeamPages.value;
  if (!fresh) return null;
  return (
    <div class="start-picks" data-flip-key="team-pages">
      <div class="start-picks-head">
        <button type="button" class="start-link lead" onClick={() => { laterSide.value = "team"; onAll(); }}>
          <Icon name="users" size={14} />{`${fresh} new ${fresh === 1 ? "page" : "pages"} on the team reading list`}<Icon name="right" size={12} />
        </button>
      </div>
    </div>
  );
}
