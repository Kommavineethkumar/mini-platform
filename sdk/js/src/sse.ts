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
    for (;;) {
      let i = -1;
      for (let k = 0; k < this.buf.length; k++) {
        const c = this.buf.charCodeAt(k);
        if (c === 10 || c === 13) { i = k; break; }
      }
      if (i < 0) break;
      // A lone \r at the very end might be the first half of \r\n: wait for more input.
      if (this.buf.charCodeAt(i) === 13 && i === this.buf.length - 1) break;
      const line = this.buf.slice(0, i);
      const skip = this.buf.charCodeAt(i) === 13 && this.buf.charCodeAt(i + 1) === 10 ? 2 : 1;
      this.buf = this.buf.slice(i + skip);
      const ev = this.line(line);
      if (ev) out.push(ev);
    }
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

/** Iterate the events of a fetch response body. Releases the reader when the consumer stops early. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SSEEvent> {
  const reader = body.getReader();
  const dec = new TextDecoder("utf-8");
  const parser = new SSEParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const ev of parser.feed(dec.decode(value, { stream: true }))) yield ev;
    }
    const tail = dec.decode();
    if (tail) for (const ev of parser.feed(tail)) yield ev;
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}
