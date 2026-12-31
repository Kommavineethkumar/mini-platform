// @vitest-environment happy-dom
// The host sends the whole screen again when a pane fell too far behind or came back after a lost connection. The real `LiveSession`,
// real xterm and the real `PtyLink`; only the WebSocket is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS } from "../src/settings";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  send() {}
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  text(s: string) { this.onmessage?.({ data: s }); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
}
const flush = () => vi.advanceTimersByTimeAsync(50);
let session: LiveSession | undefined;

function setup() {
  const ws = new FakeWs();
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(false), onLink() {},
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const s = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "linux", hooks });
  session = s;
  s.show();
  s.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.open();
  ws.text('{"type":"hello","flow":{},"resume":{"start":0,"delta":false}}');
  return { ws, s };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { session?.dispose(); session = undefined; vi.useRealTimers(); });

describe("a screen that the host sends again", () => {
  it("takes the place of output that was received and not drawn yet", async () => {
    const { ws, s } = setup();
    ws.recv("one\r\n"); await flush();
    // A flood: these are still waiting for xterm when the host says that the pane fell behind and sends the screen as it is now.
    ws.recv("two\r\n"); ws.recv("three\r\n");
    ws.text('{"type":"reset","start":5}');
    ws.recv("two\r\nthree\r\nfour\r\n"); await flush();
    expect(s.text()).toBe("two\nthree\nfour");
    ws.recv("five\r\n"); await flush();
    expect(s.text()).toBe("two\nthree\nfour\nfive");
  });

  it("is not swallowed by a title that was cut off where the output before it stopped", async () => {
    const { ws, s } = setup();
    ws.recv("one\r\n\x1b]0;half a ti"); await flush();
    ws.text('{"type":"reset","start":900}');
    ws.recv("$ make\r\nbuilt\r\n"); await flush();
    expect(s.text()).toBe("$ make\nbuilt");
  });
});

describe("a shell that ended", () => {
  it("leaves the mouse to the person when its program had taken it: what is on screen can be selected and copied", async () => {
    const { ws, s } = setup();
    ws.recv("\x1b[?1003h\x1b[?1006hREADME"); await flush();
    expect(s.term.modes.mouseTrackingMode).toBe("any");
    s.overWhileAway(); await flush();
    expect(s.term.modes.mouseTrackingMode).toBe("none");
    expect(s.text()).toContain("README");
  });
});

describe("Clear", () => {
  it("leaves the screen of a full-screen program as it is, and clears the shell's", async () => {
    const { ws, s } = setup();
    ws.recv("one\r\ntwo\r\n$ "); await flush();
    ws.recv("\x1b[?1049h\x1b[Hfile line 1\r\nfile line 2\r\n-- INSERT --"); await flush();
    s.clear(); await flush();
    expect(s.text()).toBe("file line 1\nfile line 2\n-- INSERT --");
    ws.recv("\x1b[?1049l"); await flush();
    s.clear(); await flush();
    expect(s.text().trim()).toBe("$");
  });
});
