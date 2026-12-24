import { describe, expect, it } from "vitest";
import { readyMini, tick } from "./harness";

describe("mini.sidebar", () => {
  it("calls shell.sidebar ops with the app token", async () => {
    const { mini, calls } = await readyMini((c) => ({ json: c.url.endsWith("/list") ? { entries: [{ id: "a", kind: "chat", title: "A" }] } : { count: 1 } }));
    expect(await mini.sidebar.set([{ id: "a", kind: "chat", title: "A" }])).toBe(1);
    await mini.sidebar.upsert([{ id: "b", kind: "run", title: "B", parentId: "a" }]);
    await mini.sidebar.remove(["b"]);
    expect((await mini.sidebar.list())[0]!.id).toBe("a");
    expect(calls.map((c) => c.url.replace("http://127.0.0.1:7410", ""))).toEqual([
      "/api/v1/cap/shell.sidebar/set", "/api/v1/cap/shell.sidebar/upsert", "/api/v1/cap/shell.sidebar/remove", "/api/v1/cap/shell.sidebar/list",
    ]);
    expect(calls[0]!.body).toEqual({ entries: [{ id: "a", kind: "chat", title: "A" }] });
    expect(calls[2]!.body).toEqual({ ids: ["b"] });
    expect(calls[0]!.headers.Authorization ?? (calls[0]!.headers as any).authorization).toContain("tok_");
  });

  it("answers sidebar commands through mini.on and mini.sidebar.on", async () => {
    const { mini, shell } = await readyMini();
    const seen: unknown[] = [];
    mini.on("sidebar.activate", (a: unknown) => { seen.push(["on", a]); });
    const off = mini.sidebar.on("activate", (a) => { seen.push(["sb", a]); return { opened: a.id }; });
    mini.sidebar.on("snooze", ({ id, until }) => ({ id, until }));
    shell.send({ type: "command", name: "sidebar.activate", args: { id: "c1" }, id: "k1" });
    shell.send({ type: "command", name: "sidebar.snooze", args: { id: "c2", until: 5 }, id: "k2" });
    await tick(20);
    const res = shell.fromApp.filter((m) => m.type === "commandResult");
    expect(res.find((m) => m.re === "k1")?.output).toEqual({ opened: "c1" });
    expect(res.find((m) => m.re === "k2")?.output).toEqual({ id: "c2", until: 5 });
    expect(seen).toEqual([["on", { id: "c1" }], ["sb", { id: "c1" }]]);
    off();
    shell.send({ type: "command", name: "sidebar.activate", args: { id: "c3" }, id: "k3" });
    await tick(20);
    expect(shell.fromApp.find((m) => m.re === "k3")?.output).toEqual({ ok: true });
  });

  it("tells the shell which row this view shows, only when it changes", async () => {
    const { mini, shell } = await readyMini(() => ({ json: { count: 1 } }));
    const said = async () => { await tick(5); return shell.fromApp.filter((m) => m.type === "sidebar.shows").map((m) => m.id); };
    const chat = (id: string, active = false, ownerInstance?: string) => ({ id, kind: "chat" as const, title: id, ...(active ? { state: { active } } : {}), ...(ownerInstance ? { ownerInstance } : {}) });
    await mini.sidebar.set([chat("a"), chat("b")]);
    expect(await said()).toEqual([]);
    await mini.sidebar.set([chat("a", true), chat("b")]);
    await mini.sidebar.set([chat("a", true), chat("b"), chat("c")]);
    expect(await said()).toEqual(["a"]);
    await mini.sidebar.upsert([chat("a"), chat("b", true)]);
    await mini.sidebar.upsert([chat("c")]);
    expect(await said()).toEqual(["a", "b"]);
    await mini.sidebar.remove(["b"]);
    await mini.sidebar.upsert([chat("c", true, "another-view"), chat("a", true, mini.view.instance)]);
    expect(await said()).toEqual(["a", "b", null, "a"]);
  });
});
