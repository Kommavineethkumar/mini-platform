// What it can touch: what the Terminal makes of the person taking its shells back on Mini's map (accessTaken.ts), and how one
// pane holds (live.ts `hold`): it closes its own socket, sends nothing, keeps its screen, and reconnects only once access is
// back. The host ends no shell on a revoke, so nothing here ends one either.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PTY_CAP, cameBack, heldLine, libraryTarget, nextTaken, ptyTakenBanner, wentAway } from "../src/accessTaken";
import { LiveSession } from "../src/live";
import { CutStart } from "../src/pictures/format";
import { PtyLink, type LinkSocket } from "../src/ptylink";

describe("what the Terminal follows", () => {
  it("follows only its shells, and a put-back ends the word", () => {
    expect(nextTaken([], { lost: [PTY_CAP, "net.fetch", "storage.kv"], back: [] })).toEqual([PTY_CAP]);
    expect(nextTaken([PTY_CAP], { lost: [], back: [PTY_CAP] })).toEqual([]);
    expect(nextTaken([PTY_CAP], { lost: ["net.fetch"], back: [] })).toEqual([PTY_CAP]);
    expect(nextTaken(["other"], { lost: [], back: [] })).toEqual([]);
  });

  it("knows when the shells went away and when they came back", () => {
    expect(wentAway([], [PTY_CAP], PTY_CAP)).toBe(true);
    expect(wentAway([PTY_CAP], [PTY_CAP], PTY_CAP)).toBe(false);
    expect(cameBack([PTY_CAP], { lost: [], back: [PTY_CAP] }, PTY_CAP)).toBe(true);
    expect(cameBack([], { lost: [], back: [PTY_CAP] }, PTY_CAP)).toBe(false);
    expect(cameBack([PTY_CAP], { lost: [PTY_CAP], back: [PTY_CAP] }, PTY_CAP)).toBe(false);
  });
});

describe("the banner", () => {
  it("shows nothing while the Terminal still has its shells", () => {
    expect(ptyTakenBanner([], 3)).toBeUndefined();
  });

  it("says what stays and that the host keeps running shells running, without pretending they ended", () => {
    const none = ptyTakenBanner([PTY_CAP], 0);
    expect(none?.title).toBe("The Terminal can no longer run commands here");
    expect(none?.body).toBe("What ran stays on screen; you can start again once access comes back. You can allow it again on the Terminal's page in the Library.");
    expect(ptyTakenBanner([PTY_CAP], 1)?.body).toContain("The shell that was running keeps running on this computer. Nothing you type reaches it, and what it prints shows here once access comes back.");
    const two = ptyTakenBanner([PTY_CAP], 2)?.body ?? "";
    expect(two).toContain("The shells that were running keep running on this computer. Nothing you type reaches them, and what they print shows here once access comes back.");
    expect(two).not.toMatch(/ended|stopped|killed/);
  });

  it("says why a press did nothing", () => {
    expect(ptyTakenBanner([PTY_CAP], 1, "start")?.held).toBe(heldLine("start"));
    expect(heldLine("start")).toBe("No new session was started. You can start one once access comes back.");
    expect(heldLine("close")).toBe("That session was not closed, so it keeps running. You can close it once access comes back.");
    expect(heldLine("rename")).toBe("The session keeps its name. You can rename it once access comes back.");
    expect(heldLine("paste")).toBe("Nothing was pasted. Typing works again once access comes back.");
    expect(ptyTakenBanner([PTY_CAP], 1)?.held).toBeUndefined();
  });

  it("Open in Library goes to the Terminal's own page and changes nothing", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.terminal", section: "granted", n: 5 } });
  });
});

// A fake WebSocket and fake timers, as in src/reattach.test.ts: nothing here opens a real socket.
class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(d: unknown) { this.sent.push(d); }
  // As a browser does, a close is told a moment later.
  close() { if (this.closed) return; this.closed = true; this.readyState = 3; setTimeout(() => this.onclose?.(), 0); }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(data: unknown) { this.onmessage?.({ data }); }
}

