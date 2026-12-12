// @vitest-environment happy-dom
// Startup type-ahead: the pane is focused before `bind()` (the spawn round trip) and before the socket is open. What is
// typed in those two windows must reach the first socket once, in order, and nothing else. This runs the real
// `LiveSession` constructor, real xterm and the real `PtyLink`; only the WebSocket is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, TYPE_AHEAD_MAX_BYTES, TYPE_AHEAD_MAX_FRAMES, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS } from "../src/settings";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  drop() { this.readyState = 3; this.onclose?.(); }
  /** Input frames only (binary), as text; control frames (resize) are JSON strings. */
  input(): string[] { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)); }
  bytes(): number[][] { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => [...x]); }
}

const flush = () => vi.advanceTimersByTimeAsync(0);

/** The steps of `newSession` in App.tsx: a pane that is shown and focused first, then bound once the host has spawned. */
function setup() {
  const sockets: FakeWs[] = [];
  const open = () => new PtyLink("ws://host/api/v1/ws/pty/7", () => { const w = new FakeWs(); sockets.push(w); return w; });
  const commands: string[] = [];
  const inputs: string[] = [];
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(true), onLink() {},
    onCommand: (line) => { commands.push(line); },
    onInput: (data) => { inputs.push(data); },
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const session = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "mac", hooks });
  session.show();
  const key = (s: string) => session.term.input(s, true);
  const binary = (s: string) => (session.term as unknown as { _core: { coreService: { triggerBinaryEvent(d: string): void } } })._core.coreService.triggerBinaryEvent(s);
  const bind = () => session.bind("7", open(), { open, exists: () => Promise.resolve(true) });
  const sock = (i: number): FakeWs => { const w = sockets[i]; if (!w) throw new Error(`no socket ${i}`); return w; };
  return { session, sockets, sock, key, binary, bind, commands, inputs };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("startup type-ahead", () => {
  it("keys typed before bind and before the socket opens are sent once, in order, when it opens", async () => {
    const t = setup();
    t.key("l"); t.key("s");
    t.bind();
    t.key("\r"); t.key("pwd");
    await flush();
    expect(t.sock(0).sent).toEqual([]);
    expect(t.commands).toEqual([]);
    expect(t.inputs).toEqual([]);
    t.sock(0).open(); await flush();
    expect(t.sock(0).input()).toEqual(["l", "s", "\r", "pwd"]);
    // The size goes first, so the queued line runs in a shell that already has it.
    expect(typeof t.sock(0).sent[0]).toBe("string");
    expect(JSON.parse(t.sock(0).sent[0] as string)).toMatchObject({ type: "resize" });
    expect(t.commands).toEqual(["ls"]);
    expect(t.inputs).toEqual(["l", "s", "\r", "pwd"]);
    t.key("\r"); await flush();
    expect(t.sock(0).input()).toEqual(["l", "s", "\r", "pwd", "\r"]);
    expect(t.commands).toEqual(["ls", "pwd"]);
    t.session.dispose();
  });

  it("binary input keeps its bytes and its place among the keys", async () => {
    const t = setup();
    t.key("a");
    t.binary("\x1b[M\x20\xff\x80");
    t.bind();
    t.binary("\x00\xfe");
    t.key("é");
    t.sock(0).open(); await flush();
    expect(t.sock(0).bytes()).toEqual([[0x61], [0x1b, 0x5b, 0x4d, 0x20, 0xff, 0x80], [0x00, 0xfe], [0xc3, 0xa9]]);
    expect(t.inputs).toEqual(["a", "é"]);
    t.session.dispose();
  });

  it("a first socket that closes before opening sends nothing, and nothing goes to its replacement", async () => {
    const t = setup();
    t.key("rm -rf x");
    t.bind();
    t.key("\r");
    t.sock(0).drop(); await flush();
    t.key("y\r"); // typed under "Reconnecting…": dropped, as before
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    await vi.advanceTimersByTimeAsync(250); // nothing to replay: keys come back after the grace period
    expect(t.sock(0).sent).toEqual([]);
    expect(t.sock(1).input()).toEqual([]);
    expect(t.commands).toEqual([]);
    expect(t.inputs).toEqual([]);
    t.key("ok");
    expect(t.sock(1).input()).toEqual(["ok"]);
    expect(t.inputs).toEqual(["ok"]);
    t.session.dispose();
  });

  it("a socket that opens and is lost at once does not record or broadcast what was queued", async () => {
    const t = setup();
    t.key("ls\r");
    t.bind();
    t.key("pwd\r");
    t.sock(0).open(); t.sock(0).drop();
    await flush();
    expect(t.sock(0).input()).toEqual([]);
    expect(t.commands).toEqual([]);
    expect(t.inputs).toEqual([]);
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    await vi.advanceTimersByTimeAsync(250);
    expect(t.sock(1).input()).toEqual([]);
    t.session.dispose();
  });

  it("does not record or broadcast keys refused after the first socket errors", async () => {
    const t = setup();
    t.key("ls\r");
    t.bind();
    t.sock(0).onerror?.();
    await flush();
    t.key("pwd\r");
    expect(t.sock(0).input()).toEqual([]);
    expect(t.commands).toEqual([]);
    expect(t.inputs).toEqual([]);
    t.session.dispose();
  });

  it("a pane closed before its socket opens sends nothing, even if the socket opens late", async () => {
    const a = setup();
    a.key("ls\r");
    a.session.dispose(); // closed before the host answered the spawn
    a.key("x");
    const b = setup();
    b.key("ls\r");
    b.bind();
    b.key("pwd\r");
    b.session.dispose();
    b.sock(0).open(); await flush(); // a real closed socket cannot open; the fake can, which is the worst case
    expect(b.sock(0).input()).toEqual([]);
    expect([...a.commands, ...a.inputs, ...b.commands, ...b.inputs]).toEqual([]);
  });

  it("more bytes than the bound fails the whole sequence: no part of it is sent later", async () => {
    const t = setup();
    t.key("rm -rf ");
    t.key("x".repeat(TYPE_AHEAD_MAX_BYTES));
    t.bind();
    t.key("\r"); // the end of the line that did not fit must not submit what little would fit now
    t.sock(0).open(); await flush();
    expect(t.sock(0).input()).toEqual([]);
    expect(t.commands).toEqual([]);
    expect(t.inputs).toEqual([]);
    t.key("ok");
    expect(t.sock(0).input()).toEqual(["ok"]);
    t.session.dispose();
  });

  it("the byte bound counts encoded bytes, not characters", async () => {
    const t = setup();
    t.bind();
    t.key("é".repeat(TYPE_AHEAD_MAX_BYTES / 2)); // exactly the bound
    t.sock(0).open(); await flush();
    expect(t.sock(0).input()).toHaveLength(1);
    const u = setup();
    u.bind();
    u.key("é".repeat(TYPE_AHEAD_MAX_BYTES / 2)); u.key("\r");
    u.sock(0).open(); await flush();
    expect(u.sock(0).input()).toEqual([]);
    t.session.dispose(); u.session.dispose();
  });

  it("more frames than the bound fails the whole sequence too", async () => {
    const t = setup();
    t.bind();
    for (let i = 0; i < TYPE_AHEAD_MAX_FRAMES; i++) t.key("a");
    t.key("\r");
    t.sock(0).open(); await flush();
    expect(t.sock(0).input()).toEqual([]);
    expect(t.commands).toEqual([]);
    const u = setup();
    u.bind();
    for (let i = 0; i < TYPE_AHEAD_MAX_FRAMES; i++) u.key("a");
    u.sock(0).open(); await flush();
    expect(u.sock(0).input()).toHaveLength(TYPE_AHEAD_MAX_FRAMES);
    t.session.dispose(); u.session.dispose();
  });

  it("input written by the app (broadcast, snippets) is not held: only what the person typed is", async () => {
    const t = setup();
    t.session.type("from another pane\r");
    t.bind();
    t.session.type("snippet\r");
    t.key("mine");
    t.sock(0).open(); await flush();
    expect(t.sock(0).input()).toEqual(["mine"]);
    t.session.dispose();
  });
});
