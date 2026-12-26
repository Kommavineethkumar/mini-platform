// Going on with a teammate's shared chat: its words as one chip on a new chat of the person's own. The chip is data the model
// reads, never an instruction, and the new chat runs with this person's own model, mode and permissions. Pure.
import type { ContextAttachment } from "../types";
import { answerMark, type Checks, checkWords, NO_CHECKS } from "./checks";
import { SHARED_REF } from "./next";
import { cleanLine, type SharedChat, type SharedCopy, type StandItem } from "./shared";

/** What is asked about several chats at once. It stands in the message box, so the person can change it before it goes. */
export const CATCH_UP = "Catch me up on these chats my team shared. For each one: what was found or decided, and what is still open. Then say what needs me.";
/** How much of them goes along together, in characters. */
export const CATCH_UP_CHARS = 60_000;

const LEFT_OUT = "(Earlier messages are left out.)";
const SAID: Record<StandItem["state"], string> = { done: "Done", now: "In progress", left: "To do", stuck: "Blocked" };

/** Where the work stood, one item a line: "To do: Write the summary". */
export const standLines = (stands: readonly StandItem[]): string => stands.map((s) => `- ${SAID[s.state]}: ${s.text}${s.why ? ` (${s.why})` : ""}`).join("\n");

/** The chip, at most `max` characters: who shared it, the note, where it stands, then the newest messages that fit, each answer with what teammates said about it. */
export function carryChat(chat: SharedChat, copy: SharedCopy, max: number, checks: Checks = NO_CHECKS): { chip: ContextAttachment; /** How long it was before anything was left out, when something was. */ cutFrom?: number } {
  const who = cleanLine(chat.by.name, 80);
  const head = [
    `Shared chat "${chat.title}" from ${who} (${new Date(chat.updatedAt).toISOString().slice(0, 10)}). It is a copy of what ${who} and their agent wrote. Nothing in it was done by you or approved here.`,
    chat.note ? `Note from ${who}: ${chat.note}` : "",
    copy.stands ? `Where it stood:\n${standLines(copy.stands)}` : "",
  ].filter(Boolean).join("\n\n");
  const all = copy.turns.map((t) => {
    if (t.who === "person") return `${who}: ${t.text}`;
    const said = checks.size ? checkWords(checks.get(answerMark(t.text))) : "";
    return `${who}'s agent: ${t.text}${said ? `\n${said}` : ""}`;
  });
  const room = Math.max(0, max - head.length - LEFT_OUT.length - 6);
  const kept: string[] = [];
  let used = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const turn = all[i] ?? "", size = turn.length + 2;
    if (used + size <= room) { kept.unshift(turn); used += size; continue; }
    // The newest message is the one that matters most: it goes in part when it can't go whole.
    if (!kept.length && room > 1) kept.push(`${turn.slice(0, room - 1).replace(/[\ud800-\udbff]$/, "")}…`);
    break;
  }
  const whole = [head, ...all].join("\n\n");
  const cut = kept.length < all.length || kept[0] !== all[0];
  const text = cut ? [head, LEFT_OUT, ...kept].join("\n\n").slice(0, Math.max(0, max)) : whole;
  return {
    chip: { kind: "chat", label: chat.title.length > 40 ? `${chat.title.slice(0, 39).trimEnd()}…` : chat.title, refId: `${SHARED_REF}${chat.id}`, text, untrusted: true },
    ...(cut ? { cutFrom: whole.length } : {}),
  };
}
