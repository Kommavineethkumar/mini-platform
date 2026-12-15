// `mini.onResync`: one callback for "events may have been missed": the host dropped some (`events.lagged`) or the shell's
// socket reconnected (a `hello` after the first, which only says the connection opened).
import { describe, expect, it } from "vitest";
import { createMini } from "../src/mini";
import { FakeWS, makeFetch, makeShell, readyMini, tick } from "./harness";

function lastSocket(): FakeWS {
  const ws = FakeWS.instances.at(-1);
  if (!ws) throw new Error("no socket opened");
  return ws;
}

async function muxMini() {
  const shell = makeShell({ init: { eventMux: true, eventsConnected: true } });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch });
  await mini.ready();
  return { mini, shell };
}

describe("mini.onResync", () => {
  it("skips the first hello, then fires on a lagged event and on every reconnect", async () => {
    const { mini, shell } = await muxMini();
    let n = 0;
    const off = mini.onResync(() => { n++; });
    await tick();
    expect(n).toBe(0);
    shell.send({ type: "host.event", event: { type: "events.lagged", at: 1, skipped: 3 } });
    await tick();
    expect(n).toBe(1);
    shell.send({ type: "events.status", connected: false });
    shell.send({ type: "events.status", connected: true });
    await tick();
    expect(n).toBe(2);
    off();
    shell.close();
  });

  it("stops both listeners when unsubscribed", async () => {
    const { mini, shell } = await muxMini();
    let n = 0;
    const off = mini.onResync(() => { n++; });
    await tick();
    off();
    shell.send({ type: "host.event", event: { type: "events.lagged", at: 1, skipped: 3 } });
    shell.send({ type: "events.status", connected: false });
    shell.send({ type: "events.status", connected: true });
    await tick();
    expect(n).toBe(0);
    shell.close();
  });

  it("on a direct socket, skips only the hello that opens it", async () => {
    FakeWS.instances = [];
    const fresh = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    let n = 0;
    const offFresh = fresh.mini.onResync(() => { n++; });
    await tick();
    lastSocket().serverSend(JSON.stringify({ type: "hello", at: 1 }));
    expect(n).toBe(0);
    offFresh();
    fresh.shell.close();

    // Already open (another listener) when onResync subscribes: its hello is gone, so the next one is a reconnect.
    const late = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    const offOther = late.mini.on("apps.changed", () => {});
    await tick();
    const ws = lastSocket();
    ws.serverSend(JSON.stringify({ type: "hello", at: 1 }));
    const offLate = late.mini.onResync(() => { n++; });
    ws.serverSend(JSON.stringify({ type: "hello", at: 2 }));
    expect(n).toBe(1);
    offLate();
    offOther();
    late.shell.close();
  });
});
