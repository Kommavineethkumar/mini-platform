// "Tell the Agent it still fails": the same command again, for the chat that tried to fix it (sameChat.ts). One line that says how
// far it is, and only this run's own output: the chat has the rest. Prefilled there, never sent. Pure; loaded on the first press.
import { askLastIntent, clean, errorKeys, headLines, type AskLast } from "./askLast";
import type { Tell } from "./sameChat";
import { maskedText } from "./secretCover";

/** "It still fails: 1 of 2 errors left." */
export function stillWords(now: number | null, most: number | null): string {
  if (now === null) return "It still fails.";
  const left = most !== null && now < most;
  return left ? `It still fails: ${now} of ${most} errors left.` : `It still fails: ${now} ${now === 1 ? "error" : "errors"}.`;
}

export type StillData = { prompt: string; chat: string; attachments: { kind: string; title: string; text: string; ran?: unknown }[] };

export function stillIntent(ask: AskLast, tell: Tell): { intent: "ask.agent"; data: StillData; errors: ReturnType<typeof errorKeys> } {
  const { entry: e } = ask;
  if (tell.kind === "passed") {
    const command = e.command === null ? null : maskedText(e.command);
    return { intent: "ask.agent", errors: null, data: { prompt: "It passes now.", chat: tell.chat, attachments: [{ kind: "terminal", title: clean(command ?? ask.title, 80) || "Terminal", text: headLines(e, command).join("\n") }] } };
  }
  const errors = ask.output && errorKeys(e, ask.output.lines);
  const { data } = askLastIntent({ ...ask, known: tell.known });
  return { intent: "ask.agent", errors, data: { ...data, prompt: stillWords(errors?.count ?? null, tell.most), chat: tell.chat } };
}
