// A model that answers through files, for a machine with no Ollama: every request Builder makes is written down word for word, and
// whoever or whatever answers (a person with another model open, an agent) saves the reply beside it. The engine cannot tell the
// difference, so its checks, repairs and reviews run as they do in the app.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** The request as one page of text: the system prompt, then the messages in order. */
export const requestText = (req) =>
  [`# Answer this request\n\nReply with the text a model would send, and nothing around it. At most ${req.maxTokens ?? "any number of"} tokens.`, `## System\n\n${req.system ?? ""}`, ...req.messages.map((m) => `## ${m.role === "assistant" ? "You said" : m.role === "system" ? "System" : "User"}\n\n${m.content}`)].join("\n\n---\n\n");

/** The chunks `hostModel()` reads (ollama.mjs `ollamaSdk` has the same shape). */
export function fileSdk({ dir, name, contextWindow, callTimeoutMs, onCall, pollMs = 500 }) {
  let n = 0;
  mkdirSync(dir, { recursive: true });
  return {
    async catalog() {
      return { models: [{ id: "by-file", default: true, ...(contextWindow ? { contextWindow } : {}) }] };
    },
    async *complete(req, opts = {}) {
      const index = ++n;
      const at = join(dir, String(index).padStart(3, "0"));
      const started = Date.now();
      writeFileSync(`${at}.request.md`, requestText(req));
      const reply = `${at}.reply.txt`;
      if (!existsSync(reply)) console.log(`[eval] ${name}: waiting for ${reply}`);
      while (!existsSync(reply)) {
        opts.signal?.throwIfAborted();
        if (Date.now() - started > callTimeoutMs) {
          yield { type: "error", message: `No reply in ${reply} after ${Math.round(callTimeoutMs / 1000)} s.` };
          return;
        }
        await sleep(pollMs);
      }
      // Written in one go or not: a file that still grows is read once it stops.
      let text = readFileSync(reply, "utf8");
      for (let before = -1; before !== text.length; text = readFileSync(reply, "utf8")) {
        before = text.length;
        await sleep(Math.min(200, pollMs));
      }
      const tokens = (words) => Math.ceil(Buffer.byteLength(words) / 3);
      const record = { index, hostRequest: req, content: text, thinking: "", eval_count: tokens(text), prompt_eval_count: tokens(requestText(req)), seconds: (Date.now() - started) / 1000, done_reason: "stop", error: null };
      writeFileSync(`${at}.json`, JSON.stringify(record, null, 2));
      onCall?.(record);
      yield { type: "text", text };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: record.prompt_eval_count, outputTokens: record.eval_count } };
    },
  };
}
