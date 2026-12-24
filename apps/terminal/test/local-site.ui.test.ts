// @vitest-environment happy-dom
// Labs, Open what just started, in a real pane: the real `LiveSession`, xterm and `PtyLink`; only the WebSocket is a fake.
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

const ESC = "\u001b";
const osc = (s: string) => `${ESC}]${s}\u0007`;
const prompt = `${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const end = (code = 0) => `${osc(`133;D;${code}`)}${prompt}`;
const flush = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
let open: LiveSession[] = [];

async function setup(on: Partial<TermSettings> = { labsLocalSite: true }) {
  const ws = new FakeWs();
  const changed = vi.fn();
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: async () => true, onLink() {}, onLogChange: changed,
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
  ws.recv(prompt);
  await flush();
  const feed = async (s: string, ms?: number) => { ws.recv(s); await flush(ms); };
  const sites = () => session.log?.sites.map((s) => s.url) ?? null;
  return { session, ws, settings, changed, feed, sites };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { for (const s of open) s.dispose(); open = []; vi.useRealTimers(); document.body.replaceChildren(); });

describe("open what just started", () => {
  it("finds the address of the running command, and lets it go when the command ends", async () => {
    const t = await setup();
    await t.feed(start("npm run dev"));
    expect(t.sites()).toEqual([]);
    await t.feed(`\r\n  ${ESC}[32m➜${ESC}[39m  Local: ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m\r\n`);
    expect(t.sites()).toEqual(["http://localhost:5173/"]);
    await t.feed("hmr update http://localhost:5173/src/a.ts\r\n");
    expect(t.sites()).toEqual(["http://localhost:5173/"]);
    await t.feed(end(130));
    expect(t.sites()).toEqual([]);
    await t.feed("http://localhost:9/\r\n"); // nothing is running now
    expect(t.sites()).toEqual([]);
  });

  it("does not take the typed command's own address, or an earlier command's", async () => {
    const t = await setup();
    await t.feed(`${start("one")}http://localhost:1111/\r\n${end()}`);
    await t.feed(start("curl http://localhost:3000/"));
    await t.feed("ok\r\n");
    expect(t.sites()).toEqual([]);
  });

  it("waits for an address that arrives in pieces", async () => {
    const t = await setup();
    await t.feed(`${start("serve")}on http://localhost:51`);
    expect(t.sites()).toEqual([]);
    await t.feed("73/app\r\n");
    expect(t.sites()).toEqual(["http://localhost:5173/app"]);
    await t.feed("and https://localhost:8443", 200);
    expect(t.sites()).toHaveLength(1);
    await flush(500); // a server that prints no line break after it
    expect(t.sites()).toEqual(["http://localhost:5173/app", "https://localhost:8443/"]);
  });

  it("joins an address the pane wrapped, also one it wrapped between two reads", async () => {
    const t = await setup();
    const pad = "x".repeat(t.session.term.cols - 12);
    await t.feed(`${start("serve")}${pad} http://loca`);
    await t.feed("lhost:4321/tree?token=abc\r\n");
    expect(t.sites()).toEqual(["http://localhost:4321/tree?token=abc"]);
  });

  it("follows a server that clears the screen, and one that floods it", async () => {
    const t = await setup();
    await t.feed(`${start("vite")}building\r\n${ESC}[2J${ESC}[H  Local: http://localhost:5173/\r\n`);
    expect(t.sites()).toEqual(["http://localhost:5173/"]);
    await t.feed(`${"log line\r\n".repeat(3000)}Local: http://localhost:5174/\r\n${"x\r\n".repeat(100)}`, 400);
    expect(t.sites()).toEqual(["http://localhost:5173/", "http://localhost:5174/"]);
  });

  it("goes when the shell ends", async () => {
    const t = await setup();
    await t.feed(`${start("exec serve")}http://localhost:5173/\r\n`);
    expect(t.sites()).toHaveLength(1);
    t.ws.exit(0);
    await flush(); // the end counts once everything printed before it has been parsed
    expect(t.sites()).toEqual([]);
  });

  it("finds it again when the connection comes back with a fresh copy", async () => {
    const t = await setup();
    await t.feed(`${start("serve")}http://localhost:5173/\r\n`);
    const ws = new FakeWs();
    t.session.reattach(new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
    ws.open();
    ws.hello(500, false);
    ws.recv(`${prompt}${start("serve")}http://localhost:5173/\r\n`);
    await flush(600);
    expect(t.sites()).toEqual(["http://localhost:5173/"]);
  });

  it("reads nothing printed before it was turned on, and forgets everything when it is turned off", async () => {
    const t = await setup({ labsCommandList: true });
    await t.feed(`${start("serve")}http://localhost:5173/\r\n`);
    expect(t.sites()).toEqual([]);
    t.session.apply({ ...t.settings, labsLocalSite: true });
    await t.feed("ready\r\n");
    expect(t.sites()).toEqual([]);
    await t.feed("http://localhost:5174/\r\n");
    expect(t.sites()).toEqual(["http://localhost:5174/"]);
    t.session.apply(t.settings);
    expect(t.sites()).toEqual([]);
    await t.feed("http://localhost:5175/\r\n");
    expect(t.sites()).toEqual([]);
  });

  it("off, there is no log and nothing is looked at", async () => {
    const t = await setup({});
    await t.feed(`${start("serve")}http://localhost:5173/\r\n`);
    expect(t.session.log).toBeNull();
    expect(t.changed).not.toHaveBeenCalled();
  });
});
