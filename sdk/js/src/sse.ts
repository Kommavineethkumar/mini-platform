// Minimal, spec-following Server-Sent-Events parser (https://html.spec.whatwg.org/multipage/server-sent-events.html).
// Used for `mini.capStream` (model.complete and any other streaming capability).

export interface SSEEvent { event: string; data: string; id?: string; retry?: number }

/** Push parser: feed it text chunks, get complete events back. Handles \n, \r\n, \r and events split across chunks. */
export class SSEParser {
  private buf = "";
  private started = false;
  private event = "";
  private data: string[] = [];
  private id: string | undefined;
  private retry: number | undefined;

  feed(chunk: string): SSEEvent[] {
    if (!this.started && chunk) {
      this.started = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    }
    this.buf += chunk;
    const out: SSEEvent[] = [];
    const len = this.buf.length;
    let pos = 0;
    while (pos < len) {
      let i = -1;
      for (let k = pos; k < len; k++) {
        const c = this.buf.charCodeAt(k);
        if (c === 10 || c === 13) { i = k; break; }
      }
      if (i < 0) break;
      // A lone \r at the very end might be the first half of \r\n: wait for more input.
      if (this.buf.charCodeAt(i) === 13 && i === len - 1) break;
      const line = this.buf.slice(pos, i);
      pos = i + (this.buf.charCodeAt(i) === 13 && this.buf.charCodeAt(i + 1) === 10 ? 2 : 1);
      const ev = this.line(line);
      if (ev) out.push(ev);
    }
    if (pos > 0) this.buf = pos === len ? "" : this.buf.slice(pos);
    return out;
  }

  private line(line: string): SSEEvent | null {
    if (line === "") {
      if (!this.data.length) { this.event = ""; return null; }
      const ev: SSEEvent = { event: this.event || "message", data: this.data.join("\n") };
      if (this.id !== undefined) ev.id = this.id;
      if (this.retry !== undefined) ev.retry = this.retry;
      this.event = ""; this.data = [];
      return ev;
    }
    if (line.charCodeAt(0) === 58 /* : */) return null; // comment / keep-alive
    const c = line.indexOf(":");
    const field = c < 0 ? line : line.slice(0, c);
    let value = c < 0 ? "" : line.slice(c + 1);
    if (value.charCodeAt(0) === 32) value = value.slice(1);
    switch (field) {
      case "event": this.event = value; break;
      case "data": this.data.push(value); break;
      case "id": if (!value.includes("\0")) this.id = value; break;
      case "retry": if (/^\d+$/.test(value)) this.retry = Number(value); break;
    }
    return null;
  }
}

/** Iterate the events of a fetch response body. Releases the reader when the consumer stops early.
 *  With a `signal`, an abort cancels the reader at once, so a read parked on a body that ignores the abort ends instead of
 *  holding the connection; the iterator then throws the abort reason, as a fetch that was aborted does. Cancelling is never
 *  awaited: a source whose cancel never settles must not hold the consumer. */
export async function* sseEvents(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SSEEvent> {
  const reader = body.getReader();
  const dec = new TextDecoder("utf-8");
  const parser = new SSEParser();
  let endsCr = false;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = dec.decode(value, { stream: true });
      if (text) endsCr = text.charCodeAt(text.length - 1) === 13;
      for (const ev of parser.feed(text)) yield ev;
    }
    if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
    const tail = dec.decode();
    if (tail) { endsCr = false; for (const ev of parser.feed(tail)) yield ev; }
    // The parser holds a final lone \r back in case a \n follows. At the end of the stream none will: it ended a line.
    if (endsCr) for (const ev of parser.feed("\n")) yield ev;
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}
