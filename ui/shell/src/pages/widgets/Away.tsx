// The placed widgets whose app is not in this workspace: neither the sidebar nor the top bar draws them, so this is where they are taken
// off. They take no place there, and come back by themselves with their app.
import { Button } from "@mini/kit";
import { rememberedName } from "../../state/widgetNames";
import { widgetsAway } from "../../state/widgets";
import { removeFromSidebarWithUndo, removeFromTopbarWithUndo } from "../../state/widgetsOff";
import type { GalleryWidget } from "../../state/widgetsModel";
import { AppIcon } from "../common/ui";
import "./mySets.css";

const PLACE = { sidebar: "the sidebar", topbar: "the top bar" } as const;

export function AwayWidgets({ widgets }: { widgets: GalleryWidget[] }) {
  const list = widgetsAway.value;
  if (!list.length) return null;
  return (
    <section class="wg-away" aria-labelledby="wg-away-h">
      <h3 id="wg-away-h">Waiting for their app</h3>
      <p class="muted">These come back when their app is here again. They take no place until then.</p>
      <div class="wg-side-list">
        {list.map(({ w, place }) => {
          const g = widgets.find((x) => x.appId === w.app && x.widget === w.widget), had = rememberedName(w);
          const app = g?.appName ?? had?.app, title = g?.title ?? had?.title ?? "A widget";
          const where = `${app ? `From ${app}` : "From an app that is not here"}, in ${PLACE[place]}`;
          return (
            <div class="wg-side-i" key={`${place}/${w.id}`} data-widget-away={place}>
              <AppIcon packId={w.app} icon={g?.icon} name={app ?? title} size={24} />
              <div class="wg-side-tx"><b>{title}</b><span class="muted">{where}</span></div>
              <Button size="sm" label={`Remove ${title} from ${PLACE[place]}`} onClick={() => (place === "sidebar" ? removeFromSidebarWithUndo : removeFromTopbarWithUndo)(w.id)}>Remove</Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
