// Approve in the Island app's own presenter (Tide, command.html#tide; LABS-BUILT rounds fifty-six and fifty-eight, "Not
// built: Approve in the Island app's own presenter"). Round fifty-six gave the shell's own island card a request's four
// cells and Deny and Approve in place of Review, by the toast's rule. When the Island app presents the island the shell's
// card is not drawn: the app gets the list in `island.state`, where waiting requests are one "Needs you" entry that only
// opens the Requests page. With Tide on, when that entry is one request that may be answered in place (the same rule:
// every cell known, risk below high, a once offer, not a question, install or update, nobody else may be looking, Mini not
// locked or presenting), the entry the app gets carries the cells ("What → Where" as its subtitle, Cost and Undo as rows)
// and two actions, Deny and Approve. Several waiting requests stay one count that opens the Requests page.
//
// It only answers on the person's own press, and the shell keeps the guard, not the app: Approve is sent disabled until the
// entry has been shown, unchanged and in the same place in the list, for CLICK_GUARD_MS, and the card has been open that long
// (TRUST-SPEC 5.10). The shell checks the same again when the press arrives, reads the request again (Tide on, still
// waiting, the same request the entry named, the same cells) and sends nothing if any of that changed. Approve is a yes for
// this one time only (`allow_once`). Nothing here hides, snoozes, times or answers a request by itself.
import { signal } from "@preact/signals";
import type { PresentedActivity } from "@mini/sdk/island";
import type { ApprovalRequest } from "@mini/types";
import { labTide } from "../../state/labSignals";
import { glanceRequest } from "../../state/glanceSafe";
import { glanceAudience } from "../../state/glanceSafeStore";
import { audienceContext } from "../../state/audience";
import { islandEntries, livePending } from "../../state/store";
import { CLICK_GUARD_MS, UNDO_GLYPH, cardKey } from "../../state/trustModel";
import { islandAnswerOf, islandDecide } from "../tideIsland";

/** The waiting requests' entry (`requestEntry` in state/island.ts, as an old-style activity). */
export const REQUESTS_KEY = "core.requests/@island";
export const TIDE_DENY = "tide.deny";
export const TIDE_APPROVE = "tide.approve";

/** What the last list offered: the request, its cells (`card`) and its place in the list (`at`). */
interface Offer { id: string; card: string; place: number }
const same = (a: Offer | null, b: Offer | null) => !!a && !!b && a.id === b.id && a.card === b.card && a.place === b.place;

let offered: Offer | null = null;
/** What the app was last sent with Deny and Approve, and since when. */
let shown: (Offer & { at: number }) | null = null;
let cardOpen = false;
let openAt = 0;
const busy = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Moves when a guard ends (or restarts), so whatever reads `tideAnswerItems` sends the list again. */
const guardClock = signal(0);

/** Nobody else may be looking and Mini is neither locked nor presenting: the request's own words may show. */
function showsWords(r: ApprovalRequest): boolean {
  const ctx = audienceContext.value;
  if (ctx.locked || ctx.presenting) return false;
  const seen = glanceRequest({ summary: r.summary, actor: "", kindLabel: r.kind }, glanceAudience.value);
  return seen.inPlace && !seen.reduced;
}

/** Whether Approve may act now: what was sent is what is offered, for long enough, and the card has been open long enough. */
export function tideGuardArmed(now = Date.now()): boolean {
  return !!shown && same(shown, offered) && now - shown.at >= CLICK_GUARD_MS && cardOpen && now - openAt >= CLICK_GUARD_MS;
}

function arm(now: number) {
  clearTimeout(timer);
  timer = undefined;
  if (!shown || !cardOpen) return;
  const end = Math.max(shown.at, openAt) + CLICK_GUARD_MS;
  if (end > now) timer = setTimeout(() => { timer = undefined; guardClock.value++; }, end - now + 10);
}

