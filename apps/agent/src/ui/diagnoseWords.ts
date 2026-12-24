// The words of "What went wrong?" (Diagnose.tsx). Pure: no storage, no model, no time.
import { costPhrase, money, previewNoneWords } from "./backgroundWords";
import type { DiagnoseNote, DiagnoseState } from "./uiState";

export const DIAGNOSE_TITLE = "What went wrong?";

export const NONE_WORDS: Record<NonNullable<DiagnoseState["none"]>, string> = {
  gone: "This run is no longer kept, so there is nothing to look at.",
  unread: "Could not read this run. Close this and try again.",
  health_off: "Run health is off. Turn it on in Settings to use this.",
  not_finished: previewNoneWords.not_finished,
  not_shareable: "This run happened in a private tab or a Room, so Mini will not send it to a model.",
  not_eligible: "Mini cannot look into this kind of run.",
};

/** What a question sends, in one breath. The exact text is one press away. */
export const sendsLine = (bot: boolean): string =>
  `Mini sends a short summary of this run: what was asked, the answer, and each step with whether it worked${bot ? ", with this bot's instructions" : ""}. It does not send what the steps were given or what they returned, or Mini's memory, and it takes out anything that looks like a password or key. The answer itself may mention things it read.`;

/** Under the price: which model, and that it is one question. */
export const askLabel = (label: string, usd: number, anyway = false): string => `${anyway ? "Run anyway" : `Ask ${label}`} for ${costPhrase(usd)}`;

export const offLine = (label: string, usd: number, capUsd: number): string =>
  `Background AI is off, so nothing can be sent yet. Turning it on lets Mini ask ${label} when you press the button here, for ${costPhrase(usd)} a question and at most ${money(capUsd)} a day. You can turn it off in Issues.`;

export function roomLine(s: Pick<DiagnoseState, "room" | "capUsd">): string | undefined {
  if (s.room === "over") return `Today's limit of ${money(s.capUsd)} is reached. You can still run this one.`;
  if (s.room === "none") return `Today's limit of ${money(s.capUsd)} is reached, and so is the most Mini goes past it. Try again tomorrow, or raise the limit in Settings.`;
  if (s.room === "off") return "The daily limit for background AI is $0, so nothing can be sent. Raise it in Settings.";
  if (s.room === "unknown") return "Mini could not read what was spent today, so it will not send this. Try again later.";
  return undefined;
}

const COUNTS = "This try counts toward today's limit.";
export const NOTE_WORDS: Record<DiagnoseNote, string> = {
  changed: "Something changed since this was shown, so nothing was sent. Look at it again, then ask.",
  price_changed: "The model or its price changed, so nothing was sent. Look at it again, then ask.",
  turned_off: "Background AI was turned off or its model changed, so nothing was sent.",
  cap_off: "The daily limit is now $0, so nothing was sent.",
  cap_twice: "That would go past the most Mini spends in a day, so nothing was sent.",
  spend_unread: "Mini could not record the spend, so nothing was sent. Try again later.",
  refused: "Skipped. Your organisation's rules or a limit do not allow this, so nothing was spent.",
  failed: `The model did not answer. ${COUNTS}`,
  slow: `The model took too long, so Mini stopped waiting. ${COUNTS}`,
  stopped: `Stopped. If the question had already gone, it counts toward today's limit.`,
  unreadable: `The model's answer could not be read, so it is not shown. Mini does not ask again by itself. ${COUNTS}`,
  not_saved: "Could not turn it on. Nothing was sent.",
};
/** What did not work, against what only did not go ahead. */
export const isFailure = (n: DiagnoseNote): boolean => n === "failed" || n === "slow" || n === "unreadable" || n === "not_saved" || n === "spend_unread";

export const UNFIT_WORDS: Record<NonNullable<DiagnoseState["unfit"]>, (bot: boolean) => string> = {
  unfit: (bot) => (bot ? "It also suggested a change to the instructions, but the change does not fit them as they are now, so it is not offered." : "It also suggested a message, but one Mini would not put in front of you, so it is left out."),
  gone: () => "This run or its chat was deleted while the model answered.",
};
