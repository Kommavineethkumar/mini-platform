import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATTEMPT_TIMEOUT_MS, LiveSession } from "./live";
import { CutStart } from "./pictures/format";
import { PtyLink, type LinkSocket } from "./ptylink";

// A fake WebSocket and fake timers: nothing here waits or opens a real socket.
class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(d: unknown) { this.sent.push(d); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  drop() { this.readyState = 3; this.onclose?.(); }
  recv(data: unknown) { this.onmessage?.({ data }); }
}

const URL_OF = (id: string) => `ws://host/api/v1/ws/pty/${id}`;
const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const flush = () => vi.advanceTimersByTimeAsync(0);
/** Ends a title or colour that was cut off, before the screen starts over. */
const CAN = "\x18";

interface Notice { text: string; removed: boolean }

function setup(opts: { exists?: () => Promise<boolean> } = {}) {
  const sockets: FakeWs[] = [];
  // As in App.tsx: the first link names no position, a replacement names the one the screen reached.
  const link = (after?: number | null) => new PtyLink(URL_OF("7") + (after != null ? `?after=${after}` : ""), (u) => { const w = new FakeWs(u); sockets.push(w); return w; });
  const notices: Notice[] = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const n: Notice & { style: object; setAttribute(): void; remove(): void } = { text: "", removed: false, style: {}, setAttribute() {}, remove() { n.removed = true; } };
      Object.defineProperty(n, "textContent", { get: () => n.text, set: (v: string) => { n.text = v; } });
      notices.push(n);
      return n;
    },
  });
  const written: string[] = [];
  const parsed: (() => void)[] = [];
  let deferWrites = false;
  const term = {
    buffer: { active: { type: "normal" } },
    cols: 80, rows: 24,
    onResize: () => ({ dispose() {} }),
    write: (d: string | Uint8Array, cb?: () => void) => { written.push(typeof d === "string" ? d : new TextDecoder().decode(d)); if (deferWrites) { if (cb) parsed.push(cb); } else cb?.(); },
    reset: () => { written.push("<reset>"); },
    dispose() {},
  };
  const hooks = { onExit: vi.fn() };
  const session = Object.create(LiveSession.prototype) as LiveSession & Record<string, unknown>;
  Object.assign(session, {
    term, el: { appendChild() {}, removeEventListener() {}, remove() {} },
    search: { clearDecorations() {} }, renderer: { dispose() {} }, scheduleFit: { cancel() {} }, latest: { dispose() {} },
    o: { hooks }, offs: [], connOffs: [], reconnector: null, offline: false, notice: null, visible: false,
    track() {}, id: "", ended: false, exitCode: null, at: null, cut: new CutStart(),
  });
  const open = () => link(session.resumeAt);
  const exists = opts.exists ?? (() => Promise.resolve(true));
  const first = link();
  session.bind("7", first, { open, exists });
  const live = () => notices.filter((n) => !n.removed);
  const sock = (i: number): FakeWs => { const w = sockets[i]; if (!w) throw new Error(`no socket ${i}`); return w; };
  // This fixture bypasses the xterm constructor, which normally wires the input listener.
  const inputSession = session as unknown as { input(data: string): void };
  return { session, sockets, sock, written, deferWrites: (v: boolean) => { deferWrites = v; }, applyWrites: () => { for (const f of parsed.splice(0)) f(); }, hooks, notices, live, exists, type: (s: string) => inputSession.input(s) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("reattach", () => {
  it("a lost socket opens a new one to the same session id after 250 ms", async () => {
    const t = setup();
    t.sock(0).open();
    t.sock(0).drop();
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]);
    await vi.advanceTimersByTimeAsync(249);
    expect(t.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.sockets).toHaveLength(2);
    expect(t.sock(1).url).toBe(URL_OF("7"));
  });

  it("retries back off 250, 500, 1000, 2000, 4000, 4000 ms", async () => {
    const t = setup();
    t.sock(0).drop();
    for (const [i, d] of [250, 500, 1000, 2000, 4000, 4000].entries()) {
      await vi.advanceTimersByTimeAsync(d - 1);
      expect(t.sockets).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.sockets).toHaveLength(i + 2);
      t.sock(i + 1).drop(); // never opened: a failure, the host still lists the session
      await flush();
    }
  });

  it("the backoff restarts at 250 ms only after a socket has received a message", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).drop(); await flush(); // failure: next wait is 500
    await vi.advanceTimersByTimeAsync(500);
    expect(t.sockets).toHaveLength(3);
    t.sock(2).open(); await flush();
    t.sock(2).drop(); // opened but silent: the backoff continues (1000)
    await vi.advanceTimersByTimeAsync(999);
    expect(t.sockets).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.sockets).toHaveLength(4);
    t.sock(3).open(); await flush();
    t.sock(3).recv('{"type":"hello"}');
    t.sock(3).drop(); // carried traffic: starts over
    await vi.advanceTimersByTimeAsync(250);
    expect(t.sockets).toHaveLength(5);
  });

  it("the replay replaces the screen instead of appending to it", async () => {
    const t = setup();
    t.sock(0).open();
    t.sock(0).recv(bytes("old screen"));
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    expect(t.written).toEqual(["old screen"]); // the last screen stays while disconnected
    t.sock(1).open();
    t.sock(1).recv(bytes("replayed screen"));
    await flush();
    expect(t.written).toEqual(["old screen", CAN, "<reset>", "replayed screen"]);
    expect(t.live()).toEqual([]); // the notice is gone
  });

  it("a recording hears the output, a screen that starts over, and the end, and never what is typed", async () => {
    const t = setup(), heard: string[] = [];
    t.session.tap = { output: (b) => { heard.push(new TextDecoder().decode(b)); }, wipe: () => { heard.push("<wipe>"); }, resized: () => {}, over: (why) => { heard.push(`<${why}>`); } };
    t.sock(0).open(); await flush();
    t.sock(0).recv(bytes("one"));
    t.type("hunter2\r");
    t.sock(0).drop(); await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open(); await flush();
    t.sock(1).recv(bytes("one two"));
    t.session.dispose();
    expect(heard).toEqual(["one", "<wipe>", "one two", "<closed>"]);
  });

  it("an exit message does not trigger a reattach", async () => {
    const t = setup();
    t.sock(0).open();
    t.sock(0).recv('{"type":"exit","code":0}');
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(1);
    expect(t.hooks.onExit).toHaveBeenCalledWith(0, "7");
  });

  it("a 404 on reattach shows the ended notice and stops retrying", async () => {
    const exists = vi.fn(() => Promise.resolve(false));
    const t = setup({ exists });
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).drop(); // the upgrade was refused: the socket closes without ever opening
    await flush();
    expect(exists).toHaveBeenCalledTimes(1);
    expect(t.written.join("")).toContain("This session ended while disconnected.");
    expect(t.hooks.onExit).toHaveBeenCalledWith(null, "7");
    expect(t.live()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(2);
  });

  it("an unreachable host keeps retrying instead of ending the session", async () => {
    const t = setup({ exists: () => Promise.reject(new Error("offline")) });
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).drop(); await flush();
    await vi.advanceTimersByTimeAsync(500);
    expect(t.sockets).toHaveLength(3);
    expect(t.hooks.onExit).not.toHaveBeenCalled();
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]);
  });

  it("an attempt that never opens or closes is abandoned after 10 s and counted as a failure", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    await vi.advanceTimersByTimeAsync(ATTEMPT_TIMEOUT_MS - 1);
    expect(t.sock(1).closed).toBe(false);
    expect(t.sockets).toHaveLength(2); // only one attempt in flight
    await vi.advanceTimersByTimeAsync(1);
    expect(t.sock(1).closed).toBe(true);
    await vi.advanceTimersByTimeAsync(499);
    expect(t.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); // the backoff continued: 500 ms
    expect(t.sockets).toHaveLength(3);
  });

  it("keys typed while disconnected are not sent after reattach", async () => {
    const t = setup();
    t.sock(0).open();
    t.sock(0).drop();
    t.type("ls\r");
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    await vi.advanceTimersByTimeAsync(250); // nothing to replay: keys come back after the grace period
    t.type("pwd\r");
    const sent = t.sock(1).sent.filter((x) => typeof x !== "string").map((x) => new TextDecoder().decode(x as Uint8Array));
    expect(sent).toEqual(["pwd\r"]);
    expect(t.sock(0).sent).toEqual([]);
  });

  it("closing the tab cancels the pending retry", async () => {
    const t = setup();
    t.sock(0).drop();
    t.session.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(1);
  });

  it("closing the tab closes an attempt that is still opening", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.session.dispose();
    expect(t.sock(1).closed).toBe(true);
    t.sock(1).open(); await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sockets).toHaveLength(2);
  });

  it("an ordinary exit after a reattach shows the normal exit line", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    t.sock(1).recv(bytes("replayed"));
    await flush();
    t.sock(1).recv('{"type":"exit","code":3}');
    t.sock(1).drop();
    await vi.advanceTimersByTimeAsync(60_000);
    const out = t.written.join("");
    expect(out).toContain("process exited with code 3");
    expect(out).not.toContain("ended while disconnected");
    expect(t.hooks.onExit).toHaveBeenCalledWith(3, "7");
    expect(t.sockets).toHaveLength(2);
  });

  it("a reattached socket whose first message is exit shows the ended notice", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    t.sock(1).recv('{"type":"exit","code":0}');
    await flush();
    expect(t.written.join("")).toContain("This session ended while disconnected.");
    expect(t.live()).toEqual([]);
  });

  it("an exit long after an empty replay is an ordinary exit", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    t.sock(1).recv('{"type":"hello","flow":{"high":1,"step":1}}'); // a live session with no scrollback sends only the hello
    await vi.advanceTimersByTimeAsync(250);
    expect(t.live()).toEqual([]);
    t.sock(1).recv('{"type":"exit","code":1}');
    await flush();
    const out = t.written.join("");
    expect(out).toContain("process exited with code 1");
    expect(out).not.toContain("ended while disconnected");
  });

  it("the notice stays until the replay has been applied", async () => {
    const t = setup();
    t.deferWrites(true);
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    await flush();
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]); // opened is not enough
    t.sock(1).recv(bytes("replayed screen"));
    expect(t.written).toEqual([CAN, "replayed screen"]); // the old screen goes in its turn, after what was still to be drawn on it
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]); // handed to the terminal, not parsed yet
    t.type("early");
    expect(t.sock(1).sent.filter((x) => typeof x !== "string")).toEqual([]);
    t.applyWrites();
    expect(t.written).toContain("<reset>");
    expect(t.live()).toEqual([]);
    t.type("x");
    expect(t.sock(1).sent.filter((x) => typeof x !== "string")).toHaveLength(1);
  });

  it("a link lost during the replay grace keeps the Reconnecting notice", async () => {
    const t = setup();
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    await vi.advanceTimersByTimeAsync(100);
    t.sock(1).drop();
    await vi.advanceTimersByTimeAsync(200);
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]);
    t.type("x");
    expect(t.sockets.flatMap((w) => w.sent).filter((x) => typeof x !== "string")).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    t.sock(2).open();
    t.sock(2).recv(bytes("replayed"));
    await flush();
    expect(t.live()).toEqual([]);
    t.type("y");
    expect(t.sock(2).sent.filter((x) => typeof x !== "string")).toHaveLength(1);
  });

  it("the grace period does not end the notice while a replay is being applied", async () => {
    const t = setup();
    t.deferWrites(true);
    t.sock(0).drop();
    await vi.advanceTimersByTimeAsync(250);
    t.sock(1).open();
    t.sock(1).recv(bytes("big replay"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]);
    t.type("x");
    expect(t.sock(1).sent.filter((x) => typeof x !== "string")).toEqual([]);
    t.applyWrites();
    expect(t.live()).toEqual([]);
  });

  describe("on a host with stream positions", () => {
    const hello = (start: number, delta: boolean) => JSON.stringify({ type: "hello", protocol: 2, flow: { high: 2097152, step: 32768 }, resume: { start, delta } });
    const acks = (w: FakeWs) => w.sent.filter((x): x is string => typeof x === "string").map((x) => JSON.parse(x) as { type: string; bytes?: number }).filter((x) => x.type === "ack");
    /** A first link that showed `text` from the start of the stream and was then lost; the replacement is open. */
    const lostAfter = async (text: string) => {
      const t = setup();
      t.sock(0).open();
      t.sock(0).recv(hello(0, false));
      t.sock(0).recv(bytes(text));
      t.sock(0).drop();
      await vi.advanceTimersByTimeAsync(250);
      t.sock(1).open();
      return t;
    };

    it("reopens with the position the screen reached", async () => {
      const t = await lostAfter("old screen");
      expect(t.sock(0).url).toBe(URL_OF("7")); // an empty screen names no position
      expect(t.sock(1).url).toBe(`${URL_OF("7")}?after=10`);
      expect(t.session.resumeAt).toBe(10);
    });

    it("a delta reattach appends and does not reset the screen", async () => {
      const t = await lostAfter("old screen");
      t.sock(1).recv(hello(10, true));
      expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]); // the hello alone settles nothing
      t.sock(1).recv(bytes(" and more"));
      await flush();
      expect(t.written).toEqual(["old screen", " and more"]);
      expect(t.session.resumeAt).toBe(19);
      expect(t.live()).toEqual([]);
    });

    it("a delta reattach with nothing new ends Reconnecting after the grace period, and a later exit is a plain exit", async () => {
      const t = await lostAfter("old screen");
      t.sock(1).recv(hello(10, true));
      await vi.advanceTimersByTimeAsync(249);
      expect(t.live().map((n) => n.text)).toEqual(["Reconnecting…"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.live()).toEqual([]);
      expect(t.written).toEqual(["old screen"]);
      await vi.advanceTimersByTimeAsync(60_000);
      t.sock(1).recv('{"type":"exit","code":0}');
      await flush();
      const out = t.written.join("");
      expect(out).toContain("process exited");
      expect(out).not.toContain("ended while disconnected");
    });

    it("a delta chunk that overlaps what the screen already has is written once", async () => {
      const t = await lostAfter("old screen");
      t.sock(1).recv(hello(7, true)); // three bytes before the position this screen reached
      t.sock(1).recv(bytes("een and more"));
      await flush();
      expect(t.written).toEqual(["old screen", " and more"]);
      expect(t.session.resumeAt).toBe(19);
      expect(t.live()).toEqual([]);
      // The whole chunk is acknowledged, not only the part that was written.
      await vi.advanceTimersByTimeAsync(1000);
      expect(acks(t.sock(1)).reduce((n, a) => n + (a.bytes ?? 0), 0)).toBe(12);
    });

    it("a delta chunk the screen already has in full is dropped, acknowledged and still settles", async () => {
      const t = await lostAfter("old screen");
      t.sock(1).recv(hello(4, true));
      t.sock(1).recv(bytes("screen"));
      await flush();
      expect(t.written).toEqual(["old screen"]);
      expect(t.session.resumeAt).toBe(10);
      expect(t.live()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(acks(t.sock(1)).reduce((n, a) => n + (a.bytes ?? 0), 0)).toBe(6);
      t.sock(1).recv(bytes("!"));
      expect(t.written).toEqual(["old screen", "!"]);
      expect(t.session.resumeAt).toBe(11);
    });

    it("a snapshot reattach still resets, once", async () => {
      const t = await lostAfter("old screen");
      expect(t.written).toEqual(["old screen"]); // the first snapshot landed on an empty screen: no reset
      t.sock(1).recv(hello(300, false));
      expect(t.written).toEqual(["old screen"]); // kept until the snapshot really arrives
      t.sock(1).recv(bytes("snapshot"));
      t.sock(1).recv(bytes(" then live"));
      await flush();
      expect(t.written).toEqual(["old screen", CAN, "<reset>", "snapshot", " then live"]);
      expect(t.session.resumeAt).toBe(318);
      expect(t.live()).toEqual([]);
    });

    it("a reset frame mid-stream resets before the snapshot is written", async () => {
      const t = setup();
      t.sock(0).open();
      t.sock(0).recv(hello(0, false));
      t.sock(0).recv(bytes("old screen"));
      t.sock(0).recv('{"type":"reset","start":500}');
      expect(t.written).toEqual(["old screen"]);
      t.sock(0).recv(bytes("caught up"));
      t.sock(0).recv(bytes(" live"));
      expect(t.written).toEqual(["old screen", CAN, "<reset>", "caught up", " live"]);
      expect(t.session.resumeAt).toBe(514);
      expect(t.live()).toEqual([]);
      expect(t.sockets).toHaveLength(1);
    });

    it("an abandoned attempt does not move the position", async () => {
      const t = await lostAfter("old screen");
      t.sock(1).drop(); // opened, lost before it carried anything
      await flush();
      expect(t.session.resumeAt).toBe(10);
      await vi.advanceTimersByTimeAsync(500);
      expect(t.sock(2).url).toBe(`${URL_OF("7")}?after=10`);
      expect(t.written).toEqual(["old screen"]);
    });

    it("an attempt that timed out after receiving data does not move the position", async () => {
      const t = setup();
      t.sock(0).open();
      t.sock(0).recv(hello(0, false));
      t.sock(0).recv(bytes("old screen"));
      t.sock(0).drop();
      await vi.advanceTimersByTimeAsync(250);
      // Never opens, so it is never wired; what it was sent stays in the link and is thrown away with it.
      t.sock(1).recv(hello(10, true));
      t.sock(1).recv(bytes(" lost bytes"));
      await vi.advanceTimersByTimeAsync(ATTEMPT_TIMEOUT_MS);
      expect(t.sock(1).closed).toBe(true);
      expect(t.session.resumeAt).toBe(10);
      expect(t.written).toEqual(["old screen"]);
      await vi.advanceTimersByTimeAsync(500);
      expect(t.sock(2).url).toBe(`${URL_OF("7")}?after=10`);
    });
  });
});
