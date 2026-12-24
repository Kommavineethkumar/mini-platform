// A run Mini's Agent asks for: what the person is told, what is refused before anybody is asked, and what the Agent hears.
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { type Described, describeRun, few, headOf, serverOf } from "../src/core/agentRun";
import { newCollection, newReq } from "../src/core/request";
import { loadBook, saveCollection, saveOrder, saveTable, saveValues } from "../src/core/store";
import type { Collection, Req, Values, Wire } from "../src/core/types";
import { lookIn } from "../src/core/values";
import worker from "../src/worker";
import { fakeKv, json } from "./fakeHost";

const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, SELF = { kind: "app", appId: "dev.mini.testing" }, HERE = "http://127.0.0.1:4010";
const status = (value: string) => ({ id: "k", on: "status" as const, op: "is" as const, value });
const get = (name: string, path: string, over: Partial<Req> = {}): Req => newReq({ name, url: `{{base}}${path}`, checks: [status("200")], ...over });
const orders = (): Collection => newCollection("Orders API", [
  get("Sign in", "/login", { method: "POST", body: { kind: "json", text: '{"team":"BODY-WORDS"}', fields: [] }, keeps: [{ id: "v", name: "order", path: ["id"], at: "$.id" }] }),
  get("Create order", "/orders?debug=QUERY-WORDS", { method: "POST", headers: [{ id: "h", name: "X-Team", value: "HEADER-WORDS" }] }),
  get("", "/orders/{{order}}"),
]);
const VALUES: Values = { active: "a", sets: [{ id: "a", name: "Local", values: [{ id: "1", name: "base", value: HERE }] }, { id: "b", name: "Live", values: [{ id: "2", name: "base", value: "https://live.example.com" }] }] };

async function world(c = orders(), settings: Record<string, unknown> = { labsAgentRuns: true }) {
  const s = fakeKv(), sent: Wire[] = [], broken = new Set<string>();
  await saveCollection(s.cap, c); await saveOrder(s.cap, [c.id]); await saveValues(s.cap, VALUES);
  const ctx = (actor: unknown, task?: string) => ({ actor, task, context: { workspace: "local:one" }, settings, log() {}, invoke: async () => { throw new Error("nothing else is asked for"); }, cap: async (cap: string, op: string, a: unknown) => {
    if (cap !== "net.fetch") return s.cap(cap, op, a);
    const w = a as Wire; sent.push(w);
    return json({ id: "42", secret: "ANSWER-WORDS" }, broken.has(new URL(w.url).pathname) ? 500 : 200);
  } }) as unknown as WorkerCtx;
  /** What the host does: ask the app, then the person, then run with what they said yes to. */
  const asked = (collection: string): Promise<Described> => Promise.resolve(worker.describeCall({ action: "testing.run.v1", input: { collection } }, ctx(SELF)));
  const run = (collection: string, plan: string) => worker["testing.run.v1"]({ collection, $asked: { plan } } as { collection: string }, ctx(AGENT, "run_1"));
  return { ...s, c, sent, broken, ctx, asked, run };
}

describe("what the person is told", () => {
  it("names the collection, its requests, its servers and what changes data, and nothing private", async () => {
    const w = await world(), d = await w.asked("orders api"), { plan: _bound, ...shown } = d;
    expect(shown).toEqual({
      title: "Run “Orders API”", what: "3 requests, 2 change data", servers: [HERE],
      lists: [{ title: "Sends 3 requests", lines: ["Sign in", "Create order", "/orders/{{order}}"], more: 0 }],
      notes: ["2 of them change data on the server: “Sign in” and “Create order”.", "Uses the values in “Local”."],
    });
    expect(JSON.stringify(shown)).not.toMatch(/HEADER-WORDS|BODY-WORDS|QUERY-WORDS/);
    expect(w.sent).toEqual([]);
  });
  it("says the same whatever the Agent calls it", async () => {
    const w = await world(), d = await w.asked("Orders API");
    for (const said of ["ORDERS API", " orders ", w.c.id]) expect(await w.asked(said)).toEqual(d);
  });
  it("shows the first few names and counts the rest", () => {
    const c = newCollection("Many", Array.from({ length: 10 }, (_, i) => newReq({ name: `Step ${i + 1}`, method: "DELETE", url: `https://a${i % 2}.example.com/x` })));
    const d = describeRun({ c, fillChecks: false });
    expect(d.lists[0]).toMatchObject({ title: "Sends 10 requests", more: 4, lines: ["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"] });
    expect(d.servers).toEqual(["https://a0.example.com", "https://a1.example.com"]);
    expect(d.notes).toEqual(["All of them change data on the server."]);
    expect(few(["a", "b", "c", "d"], 2)).toBe("“a”, “b” and 2 more");
  });
  it("says which request will stay where it is", async () => {
    const c = orders(); c.requests.push(get("Pay", "/pay", { method: "POST", signIn: { as: "bearer", name: "", user: "", secret: "", lost: true } }));
    const d = await (await world(c)).asked("orders");
    expect(d.notes.slice(0, 2)).toEqual(["2 of them change data on the server: “Sign in” and “Create order”.", "“Pay” will not be sent, because something in it is missing."]);
  });
  it("names every server a table of values leads to", () => {
    const c = newCollection("Rows", [newReq({ name: "Up", url: "https://{{region}}.example.com/up" })]);
    const d = describeRun({ c, fillChecks: true, table: { names: ["region"], rows: [["eu"], ["us"], ["eu"]] } });
    expect(d.servers).toEqual(["https://eu.example.com", "https://us.example.com"]);
    expect(d.lists[0]?.title).toBe("Sends 1 request, once for each of 3 rows");
  });
});

