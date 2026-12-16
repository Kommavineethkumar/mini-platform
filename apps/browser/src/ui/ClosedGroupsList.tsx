// "Recently closed groups" on the History page: one row per group closed today with 2 or more tabs, each with one Reopen button.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { ClosedGroupRow } from "../core/closed";
import { groupColor, groupNameLine } from "../core/sidebar";

/** At most this many rows show; older groups are still reachable from the sidebar's closed tabs and Shift+Cmd+T. */
export const CLOSED_GROUPS_SHOWN = 5;

const TIME = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });

/** `onReopen` brings the group back; its row stays disabled until that settles, so a second press cannot reopen it twice. */
export function ClosedGroupsList({ groups, onReopen }: { groups: readonly ClosedGroupRow[]; onReopen(id: string): Promise<void> }) {
  const [pending, setPending] = useState<string>();
  if (!groups.length) return null;
  const reopen = async (id: string) => {
    if (pending) return;
    setPending(id);
    try { await onReopen(id); } finally { setPending(undefined); }
  };
  return (
    <section aria-label="Recently closed groups">
      <div class="start-sec" style={{ margin: "var(--sp-15) 0" }}>Recently closed groups</div>
      {groups.slice(0, CLOSED_GROUPS_SHOWN).map((g) => {
        const name = groupNameLine(g.name) || "Group";
        const tabs = `${g.count} ${g.count === 1 ? "tab" : "tabs"}`;
        const color = groupColor(g.color);
        return (
          <div class="hist-row" key={g.id}>
            <span class="time num">{TIME.format(g.closedAt)}</span>
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "var(--r-pill)", flex: "none", background: color || "currentColor", opacity: color ? 1 : 0.4 }} />
            <span class="lnk" style={{ cursor: "default" }}>{name} · {tabs}</span>
            <Button size="sm" kind="ghost" busy={pending === g.id} disabled={!!pending && pending !== g.id}
              label={`Reopen group ${name}, ${tabs}`} onClick={() => void reopen(g.id)}>Reopen</Button>
          </div>
        );
      })}
    </section>
  );
}
