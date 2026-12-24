// `coding.look` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests the Browser and the Agent
// really ship: what the Agent asks arrives, the fullest state fits, and an app that does not declare the link gets nothing of it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLinkMessage } from "@mini/sdk/link";
import { fitLooks, type Look, LOOK_HOLD, LOOK_KEYS, LOOK_LINK, LOOK_RANGE, LOOK_TURN, LOOK_VERSION, parseLookAsk, parseLooks } from "@mini/sdk/page-look";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
const LOOK: Look = { key: "c-1", address: `localhost:5173/${"deep/".repeat(50)}`, look: "changed", errors: 2, at: 5 };
type Frame = BrokerFrame & { posted: Record<string, unknown>[] };
function world(apps: BrokerApp[]) {
  const frames = new Map<string, Frame>();
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (frameId: string, appId: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => {
    const f: Frame = { frameId, appId, posted: [], post(m) { this.posted.push(m); }, command };
    frames.set(frameId, f);
    return f;
  };
  return { b, add };
}
const last = (f: Frame, type: string) => f.posted.filter((m) => m.type === type).at(-1);

describe("coding.look through the shell", () => {
  it("a run's start and end reach the Browser, and what became of the page reaches the Agent", async () => {
    const w = world([shipped("browser"), shipped("agent")]), asked: unknown[] = [];
    const browser = w.add("b", "dev.mini.browser", async (name, args) => {
      if (name === "link.open") return { output: { accept: true, version: LOOK_VERSION } };
      const a = args as { name?: unknown; args?: unknown };
      asked.push([a.name, parseLookAsk(a.args)]);
      return { output: { ok: true } };
    });
    const agent = w.add("a", "dev.mini.agent");
    w.b.hello(browser, { type: "link.hello", link: LOOK_LINK, role: "provider", version: LOOK_VERSION, features: [] });
    w.b.hello(agent, { type: "link.hello", link: LOOK_LINK, role: "consumer", range: LOOK_RANGE, features: [] });
    await tick();
    expect(last(agent, "link.status")).toMatchObject({ state: "up", peer: { appId: "dev.mini.browser" } });
    await w.b.call("a", { type: "link.call", id: "1", link: LOOK_LINK, name: LOOK_HOLD, args: { key: "c-1" } });
    await w.b.call("a", { type: "link.call", id: "2", link: LOOK_LINK, name: LOOK_TURN, args: { key: "c-1", files: ["src/App.tsx"] } });
    expect(asked).toEqual([[LOOK_HOLD, { key: "c-1", files: [] }], [LOOK_TURN, { key: "c-1", files: ["src/App.tsx"] }]]);
    const all = Array.from({ length: LOOK_KEYS + 2 }, (_, i) => ({ ...LOOK, key: `c-${i}` }));
    const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: LOOK_LINK, kind: "state", data: fitLooks(all) });
    if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
    w.b.publish("b", msg);
    const got = parseLooks(last(agent, "link.data")?.data);
    expect(got).toHaveLength(LOOK_KEYS);
    expect(got.at(-1)).toMatchObject({ key: "c-7", look: "changed", errors: 2, at: 5 });
  });

  it("an app that does not declare it, and the Agent without the Browser, get nothing", async () => {
    const w = world([shipped("agent"), { id: "x.other", version: "1.0.0", enabled: true, provides: [], consumes: [] }]);
    const agent = w.add("a", "dev.mini.agent"), other = w.add("x", "x.other");
    for (const f of [agent, other]) w.b.hello(f, { type: "link.hello", link: LOOK_LINK, role: "consumer", range: LOOK_RANGE, features: [] });
    await tick();
    expect(last(agent, "link.status")).toMatchObject({ state: "down", reason: "no_provider" });
    expect(last(other, "link.status")).not.toMatchObject({ state: "up" });
    expect(parseLooks({ v: 1, looks: [{ key: "a", address: "x", look: "odd", at: 1 }, null] })).toEqual([]);
  });
});
