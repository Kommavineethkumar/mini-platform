// Flows TAB-33 and TAB-11: a closed tab in the sidebar (the Earlier fold, a past hour of the ribbon) and the two ways back,
// one tab or a whole hour. Both go to the Browser as `sidebar.activate` on the `closed:` entry, which reopens through its
// Shift+Cmd+T path (apps/browser/src/sidebar.ts `closedCommand`); the row leaves at once and the Browser republishes.
// The pure parts are state/sidebarHistory.ts.
import "./history.css";
import { announce } from "../../state/announce";
import { hideOptimistically } from "../../state/sidebar";
import { clockLabel, closedAtOf } from "../../state/sidebarHistory";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { sidebarCommand } from "./commands";
import { EntryIcon } from "./rows";

/** Reopen one closed tab: the Browser comes forward with it. */
export function reopenClosedRow(e: SbEntry) {
  hideOptimistically(e);
  announce(`Reopened ${e.title}`);
  void sidebarCommand(e, "activate");
}

/** Reopen every closed tab of an hour in one go (the most recently closed ends up in front). Nothing to do for none. */
export function reopenClosedRows(list: readonly SbEntry[], hour: string, stillHere: () => boolean): number {
  const [first, ...rest] = list;
  if (!first) return 0;
  for (const e of list) hideOptimistically(e);
  // Only count distinct live IDs in this command's receipt. They do not identify the original closed rows.
  const report = (reply: unknown) => {
    if (!stillHere()) return;
    const result = reply && typeof reply === "object" && "ok" in reply && reply.ok === true && "ids" in reply ? reply.ids : null;
    const ids = Array.isArray(result) && result.length > 0 && result.length <= list.length &&
      result.every((id: unknown) => typeof id === "string" && id.trim() === id && id.length > 0 && !id.startsWith("closed:")) &&
      new Set(result).size === result.length ? result : null;
    const said = ids?.length === list.length ? `Reopened ${ids.length} ${ids.length === 1 ? "tab" : "tabs"} from ${hour}.`
      : ids ? `Reopened ${ids.length} of ${list.length} tabs from ${hour}. The rest could not be confirmed.`
        : "Could not confirm which tabs reopened. Check your open tabs.";
    toast(said, { icon: ids ? "history" : "warn", private: true });
    announce(said);
  };
  void sidebarCommand(first, "activate", rest.length ? { ids: list.map((e) => e.id) } : {}).then(report, () => report(null));
  return list.length;
}

/**
 * A closed tab: its icon, title and when it closed. The whole row is one button that reopens it; in a past hour it says
 * Restore. Its name says it is closed, so a list read aloud never mistakes it for an open tab.
 */
export function ClosedRow({ e, restore = false }: { e: SbEntry; restore?: boolean }) {
  const time = clockLabel(closedAtOf(e));
  const label = `${restore ? "Restore" : "Reopen"} ${e.title}, closed at ${time}`;
  return (
    <div class="sb-item sb-closed" data-closed={keyOf(e)}>
      <button type="button" class="sb-r dim" aria-label={label} title={label} onClick={() => reopenClosedRow(e)}>
        <EntryIcon e={e} size={16} />
        <span class="t" data-cut-tip="">{e.title}</span>
        <span class="sb-right">
          <span class="sb-meta hx num">{time}</span>
          {restore && <span class="sb-hist-act" aria-hidden="true">Restore</span>}
        </span>
      </button>
    </div>
  );
}

/** Today's closed tabs under one small heading, newest first (the Earlier fold of each layout). */
export function ClosedToday({ list }: { list: readonly SbEntry[] }) {
  if (!list.length) return null;
  return (
    <div class="sb-closed-list">
      <div class="sb-sechead">Closed today</div>
      {list.map((e) => <ClosedRow key={keyOf(e)} e={e} />)}
    </div>
  );
}
