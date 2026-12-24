// @vitest-environment happy-dom
// The Labs that know this session's commands, in a real pane: the real `LiveSession`, real xterm and the real `PtyLink`; only the
// WebSocket is a fake, and it speaks what a shell with Mini's integration prints (OSC 7771;cmd, OSC 133, OSC 7). With all three
// off there is no log, no line and no handler; each works when it is turned on in an open pane and is gone when turned off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS, type TermSettings } from "../src/settings";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  send() {}
  close() { this.readyState = 3; }
  exit(code: number) { this.onmessage?.({ data: JSON.stringify({ type: "exit", code }) }); }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  hello(start: number, delta: boolean) { this.onmessage?.({ data: JSON.stringify({ type: "hello", resume: { start, delta } }) }); }
}

const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const prompt = (cwd = "/w") => `${osc(`7;file://host${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string, keep = true) => `${cmd}\r\n${osc(`7771;cmd;${b64(cmd)}`)}${keep ? "" : osc("7771;nokeep;")}${osc("133;C")}`;
const end = (code: number, cwd?: string) => `${osc(`133;D;${code}`)}${prompt(cwd)}`;
const ran = (cmd: string, out: string, code = 0, cwd?: string) => `${start(cmd)}${out}${end(code, cwd)}`;
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `row ${i}\r\n`).join("");

const flush = () => vi.advanceTimersByTimeAsync(40);
let open: LiveSession[] = [];

async function setup(on: Partial<TermSettings> = {}) {
  const ws = new FakeWs();
  const focused: string[] = [];
  const changed = vi.fn();
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: async () => true, onLink() {},
    onFocus: (id) => { focused.push(id); }, onLogChange: changed,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const settings: TermSettings = { ...DEFAULTS, renderer: "dom", ...on };
  const session = new LiveSession(host, { dark: true, settings, os: "mac", hooks, cwd: "/w" });
  open.push(session);
  session.show();
  session.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.open();
  ws.hello(0, false);
  ws.recv(prompt());
  await flush();
  // Without a layout xterm's viewport has no row height to scroll by, so the buffer is scrolled the way its viewport would.
  const rows = (session.term as unknown as { _core: { _bufferService: { scrollLines(n: number): void } } })._core._bufferService;
  const move = (n: number) => rows.scrollLines(n - session.term.buffer.active.viewportY);
  vi.spyOn(session.term, "scrollToLine").mockImplementation(move);
  vi.spyOn(session.term, "scrollToBottom").mockImplementation(() => move(session.term.buffer.active.baseY));
  const feed = async (s: string) => { ws.recv(s); await flush(); };
  const commands = () => session.log?.log.entries.map((e) => e.command) ?? null;
  const line = () => session.el.querySelector<HTMLButtonElement>(".sticky-cmd");
  const top = () => session.term.buffer.active.getLine(session.term.buffer.active.viewportY)?.translateToString(true);
  const scrollTo = async (n: number) => { session.term.scrollToLine(n); await flush(); };
  return { session, ws, host, settings, hooks, focused, changed, feed, commands, line, top, scrollTo };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { for (const s of open) s.dispose(); open = []; vi.useRealTimers(); document.body.replaceChildren(); });

describe("with the labs off", () => {
  it("keeps, draws and listens for nothing", async () => {
    const t = await setup();
    const handlers = vi.spyOn(t.session.term.parser, "registerOscHandler"), marks = vi.spyOn(t.session.term, "registerMarker");
    await t.feed(ran("npm test", `${numbered(60)}a.c:3:5: error: x\r\n`, 1));
    const usual = marks.mock.calls.length;
    await t.scrollTo(10);
    expect(t.session.log).toBeNull();
    expect(t.line()).toBeNull();
    expect(t.session.el.querySelector(".sticky-box")).toBeNull();
    expect(t.session.el.classList.contains("has-sticky")).toBe(false);
    expect(handlers).not.toHaveBeenCalled();
    expect(usual).toBe(3); // the pane's own prompt, start and end marks, as before
    expect(t.changed).not.toHaveBeenCalled();
    // The prompt marks and the last output the pane already had still work.
    expect(t.session.lastOutput()).toContain("row 59");
    // Not the prompt drawn after it, on its own row or on the last one of an output that ends without a new line.
    expect(t.session.lastOutput()?.endsWith("a.c:3:5: error: x")).toBe(true);
    await t.feed(ran("printf half", "one\r\nhalf"));
    expect(t.session.lastOutput()).toBe("one\nhalf");
  });
});

