// `coding.lastrun` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"), with the manifests Terminal and the Editor
// really ship: the state arrives whole, only a declared consumer gets it, and without Terminal there is just no run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fitLastRun, LAST_RUN_AGAIN, LAST_RUN_LINK, LAST_RUN_RANGE, LAST_RUN_READ_RANGE, LAST_RUN_VERSION, type LastRun, parseLastRun, parseLastRunAnswer } from "@mini/sdk/last-run";
import { EDITOR_FRONT_LINK, EDITOR_FRONT_RANGE, EDITOR_FRONT_VERSION, fitEditorFront, parseEditorFront } from "@mini/sdk/editor-front";
import { CAME_IN_ASK, CAME_IN_LIMITS, CAME_IN_LINK, CAME_IN_RANGE, CAME_IN_VERSION, parseCameIn, parseCameInAsk } from "@mini/sdk/came-in";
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

  it("the Agent hears the same run beside the Editor, and an older Terminal is not enough for it", async () => {
    const w = world([shipped("terminal"), shipped("editor"), shipped("agent")]);
    const terminal = w.add("t", "dev.mini.terminal", async () => ({ output: { accept: true, version: LAST_RUN_VERSION } }));
    const editor = w.add("e", "dev.mini.editor"), agent = w.add("a", "dev.mini.agent");
    w.b.hello(terminal, { type: "link.hello", link: LAST_RUN_LINK, role: "provider", version: LAST_RUN_VERSION, features: [] });
    w.b.hello(editor, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_RANGE, features: [] });
    w.b.hello(agent, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_READ_RANGE, features: [] });
    await tick();
    publish(w, "t", RUN);
    for (const f of [editor, agent]) expect(heard(f)?.id).toBe("r-1");

    const old = world([{ ...shipped("terminal"), provides: [{ id: LAST_RUN_LINK, version: "1.0.0" }] }, shipped("agent")]), alone = old.add("a", "dev.mini.agent");
    old.b.hello(alone, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_READ_RANGE, features: [] });
    await tick();
    expect(status(alone)).toMatchObject({ state: "down", reason: "incompatible" });
  });

  it("carries the results of tests, fewer when they would not fit, and says nothing of a file then", async () => {
    const w = world([shipped("terminal"), shipped("editor")]), terminal = w.add("t", "dev.mini.terminal", async () => ({ output: { accept: true, version: LAST_RUN_VERSION } })), editor = w.add("e", "dev.mini.editor");
    w.b.hello(terminal, { type: "link.hello", link: LAST_RUN_LINK, role: "provider", version: LAST_RUN_VERSION, features: [] });
    w.b.hello(editor, { type: "link.hello", link: LAST_RUN_LINK, role: "consumer", range: LAST_RUN_RANGE, features: [] });
    await tick();
    const path = "/home/pat/shop/src/cart.test.ts", test = (n: number) => ({ name: `cart > adds ${n}`, path, line: n + 1, words: "expected 6 to be 5" });
    publish(w, "t", { ...RUN, files: [], tests: { failed: 2, list: [test(1), test(2)], whole: [path] } });
    expect(heard(editor)?.tests).toEqual({ failed: 2, list: [test(1), test(2)], whole: [path] });
    publish(w, "t", { ...RUN, tests: { failed: 300, list: Array.from({ length: 300 }, (_, n) => ({ ...test(n), words: "long words ".repeat(20) })), whole: [path] } });
    const got = heard(editor)?.tests;
    expect(got?.failed).toBe(300); expect(got?.whole).toEqual([]);
    expect(got?.list.length).toBeGreaterThan(5);
  });
});

describe("editor.front through the shell", () => {
  it("goes from the Editor to the Agent as both ship, and to nobody else", async () => {
    const w = world([shipped("editor"), shipped("agent"), shipped("files")]);
    const editor = w.add("e", "dev.mini.editor", async () => ({ output: { accept: true, version: EDITOR_FRONT_VERSION } }));
    const agent = w.add("a", "dev.mini.agent"), files = w.add("f", "dev.mini.files");
    w.b.hello(editor, { type: "link.hello", link: EDITOR_FRONT_LINK, role: "provider", version: EDITOR_FRONT_VERSION, features: [] });
    for (const f of [agent, files]) w.b.hello(f, { type: "link.hello", link: EDITOR_FRONT_LINK, role: "consumer", range: EDITOR_FRONT_RANGE, features: [] });
    await tick();
    expect(status(files)).toMatchObject({ state: "down", reason: "refused" });
    const file = { path: "src/cart.ts", name: "cart.ts", line: 11, selection: { from: 11, to: 12 }, unsaved: true as const };
    const msg = parseLinkMessage({ mini: 1, type: "link.publish", link: EDITOR_FRONT_LINK, kind: "state", data: fitEditorFront(file) });
    if (msg?.type !== "link.publish") throw new Error("the shell would drop this state");
    w.b.publish("e", msg);
    expect(agent.posted.filter((m) => m.type === "link.data").map((m) => parseEditorFront(m.data))).toEqual([file]);
    expect(files.posted.filter((m) => m.type === "link.data")).toEqual([]);
  });
});

describe("editor.camein through the shell", () => {
  it("Terminal's one question reaches the Editor and is answered, as both ship; nobody else may ask", async () => {
    const w = world([shipped("editor"), shipped("terminal"), shipped("files")]), asked: unknown[] = [];
    const editor = w.add("e", "dev.mini.editor", async (name, args) => { if (name === "link.open") return { output: { accept: true, version: CAME_IN_VERSION } }; asked.push(args); return { output: { files: 12, commits: 3, changed: [], names: [] } }; });
    const terminal = w.add("t", "dev.mini.terminal"), files = w.add("f", "dev.mini.files");
    w.b.hello(editor, { type: "link.hello", link: CAME_IN_LINK, role: "provider", version: CAME_IN_VERSION, features: [] });
    for (const f of [terminal, files]) w.b.hello(f, { type: "link.hello", link: CAME_IN_LINK, role: "consumer", range: CAME_IN_RANGE, features: [] });
    await tick();
    expect([status(terminal), status(files)]).toMatchObject([{ state: "up" }, { state: "down", reason: "refused" }]);
    // The fullest question there is still fits.
    const args = { folder: `/${"w".repeat(200)}`, from: "a".repeat(40), to: "b".repeat(40), tip: "c".repeat(40), paths: Array.from({ length: CAME_IN_LIMITS.paths }, (_, i) => `${i}`.padStart(CAME_IN_LIMITS.chars / CAME_IN_LIMITS.paths - 3, "p")), examples: [".env.example"] };
    const msg = parseLinkMessage({ mini: 1, type: "link.call", id: "c1", link: CAME_IN_LINK, name: CAME_IN_ASK, args });
    if (msg?.type !== "link.call") throw new Error("the shell would drop this question");
    await w.b.call("t", msg);
    expect(parseCameInAsk((asked[0] as { args: unknown }).args)).toEqual(args);
    expect(parseCameIn(terminal.posted.at(-1)?.output)).toMatchObject({ files: 12, commits: 3 });
  });
});
