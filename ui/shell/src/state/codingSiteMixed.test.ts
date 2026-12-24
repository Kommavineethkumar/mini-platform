// `coding.site` and `editor.saved` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests the apps
// really ship: the Editor is told where a command serves, the Browser hears of saves, and an app that declares neither is refused.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CODING_SITE_LINK, CODING_SITE_RANGE, CODING_SITE_VERSION, fitCodingSite, parseCodingSite } from "@mini/sdk/coding-site";
import { EDITOR_SAVED_LINK, EDITOR_SAVED_RANGE, parseSaved } from "@mini/sdk/editor-saved";
import { parseLinkMessage } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
type Frame = BrokerFrame & { posted: Record<string, unknown>[] };

it.each([
  { link: CODING_SITE_LINK, range: CODING_SITE_RANGE, version: CODING_SITE_VERSION, from: "terminal", to: "editor", state: fitCodingSite({ url: "http://localhost:8000/" }), read: parseCodingSite, heard: { url: "http://localhost:8000/", label: "localhost:8000" } },
  { link: EDITOR_SAVED_LINK, range: EDITOR_SAVED_RANGE, version: "1.0.0", from: "editor", to: "browser", state: { count: 2, at: 5 }, read: parseSaved, heard: { count: 2, at: 5 } },
])("$link goes from $from to $to", async ({ link, range, version, from, to, state, read, heard }) => {
  const frames = new Map<string, Frame>(), apps = [shipped("terminal"), shipped("editor"), shipped("browser"), shipped("notes")];
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (name: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => {
    const f: Frame = { frameId: name, appId: `dev.mini.${name}`, posted: [], post(m) { this.posted.push(m); }, command };
    frames.set(name, f);
    return f;
  };
  const provider = add(from, async (name) => ({ output: name === "link.open" ? { accept: true, version } : null })), consumer = add(to), other = add("notes");
  b.hello(provider, { type: "link.hello", link, role: "provider", version, features: [] });
  for (const f of [consumer, other]) b.hello(f, { type: "link.hello", link, role: "consumer", range, features: [] });
  await tick();
  expect(consumer.posted.filter((m) => m.type === "link.status").at(-1)).toMatchObject({ state: "up", peer: { appId: `dev.mini.${from}` } });
  expect(other.posted.filter((m) => m.type === "link.status").at(-1)).toMatchObject({ state: "down" });
  const msg = parseLinkMessage({ mini: 1, type: "link.publish", link, kind: "state", data: state });
  if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
  b.publish(from, msg);
  expect(read(consumer.posted.filter((m) => m.type === "link.data").at(-1)?.data)).toEqual(heard);
  expect(other.posted.some((m) => m.type === "link.data")).toBe(false);
});