describe("the log of a pane", () => {
  it("pairs each command with its own output, folder and exit code, and leaves out what is not to be kept", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(ran("echo café", "café\r\n"));
    await t.feed(ran("cd web", "", 0, "/w/web"));
    await t.feed(`${start(" secret thing", false)}ok\r\n${end(0, "/w/web")}`);
    await t.feed(ran("npm test", "a\r\nb", 2, "/w/web"));
    const log = t.session.log;
    expect(log?.log.entries.map((e) => [e.command, e.cwd, e.exit])).toEqual([["echo café", "/w", 0], ["cd web", "/w", 0], [null, "/w/web", 0], ["npm test", "/w/web", 2]]);
    const out = log?.log.entries.map((e) => log.output(e)?.text);
    expect(out).toEqual(["café", "", "ok", "a\nb"]);
    expect(t.changed).toHaveBeenCalled();
  });

  it("goes to a command, and says no once the screen was cleared", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(ran("first", numbered(60)));
    await t.feed(ran("second", numbered(60)));
    const log = t.session.log, first = log?.log.entries[0];
    if (!log || !first) throw new Error("no log");
    expect(log.goTo(first)).toBe(true);
    await flush();
    expect(t.top()).toBe("$ first");
    t.session.clear();
    expect(log.goTo(first)).toBe(false);
    expect(log.output(first)).toBeNull();
    expect(t.commands()).toEqual(["first", "second"]);
  });

  it("does not leave a command running when the shell itself ended", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(start("exit"));
    expect(t.session.log?.log.last?.running).toBe(true);
    t.ws.exit(0);
    await flush();
    expect(t.session.log?.log.last).toMatchObject({ command: "exit", running: false, exit: null });
  });

  it("still learns how the last command ended when the shell goes right after it", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(start("npm test"));
    t.ws.recv(`${numbered(5)}${end(3)}`); // not parsed yet
    t.ws.exit(0);
    await flush();
    expect(t.session.log?.log.entries.map((e) => [e.command, e.running, e.exit])).toEqual([["npm test", false, 3]]);
    expect(t.session.log?.output(t.session.log.log.last as never)?.text).toBe("row 0\nrow 1\nrow 2\nrow 3\nrow 4");
  });

  it("does not take a full-screen program's marks for lines here", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(`${start("vim a")}${ESC}[?1049h`);
    const e = t.session.log?.log.last;
    if (!e) throw new Error("no entry");
    expect(t.session.log?.goTo(e)).toBe(false);
    await t.feed(`${ESC}[?1049l${end(0)}`);
    expect(e).toMatchObject({ running: false, exit: 0 });
    expect(t.session.log?.goTo(e)).toBe(true);
  });

  it("makes no times up for a replay, and lists nothing twice after the connection came back with a fresh copy", async () => {
    const t = await setup({ labsCommandList: true, labsOpenErrors: true });
    await t.feed(ran("npm test", "a.c:3:5: error: x\r\n", 1));
    const [before] = t.session.log?.log.entries ?? [];
    expect(before?.startedAt).not.toBeNull();
    const ws = new FakeWs();
    t.session.reattach(new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
    ws.open();
    ws.hello(500, false);
    ws.recv(`${prompt()}${ran("npm test", "a.c:3:5: error: x\r\n", 1)}${ran("ls", "x\r\n", 1)}`);
    await flush();
    const entries = t.session.log?.log.entries ?? [];
    expect(entries.map((e) => [e.command, e.startedAt === before?.startedAt, e.startedAt === null])).toEqual([["npm test", true, false], ["ls", false, true]]);
    expect(entries[0]?.n).toBe(before?.n);
    expect(t.session.log?.output(entries[0] as never)?.text).toBe("a.c:3:5: error: x");
    expect(t.session.log?.found).toBeNull(); // an old failure is not reported again
    ws.recv(ran("make", "ok\r\n"));
    await flush();
    expect(t.session.log?.log.last?.startedAt).not.toBeNull();
  });

  it("can be turned on in an open pane, and turning it off forgets everything", async () => {
    const t = await setup();
    await t.feed(ran("before", "x\r\n"));
    t.session.apply({ ...t.settings, labsCommandList: true });
    expect(t.commands()).toEqual([]);
    await t.feed(ran("after", "y\r\n"));
    expect(t.commands()).toEqual(["after"]);
    const e = t.session.log?.log.last;
    const m = e?.start;
    t.session.apply(t.settings);
    expect(t.session.log).toBeNull();
    expect(m?.isDisposed).toBe(true);
    await t.feed(ran("later", "z\r\n"));
    expect(t.session.log).toBeNull();
    expect(t.session.lastOutput()).toContain("z");
  });
});

