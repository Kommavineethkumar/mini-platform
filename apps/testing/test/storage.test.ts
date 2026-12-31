// The model over a host that remembers every write: whatever a person types, no secret and no answer is in any of them.
import { describe, expect, it } from "vitest";
import { readFile } from "../src/core/file";
import { Tests } from "../src/model";
import { fakeHost, json } from "./fakeHost";

const S = "hunter2-S3CRET";
async function start(answer?: Parameters<typeof fakeHost>[0]) { const h = fakeHost(answer), m = new Tests(h.host, 0); await m.load(); return { ...h, m }; }
const settle = () => new Promise((r) => setTimeout(r, 15));

describe("what reaches the disk", () => {
  it("is never a secret, however it was typed", async () => {
    const { m, writes, sent, copied, files } = await start(() => json({ token: S, name: "ANSWER-TEXT" }));
    for (const cmd of [`curl https://ada:${S}@a.test/1`, `curl a.test/2 -H 'Authorization: Bearer ${S}'`, `curl a.test/3 -b sid=${S}`, `curl a.test/4 --json '{"password":"${S}"}'`, `curl 'a.test/5?api_key=${S}'`]) {
      const r = m.fromText(cmd);
      if ("error" in r) throw new Error(r.error);
      const id = m.add(r.req);
      await m.send(id);
      m.change(id, (q) => ({ ...q, keeps: [{ id: "k", name: "token", path: ["token"] }], checks: [{ id: "c", on: "body", op: "is", path: ["token"], kind: "text", value: S }] }));
    }
    // Typed one letter at a time, saved after each.
    const id = m.add((m.fromText("a.test") as { req: Parameters<Tests["add"]>[0] }).req);
    for (let i = 1; i <= S.length; i++) { m.change(id, (q) => ({ ...q, url: `https://ada:${S.slice(0, i)}`, headers: [{ id: "h", name: "X-Api-Key", value: S.slice(0, i) }], signIn: { as: "bearer", name: "", user: "", secret: S.slice(0, i) } })); await settle(); }
    m.setValue("token", S);
    m.setValue("db", `postgres://ada:${S}@db/x`);
    const set = m.state.sets[0]?.id ?? "";
    await m.runAll(set);
    m.exportSet(set);
    await m.host.copy(JSON.stringify(files));
    await m.flush();
    await settle();
    expect(sent.some((w) => JSON.stringify(w).includes(S))).toBe(true);
    const disk = [...writes, ...copied, ...files.map((f) => f.text)].join("\n");
    expect(disk).not.toContain(S);
    expect(disk).not.toContain("hunter2");
    expect(disk).not.toContain("ANSWER-TEXT");
    expect(writes.length).toBeGreaterThan(20);
  });
  it("holds an address back while it is typed, and writes it once it is done", async () => {
    const { m, writes } = await start();
    const id = m.add((m.fromText("a.test") as { req: Parameters<Tests["add"]>[0] }).req);
    await m.flush();
    const n = writes.length;
    m.hold(true);
    m.change(id, (q) => ({ ...q, url: "https://ada:1234" }));
    await settle();
    expect(writes).toHaveLength(n);
    m.change(id, (q) => ({ ...q, url: "https://ada:1234@a.test/x" }));
    m.tidy(id);
    m.hold(false);
    await settle();
    expect(writes.slice(n).join("")).toContain("https://a.test/x");
    expect(writes.join("")).not.toContain("1234");
  });
  it("comes back after a restart, with a mark where a key has to be typed again", async () => {
    const a = await start();
    const r = a.m.fromText(`curl https://a.test/x -H 'Authorization: Bearer ${S}'`);
    if ("error" in r) throw new Error(r.error);
    a.m.add({ ...r.req, name: "Mine" });
    await a.m.flush(); await settle();
    const b = new Tests(a.host, 0);
    await b.load();
    expect(b.find()?.req).toMatchObject({ name: "Mine", url: "https://a.test/x", signIn: { as: "bearer", secret: "", lost: true } });
    await b.send(b.find()?.req.id ?? "");
    expect(Object.values(b.state.outcomes)[0]).toMatchObject({ state: "blocked", lost: ["the token"] });
    expect(a.sent).toEqual([]);
  });
});

