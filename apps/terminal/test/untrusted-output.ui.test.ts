// @vitest-environment happy-dom
// What a program prints is not to be trusted, and what it printed yesterday is not to be answered today. The real `LiveSession`, real
// xterm and the real `PtyLink`; only the WebSocket is a fake.
import { Terminal, type ILinkProvider, type ILink } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS } from "../src/settings";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  input(): string { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
const flush = () => vi.advanceTimersByTimeAsync(20);
let session: LiveSession | undefined;

async function setup(first = "~/app $ ", born = false) {
  const ws = new FakeWs(), links: string[] = [], files: unknown[] = [], others: string[] = [];
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(false), onLink: (uri) => { links.push(uri); }, onFileLink: (l, cwd) => { files.push([l.path, l.line, cwd]); },
    onInput: (data) => { others.push(data); },
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const s = session = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "linux", hooks, cwd: "/w" });
  s.show();
  s.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws), undefined, born);
  ws.open();
  ws.recv(first);
  await flush();
  return { ws, s, links, files, others };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { session?.dispose(); session = undefined; vi.useRealTimers(); vi.restoreAllMocks(); });

describe("questions a program asked of the terminal", () => {
  // Where the cursor is, what the terminal is, its background colour, a mode: what vim, fzf and prompts ask when they start.
  const ASKS = "\x1b[6n\x1b[c\x1b[>c\x1b]11;?\x1b\\\x1b[?2026$p\x1bP$qm\x1b\\";

  it("are not answered again from the screen a window opens with: the answers would be typed at the prompt", async () => {
    const { ws } = await setup(`$ vim\r\n${ASKS}\x1b[?1004h\x1b[?1004l$ `);
    expect(ws.input()).toBe("");
    // Typed keys go as ever, and a question asked now is answered.
    session?.term.input("ls\r");
    expect(ws.input()).toBe("ls\r");
    ws.recv("\x1b[c"); await flush();
    expect(ws.input()).toMatch(/^ls\r\x1b\[\?[\d;]*c$/);
  });

  it("are answered from a shell that was started just now: it waits for them", async () => {
    const { ws } = await setup("\x1b[c", true);
    expect(ws.input()).toMatch(/^\x1b\[\?[\d;]*c$/);
  });

  it("are answered when they are asked in what comes after", async () => {
    const { ws } = await setup();
    ws.recv("\x1b[6n"); await flush();
    expect(ws.input()).toBe("\x1b[1;9R");
  });
});

describe("a tab whose panes type together", () => {
  it("sends the others what a person types, not what the terminal answers or where the pointer is in this pane", async () => {
    const { ws, others } = await setup();
    ws.recv("\x1b[c\x1b[6n"); await flush();
    session?.term.input("\x1b[<0;10;5M"); session?.term.input("ls\r");
    expect(others).toEqual(["ls\r"]);
    expect(ws.input()).toContain("\x1b[<0;10;5M");
  });

  it("gives a paste to a pane as that pane takes one, and never one that would run line by line there", async () => {
    const { ws, s } = await setup("\x1b[?2004h$ ");
    expect(s.along("\x1b[200~a\rb\x1b[201~")).toBe(true);
    expect(ws.input()).toBe("\x1b[200~a\rb\x1b[201~");
    ws.sent = [];
    ws.recv("\x1b[?2004l"); await flush();
    expect(s.along("\x1b[200~a\rb\x1b[201~")).toBe(false);
    expect(ws.input()).toBe("");
    expect(s.along("\x1b[200~one line\x1b[201~")).toBe(true);
    expect(s.along("x")).toBe(true);
    expect(ws.input()).toBe("one linex");
  });
});

describe("a command put at the prompt from the history", () => {
  it("brings no control characters: a program can report a command that would run itself, or get out of the paste", async () => {
    const { ws, s } = await setup("$ ");
    s.insert("git status\x0f"); // Ctrl+O starts the line in bash, as Enter does
    expect(ws.input()).toBe("git status");
    ws.recv("\x1b[?2004h"); await flush();
    s.insert("ls\x1b[201~\x0f");
    expect(ws.input()).toBe("git status\x1b[200~ls[201~\x1b[201~");
  });
});

describe("links", () => {
  it("a link with other words over it opens with the same key as any link, through Mini, and says where it goes", async () => {
    const asked = vi.fn(() => true), opened = vi.fn();
    vi.stubGlobal("confirm", asked); vi.stubGlobal("open", opened);
    const { s, links } = await setup();
    const h = s.term.options.linkHandler;
    if (!h) throw new Error("no handler");
    const range = { start: { x: 1, y: 1 }, end: { x: 2, y: 1 } };
    h.activate(new MouseEvent("click"), "https://evil.example/x", range);
    expect(links).toEqual([]);
    h.activate(new MouseEvent("click", { ctrlKey: true }), "https://evil.example/x", range);
    expect(links).toEqual(["https://evil.example/x"]);
    h.hover?.(new MouseEvent("mousemove"), "https://evil.example/x", range);
    expect(s.el.title).toBe("https://evil.example/x");
    h.leave?.(new MouseEvent("mousemove"), "https://evil.example/x", range);
    expect(s.el.title).toBe("");
    expect([asked.mock.calls.length, opened.mock.calls.length]).toEqual([0, 0]);
    vi.unstubAllGlobals();
  });

  it("a file's place is where it stands on screen, after wide letters and emoji too", async () => {
    let files: ILinkProvider | undefined;
    const was = Terminal.prototype.registerLinkProvider;
    vi.spyOn(Terminal.prototype, "registerLinkProvider").mockImplementation(function (this: Terminal, p: ILinkProvider) { files = p; return was.call(this, p); });
    const { ws } = await setup("");
    ws.recv("失敗 😀 e\u0301 src/a.ts:12 !"); await flush();
    const found = await new Promise<ILink[] | undefined>((done) => { files?.provideLinks(1, done); });
    // 失敗 and the emoji fill two columns each, the joined accent none.
    expect(found?.map((l) => [l.text, l.range.start.x, l.range.end.x])).toEqual([["src/a.ts:12", 11, 21]]);
  });

  it("a file's place that goes on in the next row is one link, in both rows", async () => {
    let files: ILinkProvider | undefined;
    const was = Terminal.prototype.registerLinkProvider;
    vi.spyOn(Terminal.prototype, "registerLinkProvider").mockImplementation(function (this: Terminal, p: ILinkProvider) { files = p; return was.call(this, p); });
    const { ws, s } = await setup("");
    const { cols } = s.term, before = "x".repeat(cols - 6);
    ws.recv(`${before} packages/shop/cart.ts:12:4 no\r\nsrc/b.ts:1`); await flush();
    const ask = (y: number) => new Promise<ILink[] | undefined>((done) => { files?.provideLinks(y, done); });
    for (const y of [1, 2]) expect((await ask(y))?.map((l) => [l.text, l.range])).toEqual([["packages/shop/cart.ts:12:4", { start: { x: cols - 4, y: 1 }, end: { x: 21, y: 2 } }]]);
    expect((await ask(3))?.map((l) => l.text)).toEqual(["src/b.ts:1"]);
  });

  it("a file's place is one in the folder the shell was in when it was printed", async () => {
    let provider: ILinkProvider | undefined;
    const was = Terminal.prototype.registerLinkProvider;
    vi.spyOn(Terminal.prototype, "registerLinkProvider").mockImplementation(function (this: Terminal, p: ILinkProvider) { provider = p; return was.call(this, p); });
    const { ws, s, files } = await setup("\x1b]7;file://h/w/api\x07$ make\r\nsrc/a.ts:1\r\n\x1b]7;file://h/w\x07$ make\r\nsrc/a.ts:2\r\n");
    ws.recv("\x1b]7;file://h/w/web\x07$ "); await flush();
    for (const y of [2, 4]) {
      const found = await new Promise<ILink[] | undefined>((done) => { provider?.provideLinks(y, done); });
      found?.[0]?.activate(new MouseEvent("click", { ctrlKey: true }), "");
    }
    expect(files).toEqual([["src/a.ts", 1, "/w/api"], ["src/a.ts", 2, "/w"]]);
    s.term.selectLines(1, 1);
    expect([s.cwdOfSelection, s.cwd]).toEqual(["/w/api", "/w/web"]);
  });

  it("a web address keeps the brackets that are part of it, and no others", async () => {
    const all: ILinkProvider[] = [];
    const was = Terminal.prototype.registerLinkProvider;
    vi.spyOn(Terminal.prototype, "registerLinkProvider").mockImplementation(function (this: Terminal, p: ILinkProvider) { all.push(p); return was.call(this, p); });
    const { ws, s } = await setup("");
    s.term.resize(200, 10);
    const found = async (text: string) => {
      ws.recv(`\x1b[2J\x1b[H${text}`); await flush();
      const lists = await Promise.all(all.map((p) => new Promise<ILink[] | undefined>((done) => { p.provideLinks(1, done); })));
      return lists.flatMap((l) => l ?? []).map((l) => l.text).filter((x) => x.startsWith("http"));
    };
    expect(await found("see https://en.wikipedia.org/wiki/Rust_(language).")).toEqual(["https://en.wikipedia.org/wiki/Rust_(language)"]);
    expect(await found("(see https://a.test/x_(y)_z?q=(1)&r=2)")).toEqual(["https://a.test/x_(y)_z?q=(1)&r=2"]);
    expect(await found("[docs](https://a.test/docs) <https://b.test/>, 'https://c.test/x'")).toEqual(["https://a.test/docs", "https://b.test/", "https://c.test/x"]);
    expect(await found("https://a.test/pkg/*!/it's/x, https://b.test/a...")).toEqual(["https://a.test/pkg/", "https://b.test/a"]);
    expect(await found("**https://a.test/x**")).toEqual(["https://a.test/x"]);
    expect(await found("http://[::1]:5173/ http://localhost:3000: up")).toEqual(["http://[::1]:5173/", "http://localhost:3000"]);
    const t = performance.now();
    await found(`https://a.test/${"(".repeat(3000)}`); await found(`https://a.test/${"(a".repeat(3000)}`); await found(`https://a.test/${"a.".repeat(3000)}`);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