describe("keep the command in sight", () => {
  it("names the command while scrolled back inside its output, and goes to it", async () => {
    const t = await setup({ labsStickyCommand: true });
    await t.feed(ran("npm run build", numbered(80), 1));
    expect(t.line()).toBeNull(); // at the bottom
    await t.scrollTo(30);
    expect(t.line()?.textContent).toMatch(/^npm run buildFailed/);
    expect(t.line()?.getAttribute("aria-label")).toMatch(/^Go to the start of npm run build\. Failed/);
    const rows = t.session.term.rows;
    t.line()?.click();
    await flush();
    expect(t.top()).toBe("$ npm run build");
    expect(t.line()).toBeNull(); // its own line is on screen now
    expect(t.focused).toEqual(["7"]);
    expect(t.session.term.rows).toBe(rows);
  });

  it("changes with the command, follows one that is still running, and goes away at the bottom", async () => {
    const t = await setup({ labsStickyCommand: true });
    await t.feed(ran("one", numbered(60)));
    await t.feed(`${start("two")}${numbered(60)}`);
    await t.scrollTo(20);
    expect(t.line()?.textContent).toContain("one");
    await t.scrollTo(80);
    expect(t.line()?.textContent).toMatch(/^twoRunning/);
    await t.feed(`${numbered(5)}${end(0)}`);
    expect(t.line()?.textContent).toMatch(/^twoDone/);
    t.session.term.scrollToBottom();
    await flush();
    expect(t.line()).toBeNull();
  });

  it("stays away from full-screen programs, and lets the wheel through", async () => {
    const t = await setup({ labsStickyCommand: true });
    await t.feed(ran("one", numbered(80)));
    await t.scrollTo(40);
    const scroll = vi.spyOn(t.session.term, "scrollLines");
    t.line()?.dispatchEvent(new WheelEvent("wheel", { deltaY: 48, bubbles: true }));
    expect(scroll).toHaveBeenCalledWith(3);
    await t.scrollTo(40);
    expect(t.line()).not.toBeNull();
    await t.feed(`${start("vim")}${ESC}[?1049h`);
    expect(t.line()).toBeNull();
  });

  it("goes when it is turned off while it shows, and works without the list's setting", async () => {
    const t = await setup({ labsStickyCommand: true });
    await t.feed(ran("one", numbered(80)));
    await t.scrollTo(40);
    expect(t.line()).not.toBeNull();
    t.session.apply(t.settings);
    expect(t.line()).not.toBeNull();
    t.session.apply({ ...t.settings, labsStickyCommand: false });
    expect(t.session.el.querySelector(".sticky-box")).toBeNull();
    expect(t.session.el.classList.contains("has-sticky")).toBe(false);
    await t.scrollTo(30);
    expect(t.line()).toBeNull();
  });
});

describe("errors you can open", () => {
  const settled = async () => { vi.useRealTimers(); await new Promise((r) => setTimeout(r, 50)); vi.useFakeTimers(); };

  it("reads a failed command's output, joined where it wrapped, and forgets it when the next command starts", async () => {
    const t = await setup({ labsOpenErrors: true });
    const long = "x".repeat(t.session.term.cols);
    await t.feed(ran("cd web && make", `${ESC}[31msrc/a.c:3:5: error: ${long}${ESC}[0m\r\nb.c:9:1: warning: w\r\n`, 2));
    await settled();
    expect(t.session.log?.found).toMatchObject({ words: "1 error", result: { errors: 1, warnings: 1, files: [{ path: "/w/web/src/a.c", problems: [{ line: 3, col: 5, message: long }] }, { path: "/w/web/b.c" }] } });
    await t.feed(start("ls"));
    expect(t.session.log?.found).toBeNull();
  });

  it("finds nothing after a success, a stop, or with the lab off", async () => {
    const t = await setup({ labsOpenErrors: true });
    for (const code of [0, 130]) { await t.feed(ran("make", "a.c:3:5: error: x\r\n", code)); await settled(); expect(t.session.log?.found).toBeNull(); }
    await t.feed(ran("make", "a.c:3:5: error: x\r\n", 2)); await settled();
    expect(t.session.log?.found?.words).toBe("1 error");
    t.session.apply({ ...t.settings, labsOpenErrors: false, labsCommandList: true });
    expect(t.session.log?.found).toBeNull();
    await t.feed(ran("make", "a.c:3:5: error: x\r\n", 2)); await settled();
    expect(t.session.log?.found).toBeNull();
  });
});
