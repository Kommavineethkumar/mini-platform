// `coding.lastrun` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests Terminal and the Editor
// really ship: the state arrives whole, only a declared consumer gets it, and without Terminal there is just no run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fitLastRun, LAST_RUN_AGAIN, LAST_RUN_LINK, LAST_RUN_RANGE, LAST_RUN_VERSION, type LastRun, parseLastRun, parseLastRunAnswer } from "@mini/sdk/last-run";
import { parseLinkMessage } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const shipped = (name: string): BrokerApp => {
  const m = JSON.parse(readFileSync(new URL(`../../../../apps/${name}/manifest.json`, import.meta.url), "utf8")) as BrokerApp;
  return { id: m.id, version: m.version, enabled: true, provides: m.provides, consumes: m.consumes };
};
const RUN: LastRun = {
  id: "r-1", command: "npm run typecheck", folder: "/w", endedAt: 5, took: 1, exit: 2, errors: 40, warnings: 0, left: null, tries: 1, running: false,
  files: [{ path: `/w/${"deep/".repeat(60)}a.ts`, problems: Array.from({ length: 40 }, (_, i) => ({ line: i + 1, words: `"${"x\\".repeat(200)}` })) }],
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
const heard = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.data").map((m) => parseLastRun(m.data)).at(-1);
const status = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.status").at(-1);
const publish = (w: ReturnType<typeof world>, frameId: string, run: LastRun | null) => {
  const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: LAST_RUN_LINK, kind: "state", data: fitLastRun(run) });
  if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
  w.b.publish(frameId, msg);
};

describe("coding.lastrun through the shell", () => {
  it("the largest run still fits the link, and the Editor reads it and gets an answer", async () => {
    const w = world([shipped("terminal"), shipped("editor")]);
    const asked: unknown[] = [];
    const terminal = w.add("t", "dev.mini.terminal", async (name, args) => {
      if (name === "link.open") return { output: { accept: true, version: LAST_RUN_VERSION } };
      asked.push(args);
      return { output: { ok: false, say: "That terminal session has closed" } };
    });
    const editor = w.add("e", "dev.mini.editor");
    w.b.hello(terminal, { type: "link.hello", link: LAST_RUN_LINK, role: "provider", version: LAST_RUN_VERSION, features: [] });
    w.b.hello(editor, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_RANGE, features: [] });
    await tick();
    expect(status(editor)).toMatchObject({ state: "up", peer: { appId: "dev.mini.terminal" } });
    publish(w, "t", RUN);
    const got = heard(editor);
    expect(got).toMatchObject({ id: "r-1", command: "npm run typecheck", errors: 40 });
    expect(got?.files[0]?.problems.length).toBeGreaterThan(5);
    await w.b.call("e", { type: "link.call", id: "c1", link: LAST_RUN_LINK, name: LAST_RUN_AGAIN, args: { id: "r-1" } });
    expect(asked).toEqual([{ link: LAST_RUN_LINK, name: "again", args: { id: "r-1" }, from: { appId: "dev.mini.editor" } }]);
    expect(parseLastRunAnswer(editor.posted.at(-1)?.output)).toEqual({ ok: false, say: "That terminal session has closed" });
    publish(w, "t", null);
    expect(heard(editor)).toBeNull();
  });

  it("without Terminal the link is down, and an app that does not declare it is refused", async () => {
    const w = world([shipped("editor"), { id: "x.other", version: "1.0.0", enabled: true, provides: [], consumes: [] }]);
    const editor = w.add("e", "dev.mini.editor"), other = w.add("x", "x.other");
    for (const f of [editor, other]) w.b.hello(f, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_RANGE, features: [] });
    await tick();
    expect(status(editor)).toMatchObject({ state: "down", reason: "no_provider" });
    expect(status(other)).toMatchObject({ state: "down", reason: "refused" });
  });
});
