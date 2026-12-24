// The name in an open widget's heading. What the person chose to show in it ("Website" in "My open tasks · Website") is a button that
// opens the same sheet as "Choose what it shows…" in the menu, so it is found by pressing the thing itself.
import "./choiceName.css";
import { canChoose, openChoices, titleParts, type ChoicePlace } from "../state/widgetOptions";
import type { SidebarWidget } from "../state/widgetsModel";

type Ref = Pick<SidebarWidget, "id" | "app" | "widget" | "input">;

/**
 * `still`: the words alone, for a heading that is folded. `drag`: the heading is one button already (it is what the card is held by), so
 * the choice is only marked (`data-choose`) for its press to look for; the keys have the menu there.
 */
export function ChoiceName({ w, title, place, still, drag, onOpen }: { w: Ref; title: string; place: ChoicePlace; still?: boolean; drag?: boolean; onOpen?: () => void }) {
  const { name, choice, said } = titleParts(w, title);
  if (still || !choice || !canChoose(w)) return <>{said}</>;
  return (
    <span class="cn" data-two={name ? "" : undefined}>
      {name && <span class="cn-n">{name}</span>}
      <span class="cn-c">
        {name && <span class="cn-dot"> · </span>}
        {drag ? <span class="cn-b" data-choose="" title="Choose what it shows">{choice}</span>
          : <button type="button" class="cn-b" aria-haspopup="dialog" aria-label={`${choice}, choose what it shows`} title="Choose what it shows" onClick={(e) => { e.stopPropagation(); onOpen?.(); openChoices(place, w.id); }}>{choice}</button>}
      </span>
    </span>
  );
}
