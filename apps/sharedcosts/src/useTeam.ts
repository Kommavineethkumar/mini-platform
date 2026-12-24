// The groups a team shares, for as long as the view is there. Null where Mini has no rooms to give: an older one.
import { mini, type MiniCollab } from "@mini/sdk";
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { did, through } from "./shared";
import { TeamGroups } from "./teamRooms";

export function useTeam(changed: () => void, tell: (text: string) => void): TeamGroups | null {
  const [, draw] = useReducer((n: number) => n + 1, 0), now = useRef({ changed, tell });
  now.current = { changed, tell };
  const [team] = useState(() => {
    const collab = (mini as { collab?: MiniCollab }).collab;
    return collab ? new TeamGroups({ cap: mini.cap, invoke: (action, input) => mini.call(action, input), collab, onActive: (cb) => mini.onActive(cb), changed: () => { draw(0); now.current.changed(); }, tell: (text) => now.current.tell(text), did }) : null;
  });
  useEffect(() => {
    if (!team) return;
    through(team);
    const stop = team.start();
    return () => { through(null); stop(); };
  }, [team]);
  return team;
}
