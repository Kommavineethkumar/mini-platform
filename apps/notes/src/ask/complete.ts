// One question to the person's model and its whole answer: the one way Notes calls it (Ask your notes, and Reword what you
// choose). It asks for nothing by itself; what is sent, and when, is the caller's.
import { mini } from "@mini/sdk";
import { REPLY_MAX } from "./answer";

/** `cut`: the answer was longer than what is read, or than the model was allowed. */
export async function complete(prompt: string, maxTokens: number, signal: AbortSignal): Promise<{ text: string; cut: boolean }> {
  let text = "", cut = false;
  for await (const c of mini.model.complete({ messages: [{ role: "user", content: prompt }], maxTokens }, { signal })) {
    if (c.type === "text" && typeof c.text === "string") { cut ||= text.length + c.text.length > REPLY_MAX; text = (text + c.text).slice(0, REPLY_MAX); }
    else if (c.type === "error") throw Object.assign(new Error(c.error?.message ?? c.message ?? ""), { code: c.error?.code ?? "upstream_error" });
    else if (c.type === "done") cut ||= c.stopReason === "max_tokens";
  }
  return { text, cut };
}
