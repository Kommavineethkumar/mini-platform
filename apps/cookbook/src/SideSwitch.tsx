// "Yours" and the workspace's or project's name: whose list or whose week is on screen. Only drawn in a team workspace.
import { Badge, Segmented } from "@mini/kit";
import type { Side } from "./PlanDialog";

export const SideSwitch = ({ label, place, side, onSide, toBuy = 0 }: { label: string; place: string; side: Side; onSide: (s: Side) => void; toBuy?: number }) => (
  <Segmented label={label} value={side} onChange={onSide} items={[
    { value: "yours", label: "Yours" }, { value: "shared", label: <><span class="side-place">{place}</span>{toBuy > 0 && <span class="to-buy"><Badge>{toBuy}</Badge><span class="sr-only"> to buy</span></span>}</> }]} />
);
