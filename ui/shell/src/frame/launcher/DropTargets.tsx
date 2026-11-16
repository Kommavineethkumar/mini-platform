// The drop zones shown at the window's edges while a launcher tile is dragged (state/launcherArrange.ts `dropZones`).
// A pointer affordance only (`aria-hidden`): the same four targets are in each tile's arrange bar.
import { Icon } from "@mini/kit";
import { dropZones, type ArrangeOption, type ArrangeTarget } from "../../state/launcherArrange";
import { winH, winW } from "../../state/store";

export interface DropTargetsProps { options: ArrangeOption[]; over: ArrangeTarget | null }

export function DropTargets({ options, over }: DropTargetsProps) {
  const by = new Map(options.map((o) => [o.id, o]));
  return (
    <div class="lc-drops" aria-hidden="true">
      {dropZones(winW.value, winH.value).map((z) => {
        const o = by.get(z.id);
        if (!o) return null;
        return (
          <div key={z.id} class={`lc-drop${over === z.id ? " hot" : ""}${o.enabled ? "" : " off"}`} data-target={z.id} style={{ left: z.left, top: z.top, width: z.width, height: z.height }}>
            <span><Icon name={o.icon} size={16} />{o.enabled ? o.label : o.reason}</span>
          </div>
        );
      })}
    </div>
  );
}
