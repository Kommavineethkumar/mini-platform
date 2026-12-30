// A request's four cells on the island's card, under the Tide lab (command.html#tide: "A request that needs your OK is
// different ... It shows the four-cell card and can only be answered or snoozed"; FLOWS NTF-10, whose gap is "Pending
// requests show Not now/Review instead of inline Don't allow/Allow once"). Round twenty-four gave a request's toast the
// card's Line form and an Approve in place beside it; the island's card still showed only the summary with Not now and
// Review. With Tide on, its request row now draws the same two lines ("What → Where", "Cost · Undo") under the summary,
// and offers Deny and Approve in place of Review, by the toast's own rule: only when every cell is known, the risk is
// below high, the card offers a once, the request is not a question, an install or an update, and nobody else may be
// looking (Glance-safe). Otherwise the row is as before, with Review.
//
// It only answers on the person's own press. Approve keeps the card's click-through guard (TRUST-SPEC 5.10): it stays
// disabled for CLICK_GUARD_MS after the card opens, after the request's cells change, and after another row moves it, so
// the click that opened the island can never land on it. At the press everything is read again (Tide still on, the
// request still waiting, nobody else looking, the same cells); if anything changed nothing is sent. Approve is a yes for
// this one time only (`allow_once`), never a lasting rule. Nothing here hides, snoozes, times or answers a request by itself.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { ApprovalRequest, Decision } from "@mini/types";
import { decideShown } from "../api/client";
import type { GlanceLine } from "../state/glanceModel";
import { glanceRequest } from "../state/glanceSafe";
import { glanceAudience } from "../state/glanceSafeStore";
import { labTide } from "../state/labSignals";
import { askSentence } from "../state/askWords";
import { failToast, livePending, requestAnswered, toast } from "../state/store";
import { cardFor, cardKey, decideRefusal, inPlace, type ApprovalCard } from "../state/trustModel";
import { useClickGuard } from "./ApprovalCard";
import { toastLine } from "./tideCells";
import { summaryShown } from "../state/summaryShown";

/** What the island's row shows when it may answer in place: the card it read and the two lines it draws. */
export interface IslandAnswer { card: ApprovalCard; line: GlanceLine }

/**
 * Whether the island's row for `r` may answer it in place, and with which cells. `tide`: the Tide lab is on. `shown`: the
 * row shows the request's own words (Glance-safe says nobody else may be looking). Undefined: the row keeps Review.
 */
export function islandAnswerOf(r: ApprovalRequest, tide: boolean, shown: boolean): IslandAnswer | undefined {
  if (!tide || !shown || r.status !== "pending") return undefined;
  if (r.kind === "question" || r.kind === "install" || r.kind === "update") return undefined;
  const card = cardFor(r);
  if (!inPlace(card)) return undefined;
  const line = toastLine(card);
  return line ? { card, line } : undefined;
}

/** Whether the island shows a request's own words now (not while someone else may be looking). */
const showsWords = (r: ApprovalRequest) => {
  const seen = glanceRequest({ summary: askSentence(r), actor: "", kindLabel: r.kind }, glanceAudience.peek());
  return seen.inPlace && !seen.reduced;
};

/**
 * Read again at the press: the request as the row showed it, while Tide is on, it is still waiting, nobody else may be
 * looking and its cells are the ones the row drew (`key`, `cardKey`). Undefined when any of that changed.
 */
export function stillAnswerable(id: string, key: string): ApprovalRequest | undefined {
  if (!labTide.peek()) return undefined;
  const r = livePending.peek().find((x) => x.id === id);
  if (!r || !showsWords(r)) return undefined;
  const a = islandAnswerOf(r, true, true);
  return a && cardKey(a.card) === key ? r : undefined;
}

/** Answer the request from the island, once, as the toast does: the host decides, then the list is read again. */
export async function islandDecide(id: string, key: string, d: Extract<Decision, "allow_once" | "deny">): Promise<boolean> {
  const r = stillAnswerable(id, key);
  if (!r) return false;
  try {
    await decideShown(r, d);
    await requestAnswered(r.id);
    toast(d === "deny" ? `Declined: ${summaryShown(r)}` : `Allowed once: ${summaryShown(r)}`, { icon: d === "deny" ? "x" : "check", private: true });
    return true;
  } catch (e) {
    const no = decideRefusal(e);
    if (no) toast(no.text, { icon: "warn" });
    else failToast(e);
    return false;
  }
}

/**
 * Deny and Approve on the island's row. Approve is guarded (TRUST-SPEC 5.10) from when the row appears, when its cells
 * change, when it moves to another place in the list (`place`) and when a Go to beside it comes or goes (`go`,
 * frame/tideAskGoTo.ts), so a press never lands on an Approve that slid under the pointer. Both are off while an answer
 * is on its way.
 */
export function IslandAnswerButtons({ r, answer, place, go = false }: { r: ApprovalRequest; answer: IslandAnswer; place: number; go?: boolean }) {
  const armed = useClickGuard(answer.card, place * 2 + (go ? 1 : 0));
  const [busy, setBusy] = useState(false);
  const key = cardKey(answer.card);
  const run = async (d: "allow_once" | "deny") => {
    if (busy || (d === "allow_once" && !armed)) return;
    setBusy(true);
    try { await islandDecide(r.id, key, d); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" disabled={busy} onClick={() => { void run("deny"); }}>Don't allow</Button>
      <Button size="sm" kind="primary" disabled={busy || !armed} onClick={() => { void run("allow_once"); }}>Allow once</Button>
    </>
  );
}