const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(exists: () => Promise<boolean> = () => Promise.resolve(true)) {
  const sockets: FakeWs[] = [];
  const link = (after?: number | null) => new PtyLink(`ws://host/api/v1/ws/pty/7${after != null ? `?after=${after}` : ""}`, (u) => { const w = new FakeWs(u); sockets.push(w); return w; });
  const notices: { text: string; removed: boolean }[] = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const n = { text: "", removed: false, style: {}, setAttribute() {}, remove() { n.removed = true; } };
      Object.defineProperty(n, "textContent", { get: () => n.text, set: (v: string) => { n.text = v; } });
      notices.push(n);
      return n;
    },
  });
  const written: string[] = [];
  const term = {
    cols: 80, rows: 24,
    onResize: () => ({ dispose() {} }),
    write: (d: string | Uint8Array, cb?: () => void) => { written.push(typeof d === "string" ? d : new TextDecoder().decode(d)); cb?.(); },
    reset: () => { written.push("<reset>"); },
    dispose() {},
  };
  const hooks = { onExit: vi.fn() };
  const session = Object.create(LiveSession.prototype) as LiveSession & Record<string, unknown>;
  Object.assign(session, {
    term, el: { appendChild() {}, removeEventListener() {}, remove() {} },
    search: { clearDecorations() {} }, renderer: { dispose() {} }, scheduleFit: { cancel() {} },
    o: { hooks }, offs: [], connOffs: [], reconnector: null, offline: false, notice: null, visible: false,
    track() {}, id: "", ended: false, exitCode: null, at: null, cut: new CutStart(), held: false,
  });
  session.bind("7", link(), { open: () => link(session.resumeAt), exists });
  const sock = (i: number): FakeWs => { const w = sockets[i]; if (!w) throw new Error(`no socket ${i}`); return w; };
  const typed = (s: string) => (session as unknown as { input(data: string): void }).input(s);
  const shown = () => notices.filter((n) => !n.removed).map((n) => n.text);
  return { session, sockets, sock, written, hooks, typed, shown };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("a pane holds while the shells are taken", () => {
  it("closes its socket, sends nothing, keeps its screen and opens no other socket", async () => {
    const t = setup();
    t.sock(0).open(); await flush();
    t.sock(0).recv(bytes("$ make\nbuilt\n"));
    t.typed("ls");
    expect(t.sock(0).sent.some((d) => d instanceof Uint8Array)).toBe(true);
    const before = t.sock(0).sent.length;

    t.session.hold(true);
    expect(t.sock(0).closed).toBe(true);
    t.typed("rm -rf build\r");
    t.session.type("echo hi\r");
    expect(t.session.accepting).toBe(false);
    expect(t.sock(0).sent.length).toBe(before);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(1); // no reconnect while taken
    expect(t.written).toEqual(["$ make\nbuilt\n"]); // the screen stays as it was, nothing reset
    expect(t.shown()).toEqual([]); // no "Reconnecting…": the Terminal's banner says why
    expect(t.hooks.onExit).not.toHaveBeenCalled(); // the shell was not ended
    expect(t.session.ended).toBe(false);
  });

  it("reconnects to the same shell once access comes back, from where the screen got to", async () => {
    const t = setup();
    t.sock(0).open(); await flush();
    t.sock(0).recv('{"type":"hello","resume":{"start":0,"delta":true}}');
    t.sock(0).recv(bytes("abc"));
    t.session.hold(true);
    await vi.advanceTimersByTimeAsync(10_000);
    t.session.hold(false);
    expect(t.shown()).toEqual(["Reconnecting…"]);
    await vi.advanceTimersByTimeAsync(250);
    expect(t.sockets).toHaveLength(2);
    expect(t.sock(1).url).toBe("ws://host/api/v1/ws/pty/7?after=3");
    t.sock(1).open(); await flush();
    t.sock(1).recv('{"type":"hello","resume":{"start":3,"delta":true}}');
    t.sock(1).recv(bytes("def"));
    await flush();
    expect(t.written).toEqual(["abc", "def"]);
    expect(t.shown()).toEqual([]);
    t.typed("x");
    expect(t.sock(1).sent.some((d) => d instanceof Uint8Array)).toBe(true);
  });

  it("a shell that ended meanwhile says so when access comes back; nothing new is started", async () => {
    const t = setup(() => Promise.resolve(false));
    t.sock(0).open(); await flush();
    t.session.hold(true);
    t.session.hold(false);
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).close(); // the host refuses a session it no longer has
    await vi.advanceTimersByTimeAsync(10);
    expect(t.hooks.onExit).toHaveBeenCalledWith(null, "7");
    expect(t.written.at(-1)).toContain("This session ended while disconnected.");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(2);
  });

  it("a retry in flight when access is taken is dropped, and none follows", async () => {
    const t = setup();
    t.sock(0).open(); await flush();
    t.sock(0).close(); await flush(); // lost on its own: retrying
    await vi.advanceTimersByTimeAsync(250);
    expect(t.sockets).toHaveLength(2);
    t.session.hold(true);
    expect(t.sock(1).closed).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(2);
  });

  it("an ended pane has nothing to hold", async () => {
    const t = setup();
    t.sock(0).open(); await flush();
    t.sock(0).recv('{"type":"exit","code":0}');
    t.session.hold(true);
    t.session.hold(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(1);
  });
});