describe("which server", () => {
  const look = lookIn({ id: "s", name: "", values: [{ id: "1", name: "base", value: "http://a.example.com/v1" }, { id: "2", name: "who", value: "x@evil.example.com" }] }, {});
  const at = (url: string, kept: string[] = []) => serverOf(newReq({ url }), look, new Set(kept));
  it("is read from the address as it will be sent", () => {
    expect(at("{{base}}/orders")).toBe("http://a.example.com");
    expect(at("localhost:3000/a")).toBe("http://localhost:3000");
    expect(at("https://user:pw@api.example.com/a@b")).toBe("https://api.example.com");
    // A value that carries an @ moves the server, and that is the one named.
    expect(at("https://{{who}}/x")).toBe("https://evil.example.com");
    expect(at("https://api.example.com/{{who}}?next=https://b.example.com")).toBe("https://api.example.com");
  });
  it("is not known when an earlier answer decides it, and is none when a value is missing", () => {
    for (const url of ["{{host}}/a", "https://{{host}}/a", "https://api.example.com{{host}}", "{{host}}://api.example.com/", "https://u:{{host}}@api.example.com/"]) expect(at(url, ["host"])).toBe("later");
    expect(at("https://api.example.com/{{host}}", ["host"])).toBe("https://api.example.com");
    expect(at("https://{{nothing}}/a")).toBeNull();
    expect(headOf("https://{{a/b}}.example.com/x")).toBe("https://{{a/b}}.example.com");
  });
});

