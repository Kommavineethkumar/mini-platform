// `mini.pty.connect`: a connection that fell too far behind is started over by the host with a `reset` frame followed by
// the session's scrollback. A reader that kept drawing would show everything twice.
import { describe, expect, it } from "vitest";
import { connectPty } from "../src/pty";

class FakeSocket {
  binaryType = "blob";
  readyState = 1;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;
  send(x: unknown) { this.sent.push(x); }
  close() { this.onclose?.(); }
  bytes(text: string) { this.onmessage?.({ data: new TextEncoder().encode(text).buffer }); }
  text(frame: string) { this.onmessage?.({ data: frame }); }
}

const open = () => {
  const ws = new FakeSocket();
  const pty = connectPty("ws://127.0.0.1:1/api/v1/ws/pty/one", () => ws as unknown as WebSocket);
  return { ws, pty };
};
const read = (chunks: Uint8Array[]) => chunks.map((c) => new TextDecoder().decode(c)).join("");

describe("a connection the host starts over", () => {
  it("tells the reader to clear, so the scrollback that follows is not drawn twice", () => {
    const { ws, pty } = open();
    const got: Uint8Array[] = [];
    let resets = 0;
    pty.onData((d) => got.push(d));
    const off = pty.onReset(() => { resets++; got.length = 0; });
    ws.bytes("line 1\r\nline 2\r\n");
    ws.text('{"type":"reset","start":0}');
    ws.bytes("line 1\r\nline 2\r\nline 3\r\n");
    expect(resets).toBe(1);
    expect(read(got)).toBe("line 1\r\nline 2\r\nline 3\r\n");
    // No longer listening: the next one falls back to the terminal's own reset.
    off();
    ws.text('{"type":"reset","start":0}');
    expect(resets).toBe(1);
    expect(read(got).endsWith("\u001bc")).toBe(true);
  });

  it("without a reset listener, puts a terminal reset in front of the scrollback", () => {
    const { ws, pty } = open();
    const got: Uint8Array[] = [];
    pty.onData((d) => got.push(d));
    ws.bytes("line 1\r\n");
    ws.text('{"type":"reset","start":4096}');
    ws.bytes("line 1\r\nline 2\r\n");
    expect(read(got)).toBe("line 1\r\n\u001bcline 1\r\nline 2\r\n");
  });

  it("drops output nobody read yet, which the scrollback repeats", () => {
    const { ws, pty } = open();
    ws.bytes("old\r\n");
    ws.text('{"type":"reset","start":0}');
    ws.bytes("old\r\nnew\r\n");
    const got: Uint8Array[] = [];
    pty.onData((d) => got.push(d));
    expect(read(got)).toBe("\u001bcold\r\nnew\r\n");
  });

  it("still ignores the other control frames and reports an exit", () => {
    const { ws, pty } = open();
    const got: Uint8Array[] = [];
    const codes: (number | null)[] = [];
    pty.onData((d) => got.push(d));
    pty.onExit((c) => codes.push(c));
    ws.text('{"type":"hello","protocol":2,"resume":{"start":0,"delta":false}}');
    ws.text('{"type":"exit","code":3}');
    expect(got).toEqual([]);
    expect(codes).toEqual([3]);
  });
});
