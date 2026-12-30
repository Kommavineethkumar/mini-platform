// @vitest-environment node
// The records that go along with a copy of an app (core/takeRecords.ts): what is kept beside the copy, what stays behind, and their way
// into the copy once it is added to Mini. docs/design/builder-carry.md
import { describe, expect, it } from "vitest";
import { recordWorkerConfig, tablesOf } from "../src/core/app/records";
import { type KvAll, takeApp } from "../src/core/carry";
import { revive } from "../src/core/edit";
import { bringRows, broughtWords, importAction, previewRows, RowsStore } from "../src/core/keptRows";
import { recordsFor } from "../src/core/takeRecords";
import { askedActions } from "./asked-actions";

const TABLES = {
  tasks: { one: "task", title: "name", fields: { name: "text!", client: "link: clients", parent: "link: tasks", state: "choice: Open | Done", photo: "file", shots: "files", hours: "number", maker: "record: customer", notes: "long" } },
  clients: { one: "client", title: "name", fields: { name: "text!", lead: "link: tasks" } },
};
const html = `<!doctype html><html><head><title>Jobs</title></head><body><h1>Jobs</h1><script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>mini.table("tasks").all(); mini.table("clients").all();</script></body></html>`;
const header = { name: "Jobs", description: "Who does what.", icon: "list", permissions: [] };
const at = (n: number, r: Record<string, unknown>) => ({ createdAt: n, updatedAt: n, addedBy: "Asha Rao", addedById: "u_asha", ...r });
const CLIENTS = [at(1, { id: "c1", name: "Garden", lead: "t9" })];
const TASKS = [
  at(9, { id: "t3", name: "Leaf", parent: "t2", client: "c1", state: "Done", hours: 2.5, notes: "x".repeat(5_000), photo: { id: "abcdefgh12", name: "a.png", type: "image/png", size: 4 }, shots: ["bcdefghi23", "cdefghij34"].map((id) => ({ id, name: "b.png", type: "image/png", size: 4 })) }),
  at(5, { id: "t2", name: "Branch", parent: "t1", state: "Archived" }), at(3, { id: "t1", name: "Root", maker: { ref: "com.acme.crm/people/p1", name: "Ortiz" } }),
  at(4, { id: "t4", name: "Lost parent", parent: "gone" }), at(2, { id: "demo", name: "An example", demo: true }),
];
const TEAM = { account: "acc", org: "org_1", workspace: "acc/one" };
const given = (of: object = TEAM) => ({ from: { workspace: "installed", app: "pkg:jobs", number: 1, version: "a".repeat(64) }, name: "Jobs", header, html, records: { of, tables: [{ table: "clients", rows: CLIENTS }, { table: "tasks", rows: TASKS }, { table: "other", rows: [{ id: "x" }] }] } });

