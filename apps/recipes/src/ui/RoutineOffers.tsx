// The Routines tab with nothing in it: up to three recipes that suit a schedule, each one press from its routine sheet with the
// days and time filled in (`suggested`), and the way to all the others.
import { Button, Empty, Icon } from "@mini/kit";
import type { Recipe } from "../core";
import { scheduleThese, usesAgent } from "../gallery";
import { scheduleWords } from "../routineWords";
import { watchesPage } from "../watchPage";
import type { ActionInfo } from "./api";
import { useLab } from "./useLab";

export function RoutineOffers({ recipes, actions, onOffer, onBrowse }: { recipes: readonly Recipe[]; actions: readonly ActionInfo[]; onOffer: (r: Recipe) => void; onBrowse: () => void }) {
  const watching = useLab("labsPageWatch");
  const offers = scheduleThese({ recipes: watching ? recipes : recipes.filter((r) => !watchesPage(r)), actions, routines: [] });
  if (!offers.length) return <Empty icon="clock" title="No routines yet" sub="Open a recipe and choose “Make it a routine” to run it on a schedule while Mini is open." action={<Button kind="primary" icon="wand" onClick={onBrowse}>Browse recipes</Button>} />;
  return (
    <Empty icon="clock" title="No routines yet" sub="A routine runs a recipe by itself while Mini is open. Choose one to set its days and time."
      action={<div class="rc-offers">
        <ul class="pk">
          {offers.map((r) => (
            <li key={r.id}>
              <button type="button" class="pk-row" onClick={() => onOffer(r)}>
                <span class="pk-what"><span class="pk-t">{r.title}</span><span class="pk-d">{r.suggested && scheduleWords(r.suggested)}{usesAgent(r) ? ". Uses the Agent" : ""}</span></span>
                <Icon name="right" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <Button kind="ghost" icon="wand" onClick={onBrowse}>Browse recipes</Button>
      </div>} />
  );
}
