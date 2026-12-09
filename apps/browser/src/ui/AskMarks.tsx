// Labs, Ask from where it asked (browse.html#ask-where): the mark a task's yes leaves in the address. Its own file so the address
// field does not load the prompts. The rules are in core/askAnchor.ts; the answers in askWhere.ts.
import { Icon } from "@mini/kit";
import { askWhereOn, taskAnswersOf } from "../askWhere";
import { markLabel, markPermissions, permissionIcon } from "../core/askAnchor";

/**
 * Labs, Ask from where it asked: the mark a task's yes leaves in the address, one small icon per permission it allows (at most
 * three). It opens site information, where each can be stopped. Nothing with the switch off or when the task allows nothing.
 */
export function TaskMarks({ tabId, onOpen }: { tabId: string; onOpen(el: HTMLElement): void }) {
  if (!askWhereOn.value) return null;
  const perms = markPermissions(taskAnswersOf(tabId).filter((r) => r.decision === "allow").map((r) => r.permission));
  if (perms.length === 0) return null;
  const label = markLabel(perms);
  return (
    <button type="button" class="ask-mark" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      {perms.map((p) => <Icon key={p} name={permissionIcon(p)} size={12} />)}
    </button>
  );
}
