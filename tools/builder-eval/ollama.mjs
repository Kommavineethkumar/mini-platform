// The `mini.model` SDK side that Builder's real `hostModel()` (apps/builder/src/core/app/model.ts) calls, implemented
// as the Mini host's Ollama wire would carry it (crates/mini-caps/src/model/wire.rs + mod.rs). Every request and reply is
// written as JSON (one file per call) so a run can be audited. Nothing here invents prompts: the engine builds them.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** wire.rs `Thinking::parse` / `is_on`: "on" and "hard" think; "off" (or anything named) is an explicit off. */
const thinkingOn = (t) => t === "on" || t === "hard";

/**
 * The Ollama `/api/chat` body for one `mini.model.complete` request, field by field as `ollama_body` (wire.rs:1250).
 * `req` is what hostModel() sends: { system?, messages:[{role,content}], maxTokens, temperature, thinking }.
 */
export function ollamaBody(req, model, numCtx) {
  const messages = [];
  // wire.rs:1254-1256 + system_text (wire.rs:920): `system` (and any system-role message) joined with "\n\n", first.
  const sys = [req.system, ...req.messages.filter((m) => m.role === "system").map((m) => m.content)].filter((s) => typeof s === "string" && s);
  if (sys.length) messages.push({ role: "system", content: sys.join("\n\n") });
  // wire.rs:936 convo(): non-system messages in order. Builder sends plain strings (one Text block each).
  for (const m of req.messages) {
    if (m.role === "system") continue;
    const text = typeof m.content === "string" ? m.content : "";
    // wire.rs:1290 an assistant message is always sent; wire.rs:1318 a user message only when it has text.
    if (m.role === "assistant") messages.push({ role: "assistant", content: text });
    else if (text) messages.push({ role: "user", content: text });
  }
  // wire.rs:1327 `tail` — Builder never sends one.
  if (req.tail) messages.push({ role: "user", content: req.tail });
  // wire.rs:1330 model, messages, stream: true.
  const body = { model, messages, stream: true };
  // wire.rs:1334-1338: think:true when on; think:false when the caller named `thinking` (Builder always does).
  if (thinkingOn(req.thinking)) body.think = true;
  else if (req.thinking !== undefined && req.thinking !== null) body.think = false;
  // wire.rs:1339-1351: options only for what is known. Temperature is sent even with think on for Ollama
  // (the "host drops temperature while thinking" note at mod.rs:19 is the Anthropic/OpenAI path, wire.rs:1109/1220).
  const options = {};
  if (typeof req.temperature === "number") options.temperature = req.temperature; // wire.rs:1340
  if (Number.isInteger(req.maxTokens) && req.maxTokens >= 0) options.num_predict = req.maxTokens; // wire.rs:1343
  // wire.rs:1346 + mod.rs:447: num_ctx = provider's configured window only. The production provider entry
  // ({kind:"ollama", baseUrl:"http://stellar:11434", models:["qwen4:35b-a3b"]}) has none, so it is NOT sent by default.
  if (numCtx) options.num_ctx = numCtx;
  if (Object.keys(options).length) body.options = options;
  return body;
}

/** wire.rs:609 error_message. */
function errorMessage(text) {
  try {
    const v = JSON.parse(text);
    for (const m of [v?.error?.message, v?.error, v?.message, v?.detail]) if (typeof m === "string" && m) return m;
  } catch { /* not json */ }
  const t = text.trim();
  return t ? t.slice(0, 500) : "the provider returned an error without a message";
}

/**
 * An SdkModel (model.ts) whose `complete` streams from Ollama and yields the host's chunk shapes
 * (wire.rs:117 text, :127 thinking, :120 error, :159 done).
 */
export function ollamaSdk({ baseUrl, model, numCtx, logDir, callTimeoutMs, contextWindow, onCall }) {
  let n = 0;
  mkdirSync(logDir, { recursive: true });
  return {
    async catalog() {
      return { models: [{ id: model, default: true, ...(contextWindow ? { contextWindow } : {}) }] };
    },
    async *complete(req, opts = {}) {
      const index = ++n;
      const started = Date.now();
      const log = { index, startedAt: new Date(started).toISOString(), url: `${baseUrl}/api/chat`, hostRequest: req, body: null, retriedWithoutThink: false,
        status: null, content: "", thinking: "", done_reason: null, eval_count: null, prompt_eval_count: null, total_duration: null,
        load_duration: null, prompt_eval_duration: null, eval_duration: null, error: null, aborted: false, seconds: null };
      const timeout = AbortSignal.timeout(callTimeoutMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
      try {
        let body = ollamaBody(req, model, numCtx);
        log.body = body;
        let res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
        // mod.rs:736-748: a 400 about optional fields, when `think` was sent, is retried once without `think`.
        if (res.status === 400 && "think" in body) {
          const msg = errorMessage(await res.text());
          if (/think/i.test(msg)) {
            const { think: _t, ...rest } = body;
            body = rest;
            log.retriedWithoutThink = msg;
            res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
          } else {
            log.status = 400;
            log.error = msg;
            yield { type: "error", message: msg };
            return;
          }
        }
        log.status = res.status;
        if (!res.ok) {
          log.error = errorMessage(await res.text());
          yield { type: "error", message: log.error };
          return;
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let done = false;
        // OllamaParser::feed (wire.rs:543-588), one NDJSON line at a time.
        const feed = (line) => {
          const out = [];
          let v;
          try { v = JSON.parse(line); } catch { return out; }
          if (v.error) { done = true; log.error = String(v.error); out.push({ type: "error", message: typeof v.error === "string" ? v.error : "the provider reported an error" }); return out; }
          const th = v.message?.thinking;
          if (typeof th === "string" && th) { log.thinking += th; out.push({ type: "thinking", text: th }); }
          const tx = v.message?.content;
          if (typeof tx === "string" && tx) { log.content += tx; out.push({ type: "text", text: tx }); }
          if (v.done === true && !done) {
            done = true;
            const reason = v.done_reason ?? "stop";
            Object.assign(log, { done_reason: reason, eval_count: v.eval_count ?? null, prompt_eval_count: v.prompt_eval_count ?? null,
              total_duration: v.total_duration ?? null, load_duration: v.load_duration ?? null, prompt_eval_duration: v.prompt_eval_duration ?? null, eval_duration: v.eval_duration ?? null });
            const stopReason = reason === "stop" ? "end_turn" : reason === "length" ? "max_tokens" : reason;
            out.push({ type: "done", stopReason, usage: { inputTokens: v.prompt_eval_count ?? 0, outputTokens: v.eval_count ?? 0 } });
          }
          return out;
        };
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          buf += dec.decode(value, { stream: true });
          for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line) for (const c of feed(line)) yield c;
          }
        }
        if (buf.trim()) for (const c of feed(buf.trim())) yield c;
        // wire.rs:595 finish(): a stream that ends without `done` is an error.
        if (!done) { log.error = "the connection closed before the reply was complete"; yield { type: "error", message: log.error }; }
      } catch (e) {
        log.aborted = signal.aborted;
        log.error = timeout.aborted ? `call timed out after ${callTimeoutMs} ms` : (e?.message ?? String(e));
        throw e;
      } finally {
        log.seconds = (Date.now() - started) / 1000;
        writeFileSync(join(logDir, `${String(index).padStart(3, "0")}.json`), JSON.stringify(log, null, 2));
        onCall?.(log);
      }
    },
  };
}
