// A company's heading in the list, as a button: pressing it selects everyone from there, and pressing it again lets them go.
// It looks like any other heading until it is pointed at or has focus.
import type { Group } from "../core/order";
import type { RowPicks } from "./usePicks";
import { peopleSaid } from "./words";
import "./views.css";

export function GroupHead({ group, at, stop, picks, onFocus }: { group: Group; at: number; stop: boolean; picks: RowPicks; onFocus: () => void }) {
  const ids = group.everyone ?? [], all = picks.on && ids.every(picks.has);
  return (
    <button type="button" class="pp-head-pick" data-head={at} tabIndex={stop ? 0 : -1} aria-label={`${group.label}, ${all ? "unselect" : "select"} ${peopleSaid(ids.length)}`} onFocus={onFocus} onClick={() => picks.group(ids)}>
      <bdi>{group.label}</bdi><span class="pp-head-do" aria-hidden="true">{all ? "Unselect" : "Select"}</span>
    </button>
  );
}
