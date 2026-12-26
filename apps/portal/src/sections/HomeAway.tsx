// Home: what about time away waits for a word from this person. Somebody asks them to cover, or whoever they had asked cannot. It is
// there until it is answered, and nothing shows otherwise. Everything else is in People, "Time away".
import { Button, LinkButton, Section } from "@mini/kit";
import { useSession } from "../session";
import { current, spanWords } from "../timeAway";
import { useTimeAway } from "../useTimeAway";
import { bare } from "../util";
import { Covering } from "./TimeAway";

export function HomeAway() {
  const s = useSession(), me = bare(s.me.user.id), { data, now } = useTimeAway(s), live = current(data?.away ?? [], now);
  const asks = live.filter((a) => a.cover && bare(a.cover.userId) === me && a.coverSeen === false);
  const open = live.filter((a) => bare(a.userId) === me && (a.coverDeclined || a.coverLeft)), first = open[0];
  if (!asks.length && !first) return null;
  return (
    <Section title="Time away" right={<Button size="sm" onClick={() => s.go("people", { view: "away" })}>See who is away</Button>}>
      {asks.length > 0 && <Covering rows={asks} now={now} />}
      {first && <div class="ta-row-warn"><span>{first.coverDeclined ? `${first.coverDeclined.name} cannot cover for you` : "Whoever covered for you can no longer do it"}, {spanWords(first, now)}.</span><LinkButton onClick={() => s.go("people", { view: "away" })}>Choose someone else</LinkButton></div>}
    </Section>
  );
}
