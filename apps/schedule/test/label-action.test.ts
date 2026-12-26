// An assistant puts the person's label on an event, reads it back, and nobody else is told of it.
import { collabScopeKey } from "@mini/types";
import { describe, expect, it } from "vitest";
import { labelMade } from "../src/labelAction";
import { LABELS_KEY } from "../src/labels";
import type { ScheduleEvent } from "../src/model";
import worker from "../src/worker";

const day = Date.now() + 3_600_000;
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: day, end: day + 1_800_000, host: { id: "u9", name: "Ben" }, attendees: [], ...o });
const shared = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule/e/a`;
function host(more: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>([[shared, { value: event(), seq: 1 }], ["collab/v1/p/schedule-private/e/p", { value: event({ title: "Dentist" }), seq: 1 }],
    [LABELS_KEY, { v: 1, labels: [{ id: "w", name: "Work", color: "blue" }], on: {} }]]);
  const cap = async (c: string, op: string, a: Record<string, unknown>) => {
    if (c !== "storage.kv") return {};
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (op === "set") { kv.set(String(a.key), a.value); return {}; }
    if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).map((k) => [k, kv.get(k)])) };
    return { value: kv.get(String(a.key)) };
  };
  return { kv, ctx: { context: { account: "acc", org: "org", workspace: "ws1" }, settings: {}, cap, invoke: async () => undefined, log: () => {}, actor: { kind: "agent" }, ...more } as never };
}
const put = (h: ReturnType<typeof host>, input: Record<string, unknown>) => worker["schedule.event.label.v1"](input as never, h.ctx);
const list = (h: ReturnType<typeof host>, input = {}) => worker["schedule.events.list.v1"](input as never, h.ctx);

describe("labels for an assistant", () => {
  it("labels a team's event without touching it, reads the label back and takes it off again", async () => {
    const h = host(), was = JSON.stringify(h.kv.get(shared));
    const done = await put(h, { id: "a", label: "work" });
    expect(done).toMatchObject({ changed: true, label: "Work", title: "Standup", undo: { action: "schedule.event.label.v1", input: { id: "a", label: "", expected: "Work" } } });
    expect(JSON.stringify(h.kv.get(shared))).toBe(was);
    const all = await list(h);
    expect([all.private, all.events.find((e) => e.id === "a")?.label]).toEqual([true, "Work"]);
    expect((await worker["schedule.event.get.v1"]({ id: "a" }, h.ctx)).label).toBe("Work");
    expect(await put(h, done.undo?.input as never)).toMatchObject({ changed: true, label: "" });
    expect(await put(h, { id: "a", label: "", expected: "Work" })).toMatchObject({ changed: false });
    expect((await list(h)).private).toBeUndefined();
  });
  it("names the labels when there is none of that name, and makes one only when asked", async () => {
    const h = host();
    expect(await put(h, { id: "a", label: "Family" })).toEqual({ changed: false, label: "", message: "There is no label called Family. The labels are: Work." });
    expect(await put(h, { id: "a", label: "Family", create: true })).toMatchObject({ changed: true, label: "Family" });
    expect((h.kv.get(LABELS_KEY) as { labels: { name: string }[] }).labels.map((l) => l.name)).toEqual(["Work", "Family"]);
  });
  it("is not for other apps, nor for a recipe, nor for an Only me event the assistant may not read", async () => {
    const h = host();
    await put(h, { id: "a", label: "Work" });
    await expect(put(h, { id: "p", label: "Work" })).rejects.toThrow("can’t be read here");
    const app = { ...h, ctx: { ...(h.ctx as object), actor: { kind: "app", appId: "dev.mini.canvas" } } as never };
    await expect(put(app, { id: "a", label: "" })).rejects.toThrow("another app");
    expect((await list(app)).events.some((e) => e.label)).toBe(false);
    expect((await list(h, { unattended: true })).events.some((e) => e.label)).toBe(false);
  });
  it("puts a label on an event it adds, and says when there is none of that name", async () => {
    const { kv } = host(), store = { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => kv.set(k, v) };
    expect(await labelMade({ created: true, id: "n" }, "Work", store, "x")).toEqual({ created: true, id: "n", label: "Work" });
    expect((await labelMade({ created: true, id: "n", message: "Added." }, "Wrok", store, "x")).message).toBe("Added. It has no label. There is no label called Wrok. The labels are: Work.");
    expect(await labelMade({ created: false }, "Work", store, "x")).toEqual({ created: false });
  });
});
