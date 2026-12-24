// A request that the team did not take on, under "Your requests" here and in "Ask another team": the task is gone, so there is nothing to open.
import { Badge, ListRow } from "@mini/kit";
import { REFUSED, refusedWords, type Refusal } from "./forms";

export function RefusedRow({ title, sub, no }: { title: string; sub: string; no: Refusal }) {
  return <li class="rf-no"><ListRow icon="x" wrap title={title} sub={<>{sub}<br />{refusedWords(no)}</>} trail={<Badge kind="neutral">{REFUSED}</Badge>} /></li>;
}
