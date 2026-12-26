// `coding.values` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests Terminal and the Editor really
// ship: the fullest state arrives, the Editor gets its list, and an app that did not declare it is not let in.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fitValues, parseValueList, parseValues, VALUES_LIMITS, VALUES_LINK, VALUES_LIST, VALUES_RANGE, VALUES_VERSION } from "@mini/sdk/shown-values";
import { parseLinkMessage } from "@mini/sdk/link";
import { type BrokerApp, type BrokerFrame, LinkBroker } from "./islandLink";

const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};

it("Terminal tells, the Editor hears and asks; nobody else", async () => {
  type Frame = BrokerFrame & { posted: Record<string, unknown>[] };
  const frames = new Map<string, Frame>(), apps = [shipped("terminal"), shipped("editor"), { ...shipped("files") }];
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (frameId: string, appId: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => { const f: Frame = { frameId, appId, posted: [], post(m) { this.posted.push(m); }, command }; frames.set(frameId, f); return f; };
  const terminal = add("t", "dev.mini.terminal", async (name) => (name === "link.open" ? { output: { accept: true, version: VALUES_VERSION } } : { output: { ok: true, values: Array(VALUES_LIMITS.values).fill("v".repeat(VALUES_LIMITS.chars)) } }));
  const editor = add("e", "dev.mini.editor"), files = add("f", "dev.mini.files");
  b.hello(terminal, { type: "link.hello", link: VALUES_LINK, role: "provider", version: VALUES_VERSION, features: [] });
  for (const f of [editor, files]) b.hello(f, { type: "link.hello", link: VALUES_LINK, role: "consumer", range: VALUES_RANGE, features: [] });
  await new Promise((r) => setTimeout(r, 0));
  const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: VALUES_LINK, kind: "state", data: fitValues({ v: 1, runs: [{ id: "r", command: "npm run dev", folder: "/w", startedAt: 1, endedAt: null, exit: null }], places: Array.from({ length: VALUES_LIMITS.places }, (_, i) => ({ id: `a${String(i).padStart(3, "0")}`, run: "r", n: 5, last: "\"".repeat(VALUES_LIMITS.chars) })) }) });
  if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
  b.publish("t", msg);
  const heard = (f: Frame) => f.posted.filter((m) => m.type === "link.data").map((m) => parseValues(m.data)).at(-1);
  expect(heard(editor)?.places.length).toBeGreaterThan(80);
  expect(heard(files)).toBeUndefined();
  await b.call("e", { type: "link.call", id: "c1", link: VALUES_LINK, name: VALUES_LIST, args: { id: "a000", run: "r" } });
  expect(parseValueList(editor.posted.at(-1)?.output)).toHaveLength(VALUES_LIMITS.values);
});
