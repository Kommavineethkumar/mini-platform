// What was put in while trying an app, kept beside it (core/keptTrial.ts), and copied into the app in Mini (core/savedCopy.ts).
import { expect, it, vi } from "vitest";
import { tablesOf } from "../src/core/app/records";
import { cutUp, TRIAL_MAX, TrialStore } from "../src/core/keptTrial";
import { planCopy } from "../src/core/savedCopy";
import { makeRecord, type Rows } from "../src/core/savedData";

function storage() {
  const at = new Map<string, unknown>();
  let broken = "";
  const kv = {
    get: async (k: string) => at.get(k) ?? null, delete: async (k: string) => at.delete(k), list: async (p = "") => [...at.keys()].filter((k) => k.startsWith(p)),
    set: async (k: string, v: unknown) => { if (broken && k.includes(broken)) throw new Error("full"); if (new TextEncoder().encode(JSON.stringify(v)).length > 1024 * 1024) throw new Error("larger than 1 MB"); at.set(k, v); },
  };
  return { at, kv, breaks: (k: string) => { broken = k; } };
}
const big = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`tb:jobs:${i}`, { id: String(i), name: `漢字 "${"字".repeat(300)}" 😀` }]));

it("comes back whole in a new Builder, in parts that fit, by app and by start", async () => {
  const s = storage(), a = new TrialStore(s.kv), kv = big(3000), said = vi.fn();
  a.keep("p1", "empty", { x: "1" }); a.keep("p1", "empty", kv, said); a.keep("p1", "sample", { y: "2" });
  await a.flush();
  expect(said).toHaveBeenCalledWith("kept");
  const b = new TrialStore(s.kv);
  expect(await b.read("p1", "empty")).toEqual(kv);
  expect(await b.read("p1", "sample")).toEqual({ y: "2" });
  expect(await b.read("p2", "empty")).toBeNull();
  b.keep("p1", "empty", { x: "3" }); await b.flush();
  expect(s.at.size).toBe(4);
  const had = await b.remove("p1");
  expect(s.at.size).toBe(0);
  b.keep("p1", "empty", { late: "1" }); await b.flush();
  expect(s.at.size).toBe(0);
  await b.putBack("p1", had);
  expect(await new TrialStore(s.kv).read("p1", "empty")).toEqual({ x: "3" });
  expect(cutUp("a😀b", 2).join("")).toBe("a😀b");
});

it("keeps what was there when a write breaks off or is too much, and reads a damaged one as none", async () => {
  const s = storage(), a = new TrialStore(s.kv), said = vi.fn();
  a.keep("p1", "empty", { x: "1" }); await a.flush();
  s.breaks(":0"); a.keep("p1", "empty", { x: "2" }, said); await a.flush(); s.breaks("");
  a.keep("p1", "empty", { x: "y".repeat(TRIAL_MAX) }, said); await a.flush();
  expect(said.mock.calls.flat()).toEqual(["failed", "big"]);
  expect(await a.read("p1", "empty")).toEqual({ x: "1" });
  const part = [...s.at.keys()].find((k) => k.endsWith(":0")) as string;
  for (const bad of ["{\"x\":", 5, null]) { s.at.set(part, bad); expect(await a.read("p1", "empty")).toBeNull(); }
  for (const bad of ["x", { v: 9 }, { v: 1, gen: "a", parts: 1e9, chars: 1 }]) { s.at.set("builder:trial:p1:empty", bad); expect(await a.read("p1", "empty")).toBeNull(); }
});

it("copies what is new, points links at what is in Mini, and takes what they need along", () => {
  const tables = tablesOf(`<script type="application/json" data-mini-tables>{"clients":{"one":"client","title":"name","fields":{"name":"text!"}},"jobs":{"one":"job","title":"name","fields":{"name":"text!","client":"link:clients","after":"link:jobs"}}}</script>`);
  const t = (n: string) => tables.find((x) => x.name === n) as (typeof tables)[number];
  const none: Rows = new Map();
  const harbor = makeRecord(tables, t("clients"), { name: "Harbor" }, null, none), corner = makeRecord(tables, t("clients"), { name: "Corner" }, null, none);
  const from: Rows = new Map([["clients", [harbor, corner]]]);
  const paint = makeRecord(tables, t("jobs"), { name: "Paint", client: harbor.id }, null, from), fence = makeRecord(tables, t("jobs"), { name: "Fence", client: corner.id }, null, from), gate = makeRecord(tables, t("jobs"), { name: "Gate" }, null, from);
  const here: Rows = new Map([...from, ["jobs", [paint, { ...fence, after: gate.id }, gate]]]);
  const mini: Rows = new Map([["clients", [{ ...harbor, id: "c1", name: "harbor " }]], ["jobs", [{ ...gate, id: "g1" }]]]);
  const plan = planCopy(tables, t("jobs"), new Set([paint.id, fence.id, gate.id]), here, mini);
  expect(plan).toMatchObject({ added: ["Paint", "Fence"], here: ["Gate"], more: [{ names: ["Corner"] }], emptied: 0 });
  expect(plan.moves.every((m) => m.from === null)).toBe(true);
  const to = (n: string) => plan.moves.find((m) => m.to?.name === n)?.to;
  expect(to("Paint")?.client).toBe("c1");
  expect(to("Fence")).toMatchObject({ client: to("Corner")?.id, after: "g1" });
});
