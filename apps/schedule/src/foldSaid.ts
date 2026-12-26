// What a folded line of the event dialog says about what is in it: how many are coming and who leads, and how much there is to talk
// about or what came of it. Pure (dialogLayout.ts has the order).
import { isEmpty, type Left } from "./cameOfIt";
import { YOU_LEAD } from "./turns";
import type { Turnout } from "./replies";
import type { TalkPoint } from "./talk";

const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

/** "3 coming, 1 no answer". While this person still owes an answer, that comes first. */
export function comingSaid(who: Turnout | null, led: string | null): string {
  const of = (answer: Turnout["people"][number]["answer"]) => who?.people.filter((p) => p.answer === answer).length ?? 0;
  const [yes, maybe, no, none] = [of("yes"), of("maybe"), of("no"), of(null)];
  return [who?.asks && "You have not answered", yes > 0 && `${yes} coming`, maybe > 0 && `${maybe} maybe`, no > 0 && `${no} can’t`, none > 0 && `${none} no answer`, led].filter(Boolean).join(", ");
}
export const leadSaid = (name: string, me: boolean, over: boolean): string => (me ? (over ? "you led" : YOU_LEAD.toLowerCase()) : `${name} ${over ? "led" : "leads"}`);

/** The name its section goes by (TalkView.tsx), and how much there is. */
export function talkSaid(points: readonly Pick<TalkPoint, "id" | "done">[], left: Left, over: boolean, /** Next steps that earlier times left open. */ carried = 0): { title: string; said?: string } {
  const came = new Set(left.outcomes.map((d) => d.point)), open = points.filter((p) => !p.done && !came.has(p.id)).length;
  const title = (over || points.length === 0) && (!isEmpty(left) || (over && points.length === 0)) ? "What came of it" : "What to talk about";
  const before = carried > 0 && `${count(carried, "step")} still open from before`;
  const said = isEmpty(left) ? [points.length > 0 && `${count(points.length, "point")}${open < points.length ? `, ${open} still open` : ""}`, before].filter(Boolean).join(", ")
    : [left.outcomes.length > 0 && `${left.outcomes.length} decided`, left.steps.length > 0 && count(left.steps.length, "next step"), open > 0 && `${open} not talked about`, before].filter(Boolean).join(", ");
  return { title, ...(said ? { said } : {}) };
}
