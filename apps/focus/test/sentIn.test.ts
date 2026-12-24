// What another app may send to Focus, read as untrusted, and where a block says it came from (sentIn.ts, worker.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { host } from "./labHost";
import { blockOrigin, FROM_MAX, packFrom, readFrom, handoffKey, readBack, readDone, readOrigin, readSent, withDone, DONE_MAX } from "../src/sentIn";

const back = { view: "main", params: { noteId: "n_1" } };
const origin = { app: "dev.mini.notes", title: "Launch plan", back };

describe("what was sent", () => {
  it("is a title and the way back", () => {
    expect(readSent({ intent: "share.text", from: "dev.mini.notes", data: { title: " Launch\n plan ", text: "Ship it", back } })).toEqual({ title: "Launch plan", origin });
    expect(readSent({ intent: "share.text", from: "dev.mini.notes", data: { text: "\n---\n- [ ] **Book** the room\nand more" } })?.title).toBe("Book the room");
    expect(readSent({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://www.example.com/a", excerpt: "x" } }))
      .toEqual({ title: "example.com", origin: { app: "dev.mini.browser", title: "example.com", url: "https://www.example.com/a" } });
  });

  it.each([
    null, 4, [], {}, { intent: "focus.start", data: { title: "x" } }, { intent: "share.text" }, { intent: "share.text", data: { text: " \n--- " } },
    { intent: "share.text", data: { text: { a: 1 }, title: 4 } }, { intent: "share.url", data: { url: "javascript:alert(1)" } },
  ])("%j is not read", (p) => { expect(readSent(p)).toBeNull(); });

  it("the app is the one Mini named, and a title is one short clean line", () => {
    expect(readSent({ intent: "share.text", from: "dev.mini.notes", data: { title: "a", app: "dev.mini.vault", from: "dev.mini.vault" } })?.origin?.app).toBe("dev.mini.notes");
    expect(readSent({ intent: "share.text", data: { title: "a" } })).toEqual({ title: "a", origin: null });
    const s = readSent({ intent: "share.text", data: { title: "\u202e\u0000😀".repeat(5000) } })?.title ?? "";
    expect(s.length).toBeLessThanOrEqual(120);
    expect(s).not.toMatch(/\u202e|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(s).not.toContain("\u0000");
  });

  it("a way back that is too big or not one is left out", () => {
    expect(readBack({ view: "main", params: { x: "a".repeat(5000) } })).toBeNull();
    expect(readBack({ view: "../main", params: {} })).toBeNull();
    expect(readOrigin({ ...origin, back: 3 })).toEqual({ app: origin.app, title: origin.title });
  });

  it("knows hand-offs already dealt with", () => {
    expect(handoffKey("a", { x: 1 })).not.toBe(handoffKey("b", { x: 1 }));
    expect(readDone([1, "k"])).toEqual(["k"]);
    expect(withDone(Array.from({ length: DONE_MAX }, (_, i) => `${i}`), "k")).toHaveLength(DONE_MAX);
  });
});

describe("whose word it is where a block came from", () => {
  it("Focus's own screen says it whole; another app only gives the way back to itself; nobody else says anything", () => {
    const own = { kind: "app", appId: "dev.mini.focus" }, capital = { kind: "app", appId: "dev.mini.capital" };
    expect(blockOrigin({ from: origin }, own, "dev.mini.focus")).toEqual(origin);
    expect(blockOrigin({ from: origin, title: "Hour", back }, capital, "dev.mini.focus")).toEqual({ app: "dev.mini.capital", title: "Hour", back });
    expect(blockOrigin({ from: origin, title: "Hour" }, capital, "dev.mini.focus")).toBeNull();
    expect(blockOrigin({ from: origin, back }, { kind: "agent", appId: "dev.mini.agent" }, "dev.mini.focus")).toBeNull();
    expect(blockOrigin({ from: { app: "x", title: 3 } }, { kind: "user" }, "dev.mini.focus")).toBeNull();
  });
});

describe("the worker", () => {
  beforeEach(() => host.reset());
  afterEach(() => { vi.unstubAllGlobals(); });
  type Answer = { session?: { startedAt: string; title: string }; from?: unknown };
  const start = (input: Record<string, unknown>) => host.mini.call("focus.session.start.v1", { minutes: 25, ...input }) as Promise<Answer>;
  const status = () => host.mini.call("focus.session.status.v1") as Promise<Answer>;

  it("keeps where the block came from beside it, while it runs and when it is done", async () => {
    const { session } = await start({ title: "Launch plan", from: origin });
    expect(session).not.toHaveProperty("from");
    expect((await status()).from).toEqual(origin);
    await host.mini.call("focus.session.complete.v1");
    expect((await status()).from).toEqual(origin);
    // The next block did not come from there.
    await start({ title: "Other" });
    expect((await status())).not.toHaveProperty("from");
  });

  it("keeps a page's address in the worker's own runtime, which has no URL", async () => {
    vi.stubGlobal("URL", undefined);
    const page = { app: "dev.mini.browser", title: "Launch week", url: "https://example.com/launch?x=1" };
    await start({ title: "Launch week", from: page });
    expect((await status()).from).toEqual(page);
    for (const bad of ["javascript:alert(1)", "https://a:b@example.com", "https://", "file:///x"]) expect(readOrigin({ ...page, url: bad })).not.toHaveProperty("url");
  });

  it("tells nobody but Focus's own screen", async () => {
    await start({ title: "Launch plan", from: origin });
    for (const actor of [{ kind: "app", appId: "dev.mini.schedule" }, { kind: "agent", appId: "dev.mini.agent" }, { kind: "external" }]) {
      host.state.actor = actor;
      expect(JSON.stringify(await status())).not.toContain("n_1");
      expect(JSON.stringify(await host.mini.call("focus.digest.list.v1"))).not.toContain("n_1");
    }
  });

  it("a block another app starts leads back to that app", async () => {
    host.state.actor = { kind: "app", appId: "dev.mini.capital" };
    await start({ title: "Write the memo", linkedHourId: "h1", back: { view: "main", params: { hour: "h1" } } });
    host.state.actor = { kind: "app", appId: "dev.mini.focus" };
    expect((await status()).from).toEqual({ app: "dev.mini.capital", title: "Write the memo", back: { view: "main", params: { hour: "h1" } } });
  });

  it("a block starts all the same when the line cannot be kept, or what was stored is not one", async () => {
    host.state.failKeys = /^focus\.from$/;
    expect((await start({ title: "Launch plan", from: origin })).session?.title).toBe("Launch plan");
    expect(await status()).not.toHaveProperty("from");
    host.state.failKeys = undefined;
    for (const bad of [3, "x", { startedAt: "other", origin }, { startedAt: (await status()).session?.startedAt, origin: { app: 1 } }]) {
      host.store().set("focus.from", bad);
      expect(await status()).not.toHaveProperty("from");
    }
  });
});

describe("where the last blocks came from", () => {
  const origin = { app: "dev.mini.notes", title: "Launch plan", back: { view: "main", params: { noteId: "n_1" } } };
  it("reads a list, the one an older Focus kept, and nothing that makes no sense", () => {
    expect(readFrom({ startedAt: "a", origin })).toEqual([["a", origin]]);
    expect(readFrom([{ startedAt: "a", origin }, { startedAt: 3, origin }, null, { startedAt: "b", origin: { app: 1 } }, { startedAt: "c", origin }])).toEqual([["a", origin], ["c", origin]]);
    expect(readFrom(undefined)).toEqual([]);
    expect(readFrom("x")).toEqual([]);
    expect(packFrom(Array.from({ length: FROM_MAX + 5 }, (_, i) => [`${i}`, origin]))).toHaveLength(FROM_MAX);
  });
});
