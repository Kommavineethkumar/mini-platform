// @vitest-environment happy-dom
// What a pane shows once its shell is over. The real `LiveSession`, xterm and `PtyLink`; only the WebSocket is a fake.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type LiveHooks, LiveSession } from "../src/live";
import { type LinkSocket, PtyLink } from "../src/ptylink";
import { DEFAULTS } from "../src/settings";

const onExit = vi.fn<LiveHooks["onExit"]>();
const flush = () => vi.advanceTimersByTimeAsync(50);
let session: LiveSession | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(() => { session?.dispose(); session = undefined; vi.useRealTimers(); onExit.mockReset(); });

async function setup(first: string) {
  const ws = { binaryType: "", readyState: 0, onopen: null, onclose: null, onerror: null, onmessage: null, send() {}, close() {} } as LinkSocket;
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(false), onLink() {},
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const s = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "linux", hooks, cwd: "/w" });
  session = s;
  s.show();
  s.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.readyState = 1; ws.onopen?.();
  const print = async (text: string) => { ws.onmessage?.({ data: new TextEncoder().encode(text).buffer }); await flush(); };
  const exit = async (code: number) => { ws.onmessage?.({ data: `{"type":"exit","code":${code}}` }); await flush(); };
  await print(first);
  return { s, print, exit };
}

it("a shell that stopped under a full-screen program gives back what it printed before, to read, scroll and select", async () => {
  const { s, exit } = await setup("$ make\r\nmade it\r\n$ vim\r\n\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[Hinside vim");
  expect([s.term.buffer.active.type, s.term.modes.mouseTrackingMode]).toEqual(["alternate", "drag"]);
  await exit(137);
  expect([s.term.buffer.active.type, s.term.modes.mouseTrackingMode]).toEqual(["normal", "none"]);
  expect(s.fullText()).toBe("$ make\nmade it\n$ vim\n\n[process exited with code 137]");
});

it("the end is said below what was printed when no program filled the screen", async () => {
  const { s, exit } = await setup("\x1b7$ ls\r\na b\r\n$ exit");
  await exit(0);
  expect(s.fullText()).toBe("$ ls\na b\n$ exit\n[process exited with code 0]");
});

it("the end is said, and told, also when the list of sessions had it before the last output was here", async () => {
  const { s, print, exit } = await setup("$ exit\r\n");
  s.ended = true; // what App.tsx does with a list that says so
  await print("the last of a server\r\n");
  await exit(3);
  expect(s.fullText()).toContain("the last of a server\n\n[process exited with code 3]");
  expect(s.exitCode).toBe(3);
  expect(onExit).toHaveBeenCalledExactlyOnceWith(3, "7");
});

it("saves a line that was longer than the pane is wide as one line, and all of it while a program fills the screen", async () => {
  const long = `curl https://example.com/${"a".repeat(300)} -o out  end`;
  const { s, print } = await setup(`$ ${long}\r\ndone`);
  expect(s.fullText()).toBe(`$ ${long}\ndone`);
  await print("\x1b[?1049h\x1b[Hless is open");
  expect(s.fullText()).toBe(`$ ${long}\ndone`);
});
