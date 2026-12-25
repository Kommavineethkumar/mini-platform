// One line in the sidebar's widget block while the person has chosen no widget: a ready-made set, one press to add it (with Undo) and
// one to send it away for good (state/widgetOffer.ts says which set and when).
import { useEffect } from "preact/hooks";
import { Icon } from "@mini/kit";
import { momentKnown } from "../../state/moments";
import { toast } from "../../state/store";
import { andList } from "../../state/widgetSets";
import { hasOwnWidgets, offeredSet, settleWidgetOffer, takeOffer } from "../../state/widgetOffer";
import { removeAllFromSidebar } from "../../state/widgets";

export function WidgetOffer() {
  // Somebody who has a widget of their own knows how: an empty block later is their choice, not a question.
  const own = hasOwnWidgets.value;
  useEffect(() => { if (own) settleWidgetOffer(); }, [own]);
  const o = offeredSet.value;
  if (!o) return null;
  const names = andList(o.widgets.map((w) => w.title));
  // The line leaves when it is answered: a keyboard that was on it goes to the block's own add button.
  const moveOn = (e: Event) => {
    const el = e.currentTarget as HTMLElement;
    if (el === document.activeElement) el.closest(".sb-widgets")?.querySelector<HTMLElement>(".sw-head .sw-plus, :scope > .sw-add")?.focus();
  };
  const add = (e: Event) => {
    moveOn(e);
    const ids = takeOffer(o);
    if (ids.length) toast(`${names} are in the sidebar.`, { icon: "check", action: "Undo", undo: true, onAction: () => removeAllFromSidebar(ids) });
  };
  // A no is about widgets, so the one tip that would offer another stays away too.
  const no = (e: Event) => { moveOn(e); settleWidgetOffer(); momentKnown("widget"); };
  return (
    <div class="sw-offer">
      <button type="button" class="sw-add" onClick={add} title={`Adds ${names}`}><Icon name="plus" size={13} /><span class="t">Add {o.widgets.length} widgets: {o.title}</span></button>
      <button type="button" class="sw-plus" aria-label="No, thanks" title="No, thanks" onClick={no}><Icon name="x" size={12} /></button>
    </div>
  );
}
