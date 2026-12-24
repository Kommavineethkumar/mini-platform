// A view that stays open past the 24 h app token lifetime keeps host access (CONTRACT § 5 `token` and `slot`;
// docs/PUNCHLIST.md PL-1). The shell pushes a fresh token an hour before the old one expires.
import { describe, expect, it, vi } from "vitest";
import { FakeWS, INIT, makeFetch, makeShell, readyMini, tick } from "./harness";
import { HostClient } from "../src/http";
import { createMini } from "../src/mini";

const OLD = INIT.token;
const NEW = "tok_renewed_0123456789";
const auth = (c: { headers: Record<string, string> }) => c.headers.Authorization;

describe("token renewal", () => {
  it("uses the renewed token for fetch from then on", async () => {
    const { mini, shell, calls } = await readyMini();
    await mini.cap("storage.kv", "get", { key: "a" });
    expect(auth(calls[0]!)).toBe(`Bearer ${OLD}`);
    shell.send({ type: "token", token: NEW });
    await tick();
    await mini.cap("storage.kv", "get", { key: "b" });
    await mini.request("GET", "/api/v1/status");
    await (await mini.hostFetch("/api/v1/status")).text();
    expect(calls.slice(1).map(auth)).toEqual([`Bearer ${NEW}`, `Bearer ${NEW}`, `Bearer ${NEW}`]);
  });

  it("opens new WebSockets (pty, mini.wsUrl) with the renewed token", async () => {
    FakeWS.instances = [];
    const { mini, shell } = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    expect(mini.wsUrl("/api/v1/ws/pty/p1")).toBe(`ws://127.0.0.1:7410/api/v1/ws/pty/p1?token=${OLD}`);
    shell.send({ type: "token", token: NEW });
    await tick();
    expect(mini.wsUrl("/api/v1/ws/pty/p1", { cols: 80 })).toBe(`ws://127.0.0.1:7410/api/v1/ws/pty/p1?cols=80&token=${NEW}`);
    mini.pty.connect("p2");
    expect(FakeWS.instances.at(-1)!.url).toBe(`ws://127.0.0.1:7410/api/v1/ws/pty/p2?token=${NEW}`);
  });

  it("moves the live events socket to the new token without a gap or duplicate events", async () => {
    FakeWS.instances = [];
    const { mini, shell } = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    const seen: string[] = [];
    mini.on("badge", (e) => { seen.push(`b${String(e.n)}`); });
    await tick();
    const first = FakeWS.instances[0]!;
    expect(first.url).toContain(`token=${OLD}`);
    expect(first.readyState).toBe(1);

    shell.send({ type: "token", token: NEW });
    await tick(); // the replacement opens
    const second = FakeWS.instances[1]!;
    expect(second.url).toContain(`token=${NEW}`);
    expect(FakeWS.instances).toHaveLength(2); // one new socket, not a retry storm
    expect(first.readyState).toBe(3); // the old one is closed once the new one is up
    // Events keep coming over the new socket, and the retired one delivers nothing.
    second.serverSend(JSON.stringify({ type: "badge", n: 1 }));
    first.serverSend(JSON.stringify({ type: "badge", n: 9 }));
    expect(seen).toEqual(["b1"]);
  });

  it("keeps delivering on the old socket until the new one is open, and drops a replacement that never connected", async () => {
    class ManualWS {
      static instances: ManualWS[] = [];
      readyState = 0; onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
      constructor(public url: string) { ManualWS.instances.push(this); }
      open() { this.readyState = 1; this.onopen?.(); }
      close() { this.readyState = 3; this.onclose?.(); }
      serverSend(data: unknown) { this.onmessage?.({ data }); }
    }
    const { mini, shell } = await readyMini(() => ({ json: {} }), { WebSocket: ManualWS as never });
    const seen: number[] = [];
    mini.on("badge", (e) => { seen.push(e.n as number); });
    const [first] = ManualWS.instances;
    first!.open();

    shell.send({ type: "token", token: "tok_second_0123456789" });
    await tick();
    const second = ManualWS.instances[1]!;
    expect(second.readyState).toBe(0); // still connecting
    first!.serverSend(JSON.stringify({ type: "badge", n: 1 })); // the old socket still delivers
    // A second renewal while the first replacement is still connecting: that replacement is dropped, the old socket stays up.
    shell.send({ type: "token", token: NEW });
    await tick();
    const third = ManualWS.instances[2]!;
    expect(second.readyState).toBe(3);
    expect(third.url).toContain(`token=${NEW}`);
    first!.serverSend(JSON.stringify({ type: "badge", n: 2 }));
    third.open();
    expect(first!.readyState).toBe(3); // retired when the replacement opened
    third.serverSend(JSON.stringify({ type: "badge", n: 3 }));
    first!.serverSend(JSON.stringify({ type: "badge", n: 4 })); // ignored
    expect(seen).toEqual([1, 2, 3]);
    expect(ManualWS.instances).toHaveLength(3);
  });

  it("renewing twice in a row leaves exactly one live socket", async () => {
    FakeWS.instances = [];
    const { mini, shell } = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    const seen: number[] = [];
    mini.on("badge", (e) => { seen.push(e.n as number); });
    await tick();
    shell.send({ type: "token", token: "tok_second_0123456789" });
    shell.send({ type: "token", token: NEW });
    await tick(20);
    const live = FakeWS.instances.filter((w) => w.readyState === 1);
    expect(live).toHaveLength(1);
    expect(live[0]!.url).toContain(`token=${NEW}`);
    for (const w of FakeWS.instances) w.serverSend(JSON.stringify({ type: "badge", n: 1 }));
    expect(seen).toEqual([1]);
  });

  it("a renewal with no listeners opens nothing; the first subscriber then uses the new token", async () => {
    FakeWS.instances = [];
    const { mini, shell } = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    shell.send({ type: "token", token: NEW });
    await tick();
    expect(FakeWS.instances).toHaveLength(0);
    mini.on("badge", () => {});
    expect(FakeWS.instances[0]!.url).toContain(`token=${NEW}`);
  });

  it("ignores a token that is malformed, and one that is not from the shell", async () => {
    const { mini, shell, calls } = await readyMini();
    shell.send({ type: "token", token: "short" });
    shell.send({ type: "token", token: 42 });
    shell.send({ type: "token" });
    shell.stranger({ mini: 1, type: "token", token: NEW });
    await tick();
    await mini.cap("storage.kv", "get", { key: "a" });
    expect(auth(calls[0]!)).toBe(`Bearer ${OLD}`);
  });

  it("tells listeners (without handing them the token)", async () => {
    const { mini, shell } = await readyMini();
    const got: unknown[] = [];
    mini.on("token", (v) => got.push(v));
    shell.send({ type: "token", token: NEW });
    await tick();
    expect(got).toHaveLength(1);
    expect(JSON.stringify(got)).not.toContain(NEW);
  });
});

