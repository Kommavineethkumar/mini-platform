// Labs: X-ray, cut a site (browse.html#xray). The address field's mark for a page whose site has other sites cut: a
// shield and how many, which opens site information, where X-ray lists them with Uncut. Its own file, reading only the
// cut lists, so the address field does not load the engine calls. While this site's cuts are paused the shield is struck
// through and says so.
import { Icon } from "@mini/kit";
import { cutsFor, pageSiteOf } from "../core/cuts";
import type { Tab } from "../core/types";
import { settings } from "../state";
import { cuts, paused, privateCuts, privatePaused } from "../xrayCutsState";

/** The mark's words: "2 sites cut on news.test. Site information". */
export function cutMarkLabel(n: number, page: string, isPaused = false): string {
  return `${n} ${n === 1 ? "site" : "sites"} cut on ${page}${isPaused ? ", paused" : ""}. Site information`;
}

/** Nothing with the switch off, on a page that is not a web page, or when this site has nothing cut. */
export function CutMark({ tab, onOpen }: { tab: Tab; onOpen(el: HTMLElement): void }) {
  if (settings.value.labsXray !== true) return null;
  const page = pageSiteOf(tab.url);
  const n = new Set([...cutsFor(cuts.value, page), ...(tab.private ? cutsFor(privateCuts.value, page) : [])]).size;
  if (n === 0) return null;
  const isPaused = paused.value.includes(page) || (tab.private === true && privatePaused.value.includes(page));
  const label = cutMarkLabel(n, page, isPaused);
  return (
    <button type="button" class={`ask-mark cut-mark${isPaused ? " paused" : ""}`} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <span class={`ask-mark-p${isPaused ? " no" : ""}`}><Icon name="shield" size={12} /></span>
      <span>{n}</span>
    </button>
  );
}
