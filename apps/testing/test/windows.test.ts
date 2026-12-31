// The same tests open in two windows: what one of them changes is never undone by the other.
import { expect, it } from "vitest";
import { Tests } from "../src/model";
import { fakeHost } from "./fakeHost";

const S = "hunter2-S3CRET";
const settle = () => new Promise((r) => setTimeout(r, 15));
const req = (m: Tests, url: string) => (m.fromText(url) as { req: Parameters<Tests["add"]>[0] }).req;
async function two() {
  const h = fakeHost(), a = new Tests(h.host, 0), b = new Tests(h.host, 0);
  await a.load();
  a.addSet({ id: "shop", name: "Shop", requests: [{ ...req(a, "https://a.test/one"), id: "one", name: "One" }, { ...req(a, "https://a.test/two"), id: "two", name: "Two" }] });
  a.setValue("base", "https://a.test");
  await a.flush(); await settle();
  await b.load();
  const opened = async () => { const m = new Tests(h.host, 0); await a.flush(); await b.flush(); await settle(); await m.load(); return m.state; };
  const names = (s: Tests["state"], id = "shop") => s.sets.find((x) => x.id === id)?.requests.map((r) => r.name);
  return { ...h, a, b, opened, names };
}

it("a change in each window stays, in the same collection and in the same request", async () => {
  const { a, b, opened, names } = await two();
  a.add({ ...req(a, "https://a.test/three"), id: "three", name: "Three" }, "shop", false);
  a.change("one", (r) => ({ ...r, url: "https://a.test/uno" }));
  await a.flush();
  b.change("one", (r) => ({ ...r, name: "First" }));
  b.changeSet("shop", (c) => ({ ...c, stopOnFail: true }));
  b.remove("two");
  await b.flush();
  const s = await opened(), c = s.sets[0];
  expect([names(s), c?.requests[0]?.url, c?.stopOnFail]).toEqual([["First", "Three"], "https://a.test/uno", true]);
  // The window that wrote last shows the other's part of it at once, and the first one when it looks.
  expect([names(b.state), b.find("one")?.req.url]).toEqual([["First", "Three"], "https://a.test/uno"]);
  await a.follow();
  expect([names(a.state), a.state.sets[0]?.stopOnFail]).toEqual([["First", "Three"], true]);
});
it("a collection and a value added in one window are not lost to the other's", async () => {
  const { a, b, opened } = await two();
  a.addSet({ id: "mail", name: "Mail", requests: [] });
  a.setValue("page", "2");
  await a.flush(); await settle();
  b.addSet({ id: "bank", name: "Bank", requests: [] });
  b.setValue("base", "https://b.test");
  const s = await opened();
  expect(s.sets.map((x) => x.name).sort()).toEqual(["Bank", "Mail", "Shop"]);
  expect(s.values.sets[0]?.values.map((v) => [v.name, v.value])).toEqual([["base", "https://b.test"], ["page", "2"]]);
  await a.follow(); await b.follow();
  expect([a, b].map((m) => m.state.sets.map((x) => x.name).sort())).toEqual([["Bank", "Mail", "Shop"], ["Bank", "Mail", "Shop"]]);
  // Deleted in one, it goes in the other, and comes back there with the Undo.
  a.removeSet("mail"); await settle(); await b.follow();
  expect(b.setOf("mail")).toBeUndefined();
  a.state.toast?.undo?.(); await a.flush(); await settle(); await b.follow();
  expect(b.setOf("mail")?.name).toBe("Mail");
  expect((await opened()).sets).toHaveLength(3);
});
it("what is open and was deleted elsewhere gives way to the next, and one still being changed stays", async () => {
  const { a, b, opened, names } = await two();
  b.show("two");
  a.remove("two"); await a.flush(); await b.follow();
  expect([names(b.state), b.state.request]).toEqual([["One"], "one"]);
  a.removeSet("shop"); await settle();
  b.hold(true); b.change("one", (r) => ({ ...r, name: "Mine" })); await b.follow();
  expect(names(b.state)).toEqual(["Mine"]);
  b.hold(false); await b.flush(); await settle();
  expect(names(await opened())).toEqual(["Mine"]);
});
it("a key typed here stays typed when the other window changes the request, and is never written", async () => {
  const { a, b, writes } = await two();
  b.change("one", (r) => ({ ...r, signIn: { as: "bearer", name: "", user: "", secret: S } }));
  await b.flush();
  await a.follow();
  a.change("one", (r) => ({ ...r, name: "Renamed" }));
  await a.flush(); await b.follow();
  expect(b.find("one")?.req).toMatchObject({ name: "Renamed", signIn: { as: "bearer", secret: S } });
  expect(writes.join("\n")).not.toContain(S);
});
it("saves on a Mini that cannot compare before it writes", async () => {
  const { a, b, host, opened, names } = await two(), cap = host.cap;
  host.cap = (async (c: string, op: string, args: unknown) => { if (op === "compareExchange") throw new Error("Unknown capability op storage.kv/compareExchange"); return cap(c, op, args); }) as typeof cap;
  a.change("one", (r) => ({ ...r, name: "First" })); await a.flush();
  b.change("two", (r) => ({ ...r, name: "Second" })); b.setValue("page", "2"); await b.flush(); await settle();
  expect([a.state.saveError, b.state.saveError, names(await opened())]).toEqual([undefined, undefined, ["First", "Second"]]);
});
