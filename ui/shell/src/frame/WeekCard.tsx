// On Home, in a workspace or project: how the week went, as a teammate shared it, until this person has read it. When it shows is
// state/weekRecapStore.ts; HomeGoals.tsx asks for it, since the recaps come with the goals.
import { Button, Icon, agoInline } from "@mini/kit";
import { placeName } from "../state/starters";
import { dayFromKey } from "../state/starterSets";
import { now } from "../state/sidebar";
import { weekName } from "../state/storySoFar";
import { gotRecap, newRecap, openWeek } from "../state/weekRecapStore";
import { keepHomeFocus } from "./NextThingCard";
import { WeekLines, isLong } from "./WeekLines";
import { useHomeCard } from "./homeMoves";
import "./week.css";

const MOST = 3;
/** `quiet`: words and titles are held back, because Mini is locked or the person is presenting. */
export function WeekCard({ quiet }: { quiet: boolean }) {
  const it = newRecap.value;
  useHomeCard("week", it && `${it.scope.key} ${it.recap.week}`, quiet);
  if (!it || quiet) return null;
  const { scope, recap } = it, start = dayFromKey(recap.week)?.getTime() ?? now.value;
  return (
    <section class="week-told" data-home-card="week" aria-labelledby="week-told-title">
      <div class="week-top">
        <span class="week-mark"><Icon name="cal" size={18} /></span>
        <div class="week-head"><h2 id="week-told-title">{weekName(start, now.value)} in {placeName(scope)}</h2><p>Shared by {recap.by}, {agoInline(recap.at)}</p></div>
      </div>
      <WeekLines recap={recap} scope={scope} most={MOST} />
      <div class="week-acts">
        <Button size="sm" onClick={() => openWeek(scope, recap.week)}>{isLong(recap, MOST) ? "Read all of it" : "Open the recap"}</Button>
        <Button size="sm" kind="ghost" label="Got it: how the week went" onClick={() => { gotRecap(); keepHomeFocus(); }}>Got it</Button>
      </div>
    </section>
  );
}