describe("slot changes", () => {
  it("updates mini.view.slot and tells listeners", async () => {
    const { mini, shell } = await readyMini();
    expect(mini.view.slot).toBe("pane");
    const seen: string[] = [];
    mini.on("slot", (s) => seen.push(s));
    shell.send({ type: "slot", slot: "dock" });
    shell.send({ type: "slot", slot: "dock" }); // no change: no second event
    shell.send({ type: "slot", slot: "nowhere" });
    shell.send({ type: "slot", slot: 3 });
    await tick();
    expect(mini.view.slot).toBe("dock");
    expect(mini.view.id).toBe("main");
    expect(seen).toEqual(["dock"]);
  });
});

describe("a long-lived view", () => {
  it("stays authorised across two renewals while calls and the events socket go on", async () => {
    FakeWS.instances = [];
    const shell = makeShell();
    const f = makeFetch(() => ({ json: {} }));
    const mini = createMini({ bridge: shell.bridge, fetch: f.fetch, WebSocket: FakeWS as never, root: { classList: { toggle: () => {} } } });
    await mini.ready();
    mini.on("settings.changed", () => {});
    await tick();
    for (const t of ["tok_day_two_0123456789", "tok_day_three_0123456789"]) {
      shell.send({ type: "token", token: t });
      await tick(10);
      await mini.kv.get("x");
      expect(auth(f.calls.at(-1)!)).toBe(`Bearer ${t}`);
      expect(FakeWS.instances.filter((w) => w.readyState === 1).at(-1)!.url).toContain(`token=${t}`);
    }
    shell.close();
  });
});

describe("sidebar", () => {
  it("tells the view when the shell shows or hides the sidebar", async () => {
    const { mini, shell } = await readyMini();
    const seen: boolean[] = [];
    mini.on("sidebar", (e) => seen.push(e.visible));
    expect(mini.sidebarVisible).toBe(true);
    shell.send({ type: "sidebar", visible: false });
    shell.send({ type: "sidebar", visible: false }); // no change: no event
    shell.send({ type: "sidebar", visible: "no" }); // not a boolean: ignored
    await tick();
    expect(mini.sidebarVisible).toBe(false);
    shell.send({ type: "sidebar", visible: true });
    await tick();
    expect(seen).toEqual([false, true]);
  });
});

