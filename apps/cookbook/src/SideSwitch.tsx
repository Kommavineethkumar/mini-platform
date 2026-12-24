// "Yours" and "Shared": whose list or whose week is on screen. Only drawn in a team workspace.
import { Badge, Segmented } from "@mini/kit";
import type { Side } from "./PlanDialog";

export const SideSwitch = ({ label, side, onSide, toBuy = 0 }: { label: string; side: Side; onSide: (s: Side) => void; toBuy?: number }) => (
  <Segmented label={label} value={side} onChange={onSide} items={[
    { value: "yours", label: "Yours" }, { value: "shared", label: toBuy ? <>Shared<span class="to-buy"><Badge>{toBuy}</Badge><span class="sr-only"> to buy</span></span></> : "Shared" }]} />
);