const memory = (broken = "") => {
  const kept = new Map<string, unknown>();
  const kv = {
    get: async (k: string) => structuredClone(kept.get(k) ?? null), set: async (k: string, v: unknown) => { kept.set(k, structuredClone(v)); }, delete: async (k: string) => { kept.delete(k); },
    setAll: async (all: Record<string, unknown>) => { if (broken) throw new Error(broken); for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); },
  } satisfies KvAll;
  return { kept, kv };
};
function installed(id: string, page = html) {
  const data = new Map<string, unknown>();
  const ctx = { cap: async (_c: string, op: string, a: Record<string, unknown> = {}) => {
    if (op === "get") return { value: data.get(String(a.key)) ?? null };
    if (op === "set") data.set(String(a.key), a.value);
    if (op === "setMany") for (const [k, v] of Object.entries(a.entries as object)) data.set(k, v);
    if (op === "list") return { keys: [...data.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (op === "getPrefix") return { entries: [...data].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
    return {};
  } };
  const actions = askedActions(recordWorkerConfig(id, tablesOf(page), "Jobs"));
  return { rows: (table: string) => [...data].filter(([k]) => k.startsWith(`tb:${table}:`)).map(([, v]) => v as Record<string, unknown>), call: async (action: string, input: unknown) => { const run = actions[action]; if (!run) throw new Error(`Unknown action ${action}`); return run(input, ctx); } };
}

describe("a copy with its records", () => {
  it("keeps them beside the new app, not in it, and brings them in with their links once it is added", async () => {
    const { kept, kv } = memory();
    const out = await takeApp(kv, given(), 5, { account: "acc", org: "org_1", workspace: "acc/two" });
    expect(out).toMatchObject({ name: "Jobs", records: { count: 5, files: 3 } });
    const draft = revive(kept.get(`project:${out.project}`), "focus");
    expect(JSON.stringify(draft)).not.toMatch(/Garden|Branch|Asha/);
    const held = await new RowsStore(kv).read(out.project);
    if (!held) throw new Error("nothing kept");
    // Who added a record stays with the first team.
    expect(JSON.stringify(held)).not.toMatch(/Asha|u_asha|a\.png|com\.acme\.crm|An example/);
    const app = installed(draft.id), brought = await bringRows(draft, held, app.call);
    expect(brought).toEqual({ added: 5, left: [] });
    expect(broughtWords(brought, held.kept, "Jobs").text).toBe("5 records are in Jobs now");
    const tasks = new Map(app.rows("tasks").map((r) => [r.name, r]));
    expect(tasks.get("Leaf")).toMatchObject({ parent: tasks.get("Branch")?.id, client: app.rows("clients")[0]?.id, state: "Done", hours: 2.5, notes: "x".repeat(5_000), photo: null });
    expect(tasks.get("Branch")).toMatchObject({ parent: tasks.get("Root")?.id, state: "Open" });
    expect(tasks.get("Root")).toMatchObject({ parent: null, maker: { ref: "", name: "Ortiz" } });
    expect(tasks.get("Lost parent")).toMatchObject({ parent: null });
    // The preview shows them with the same ids, so links there hold as well.
    const seen = Object.values(previewRows(html, held)) as { name: string; id: string }[];
    expect(new Map(seen.map((r) => [r.name, r.id])).get("Branch")).toBe(tasks.get("Branch")?.id);
    // A second time adds nothing.
    await bringRows(draft, held, app.call);
    expect(app.rows("tasks")).toHaveLength(4);
  });
  it("takes along their numbers, which ones are archived, their steps and pins, and not who did what", async () => {
    const numbered = { jobs: { one: "job", title: "name", steps: ["Photos taken"], fields: { no: "numbered: J-0001", name: "text!", state: "choice: Open | Done" } } };
    const page = html.replace(JSON.stringify(TABLES), JSON.stringify(numbered));
    const rows = [at(1, { id: "a", name: "Old one", state: "Done", "~:no": "J-0007", "~:old": { at: 5, by: "Asha Rao" }, "~:s.photos-taken": { t: "Photos taken", by: "Asha Rao", at: 4 } }), at(2, { id: "b", name: "Open one", state: "Open", "~:no": "J-0009", "~:pin": true, "~:joined": ["z"] })];
    const got = recordsFor(page, [{ table: "jobs", rows }], "copy-1", false);
    expect(JSON.stringify(got)).not.toMatch(/Asha|joined/);
    const app = installed("com.acme.jobs", page);
    await bringRows({ id: "com.acme.jobs", app: { html: page } } as never, got?.held as never, app.call);
    expect(app.rows("jobs")).toMatchObject([{ name: "Old one", "~:no": "J-0007", "~:old": { at: 5 }, "~:s.photos-taken": { t: "Photos taken", at: 4 } }, { name: "Open one", "~:no": "J-0009", "~:pin": true }]);
    // The next one goes on from there, and nobody else can give a number.
    await app.call(importAction("com.acme.jobs", "jobs").replace("import", "add"), { name: "Next" });
    expect(app.rows("jobs").at(-1)).toMatchObject({ "~:no": "J-0010" });
  });
  it("keeps a record of another app as it is only in the same workspace", () => {
    const rows = [{ table: "tasks", rows: TASKS }];
    expect(JSON.stringify(recordsFor(html, rows, "copy-12345678", true)?.held)).toContain("com.acme.crm/people/p1");
    expect(JSON.stringify(recordsFor(html, rows, "copy-12345678", false)?.held)).not.toContain("com.acme.crm/people/p1");
  });
  it("breaks a ring of links in one place and keeps every record", () => {
    const ring = [{ table: "clients", rows: [at(1, { id: "c1", name: "A", lead: "t1" })] }, { table: "tasks", rows: [at(2, { id: "t1", name: "B", client: "c1" }), at(3, { id: "t2", name: "C", client: "c1", parent: "t2" })] }];
    const got = recordsFor(html, ring, "copy-12345678", false);
    expect(got?.taken).toEqual({ count: 3, files: 0, odd: 2 });
    expect(got?.held?.parts.flatMap((p) => p.records)).toHaveLength(3);
    expect(got?.held?.parts.flatMap((p) => p.records).filter((r) => r.client || r.lead)).toHaveLength(2);
  });
  it("cuts a long list in parts, and says no when it is more than is kept", () => {
    const many = (n: number, note: string) => [{ table: "tasks", rows: Array.from({ length: n }, (_, i) => at(i, { id: `t${i}`, name: `n${i}`, notes: note })) }];
    expect(recordsFor(html, many(1201, ""), "copy-12345678", false)?.held?.parts.map((p) => p.records.length)).toEqual([500, 500, 201]);
    expect(recordsFor(html, many(300, "é".repeat(10_000)), "copy-12345678", false)).toBeNull();
  });
  it("keeps nothing when the records may not leave their organisation, when they come with an app that is here, or when it breaks off", async () => {
    const { kept, kv } = memory();
    for (const here of [{ workspace: "local:default" }, { account: "acc", org: "org_2", workspace: "acc/x" }, undefined]) await expect(takeApp(kv, given(), 5, here)).rejects.toMatchObject({ code: "forbidden" });
    await expect(takeApp(kv, { ...given(), same: { id: "com.acme.jobs-a1b2c3", version: "1.0.0" } }, 5, TEAM)).rejects.toMatchObject({ code: "invalid_input" });
    expect(kept.size).toBe(0);
    const full = memory("The disk is full.");
    await expect(takeApp(full.kv, given(), 5, TEAM)).rejects.toThrow("nothing was added there");
    expect(full.kept.size).toBe(0);
  });
  it("is an app without records when there are none", async () => {
    const { kept, kv } = memory();
    const out = await takeApp(kv, { ...given(), records: { of: TEAM, tables: [] } }, 5, TEAM);
    expect(out.records).toEqual({ count: 0, files: 0, odd: 0 });
    expect([...kept.keys()].some((k) => k.startsWith("builder:rows:"))).toBe(false);
  });
});
