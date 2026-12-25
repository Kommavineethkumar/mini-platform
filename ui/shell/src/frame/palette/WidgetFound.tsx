// Under the details of the first result: the one widget the typed words ask for ("bills due", "water"), live, though it was put nowhere
// (state/widgetAsked.ts says which). Its rows, buttons and box work as in the sidebar, and one button adds it. The results keep their
// order. Nothing is drawn until the widget has something to show, and nothing for a widget whose inside may not be shown now.
import { useMemo } from "preact/hooks";
import { Button } from "@mini/kit";
import type { WidgetData } from "@mini/types";
import { apps, failToast, toast } from "../../state/store";
import { audienceFilter } from "../../state/widgetAudience";
import { widgetsAtAGlance } from "../../state/widgetGlance";
import { widgetAskedFor, type AskedWidget } from "../../state/widgetAsked";
import { titleWithChoice } from "../../state/widgetOptions";
import { placeWidget, sidebarFull, sidebarHere, topbarFull, topbarWidgets, widgetStates } from "../../state/widgets";
import { instanceKey, TARGET_LABEL, type SidebarWidget } from "../../state/widgetsModel";
import { PeekBody } from "../TopbarPeek";
import { WidgetIcon } from "../widgetIcon";
import { useWidgetResting } from "./WidgetBeside";
import "./widgetFound.css";

export function WidgetFound({ q, onClose }: { q: string; onClose: () => void }) {
  const here = apps.value;
  const found = useMemo(() => widgetAskedFor(q, here), [q, here]);
  if (!found || !audienceFilter({}, found.def.privacy, "sidebar").interactive) return null;
  // One they have shows as they set it.
  const own = widgetsAtAGlance.value.find((w) => w.app === found.app && w.widget === found.def.id);
  const w = own ?? { id: `found:${found.app}/${found.def.id}`, app: found.app, widget: found.def.id };
  return <Found key={instanceKey(w.app, w.widget, w.input)} w={w} found={found} onClose={onClose} />;
}

function Found({ w, found, onClose }: { w: SidebarWidget; found: AskedWidget; onClose: () => void }) {
  const { here, on } = useWidgetResting(w);
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  const data = st?.data as WidgetData | null | undefined;
  // One that shows nothing until something is chosen is chosen where it is placed.
  const shows = on && !!data && st?.status !== "off" && !data.chosen?.ask;
  return (
    <div ref={here} data-testid="palette-widget-found">
      {shows && (
        <section class="pal-found-w" aria-label={`${found.def.title} widget`}>
          <div class="pal-found-w-h">
            <WidgetIcon app={w.app} widget={w.widget} size={16} />
            <h3>{titleWithChoice(w, found.def.title)}</h3>
            <AddIt found={found} />
          </div>
          <PeekBody w={w} beside onClose={onClose} />
        </section>
      )}
    </div>
  );
}

/** Adds it to the first place that takes it, the sidebar before the others. Nothing for one that is in the sidebar or the top bar. */
function AddIt({ found }: { found: AskedWidget }) {
  const { app, appName, def, placements } = found;
  if ([...sidebarHere.value, ...topbarWidgets.value].some((x) => x.app === app && x.widget === def.id)) return null;
  const to = placements.includes("sidebar") && !sidebarFull.value ? "sidebar" : placements.includes("topbar") && !topbarFull.value ? "topbar" : placements.includes("dashboard") ? "dashboard" : null;
  if (!to) return null;
  const add = () => {
    const sizes = def.sizes ?? ["m"], defaultSize = def.defaultSize ?? "m";
    const widget = { key: `${app}/${def.id}`, appId: app, appName, widget: def.id, title: def.title, description: def.description ?? "", sizes, defaultSize, placements, availability: "installed" as const, needsInput: false };
    placeWidget({ widget, target: to, size: defaultSize }).then((said) => toast(said, { icon: "check" }), (e) => failToast(e));
  };
  // The side is narrow, and the widget's name needs the room: the place is in the tip and the spoken name, and the notice says it.
  return <Button size="sm" icon="plus" title={TARGET_LABEL[to]} label={TARGET_LABEL[to]} onClick={add}>Add</Button>;
}
