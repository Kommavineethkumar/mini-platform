// `coding.page` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests the Browser and the Editor
// really ship: the largest state arrives, only a declared consumer gets it, and without the Browser there is just no page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLinkMessage } from "@mini/sdk/link";
import { fitSites, parseSiteCheck, parseSitePicture, parseSites, type Site, SITE_CHECK, SITE_LINK, SITE_RANGE, SITE_VERSION } from "@mini/sdk/site";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
const SITE: Site = {
  id: "t-1", address: `localhost:5173/${"deep/".repeat(80)}`, title: "Harbor", at: 5, busy: false, total: 60, after: { save: "s-1", what: "updated", look: "changed", sight: true },
  errors: Array.from({ length: 60 }, (_, i) => ({ words: `"${"x\\".repeat(200)}`, path: `/w/${"deep/".repeat(60)}a.ts`, line: i + 1 })),
};
function world(apps: BrokerApp[]) {
  type Frame = BrokerFrame & { posted: Record<string, unknown>[] };
  const frames = new Map<string, Frame>();
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = (frameId: string, appId: string, command: BrokerFrame["command"] = async () => ({ output: null })): Frame => {
    const f: Frame = { frameId, appId, posted: [], post(m) { this.posted.push(m); }, command };
    frames.set(frameId, f);
    return f;
  };
  return { b, add };
}
const last = (f: { posted: Record<string, unknown>[] }, type: string) => f.posted.filter((m) => m.type === type).at(-1);

describe("coding.page through the shell", () => {
  it("the largest state still fits the link, and a save the Editor made reaches the Browser", async () => {
    const w = world([shipped("browser"), shipped("editor")]), asked: unknown[] = [];
    const browser = w.add("b", "dev.mini.browser", async (name, args) => {
      if (name === "link.open") return { output: { accept: true, version: SITE_VERSION } };
      asked.push(parseSiteCheck((args as { args?: unknown }).args));
      return { output: { ok: true } };
    });
    const editor = w.add("e", "dev.mini.editor");
    w.b.hello(browser, { type: "link.hello", link: SITE_LINK, role: "provider", version: SITE_VERSION, features: [] });
    w.b.hello(editor, { type: "link.hello", link: SITE_LINK, role: "consumer", range: SITE_RANGE, features: [] });
    await tick();
    expect(last(editor, "link.status")).toMatchObject({ state: "up", peer: { appId: "dev.mini.browser" } });
    const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: SITE_LINK, kind: "state", data: fitSites([SITE, SITE, SITE, SITE, SITE]) });
    if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
    w.b.publish("b", msg);
    const got = parseSites(last(editor, "link.data")?.data);
    expect(got).toHaveLength(4);
    expect(got[0]).toMatchObject({ id: "t-1", total: 60, after: { save: "s-1", what: "updated", look: "changed", sight: true } });
    expect(got[0]?.errors.length).toBeGreaterThan(0);
    await w.b.call("e", { type: "link.call", id: "c1", link: SITE_LINK, name: SITE_CHECK, args: { save: "s-2", files: ["src/App.tsx"] } });
    expect(asked).toEqual([{ save: "s-2", files: ["src/App.tsx"] }]);
  });

  it("without the Browser the link is down, and an app that does not declare it is refused", async () => {
    const w = world([shipped("editor"), { id: "x.other", version: "1.0.0", enabled: true, provides: [], consumes: [] }]);
    const editor = w.add("e", "dev.mini.editor"), other = w.add("x", "x.other");
    for (const f of [editor, other]) w.b.hello(f, { type: "link.hello", link: SITE_LINK, role: "consumer", range: SITE_RANGE, features: [] });
    await tick();
    expect(last(editor, "link.status")).toMatchObject({ state: "down", reason: "no_provider" });
    expect(last(other, "link.status")).toMatchObject({ state: "down", reason: "refused" });
  });

  it("drops what cannot be trusted", () => {
    expect(parseSites(null)).toEqual([]);
    expect(parseSites({ v: 2, sites: [SITE] })).toEqual([]);
    expect(parseSites({ v: 1, sites: [{ ...SITE, id: 4 }, { ...SITE, at: "now" }, { id: "t", address: "a", at: 1, errors: [{ words: "" }, { words: "x", path: "a\nb", line: 3 }, { words: "y", path: "a.ts", line: -1 }], after: { save: "s", what: "hacked" } }] }))
      .toEqual([{ id: "t", address: "a", title: "", at: 1, busy: false, errors: [{ words: "x" }, { words: "y", path: "a.ts" }], total: 2 }]);
    const shot = "data:image/png;base64,AAAA";
    expect(parseSitePicture({ before: shot, after: shot, w: 4, h: 3, spot: { x: 2, y: 0, w: 1, h: 1 } })).toEqual({ before: shot, after: shot, w: 4, h: 3, all: false });
    for (const bad of [null, { ok: false }, { before: shot, after: "https://example.com/a.png", w: 4, h: 3 }, { before: shot, after: shot, w: 0, h: 3 }]) expect(parseSitePicture(bad)).toBeNull();
    for (const bad of [null, {}, { save: "s", files: [] }, { save: "", files: ["a"] }, { save: "s", files: [3] }]) expect(parseSiteCheck(bad)).toBeNull();
  });
});
