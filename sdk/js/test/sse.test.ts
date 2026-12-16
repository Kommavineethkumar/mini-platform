import { describe, expect, it } from "vitest";
import { SSEParser, sseEvents } from "../src/sse";

describe("SSEParser", () => {
  it("parses simple events", () => {
    const p = new SSEParser();
    expect(p.feed('data: {"type":"text","text":"hi"}\n\ndata: second\n\n')).toEqual([
      { event: "message", data: '{"type":"text","text":"hi"}' },
      { event: "message", data: "second" },
    ]);
  });
  it("joins multi-line data and reads event/id/retry", () => {
    const p = new SSEParser();
    expect(p.feed("event: chunk\nid: 7\nretry: 1500\ndata: a\ndata: b\n\n")).toEqual([{ event: "chunk", id: "7", retry: 1500, data: "a\nb" }]);
  });
  it("handles CRLF, lone CR and chunk boundaries (including a split CRLF)", () => {
    const p = new SSEParser();
    const out = [...p.feed("data: one\r"), ...p.feed("\n\r"), ...p.feed("\ndata: two\r\r"), ...p.feed("da"), ...p.feed("ta: three\n"), ...p.feed("\n")];
    expect(out.map((e) => e.data)).toEqual(["one", "two", "three"]);
  });
  it("ignores comments, unknown fields, empty events and a leading BOM; keeps the space rule", () => {
    const p = new SSEParser();
    const out = p.feed("﻿: keep-alive\nfoo: bar\n\nevent: x\n\ndata:no-space\ndata:  two-spaces\n\n");
    expect(out).toEqual([{ event: "message", data: "no-space\n two-spaces" }]);
  });
  it("discards an event that never got its blank line", () => {
    const p = new SSEParser();
    expect(p.feed("data: partial")).toEqual([]);
    expect(p.feed("\n")).toEqual([]);
  });
  it("field without colon is a field with empty value", () => {
    expect(new SSEParser().feed("data\n\n")).toEqual([{ event: "message", data: "" }]);
  });
});

describe("sseEvents", () => {
  it("decodes multi-byte characters split across network chunks", async () => {
    const bytes = new TextEncoder().encode('data: {"t":"héllo ✓"}\n\ndata: [DONE]\n\n');
    const stream = new ReadableStream<Uint8Array>({
      start(c) { for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3)); c.close(); },
    });
    const got: string[] = [];
    for await (const e of sseEvents(stream)) got.push(e.data);
    expect(got).toEqual(['{"t":"héllo ✓"}', "[DONE]"]);
  });
  it("gives the last event of a stream whose lines end in a lone CR", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode("data: one\r\rdata: two\r\r")); c.close(); },
    });
    const got: string[] = [];
    for await (const e of sseEvents(stream)) got.push(e.data);
    expect(got).toEqual(["one", "two"]);
  });
  it("still discards an event that never got its blank line when the stream ends in a lone CR", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode("data: one\r\rdata: partial\r")); c.close(); },
    });
    const got: string[] = [];
    for await (const e of sseEvents(stream)) got.push(e.data);
    expect(got).toEqual(["one"]);
  });
  it("cancels the reader when the consumer stops early", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) { c.enqueue(new TextEncoder().encode("data: x\n\n")); },
      cancel() { cancelled = true; },
    });
    for await (const _ of sseEvents(stream)) break;
    expect(cancelled).toBe(true);
  });
  it("cancels the reader on abort when a read is parked, without waiting for the source's cancel to settle", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => undefined),
      cancel() { cancelled = true; return new Promise<void>(() => undefined); },
    });
    const ac = new AbortController();
    const it = sseEvents(stream, ac.signal);
    const next = it.next().then(() => "ended", (e) => `threw:${(e as Error).name}`);
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    expect(await Promise.race([next, new Promise((r) => setTimeout(() => r("hung"), 500))])).toMatch(/^threw:/);
    expect(cancelled).toBe(true);
  });
});