describe("the model", () => {
  it("puts a key in Vault and keeps only what stands for it", async () => {
    const { m, host } = await start();
    const id = m.add((m.fromText("https://a.test/x") as { req: Parameters<Tests["add"]>[0] }).req);
    m.change(id, (q) => ({ ...q, headers: [{ id: "h", name: "Authorization", value: `Bearer ${S}` }] }));
    await m.toVault(id, "h");
    expect(host.keepInVault).toHaveBeenCalledWith({ as: "bearer", name: "", user: "", secret: S }, "a.test", "a.test");
    expect(m.find(id)?.req).toMatchObject({ headers: [], signIn: { as: "bearer", secret: "", item: { id: "v9", label: "a.test" } } });
  });
  it("undoes a deleted request and a deleted collection, results too", async () => {
    const { m } = await start();
    m.addPractice();
    const set = m.state.sets[0]?.id ?? "";
    await m.runAll(set);
    const second = m.state.sets[0]?.requests[1]?.id ?? "";
    m.remove(second);
    expect(m.state.sets[0]?.requests).toHaveLength(3);
    m.state.toast?.undo?.();
    expect(m.state.sets[0]?.requests[1]?.id).toBe(second);
    m.removeSet(set);
    expect(m.state.sets).toEqual([]);
    m.state.toast?.undo?.();
    expect(m.state.books[set]?.runs).toHaveLength(1);
    await m.flush(); await settle();
    const again = new Tests(m.host, 0);
    await again.load();
    expect(again.state.sets[0]?.requests).toHaveLength(4);
    expect(again.state.books[set]?.runs).toHaveLength(1);
  });
  it("stops waiting for an answer, and for a run", async () => {
    let answer: (v: ReturnType<typeof json>) => void = () => {};
    const { m } = await start(() => new Promise((ok) => { answer = ok; }));
    const id = m.add((m.fromText("https://a.test/x") as { req: Parameters<Tests["add"]>[0] }).req), going = m.send(id);
    m.cancel(id);
    answer(json({}));
    await going;
    expect(m.state.outcomes).toEqual({});
    const set = m.state.sets[0]?.id ?? "", run = m.runAll(set);
    m.stopRun();
    answer(json({}));
    await run;
    expect(m.state.run?.result).toMatchObject({ stopped: true, outcomes: [] });
    expect(m.state.books[set]?.runs ?? []).toEqual([]);
  });
  it("never saves or remembers a request someone else filled in, until it is kept", async () => {
    const { m, writes } = await start(() => json({}));
    m.draft("https://a.test/from-outside");
    const id = m.state.request ?? "";
    await m.send(id);
    await m.flush(); await settle();
    expect(writes).toEqual([]);
    m.keepDraft();
    await m.flush(); await settle();
    expect(writes.join("")).toContain("from-outside");
  });
  it("adds a file's values without going over one that is there", async () => {
    const { m } = await start();
    m.setValue("base", "https://mine.test");
    const r = readFile(JSON.stringify({ format: "mini.tests", version: 1, name: "F", values: [{ name: "base", value: "https://theirs.test" }, { name: "page", value: "2" }], requests: [{ address: "{{base}}/x" }] }));
    if (!r.ok) throw new Error(r.error);
    m.addOpened(r.opened);
    expect(m.activeSet()?.values.map((v) => [v.name, v.value])).toEqual([["base", "https://mine.test"], ["page", "2"]]);
  });
});

describe("a save that failed", () => {
  it("is made by Try again, with everything as it is by then, and the banner goes only when all of it is kept", async () => {
    const { m, host } = await start(), cap = host.cap;
    const id = m.add((m.fromText("https://a.test/x") as { req: Parameters<Tests["add"]>[0] }).req);
    await m.flush(); await settle();
    host.cap = (async (c: string, op: string, args: unknown) => { if (op === "set" || op === "compareExchange") throw new Error("The disk is full."); return cap(c, op, args); }) as typeof cap;
    m.change(id, (q) => ({ ...q, name: "Orders" }));
    m.setValue("base", "https://a.test");
    m.addSet({ id: "second", name: "Second", requests: [] });
    await settle();
    expect(m.state.saveError).toBe("Your changes are not being saved. The disk is full.");
    await m.flush();
    expect(m.state.saveError).toBeTruthy();
    host.cap = cap;
    await m.flush();
    expect(m.state.saveError).toBeUndefined();
    const again = new Tests(host, 0);
    await again.load();
    expect(again.state.sets.map((s) => [s.name, s.requests.map((r) => r.name)])).toEqual([["My requests", ["Orders"]], ["Second", []]]);
    expect(again.state.values.sets[0]?.values).toMatchObject([{ name: "base", value: "https://a.test" }]);
  });
});
