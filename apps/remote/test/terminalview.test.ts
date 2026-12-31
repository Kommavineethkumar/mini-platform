// The phone's terminal view: the ask-and-wait flow, the event-stream reader, typing and the ways a view ends.
import { describe, expect, it } from "vitest";
import { createSseParser, createTerminalLink, createTerminalView, decodeBase64, viewMessage, type TerminalLink, type ViewState } from "../src/terminalview";
import { TerminalError } from "../src/terminalview";

const b64 = (s: string) => btoa(s);
const frame = (event: string, data: string) => `event: ${event}\ndata: ${data}\n\n`;
const lastOf = (s: ViewState[]): ViewState => s[s.length - 1] ?? { phase: "idle" };
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function stream(chunks: string[], keepOpen?: AbortSignal): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const k of chunks) c.enqueue(enc.encode(k));
      if (!keepOpen) c.close();
      else keepOpen.addEventListener("abort", () => { try { c.close(); } catch { /* closed */ } });
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("the event-stream parser", () => {
  it("returns whole frames across chunk boundaries and drops keepalive comments", () => {
    const parse = createSseParser();
    expect(parse("event: hel")).toEqual([]);
    expect(parse('lo\ndata: {"write":false}\n\n: keepalive\n\nevent: out\r\ndata: aGk=\r\n\r\n')).toEqual([
      { event: "hello", data: '{"write":false}' },
      { event: "out", data: "aGk=" },
    ]);
  });
  it("decodes base64 output bytes", () => {
    expect(text(decodeBase64(b64("ls\r\n")))).toBe("ls\r\n");
  });
});

describe("the link to the host", () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const mk = (res: (url: string) => Response, token: string | null = "tok") =>
    createTerminalLink({ base: "/api/v1/remote/client/rs_1/", token: () => token, fetch: async (url, init) => { seen.push({ url, init }); return res(url); } });

  it("asks with the phone's token and the terminal's name", async () => {
    seen.length = 0;
    const link = mk(() => json(200, { attachId: "req_1", write: true }));
    expect(await link.ask("t1", true)).toEqual({ attachId: "req_1", write: true });
    expect(seen[0].url).toBe("/api/v1/remote/client/rs_1/terminal/attach");
    expect(new Headers(seen[0].init?.headers).get("authorization")).toBe("Bearer tok");
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({ terminalId: "t1", write: true });
  });
  it("types and resizes through the input route", async () => {
    seen.length = 0;
    const link = mk(() => json(200, { ok: true }));
    await link.input("req 1", "ls\r");
    await link.resize("req 1", 80, 24);
    expect(seen.map((s) => s.url)).toEqual(Array(2).fill("/api/v1/remote/client/rs_1/terminal/req%201/input"));
    expect(seen.map((s) => JSON.parse(String(s.init?.body)))).toEqual([{ data: "ls\r" }, { cols: 80, rows: 24 }]);
  });
  it("cancels the ask with a DELETE on the attach route", async () => {
    seen.length = 0;
    await mk(() => json(200, { ok: true })).cancel("req 1");
    expect(seen[0].url).toBe("/api/v1/remote/client/rs_1/terminal/req%201");
    expect(seen[0].init?.method).toBe("DELETE");
    expect(new Headers(seen[0].init?.headers).get("authorization")).toBe("Bearer tok");
    // An ask the computer no longer has is already gone, not a failure.
    await expect(mk(() => json(404, { error: { message: "No such terminal view." } })).cancel("a")).resolves.toBeUndefined();
    await expect(mk(() => json(401, { error: { message: "no" } })).cancel("a")).rejects.toBeInstanceOf(TerminalError);
  });
  it("names why the stream did not open", async () => {
    const kinds = async (res: Response) => mk(() => res).open("a").then(() => "open", (e: TerminalError) => e.kind);
    expect(await kinds(json(409, { error: { code: "conflict", message: "Waiting", detail: { reason: "pending" } } }))).toBe("pending");
    expect(await kinds(json(409, { error: { code: "conflict", message: "already open" } }))).toBe("busy");
    expect(await kinds(json(403, { error: { code: "forbidden", message: "no" } }))).toBe("denied");
    expect(await kinds(json(408, { error: { code: "request_expired", message: "late" } }))).toBe("expired");
    expect(await kinds(json(404, { error: { code: "not_found", message: "gone" } }))).toBe("gone");
    expect(await kinds(json(401, {}))).toBe("unpaired");
  });
  it("does nothing without a token", async () => {
    seen.length = 0;
    await expect(mk(() => json(200, {}), null).ask("t1", false)).rejects.toMatchObject({ kind: "unpaired" });
    expect(seen).toEqual([]);
  });
});

