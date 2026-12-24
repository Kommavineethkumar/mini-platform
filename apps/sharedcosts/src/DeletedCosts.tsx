// "Recently deleted" of a shared group: the costs and payments that anybody in the team deleted, and the way back for everyone.
import { DeletedShared, type Gone } from "@mini/past";
import { useEffect, useReducer } from "preact/hooks";
import { dayInWords } from "./days";
import { type Desk, type GroupFull, minorOf } from "./shared";
import type { Kept, TeamGroups } from "./teamRooms";

export function DeletedCosts({ desk, team, group, place, onBack, onClose }: { desk: Desk; team: TeamGroups; group: GroupFull; place: string; onBack: (item: Gone<Kept>) => Promise<void>; onClose: () => void }) {
  const [, draw] = useReducer((n: number) => n + 1, 0), past = team.past(group.id);
  useEffect(() => past?.subscribe(() => draw(0)), [past]);
  // Its group is not shared any more: App says so.
  if (!past) return null;
  const describe = (value: Kept, of: string): { title: string; line?: string } => {
    const e = team.goneOut(group.id, of, value);
    return e ? { title: e.what, line: `${desk.say(minorOf(e.amount, e.currency), e.currency)}, ${dayInWords(e.date, desk.today)}` } : { title: typeof value.what === "string" && value.what ? value.what : "A payment" };
  };
  return <DeletedShared past={past} what="costs and payments" place={place} there={(of) => team.inRoom(group.id, of)} describe={describe} onBack={onBack} onClose={onClose} />;
}
