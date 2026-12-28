// Ask without changing (Labs, Builder setting `labsAskAbout`, off by default; design: docs/design/builder-askabout.md). Beside
// the box where you ask for a change there is a second way to send: Ask. A question about the app ("Why is the total wrong?",
// "Could this work offline?", "What would make it faster to use?") gets a short answer in plain words, and nothing in the app
// changes: no turn, no new version, no capability. When a change would help, the answer ends with it, ready to put in the box.
//
// Lovable's Chat mode does this (it plans and answers without editing code). What Mini adds: the answer reads the app as it is
// on show (after a step back too), keeps the app's notes in mind, and its suggested change is one press from the box, as the
// person's own words to read and edit before anything is sent. Pure apart from `askAbout`, which streams the injected model.

import type { EngineModel } from "./app/engine";
import type { PromptMessage } from "./app/prompt";
import { type Minded, notesText } from "./appnotes";

export const ASK_SETTING = "labsAskAbout";

export const askOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[ASK_SETTING] === true;

/** The most of the app's html sent with a question, so a large app still leaves room for the answer. */
export const MAX_ASK_SOURCE_CHARS = 40_000;
/** The answer is short: a few sentences and one change. */
export const ASK_MAX_TOKENS = 700;
/** Earlier questions and answers kept for the next question, newest last. */
export const MAX_ASKED = 4;

/** One question and its answer, kept only while the app is open. */
export interface Asked {
  q: string;
  say: string;
  /** A change the answer suggests, in the person's words, ready for the box. */
  change?: string;
  /** Said and done at once, not a question: "fill it with sample data" (core/sampleAsk.ts). */
  told?: true;
}

const SYSTEM = `You help a person who is making a small app in Mini's Builder without code. They ask a question about their app.
Answer in plain, friendly words a non-programmer understands: one to four short sentences. Never show code, html, css or
javascript, and never name functions, ids or classes. Say what they would see or do in the app. If you are not sure, say so.
An app in Mini opens and works without a connection. Records it keeps with mini.table can be changed then too, also when a team
shares them: the changes wait and are sent when the person is back. Only what it reads from the internet needs a connection.
You cannot change the app in this answer. If one change would help, end with a line of its own that starts with "Change: " and
says that change as the person would ask Builder for it, in under 20 words. Otherwise leave that line out.`;

/** The app as the model reads it: cut to MAX_ASK_SOURCE_CHARS, saying so when it was cut. */
export function askSource(html: string): string {
  if (html.length <= MAX_ASK_SOURCE_CHARS) return html;
  return `${html.slice(0, MAX_ASK_SOURCE_CHARS)}\n<!-- the rest of the app is left out here -->`;
}

/** The messages for one question: the app as it is now, the last few questions and answers, then the question. */
export function askMessages(html: string, question: string, asked: readonly Asked[] = [], notes?: Minded): PromptMessage[] {
  const earlier = asked.slice(-MAX_ASKED).flatMap((a): PromptMessage[] => [
    { role: "user", content: a.q },
    { role: "assistant", content: a.change ? `${a.say}\nChange: ${a.change}` : a.say },
  ]);
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Here is my app as it is now:\n\n${askSource(html)}${notesText(notes)}` },
    { role: "assistant", content: "Thanks, I have read it. What would you like to know?" },
    ...earlier,
    { role: "user", content: question.trim() },
  ];
}

/** Splits an answer into what it says and the change it suggests. Code a model sent anyway is left out. */
export function parseAnswer(text: string): { say: string; change?: string } {
  const { say, change } = splitAnswer(text);
  return { say: say || (change ? "One change would help." : "I couldn't find an answer to that."), ...(change ? { change } : {}) };
}

/** The answer's words so far, while it streams: no code and no change line, nothing made up when empty. */
export const sayOf = (text: string): string => splitAnswer(text).say;

function splitAnswer(text: string): { say: string; change?: string } {
  const noCode = text.replace(/```[\s\S]*?(```|$)/g, "").replace(/<[a-z!/][^>]*>/gi, "");
  const lines = noCode.split(/\r?\n/);
  let change: string | undefined;
  const kept: string[] = [];
  for (const line of lines) {
    const m = /^\s*(?:\*\*)?change(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+?)\s*$/i.exec(line);
    if (m && change === undefined) {
      const c = m[1].replace(/^["“']|["”']$/g, "").trim();
      if (c) change = c.length > 160 ? `${c.slice(0, 159).trimEnd()}…` : c;
      continue;
    }
    kept.push(line);
  }
  const say = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { say, ...(change ? { change } : {}) };
}

/** Asks the model one question about `html`. Throws when the model reports an error; a stop rejects with the abort. */
export async function askAbout(model: EngineModel, html: string, question: string, opts: {
  signal: AbortSignal;
  asked?: readonly Asked[];
  notes?: Minded;
  onText?: (soFar: string) => void;
}): Promise<Asked> {
  let out = "";
  const messages = askMessages(html, question, opts.asked, opts.notes);
  for await (const chunk of model(messages, { maxTokens: ASK_MAX_TOKENS, signal: opts.signal, temperature: 0.3, thinking: "off" })) {
    if (opts.signal.aborted) throw new DOMException("Stopped", "AbortError");
    if (chunk.type === "text") {
      out += chunk.text;
      opts.onText?.(sayOf(out));
    } else if (chunk.type === "error") {
      throw new Error(chunk.error?.message ?? chunk.message ?? "The model could not answer.");
    }
  }
  return { q: question.trim(), ...parseAnswer(out) };
}
