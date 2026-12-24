#!/usr/bin/env node
// A pretend model and a set of pages for looking at Translate a page (docs/design/translate-page.md) in the real app, with no
// account and nothing leaving this computer.
//
//   node tools/e2e/fixtures/translate-model.mjs [--port 4599] [--delay 600] [--fail]
//
// It serves the pages in ./translate and speaks enough of the OpenAI API for a provider of kind "openai_compatible"
// (`http://127.0.0.1:4599/v1`, any key, model "pretend"). Known passages get the answers in translate/answers.json, among them one
// with a changed number and one it drops, on purpose. Anything else comes back marked with the language's name, numbers and markers
// untouched, so any page can be tried. `--fail` answers every request with an error. Every request is printed by size, not content.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "translate");
const ANSWERS = JSON.parse(readFileSync(join(here, "answers.json"), "utf8"));
const CODES = { English: "en", Arabic: "ar" };

/** What the pretend model answers to the host's prompt (crates/mini-caps/src/translate.rs). */
export function answerFor(system, user) {
  const name = /passages of a page into (.+?) so a person/.exec(system)?.[1] ?? "";
  const known = ANSWERS[CODES[name]] ?? {};
  return [...user.matchAll(/<passage n="(\d+)">([\s\S]*?)<\/passage>/g)].map(([, n, text]) => {
    const said = text in known ? known[text] : /\p{L}/u.test(text) ? `[${name}] ${text}` : text;
    return said === null ? "" : `<passage n="${n}">${said}</passage>`;
  }).filter(Boolean).join("\n");
}

const contentOf = (m) => typeof m?.content === "string" ? m.content : (m?.content ?? []).map((b) => b.text ?? "").join("");

export function startTranslateModel({ port = 0, delay = 0, fail = false, log = () => {} } = {}) {
  const calls = [];
  const server = createServer(async (q, s) => {
    const url = new URL(q.url ?? "/", "http://x");
    const send = (status, type, body) => { s.writeHead(status, { "content-type": type, "cache-control": "no-store" }); s.end(body); };
    if (url.pathname.endsWith("/models")) return send(200, "application/json", JSON.stringify({ object: "list", data: [{ id: "pretend", object: "model" }] }));
    if (url.pathname.endsWith("/chat/completions")) {
      let raw = "";
      for await (const c of q) raw += c;
      const body = JSON.parse(raw || "{}"), messages = body.messages ?? [];
      calls.push(body);
      const system = messages.filter((m) => m.role !== "user").map(contentOf).join("\n"), user = messages.filter((m) => m.role === "user").map(contentOf).join("\n");
      log(`${calls.length}: ${(user.match(/<passage n=/g) ?? []).length} passages, ${user.length} characters`);
      await new Promise((r) => setTimeout(r, delay));
      if (fail) return send(500, "application/json", JSON.stringify({ error: { message: "The pretend model is set to fail." } }));
      const text = answerFor(system, user) || "Hello from the pretend model.";
      const base = { id: "c1", model: body.model ?? "pretend", created: 0 }, usage = { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 };
      if (!body.stream) return send(200, "application/json", JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage }));
      s.writeHead(200, { "content-type": "text/event-stream" });
      for (const o of [{ choices: [{ index: 0, delta: { role: "assistant", content: text } }] }, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }, { choices: [], usage }]) s.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...o })}\n\n`);
      return s.end("data: [DONE]\n\n");
    }
    const page = /^\/([a-z]+\.html)$/.exec(url.pathname)?.[1];
    if (page && existsSync(join(here, page))) return send(200, "text/html; charset=utf-8", readFileSync(join(here, page)));
    if (url.pathname === "/") return send(200, "text/html; charset=utf-8", `<!doctype html><html lang="en"><title>Pages to translate</title><h1>Pages to translate</h1><ul>${["fr", "ja", "ar", "en", "redraws", "frame"].map((n) => `<li><a href="/${n}.html">${n}</a></li>`).join("")}</ul></html>`);
    return send(404, "text/plain", "Not here");
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ port: server.address().port, calls, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const m = await startTranslateModel({ port: Number(arg("port", 4599)), delay: Number(arg("delay", 600)), fail: process.argv.includes("--fail"), log: console.log });
  console.log(`Pages:    http://127.0.0.1:${m.port}/\nProvider: openai_compatible, http://127.0.0.1:${m.port}/v1, model "pretend"`);
}