describe("a terminal view", () => {
  const run = (link: Partial<TerminalLink>, opts = {}) => {
    const states: ViewState[] = [];
    const out: Array<[string, boolean]> = [];
    const view = createTerminalView(
      { ask: async () => ({ attachId: "a1", write: false }), open: async () => { throw new Error("unset"); }, input: async () => undefined, resize: async () => undefined, cancel: async () => undefined, ...link },
      { state: (s) => states.push(s), output: (b, r) => out.push([text(b), r]) },
      { pollMs: 1, sleep: async () => undefined, ...opts },
    );
    return { view, states, out };
  };
  const phases = (s: ViewState[]) => s.map((x) => x.phase);

  it("closing while the computer has not answered cancels the ask", async () => {
    const cancelled: string[] = [];
    const { view, states } = run({
      open: (_id, signal) => new Promise((_, rej) => signal?.addEventListener("abort", () => rej(new TerminalError("pending", "Waiting", 409)))),
      cancel: async (id) => { cancelled.push(id); },
    });
    const done = view.run("t1", false);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    view.close();
    await done;
    expect(cancelled).toEqual(["a1"]);
    expect(phases(states).at(-1)).toBe("ended");
  });
  it("does not cancel an ask the computer already answered", async () => {
    const cancelled: string[] = [];
    const { view } = run({
      open: async () => stream([frame("hello", '{"write":false,"start":0,"maxSeconds":900}'), frame("end", '{"reason":"closed"}')]),
      cancel: async (id) => { cancelled.push(id); },
    });
    await view.run("t1", false);
    view.close();
    const denied = run({ open: async () => { throw new TerminalError("denied", "no", 403); }, cancel: async (id) => { cancelled.push(id); } });
    await denied.view.run("t1", false);
    expect(cancelled).toEqual([]);
  });
  it("waits while the computer has not answered, then follows the shell", async () => {
    let tries = 0;
    const { view, states, out } = run({
      open: async () => {
        if (++tries < 3) throw new TerminalError("pending", "Waiting", 409);
        return stream([frame("hello", '{"write":false,"start":0,"maxSeconds":900}'), frame("out", b64("$ ")), frame("out", b64("ls")), frame("end", '{"reason":"closed"}')]);
      },
    });
    await view.run("t1", false);
    expect(tries).toBe(3);
    expect(phases(states)).toEqual(["asking", "waiting", "live", "ended"]);
    expect(out).toEqual([["$ ", false], ["ls", false]]);
  });

  it("shows a reset as a clear before the fresh snapshot", async () => {
    const { view, out } = run({ open: async () => stream([frame("hello", '{"write":false}'), frame("reset", '{"start":4}'), frame("out", b64("new"))]) });
    await view.run("t1", false);
    expect(out).toEqual([["", true], ["new", false]]);
  });

  it("is view-only unless the computer allowed typing", async () => {
    const typed: string[] = [];
    const ctl = new AbortController();
    const { view, states } = run({ input: async (_, d) => { typed.push(d); }, open: async () => stream([frame("hello", '{"write":false}')], ctl.signal) });
    const done = view.run("t1", false);
    await new Promise((r) => setTimeout(r, 10));
    expect(states.at(-1)?.phase).toBe("live");
    expect(await view.send("rm -rf /\r")).toBe(false);
    expect(typed).toEqual([]);
    view.close(); ctl.abort();
    await done;
  });

  it("types and resizes when allowed", async () => {
    const typed: string[] = [];
    const sizes: Array<[number, number]> = [];
    const ctl = new AbortController();
    const { view } = run({
      ask: async () => ({ attachId: "a1", write: true }),
      input: async (_, d) => { typed.push(d); },
      resize: async (_, c, r) => { sizes.push([c, r]); },
      open: async () => stream([frame("hello", '{"write":true}')], ctl.signal),
    });
    const done = view.run("t1", true);
    await new Promise((r) => setTimeout(r, 10));
    expect(await view.send("ls\r")).toBe(true);
    await view.resize(100, 30);
    expect(typed).toEqual(["ls\r"]);
    expect(sizes).toEqual([[100, 30]]);
    view.close(); ctl.abort();
    await done;
    expect(await view.send("late")).toBe(false);
  });

  it("says so when the computer refuses or does not answer", async () => {
    const denied = run({ open: async () => { throw new TerminalError("denied", "no", 403); } });
    await denied.view.run("t1", false);
    expect(denied.states.at(-1)).toMatchObject({ phase: "denied" });
    expect(viewMessage(lastOf(denied.states))).toMatch(/did not allow/);

    const late = run({ open: async () => { throw new TerminalError("pending", "Waiting", 409); } }, { waitMs: 0 });
    await late.view.run("t1", false);
    expect(late.states.at(-1)).toMatchObject({ phase: "expired" });

    const stale = run({ open: async () => { throw new TerminalError("expired", "late", 408); } });
    await stale.view.run("t1", false);
    expect(viewMessage(lastOf(stale.states))).toMatch(/Ask again/);
  });

  it("goes on waiting when the phone loses its connection before the computer answered, and never says it in the browser's words", async () => {
    let tries = 0;
    const { view, states } = run({
      open: async () => {
        tries++;
        if (tries === 2 || tries === 3) throw new TypeError("Load failed");
        if (tries < 5) throw new TerminalError("pending", "Waiting", 409);
        return stream([frame("hello", '{"write":false,"start":0,"maxSeconds":900}'), frame("end", '{"reason":"closed"}')]);
      },
    });
    await view.run("t1", false);
    expect(phases(states)).toEqual(["asking", "waiting", "live", "ended"]);
    const off = run({ ask: async () => { throw new TypeError("Load failed"); } });
    await off.view.run("t1", false);
    expect(viewMessage(lastOf(off.states))).toMatch(/^Can't reach your computer\./);
  });
  it("reports an ask that fails", async () => {
    const r = run({ ask: async () => { throw new TerminalError("unpaired", "gone", 401); } });
    await r.view.run("t1", false);
    expect(phases(r.states)).toEqual(["asking", "unpaired"]);
  });

  it("ends, not hangs, when the connection drops, and asks cleanly again", async () => {
    let n = 0;
    const { view, states } = run({ open: async () => (++n === 1 ? stream([frame("hello", '{"write":false}'), frame("out", b64("x"))]) : (() => { throw new TerminalError("gone", "No such terminal view.", 404); })()) });
    await view.run("t1", false);
    expect(states.at(-1)).toEqual({ phase: "ended", reason: "dropped" });
    expect(viewMessage(lastOf(states))).toMatch(/Ask again/);
    // The host freed the first view; the next ask is a new request.
    await view.run("t1", false);
    expect(phases(states).slice(-3)).toEqual(["asking", "waiting", "ended"]);
  });

  it("reports the shell's exit and the time limit", async () => {
    const exit = run({ open: async () => stream([frame("hello", '{"write":false}'), frame("exit", '{"code":2}'), frame("end", '{"reason":"exited"}')]) });
    await exit.view.run("t1", false);
    expect(viewMessage(lastOf(exit.states))).toBe("The shell ended (exit 2).");
    const limit = run({ open: async () => stream([frame("hello", '{"write":false}'), frame("end", '{"reason":"limit"}')]) });
    await limit.view.run("t1", false);
    expect(viewMessage(lastOf(limit.states))).toMatch(/time limit/);
  });

  it("can be closed while waiting", async () => {
    let opens = 0;
    const { view, states } = run({ open: async () => { opens++; throw new TerminalError("pending", "Waiting", 409); } }, { sleep: () => new Promise((r) => setTimeout(r, 5)) });
    const done = view.run("t1", false);
    await new Promise((r) => setTimeout(r, 12));
    view.close();
    await done;
    const seen = opens;
    await new Promise((r) => setTimeout(r, 20));
    expect(opens).toBe(seen);
    expect(states.at(-1)).toEqual({ phase: "ended", reason: "closed" });
  });
});
