// Follow a live card in the top bar (Labs: Live cards for websites, `labs.sitecards`): one card at a time, picked in a tab's menu.
// While it is followed the shell asks the Browser what the page says, as an open hover card does (siteCard.tsx), only less often. The
// page is never opened, woken or loaded for it. It leaves the band when the person stops it, its tab closes or turns private, the
// page has no card any more, the switch goes off, or after eight hours. While Mini is locked, presenting or its window is shared it is
// not drawn, and it comes back after. It is not kept across a restart.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { activityState, receiveActivity, shellActivities } from "../../state/islandActivities";
import { FOLLOW_ID, FOLLOW_MAX_MS, FOLLOW_MS, FOLLOW_OWNER, STOP_FOLLOW, FOLLOW_KEY, followActivity } from "../../state/followCard";
import { BROWSER_APP } from "../../state/labs";
import { labSiteCards } from "../../state/labSignals";
import { entries } from "../../state/sidebar";
import { domainOf, type SbEntry } from "../../state/sidebarModel";
import { SITE_CARD_ACTION, mayHaveLiveCard, readLiveCard } from "../../state/siteCard";
import { toast } from "../../state/store";
import { sidebarCommand, sidebarQuery } from "./commands";
import { liveCardsShown } from "./liveCardsShown";

/** The followed tab, by its row's id. */
export const followed = signal<{ id: string; since: number } | null>(null);
const row = (id: string): SbEntry | undefined => entries.value.find((e) => e.appId === BROWSER_APP && e.id === id);
/** Its row while it may still have a card; the band shows nothing without one. */
const followedRow = computed(() => { const f = followed.value, e = f && row(f.id); return e && mayHaveLiveCard(e, BROWSER_APP) ? e : null; });
export const isFollowed = (e: SbEntry): boolean => e.appId === BROWSER_APP && followed.value?.id === e.id;

const clear = (): void => { if (activityState.peek().items[FOLLOW_KEY]) receiveActivity({ v: 1, appId: FOLLOW_OWNER, op: "end", id: FOLLOW_ID, dismissAfterMs: 0 }); };
export function stopFollowing(): void { batch(() => { followed.value = null; clear(); }); }
/** Follow this tab's card, in place of any other. */
export function followCard(e: SbEntry): void {
  wireFollowCard();
  if (liveCardsShown.peek() && mayHaveLiveCard(e, BROWSER_APP)) followed.value = { id: e.id, since: Date.now() };
}

async function read(f: { id: string; since: number }): Promise<void> {
  const out = await sidebarQuery(BROWSER_APP, "action", { id: f.id, action: SITE_CARD_ACTION }).catch(() => null);
  const e = followedRow.peek();
  if (followed.peek() !== f || !e || !liveCardsShown.peek()) return;
  // No answer (the Browser is closed or busy) keeps what is there; the person's own look at the page is not hurried.
  if (!out || typeof out !== "object") return;
  const card = readLiveCard(out);
  if (!card) { stopFollowing(); toast("That page has no live card now, so it left the top bar."); return; }
  const now = Date.now();
  receiveActivity({ appId: FOLLOW_OWNER, ...followActivity(card, domainOf(e.url), now) }, now);
}

let wired = false;
/** Idempotent; wired on the first follow, so nobody else pays for it. */
function wireFollowCard(): void {
  if (wired) return;
  wired = true;
  shellActivities.set(FOLLOW_OWNER, (op, action) => {
    const e = followedRow.peek();
    if (op === "open" && e) void sidebarCommand(e, "activate");
    else if (op === "dismiss" || action === STOP_FOLLOW) stopFollowing();
  });
  effect(() => {
    const f = followed.value;
    if (!f) return;
    if (!labSiteCards.value || !followedRow.value) { untracked(stopFollowing); return; }
    if (!liveCardsShown.value) { untracked(clear); return; }
    let timer: ReturnType<typeof setTimeout> | undefined, live = true;
    const look = async () => {
      if (Date.now() - f.since >= FOLLOW_MAX_MS) { stopFollowing(); return; }
      if (!document.hidden) await read(f);
      if (live) timer = setTimeout(() => void look(), FOLLOW_MS);
    };
    untracked(() => void look());
    return () => { live = false; clearTimeout(timer); };
  });
}
