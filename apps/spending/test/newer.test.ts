// What a newer version of Spending wrote beside what this one knows stays through every change made here.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
const CAFE = { id: "a", date: "2026-12-03", amount: 1200, what: "Coffee", cat: "food", at: 1, place: { name: "Mill Cafe" }, tags: ["work"] };
const RENT = { id: "r", date: "2026-12-01", amount: 90000, what: "Rent", cat: "home", at: 1, receipt: "r1" };
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: {
    book: { v: 1, currency: "INR", scale: 2, weekLimit: 5000, categories: [{ id: "food", name: "Food", icon: "cup" }] },
    "month:2026-12": { v: 1, scale: 2, entries: [CAFE, RENT] }, "income:2026-12": { v: 1, scale: 2, entries: [{ id: "p", date: "2026-12-01", amount: 500000, what: "Pay", cat: "other", at: 1, account: "Bank" }] },
  } });
  restore = host.clock.install();
});
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Awaited<Actions[K]["output"]>>(worker, action, input);
const entries = (key: string) => (host.kv.get(key) as { entries: { id: string }[] } | undefined)?.entries ?? [];
const MORE = { place: { name: "Mill Cafe" }, tags: ["work"] };

it("keeps it in the entries of a month where another one is added, and in one that is changed, moved, deleted and brought back", async () => {
  await run("spending.add.v1", { text: "40 tea" });
  expect(entries("month:2026-12")).toEqual(expect.arrayContaining([CAFE, RENT]));
  await run("spending.update.v1", { id: "a", what: "Coffee and cake", date: "2026-11-30" });
  expect(entries("month:2026-11")).toEqual([{ ...CAFE, what: "Coffee and cake", date: "2026-11-30" }]);
  await run("spending.delete.v1", { id: "a" });
  await run("spending.restore.v1", { id: "a" });
  expect(entries("month:2026-11")).toMatchObject([MORE]);
  const { undo } = await run("spending.delete.many.v1", { ids: ["a", "r"] });
  await run("spending.restore.v1", undo.input);
  expect([...entries("month:2026-11"), ...entries("month:2026-12").filter((e) => e.id === "r")]).toMatchObject([MORE, { receipt: "r1" }]);
});

it("keeps it in the book and its categories when a budget is set", async () => {
  await run("spending.limit.set.v1", { limit: 100, category: "Food" });
  expect(host.kv.get("book")).toMatchObject({ weekLimit: 5000, categories: expect.arrayContaining([expect.objectContaining({ id: "food", icon: "cup", limit: 10000 })]) });
});

it("keeps it in the money that came in", async () => {
  await run("spending.income.update.v1", { id: "p", what: "December pay" });
  await run("spending.income.delete.v1", { id: "p" });
  await run("spending.income.restore.v1", { id: "p" });
  expect(entries("income:2026-12")).toMatchObject([{ what: "December pay", account: "Bank" }]);
});

it("leaves the lists for taking things back alone when they cannot be read and something else is added", async () => {
  const bins = { v: 2, by: { s1: { steps: 2 } } }, imports = { v: 1, files: [{ id: "i1", title: "bank.csv" }] }, trash = { v: 1, items: [{ when: 5, entry: { id: "z" } }] };
  host.kv.set("bins", bins); host.kv.set("imports", imports); host.kv.set("trash", trash);
  await run("spending.add.v1", { text: "40 tea" });
  expect([host.kv.get("bins"), host.kv.get("imports")]).toEqual([bins, imports]);
  await run("spending.import.v1", { name: "x.csv", text: "Date,Description,Amount\n2026-12-01,Bus,5\n" });
  await run("spending.delete.v1", { id: "a" });
  expect((host.kv.get("imports") as { files: unknown[] }).files).toContainEqual(imports.files[0]);
  expect((host.kv.get("trash") as { items: unknown[] }).items).toContainEqual(trash.items[0]);
});
