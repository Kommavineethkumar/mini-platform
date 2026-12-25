// The trips a team shares, for as long as the view is there. Null where Mini has no rooms to give: an older one.
import { mini, type MiniCollab } from "@mini/sdk";
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { did, gone, through } from "./shared";
import { type TeamDeps, TeamTrips } from "./teamRooms";

export function useTeam(changed: () => void, tell: TeamDeps["tell"]): TeamTrips | null {
  const [, draw] = useReducer((n: number) => n + 1, 0), now = useRef({ changed, tell });
  now.current = { changed, tell };
  const [team] = useState(() => {
    const collab = (mini as { collab?: MiniCollab }).collab;
    return collab ? new TeamTrips({ cap: mini.cap, collab, invoke: (action, input) => mini.call(action, input), onActive: (cb) => mini.onActive(cb), changed: () => { draw(0); now.current.changed(); }, tell: (text, offer) => now.current.tell(text, offer), did, gone }) : null;
  });
  useEffect(() => {
    if (!team) return;
    through(team);
    const stop = team.start();
    return () => { through(null); stop(); };
  }, [team]);
  return team;
}
