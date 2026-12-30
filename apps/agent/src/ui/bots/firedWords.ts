// What came of "Run now" on a bot's own schedule, in words. Nothing here goes round what kept it from running. Pure.
import type { BotTriggerOutput } from "../../core/types";

const NOT_RUN: Record<string, string> = {
  queued: "It waits for your Start on the Work page.",
  waits_for_owner: "It waits for your Start on the Work page.",
  not_accepted: "Not run: its work rules take no scheduled work. You can change them in its settings.",
  circuit_open: "Not run: it stopped by itself after failing several times. Reset it in its settings first.",
  dead_letters_full: "Not run: it has used its runs for this hour. Try again later.",
  disabled: "Not run: this schedule is paused.",
  not_found: "Not run: this schedule is no longer there.",
  duplicate: "It has already run.",
  error: "It could not run. Activity in its settings says why.",
};

export function firedWords(r: Partial<BotTriggerOutput> | undefined): { ok: boolean; text: string } {
  if (r?.fired) {
    if (r.status === "error") return { ok: false, text: "It ran, but something went wrong. Its run in the chat says what." };
    return { ok: true, text: r.status === "waiting" ? "It waits for your answer in the chat." : r.status === "stopped" ? "It was stopped." : "Done. Its answer is in the chat." };
  }
  const why = r?.reason ?? "";
  if (why === "rate_limited") return { ok: false, text: r?.deadLetterId ? "Not run: it has used its runs for this hour. It is kept under Activity in its settings, to try again." : "Not run: it has used its runs for this hour. Try again later." };
  return { ok: why === "queued" || why === "waits_for_owner" || why === "duplicate", text: NOT_RUN[why] ?? "It did not run." };
}
