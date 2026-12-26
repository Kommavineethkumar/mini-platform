// `agent.changes` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests the Agent and the Editor
// really ship: the Editor gets its answers, also a long text, and an app that does not declare it is refused.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { AGENT_CHANGES_LINK, AGENT_CHANGES_RANGE, AGENT_CHANGES_VERSION, CHANGES_BEFORE, CHANGES_LIMITS, parseBeforeText, parseChangesFailed, parseFileAsk } from "@mini/sdk/agent-changes";
import { parseLinkMessage } from "@mini/sdk/link";
import { type BrokerApp, type BrokerFrame, LinkBroker } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
type Frame = BrokerFrame & { posted: Record<string, unknown>[] };

it("the Editor asks the Agent about a file and hears when something was put back; another app hears nothing", async () => {
  const frames = new Map<string, Frame>(), apps = [shipped("agent"), shipped("editor"), shipped("notes")];
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (name: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => {
    const f: Frame = { frameId: name, appId: `dev.mini.${name}`, posted: [], post(m) { this.posted.push(m); }, command };
    frames.set(name, f);
    return f;
  };
  const text = "x".repeat(CHANGES_LIMITS.text), asked: unknown[] = [];
  const agent = add("agent", async (name, args) => { asked.push(args); return { output: name === "link.open" ? { accept: true, version: AGENT_CHANGES_VERSION } : { ok: true, text, seen: "a1" } }; });
  const editor = add("editor"), notes = add("notes");
  b.hello(agent, { type: "link.hello", link: AGENT_CHANGES_LINK, role: "provider", version: AGENT_CHANGES_VERSION, features: [] });
  for (const f of [editor, notes]) b.hello(f, { type: "link.hello", link: AGENT_CHANGES_LINK, role: "consumer", range: AGENT_CHANGES_RANGE, features: [] });
  await tick();
  expect(editor.posted.filter((m) => m.type === "link.status").at(-1)).toMatchObject({ state: "up", peer: { appId: "dev.mini.agent" } });
  expect(notes.posted.filter((m) => m.type === "link.status").at(-1)).toMatchObject({ state: "down", reason: "refused" });
  const args = { chat: "conv_1", run: "run_1", path: "/w/a b.ts", seen: "a1" };
  const call = parseLinkMessage({ mini: 1, type: "link.call", id: "c1", link: AGENT_CHANGES_LINK, name: CHANGES_BEFORE, args });
  if (call?.type !== "link.call") throw new Error("the shell would drop this call");
  await b.call("editor", call);
  expect(parseFileAsk((asked.at(-1) as { args: unknown }).args)).toEqual(args);
  expect(parseBeforeText(editor.posted.at(-1)?.output)).toEqual({ ok: true, text, seen: "a1" });
  const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: AGENT_CHANGES_LINK, kind: "state", data: { v: 1, n: 1, failed: { path: "/w/a.ts", say: "Denied." } } });
  if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
  b.publish("agent", msg);
  expect(parseChangesFailed(editor.posted.filter((m) => m.type === "link.data").at(-1)?.data)).toEqual({ path: "/w/a.ts", say: "Denied." });
  expect(notes.posted.some((m) => m.type === "link.data")).toBe(false);
});
