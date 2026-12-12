// Labs: X-ray, keep on (browse.html#xray). While the person keeps the outlines on in this tab (xrayKeepState.ts), the
// address field says so with an eye, so outlines on the page are never a mystery; pressing it opens site information,
// where "Keep on in this tab" is unticked. Reads only the kept set, so the address field loads no engine calls.
import { Icon } from "@mini/kit";
import { pageSiteOf } from "../core/cuts";
import type { Tab } from "../core/types";
import { settings } from "../state";
import { xrayKept } from "../xrayKeepState";

export const KEPT_MARK_LABEL = "X-ray outlines kept on in this tab. Site information";

/** Nothing with the switch off, on a page that is not a web page, in an Agent tab, or when this tab is not kept. */
export function KeptMark({ tab, onOpen }: { tab: Tab; onOpen(el: HTMLElement): void }) {
  if (settings.value.labsXray !== true || tab.agent) return null;
  if (!xrayKept.value.has(tab.id) || !pageSiteOf(tab.url)) return null;
  return (
    <button type="button" class="ask-mark xray-kept-mark" aria-label={KEPT_MARK_LABEL} title={KEPT_MARK_LABEL} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <span class="ask-mark-p"><Icon name="eye" size={12} /></span>
    </button>
  );
}
