// The apps of a place you have been, side by side as they stood (TrailButtons.tsx, switcher/Switcher.tsx). A page of Mini has its own mark.
import { AppIcon, Icon } from "@mini/kit";
import { api } from "../api/client";
import { categoryIcon } from "../state/launcher";
import { CORE } from "../state/layout";
import { pageIcon } from "../state/pages";
import { appById } from "../state/store";
import type { Stop } from "../state/trailModel";

export function StopIcons({ s, size = 16 }: { s: Stop; size?: number }) {
  return (
    <span class="stop-icons" aria-hidden="true">
      {s.panes.map((p) => {
        const a = appById.value.get(p.appId);
        return p.appId === CORE ? <Icon key={p.item} name={pageIcon(p.viewId)} size={size} /> : <AppIcon key={p.item} src={api.iconUrl(p.appId)} size={size} fallback={a ? categoryIcon(a) : "box"} />;
      })}
    </span>
  );
}
