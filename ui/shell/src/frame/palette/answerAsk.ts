// Asks the person's model one quick question for "Answer here" (palette/answerHere.ts says what is sent), and what "Sort into your
// apps" could not read by itself (sortAsk.ts). It goes the way the
// Agent's own chats go: `model/complete` as the Agent app, so the organization's rules and limits hold and the call is in
// Activity. `textOnly` has the host refuse tools and coding assistants, so an answer is words and nothing else.
import { api } from "../../api/client";
import { ANSWER_TOKENS, NO_WORDS, isProblem, messagesOf, modelFor, modelProblem, problemOf, systemFor, type Asked, type Catalog, type Message, type Problem, type Turn } from "./answerHere";

type Chunk = { type?: string; text?: string; message?: string; stopReason?: string };
export interface Told { text: (all: string) => void; model: (name: string) => void }
export type Outcome = { done: true; cut?: true } | { problem: Problem };

/** The part of the host this needs; tests hand in their own. */
export type AnswerApi = Pick<typeof api, "appToken" | "settings" | "capAs" | "capStreamAs">;

/** What is sent: the words, and how long the answer may be. */
export interface Words { system: string; messages: readonly Message[]; maxTokens: number }

/** One call for words alone. Resolves when the answer is whole, or with what went wrong. After an abort it still resolves, and tells nothing more. */
export async function askWords(agentId: string, words: () => Words, told: Told, signal: AbortSignal, host: AnswerApi = api): Promise<Outcome> {
  let all = "";
  try {
    const [{ token }, settings] = await Promise.all([host.appToken(agentId), host.settings(agentId).catch(() => ({}) as Record<string, unknown>)]);
    const catalog = await host.capAs<Catalog>(token, "model", "models", {});
    const model = modelFor(catalog, typeof settings.defaultModel === "string" ? settings.defaultModel : "");
    if (isProblem(model)) return { problem: model };
    if (signal.aborted) return { done: true };
    told.model(model.name);
    const body = { provider: model.provider, model: model.model, ...words(), tools: [], textOnly: true, stream: true };
    let cut = false;
    for await (const chunk of host.capStreamAs<Chunk>(token, "model", "complete", body, signal)) {
      if (signal.aborted) break;
      if (chunk.type === "text" && chunk.text) { all += chunk.text; told.text(all); }
      else if (chunk.type === "error") return { problem: modelProblem(chunk.message) };
      else if (chunk.type === "done") cut = chunk.stopReason === "max_tokens";
    }
    if (!all.trim() && !signal.aborted) return { problem: NO_WORDS };
    return cut ? { done: true, cut: true } : { done: true };
  } catch (e) {
    return signal.aborted ? { done: true } : { problem: problemOf(e) };
  }
}

export const askModel = (agentId: string, asked: Asked, turns: readonly Turn[], told: Told, signal: AbortSignal, host: AnswerApi = api): Promise<Outcome> =>
  askWords(agentId, () => ({ system: systemFor(asked), messages: messagesOf(asked, turns), maxTokens: ANSWER_TOKENS }), told, signal, host);