// The computer slept past the token's end (a weekend with the lid closed): the shell's timer stood still, so the first call after is
// refused. The host says so before it does anything (`detail.reason: "token_refused"`), and the call goes again, once, with a new token.
describe("a token that ended while the computer slept", () => {
  const REFUSED = { status: 401, json: { error: { code: "unauthenticated", message: "Sign-in token missing or no longer valid.", detail: { reason: "token_refused" } } } };
  /** A shell that answers `token.refused`; `give` is the token it finds, or null when the host has none for this view. */
  async function asleep(give: string | null, handler: Parameters<typeof makeFetch>[0]) {
    const r = await readyMini(handler);
    const asked: string[] = [];
    const { parent } = r.shell.bridge;
    r.shell.bridge.parent = { postMessage(m: unknown) {
      parent?.postMessage(m, "*");
      const d = m as { type?: string; id?: string };
      if (d.type !== "token.refused") return;
      asked.push(JSON.stringify(d));
      if (give) r.shell.send({ type: "token", token: give });
      r.shell.send({ type: "token.refused.result", re: d.id, ok: !!give });
    } };
    return { ...r, asked };
  }
  const onlyNew = (c: { headers: Record<string, string> }) => (auth(c) === `Bearer ${NEW}` ? { json: { value: { present: true, value: 1 } } } : REFUSED);

  it("sends what was refused once more with a new token, a write included, and asks for one token however many calls were refused", async () => {
    const { mini, calls, asked } = await asleep(NEW, onlyNew);
    await Promise.all([mini.cap("storage.kv", "set", { key: "a", value: 1 }), mini.request("GET", "/api/v1/status"), mini.hostFetch("/api/v1/status")]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain(OLD);
    expect(calls.map(auth)).toEqual([OLD, OLD, OLD, NEW, NEW, NEW].map((t) => `Bearer ${t}`));
    expect(calls[3]).toMatchObject({ method: "POST", body: { key: "a", value: 1 } });
    expect(calls.some((c) => c.url.includes(OLD) || c.url.includes(NEW))).toBe(false);
  });

  it("does the same for an action, whose answer is read whatever its status", async () => {
    const { mini, calls } = await asleep(NEW, (c) => (auth(c) === `Bearer ${NEW}` ? { json: { status: "ok", output: 7 } } : REFUSED));
    expect(await mini.invoke("x.y.v1", {})).toMatchObject({ status: "ok", output: 7 });
    expect(calls).toHaveLength(2);
  });

  it("tries once only: a new token that is refused too is the answer", async () => {
    const { mini, calls, asked } = await asleep(NEW, () => REFUSED);
    await expect(mini.cap("storage.kv", "get", { key: "a" })).rejects.toMatchObject({ code: "unauthenticated", status: 401 });
    expect([calls.length, asked.length]).toEqual([2, 1]);
  });

  it("fails as it did when there is no new token (the app was turned off, or removed)", async () => {
    const { mini, calls } = await asleep(null, () => REFUSED);
    await expect(mini.cap("storage.kv", "get", { key: "a" })).rejects.toMatchObject({ code: "unauthenticated" });
    expect(calls).toHaveLength(1);
  });

  it("never sends again what was refused for another reason: a portal's 401 can come after work was done", async () => {
    for (const detail of [undefined, { reason: "signed_out" }]) {
      const { mini, calls, asked } = await asleep(NEW, () => ({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in to this portal again.", detail } } }));
      await expect(mini.portal.request("acct_1", "POST", "/orgs", { name: "x" })).rejects.toMatchObject({ code: "unauthenticated" });
      expect([calls.length, asked.length]).toEqual([1, 0]);
    }
  });

  it("does not send a stream again, which the first try used up", async () => {
    const send = vi.fn(async () => new Response(JSON.stringify(REFUSED.json), { status: 401 })), renew = vi.fn(async () => {});
    const client = new HostClient("http://127.0.0.1:7410", OLD, send, undefined, renew);
    const body = new ReadableStream({ start(c) { c.close(); } });
    expect((await client.fetch("/api/v1/x", { method: "POST", body })).status).toBe(401);
    expect([send.mock.calls.length, renew.mock.calls.length]).toEqual([1, 0]);
  });

  it("uses the token that came while the call was on its way, without asking", async () => {
    const { mini, shell, calls, asked } = await asleep(NEW, async (c) => {
      if (auth(c) === `Bearer ${NEW}`) return new Response(JSON.stringify({ ok: 1 }));
      shell.send({ type: "token", token: NEW });
      await tick();
      return new Response(JSON.stringify(REFUSED.json), { status: 401 });
    });
    expect(await mini.request("GET", "/api/v1/status")).toEqual({ ok: 1 });
    expect([calls.length, asked.length]).toEqual([2, 0]);
  });
});
