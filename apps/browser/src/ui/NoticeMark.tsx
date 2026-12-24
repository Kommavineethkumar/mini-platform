// Labs, Say no to cookie notices (docs/design/cookie-notices.md): the hand in the address field that says Mini answered this page's
// notice. It opens site information, where the notice can be brought back. Gone with the next page.
import { Icon } from "@mini/kit";
import { SAID_NO } from "../core/noticeText";
import { noticeMark } from "../noticesLab";

export function NoticeMark({ tabId, onOpen }: { tabId: string; onOpen(el: HTMLElement): void }) {
  if (!noticeMark(tabId)) return null;
  const label = `${SAID_NO}. Site information`;
  return (
    <button type="button" class="ask-mark notice-mark" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <span class="ask-mark-p"><Icon name="hand" size={12} /></span>
    </button>
  );
}
