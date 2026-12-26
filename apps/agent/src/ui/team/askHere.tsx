// The way from a question the agent asked, or a plan it shows, to the team: a button on its card, and under it what teammates answer. Only this small part
// is loaded with an ordinary chat, and no room is opened before the person asks. docs/design/agent-shared-chats.md
import { Button } from "@mini/kit";
import type { VNode } from "preact";
import { useContext, useState } from "preact/hooks";
import { runMayShare } from "../../core/run-card";
import type { Reply } from "../../core/team/asks";
import { kindRefusal, placeRefusal } from "../../core/team/shared";
import type { Controller } from "../controller";
import { lazyModule } from "../lazy";
import { TeamDoor } from "./door";

const LazyAskTeam = lazyModule(() => import("./AskTeam").then((m) => m.AskTeam));

/** One thing the agent asks, as the card shows it. `id` is there when it asks several. */
export interface AskPart { id?: string; prompt: string; choices: readonly { id: string; label: string }[]; many: boolean; /** The card takes words. */ text: boolean }
export interface AskHere { /** For the card's row of buttons. */ button?: VNode; /** Under it: the form while it is open, and the answers. */ below?: VNode }

export function useAskHere(c: Controller | undefined, step: { id: string }, parts: readonly AskPart[], on: boolean, onUse: (part: AskPart, reply: Reply) => void, /** The one part is a plan; its `id` changes with its words. */ plan = false): AskHere {
  const door = useContext(TeamDoor), conv = c?.state?.conv;
  const [asking, setAsking] = useState(false), [fresh, setFresh] = useState<string>();
  if (!c || !door || !conv || !on || !door.scope.capabilities.canWrite || !door.scope.self?.id || kindRefusal(conv) || placeRefusal(conv, door.scope)
    || Object.values(c.state.runs).some((r) => r.conversationId === conv.id && !runMayShare(r))) return {};
  const asked = Object.entries(door.asks).filter(([, a]) => a.chat === conv.id && a.step === step.id && a.over === undefined);
  const left = parts.filter((p) => p.prompt && !asked.some(([, a]) => a.part === p.id));
  return {
    ...(left.length ? { button: <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setAsking(true)}>Ask {door.team}…</Button> } : {}),
    ...(asking || asked.length ? { below: <LazyAskTeam c={c} door={door} from={{ chat: conv.id, step: step.id }} parts={parts} left={left} asked={asked} asking={asking} plan={plan} fresh={fresh} onAsked={(id) => { setAsking(false); setFresh(id); }} onUse={onUse} /> } : {}),
  };
}
