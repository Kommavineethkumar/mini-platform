// `coding.checks` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests Terminal and the Agent
// really ship: the Agent is told and gets its answers, and an app that does not declare it is refused.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CHECKS_LINK, CHECKS_RANGE, CHECKS_RESULT, CHECKS_VERSION, parseCheckResult, parseChecks } from "@mini/sdk/coding-checks";
import { parseLinkMessage } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
type Frame = BrokerFrame & { posted: Record<string, unknown>[] };

it("the Agent hears how its command went and gets the text to add; another app hears nothing", async () => {
  const frames = new Map<string, Frame>();
  const apps = [shipped("terminal"), shipped("agent"), shipped("editor")];
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (frameId: string, appId: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => {
    const f: Frame = { frameId, appId, posted: [], post(m) { this.posted.push(m); }, command };
    frames.set(frameId, f);
    return f;
  };
  const text = "x".repeat(40_000);
  const terminal = add("t", "dev.mini.terminal", async (name) => (name === "link.open" ? { output: { accept: true, version: CHECKS_VERSION } } : { output: { ok: true, prompt: "It still fails.", attachment: { title: "tsc", text } } }));
  const agent = add("a", "dev.mini.agent"), editor = add("e", "dev.mini.editor");
  b.hello(terminal, { type: "link.hello", link: CHECKS_LINK, role: "provider", version: CHECKS_VERSION, features: [] });
  for (const f of [agent, editor]) b.hello(f, { type: "link.hello", link: CHECKS_LINK, role: "consumer", range: CHECKS_RANGE, features: [] });
  await tick();
  const status = (f: Frame) => f.posted.filter((m) => m.type === "link.status").at(-1);
  expect(status(agent)).toMatchObject({ state: "up", peer: { appId: "dev.mini.terminal" } });
  expect(status(editor)).toMatchObject({ state: "down", reason: "refused" });
  const check = { chat: "conv_1", command: "tsc", folder: "/w", running: false, last: { startedAt: 1, endedAt: 2, exit: 2, errors: 1 } };
  const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: CHECKS_LINK, kind: "state", data: { v: 1, checks: [check] } });
  if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
  b.publish("t", msg);
  expect(parseChecks(agent.posted.filter((m) => m.type === "link.data").at(-1)?.data)).toEqual([check]);
  expect(editor.posted.some((m) => m.type === "link.data")).toBe(false);
  await b.call("a", { type: "link.call", id: "c1", link: CHECKS_LINK, name: CHECKS_RESULT, args: { chat: "conv_1" } });
  expect(parseCheckResult(agent.posted.at(-1)?.output)).toMatchObject({ ok: true, attachment: { text } });
});
