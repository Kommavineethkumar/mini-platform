// Whether Mini's Agent may look people up when the person asks it (core/lookup.ts), as one row under the list's More. Mini's own
// "Agents in this app" page shows the yeses an agent was given to change something, and a look needs none, so it has no row there.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";
import { call, explain } from "../client";

/** The row, once it is known how it stands. `close` puts the menu away, `say` tells what came of the press. */
export function useAgentRow(close: () => void, say: (text: string, o?: { kind?: "warn" }) => unknown): ComponentChildren {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { void call("people.agent.v1", undefined).then((r) => setOn(r.on)).catch(() => undefined); }, []);
  const turn = async () => {
    close();
    try {
      const now = (await call("people.agent.set.v1", { on: !on })).on;
      setOn(now);
      say(now ? "The Agent can look people up when you ask" : "The Agent no longer looks people up");
    } catch (e) { say(explain(e), { kind: "warn" }); }
  };
  return on !== null && <MenuItem icon="agent" check={on} sub={on ? "On, only when you ask it in a chat" : "Off"} onClick={() => void turn()}>Let the Agent look people up</MenuItem>;
}