/**
 * The list for the Island app with the waiting request's cells and its Deny and Approve, when Tide is on and the one
 * request may be answered in place; otherwise the list as it is. Reads signals: an effect that calls it follows every change.
 */
export function tideAnswerItems(items: PresentedActivity[], now = Date.now()): PresentedActivity[] {
  void guardClock.value;
  offered = null;
  if (!labTide.value) return items;
  const place = items.findIndex((a) => a.key === REQUESTS_KEY && !a.endedAt && !!a.legacy?.requestId);
  if (place < 0) return items;
  const entry = items[place];
  const requestId = entry?.legacy?.requestId;
  if (!entry || !requestId) return items;
  const r = livePending.value.find((x) => x.id === requestId);
  if (!r || !showsWords(r)) return items;
  const answer = islandAnswerOf(r, true, true);
  if (!answer) return items;
  offered = { id: r.id, card: cardKey(answer.card), place };
  const { line } = answer;
  const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join("")}…` : s);
  const out = [...items];
  out[place] = {
    ...entry,
    subtitle: cut(`${line.what} → ${line.where}`, 120),
    expanded: { rows: [{ label: "Cost", value: cut(line.cost, 80) }, { label: "Undo", value: cut(`${UNDO_GLYPH[line.undoState]} ${line.undo}`, 80) }] },
    actions: [{ id: TIDE_DENY, label: "Deny" }, { id: TIDE_APPROVE, label: "Approve", ...(tideGuardArmed(now) ? {} : { disabled: true }) }],
  };
  return out;
}

/** The list was sent to the app: a new or changed offer (another request, other cells, another place) starts its guard. */
export function noteTidePushed(now = Date.now()): void {
  if (!offered) { shown = null; arm(now); return; }
  if (!same(shown, offered)) shown = { ...offered, at: now };
  arm(now);
}

/** The Island app's card opened or closed (`island.dock` taller than the pill). Opening starts the guard again. */
export function tideCardOpen(open: boolean, now = Date.now()): void {
  if (open === cardOpen) return;
  cardOpen = open;
  if (open) openAt = now;
  arm(now);
  guardClock.value++;
}

/** The app was (re)loaded and draws afresh: every guard starts again. */
export function resetTideGuard(): void {
  shown = null;
  cardOpen = false;
  openAt = 0;
  clearTimeout(timer);
  timer = undefined;
  guardClock.value++;
}

/**
 * What the Island app reported for the waiting request's Deny or Approve. Null when it is not one of them (the caller routes
 * it as before). Read again at the press: nothing is sent once Tide is off, the entry no longer names the request the app
 * was shown, its cells or place changed, Approve's guard is still running, or an answer is already on its way.
 */
export function routeTideAnswer(op: string, key: string, action: string | undefined, now = Date.now()): "ok" | "ignored" | null {
  if (key !== REQUESTS_KEY || op !== "action" || (action !== TIDE_DENY && action !== TIDE_APPROVE)) return null;
  if (!labTide.peek() || !shown || !same(shown, offered)) return "ignored";
  const entry = islandEntries.peek().find((e) => e.appId === "core.requests");
  if (!entry || entry.requestId !== shown.id) return "ignored";
  // The request and its cells as they are now, not as the last list had them.
  const id = shown.id;
  const r = livePending.peek().find((x) => x.id === id);
  const answer = r && showsWords(r) ? islandAnswerOf(r, true, true) : undefined;
  if (!answer || cardKey(answer.card) !== shown.card) return "ignored";
  if (action === TIDE_APPROVE && !tideGuardArmed(now)) return "ignored";
  if (busy.has(id)) return "ignored";
  busy.add(id);
  void islandDecide(id, shown.card, action === TIDE_APPROVE ? "allow_once" : "deny").finally(() => { busy.delete(id); });
  return "ok";
}

/** Stop the guard's timer (the host unmounts) and forget everything (tests). */
export function stopTideGuard(): void {
  resetTideGuard();
  offered = null;
  busy.clear();
}