describe("refused before anybody is asked", () => {
  const no = async (c: Collection, message: RegExp) => { const w = await world(c); await expect(w.asked(c.name)).rejects.toMatchObject({ message: expect.stringMatching(message) }); expect(w.sent).toEqual([]); };
  it("with the switch off", async () => {
    const w = await world(orders(), {});
    await expect(w.asked("orders")).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/^Running tests from a chat is switched off/) });
    await expect(w.run("orders", describeRun({ c: w.c, ...(VALUES.sets[0] ? { set: VALUES.sets[0] } : {}), fillChecks: false }).plan)).rejects.toMatchObject({ code: "forbidden" });
    expect(w.sent).toEqual([]);
  });
  it("names nothing when the name fits none, or several", async () => {
    const w = await world();
    await saveCollection(w.cap, { ...w.c, id: "two", name: "Orders old" }); await saveOrder(w.cap, [w.c.id, "two"]);
    for (const said of ["payments", "orders", ""]) await expect(w.asked(said)).rejects.toMatchObject({ code: "not_found", message: `There is no saved collection called “${said}”. Ask the person for its name.` });
  });
  it("when an earlier answer names the server", () => no(newCollection("Later", [newReq({ url: "https://a.example.com", keeps: [{ id: "v", name: "next", path: ["url"] }] }), newReq({ url: "{{next}}/x" })]), /finds out during the run which server/));
  it("for a key from Vault, a certificate of its own, and a server on the person's network", async () => {
    await no(newCollection("Key", [newReq({ url: "https://a.example.com", signIn: { as: "bearer", name: "", user: "", secret: "", item: { id: "i", label: "Stripe" } } })]), /uses a key from Vault/);
    await no(newCollection("Own", [newReq({ url: "https://localhost:1", options: { follow: true, ownCertificate: true, timeoutMs: 30_000 } })]), /certificate a server made itself/);
    await no(newCollection("Lan", [newReq({ url: "http://10.0.0.5/x" })]), /on the person's own network/);
  });
  it("when there is nothing to send", async () => {
    await no(newCollection("Empty", []), /has no requests yet/);
    await no(newCollection("Pages", [newReq({ name: "Page", page: { check: "p", host: "a.example.com", steps: 2, blanks: [] } })]), /only has page checks/);
    await no(newCollection("Blank", [newReq({ url: "https://{{nowhere}}/x" })]), /Nothing in Blank can be sent yet/);
  });
  it("answers the host about this one action only", async () => { const w = await world(); await expect(worker.describeCall({ action: "testing.results.v1", input: {} }, w.ctx(SELF))).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("the run", () => {
  it("hears how many passed and which did not, and nothing else", async () => {
    const w = await world(); w.broken.add("/orders"); w.broken.add("/orders/42");
    const out = await w.run("orders", (await w.asked("orders")).plan);
    expect(out).toEqual({ message: "1 of 3 passed. “Create order” and “Request 3” failed.", passed: 1, total: 3, ok: false, open: { app: "dev.mini.testing", view: "main", params: { collection: w.c.id } },
      requests: [{ name: "Sign in", passed: true }, { name: "Create order", passed: false }, { name: "Request 3", passed: false }] });
    expect(JSON.stringify(out)).not.toMatch(/ANSWER-WORDS|500|expected|127\.0\.0\.1|\/orders/);
    expect((await loadBook(w.cap, w.c.id)).runs).toMatchObject([{ by: "agent", passed: 1, total: 3 }]);
  });
  it("sends nothing when the collection or a value changed after the question", async () => {
    const w = await world(), { plan } = await w.asked("orders");
    await saveValues(w.cap, { ...VALUES, active: "b" });
    await expect(w.run("orders", plan)).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/changed after the person was asked/) });
    await saveValues(w.cap, VALUES);
    await saveCollection(w.cap, { ...w.c, requests: [...w.c.requests, get("Delete all", "/orders", { method: "DELETE" })] });
    await expect(w.run("orders", plan)).rejects.toMatchObject({ code: "conflict" });
    await expect(w.run("orders", "made up")).rejects.toMatchObject({ code: "conflict" });
    expect(w.sent).toEqual([]);
  });
  it("needs the host's word that the person said yes, from the Agent and nobody else", async () => {
    const w = await world(), { plan } = await w.asked("orders");
    await expect(worker["testing.run.v1"]({ collection: "orders" }, w.ctx(AGENT, "run_1"))).rejects.toMatchObject({ code: "forbidden" });
    for (const who of [{ kind: "external", agentId: "x", name: "X" }, { kind: "app", appId: "dev.mini.recipes" }]) await expect(worker["testing.run.v1"]({ collection: "orders", $asked: { plan } } as { collection: string }, w.ctx(who))).rejects.toMatchObject({ code: "forbidden" });
    for (const list of ["testing.collections.v1", "testing.results.v1"] as const) await expect(worker[list]({}, w.ctx(AGENT, "run_1"))).rejects.toMatchObject({ code: "forbidden" });
    expect(w.sent).toEqual([]);
  });
  it("leaves page checks out, and says so before and after", async () => {
    const c = orders(); c.requests.push(newReq({ name: "Buy", page: { check: "p", host: "shop.example.com", steps: 3, blanks: [] } }));
    const w = await world(c), d = await w.asked("orders");
    expect(d.notes).toContain("1 page check is left out. Only you can start it.");
    expect(d.servers).toEqual([HERE]);
    expect((await w.run("orders", d.plan)).message).toBe("3 of 4 passed. 1 page check was left out.");
  });
  it("runs a table row by row and tells no value of it", async () => {
    const c = newCollection("Teas", [newReq({ name: "One tea", url: `${HERE}/teas/{{id}}`, checks: [status("200")] })]), w = await world(c, { labsAgentRuns: true, labsRows: true });
    await saveTable(w.cap, c.id, { table: { names: ["id"], rows: [["1"], ["2"], ["PRIVATE-ROW"], ["ALSO-PRIVATE"]] } }); w.broken.add("/teas/PRIVATE-ROW"); w.broken.add("/teas/ALSO-PRIVATE");
    const out = await w.run("Teas", (await w.asked("Teas")).plan);
    expect(out).toMatchObject({ message: "2 of 4 rows passed. “One tea” failed.", ok: false });
    expect(JSON.stringify(out)).not.toMatch(/PRIVATE/);
  });
});
