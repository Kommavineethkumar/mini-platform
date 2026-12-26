// A small picture of the window with its bars one way or another: the panes that are open now at their widths, with their apps' icons,
// and the sidebar at its width. It follows the window as it changes. Drawn, not a copy of the pages: several stand side by side.
import { AppIcon, Icon } from "@mini/kit";
import { categoryIcon } from "../../state/launcher";
import { api } from "../../api/client";
import type { BarSet } from "../../state/barsModel";
import { CORE, columnSlots, type Mode } from "../../state/layout";
import { slotWeights } from "../../state/savedLayouts";
import { appById, layout, maxPanes, winW } from "../../state/store";
import { pageIcon } from "../../state/pages";

const ROWS = [72, 88, 60, 80];
export function BarsPicture({ s }: { s: BarSet }) {
  const l = layout.value, n = Math.min(l.mode, maxPanes.value) as Mode, slots = columnSlots(l, n), weights = slotWeights(l, n);
  const share = s.side === "full" ? Math.min(34, Math.max(15, (s.width / Math.max(900, winW.value)) * 100)) : 0;
  return (
    <span class="bars-pic" data-side={s.side} data-top={s.top} style={share ? { "--bars-side": `${share}%` } : undefined} aria-hidden="true">
      <span class="bars-side"><i class="bars-dot" />{ROWS.map((w, k) => <i key={k} style={{ "--w": `${w}%` }} />)}</span>
      <span class="bars-rest">
        <span class="bars-top"><i /><i /><b /><i /><i /></span>
        <span class="bars-panes" style={{ gridTemplateColumns: Array.from({ length: n }, (_, k) => `${weights[k] ?? 1}fr`).join(" ") }}>
          {Array.from({ length: n }, (_, k) => {
            const i = slots[k], a = i ? appById.value.get(i.appId) : undefined;
            return <span key={k} class="bars-pane">{i && (i.appId === CORE || !a ? <Icon name={pageIcon(i.viewId)} size={14} /> : <AppIcon src={api.iconUrl(a.id)} size={18} fallback={categoryIcon(a)} />)}</span>;
          })}
        </span>
      </span>
    </span>
  );
}
