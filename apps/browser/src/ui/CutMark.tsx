// Labs: X-ray, cut a site (browse.html#xray). The address field's mark for a page whose site has other sites cut: a
// shield and how many, which opens its quick view (ui/CutQuick.tsx: what the cuts stopped, and turning them off for this
// site), and from there site information, where X-ray lists them with Uncut. Its own file, reading only the
// cut lists, so the address field does not load the engine calls. While this site's cuts are paused the shield is struck
// through and says so. Sites cut on every site count here too, on every site where they hold, so not where they are let
// through. Once the page has loaded, the label also says how many of its requests to them didn't go through
// (core/xrayStopped.ts, read by xrayCuts.ts on load): counts only, gone with the page.
import { Icon } from "@mini/kit";
import { cutsFor, everywhereFor, letThroughFor, pageSiteOf } from "../core/cuts";
import type { Tab } from "../core/types";
import { settings } from "../state";
import { stoppedMarkPart } from "../core/xrayStopped";
import { QUICK_LABEL } from "../core/xrayQuick";
import { cuts, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused, stopped } from "../xrayCutsState";

/** The mark's words: "2 sites cut on news.test. Cuts on this page", "3 sites cut on news.test, 2 of them on every site…".
 *  A press opens the quick view (ui/CutQuick.tsx), which leads on to site information. */
export function cutMarkLabel(n: number, page: string, isPaused = false, everywhereN = 0, stoppedN = 0): string {
  const all = everywhereN > 0 ? (n === 1 ? ", on every site" : `, ${everywhereN} of them on every site`) : "";
  return `${n} ${n === 1 ? "site" : "sites"} cut on ${page}${all}${isPaused ? ", paused" : stoppedMarkPart(stoppedN)}. ${QUICK_LABEL}`;
}

/** Nothing with the switch off, on a page that is not a web page, or when this site has nothing cut. */
export function CutMark({ tab, onOpen }: { tab: Tab; onOpen(el: HTMLElement): void }) {
  if (settings.value.labsXray !== true) return null;
  const page = pageSiteOf(tab.url);
  if (!page) return null;
  const allowed = [...cutsFor(letThrough.value, page), ...(tab.private ? cutsFor(privateLetThrough.value, page) : [])];
  const all = letThroughFor(everywhereFor([...new Set([...everywhere.value, ...(tab.private ? privateEverywhere.value : [])])], page).applied, allowed).applied;
  const own = [...cutsFor(cuts.value, page), ...(tab.private ? cutsFor(privateCuts.value, page) : [])];
  const n = new Set([...own, ...all]).size;
  if (n === 0) return null;
  const isPaused = paused.value.includes(page) || (tab.private === true && privatePaused.value.includes(page));
  const counted = stopped.value[tab.id];
  const label = cutMarkLabel(n, page, isPaused, all.length, counted && counted.page === page ? counted.total : 0);
  return (
    <button type="button" class={`ask-mark cut-mark${isPaused ? " paused" : ""}`} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <span class={`ask-mark-p${isPaused ? " no" : ""}`}><Icon name="shield" size={12} /></span>
      <span>{n}</span>
    </button>
  );
}
