// Folder views (Labs): what stands behind the button beside the views: how the folder is grouped and sorted, how large its icons are, and
// whether every folder is shown the same way.
import type { ComponentChildren } from "preact";
import { Checkbox, Icon, IconButton, LinkButton, Popover, Range, Segmented } from "@mini/kit";
import { orderWords, type Order, type SortBy } from "../core";
import { SIZES, type GroupBy } from "./model";
import { LOOKS, type ViewsState } from "./useViews";

const GROUPS: { value: GroupBy; label: string }[] = [{ value: "none", label: "None" }, { value: "kind", label: "Kind" }, { value: "date", label: "Changed" }, { value: "size", label: "Size" }];
const ORDERS: { value: SortBy; label: string }[] = [{ value: "name", label: "Name" }, { value: "date", label: "Changed" }, { value: "size", label: "Size" }];
const Row = ({ name, children, end }: { name: string; children: ComponentChildren; end?: ComponentChildren }) => <div class="views-field"><div class="views-field-head"><span>{name}</span>{end}</div>{children}</div>;

export function ViewMenu({ views, order, narrow, plain, at, onClose }: { views: ViewsState; order: Order; narrow: boolean; plain: boolean; at: { x: number; y: number }; onClose: () => void }) {
  const { chosen, grouped } = views, shut = views.arranged().some((g) => !g.shut), looks = LOOKS.filter((l) => !narrow || l.id !== "columns");
  return <Popover x={at.x} y={at.y} width={316} role="dialog" modal label="Group, sort and view" onClose={onClose}>
    <div class="views-menu">
      {plain && <p class="views-note">What a search or a filter finds is shown as a list. The folder itself keeps what you choose here.</p>}
      {narrow && <Row name="View"><Segmented kind="choice" label="View" value={looks.some((l) => l.id === chosen.look) ? chosen.look : "list"} onChange={views.setLook} items={looks.map((l) => ({ value: l.id, label: <span class="views-choice"><Icon name={l.icon} size={13} />{l.label}</span> }))} /></Row>}
      <Row name="Group by" end={grouped && <LinkButton onClick={() => views.foldAll(shut)}>{shut ? "Fold all" : "Open all"}</LinkButton>}><Segmented kind="choice" label="Group by" value={chosen.group} onChange={views.setGroup} items={GROUPS} /></Row>
      <Row name="Sort by" end={<span class="views-order">{orderWords(order)}<IconButton icon={order.back ? "up" : "down"} size={13} label={`Turn round: ${orderWords({ ...order, back: !order.back })}`} onClick={() => views.setOrder({ ...order, back: !order.back })} /></span>}>
        <Segmented kind="choice" label="Sort by" value={order.by} onChange={(by) => views.setOrder({ by, back: false })} items={ORDERS} /></Row>
      {chosen.look === "icons" && <Row name="Icon size"><Range label="" ariaLabel="Icon size" min={SIZES.min} max={SIZES.max} step={SIZES.step} value={views.size} showValue={false} format={(v) => `${v} pixels wide`} onInput={views.setSize} /></Row>}
      <Checkbox checked={views.same} onChange={views.setSame} label="Same view in every folder" sub={views.same ? "What you change here changes all of them" : "Now each folder keeps its own"} />
    </div>
  </Popover>;
}
