import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import { emptyLater, type LaterItem, type LaterList } from "./core/readLater";
import { KV } from "./core/types";
import { readLaterWidget } from "./widgets";
import worker from "./worker";

const page = (key: string, over: Partial<LaterItem> = {}): LaterItem => ({ id: key, url: `https://${key}.example/`, title: `Page ${key}`, addedAt: 1, ...over });
const listOf = (...items: LaterItem[]): LaterList => ({ v: 1, items });
const person = { actor: { kind: "user" } };

function host(initial: Record<string, unknown> = {}, who: object = person) {
  const kv = new Map(Object.entries(initial));
  return { ...who, kv, async cap(_c: string, op: string, a: Record<string, unknown> = {}) {
    const key = String(a.key), { expected, replacement } = a as { expected?: { present?: boolean; value?: unknown }; replacement?: { value?: unknown } };
    if (op === "get") return { value: structuredClone(kv.get(key)) ?? null };
    if (op === "compareExchange") { const swapped = JSON.stringify(kv.get(key)) === JSON.stringify(expected?.present ? expected.value : undefined); if (swapped) kv.set(key, replacement?.value); return { swapped }; }
    throw new Error(`unexpected ${op}`);
  } };
}

describe("the Read later widget", () => {
  it("lists what waits, with a tick and its undo, and hides every word when it is redacted", () => {
    const d = readLaterWidget(listOf(page("b", { minutes: 4 }), page("a"), page("c", { readAt: 5 })), 9);
    expect(checkWidgetData(d)).toBeNull();
    expect(d).toMatchObject({ kind: "list", value: 2, subtitle: "to read", glance: { text: "2 to read" }, add: { id: "browser.readLater.add.v1", field: "url" } });
    expect(d.kind === "list" && d.items.map((i) => [i.title, i.subtitle])).toEqual([["Page b", "b.example · 4 min read"], ["Page a", "a.example"]]);
    expect(d.kind === "list" && d.items[1]?.action).toMatchObject({ icon: "check", input: { id: "a" }, undo: { id: "browser.readLater.done.v1", input: { id: "a", read: false } } });
    expect(JSON.stringify(redactWidgetOutput(d, "private", { surface: "sidebar", presenting: true }))).not.toMatch(/Page a|a\.example|readLater/);
  });
  it("still takes a link when nothing waits, and offers no box for a list it cannot read", () => {
    expect(readLaterWidget(emptyLater(), 9)).toMatchObject({ kind: "empty", add: { field: "url" } });
    const d = readLaterWidget(undefined, 9);
    expect(checkWidgetData(d)).toBeNull();
    expect(d).not.toHaveProperty("add");
  });
  it("stays small with a long list and long titles", () => {
    const d = readLaterWidget(listOf(...Array.from({ length: 500 }, (_, i) => page(`x${i}`, { title: "t".repeat(300) }))), 9);
    expect(checkWidgetData(d)).toBeNull();
    expect(d.kind === "list" && [d.items.length, d.value]).toEqual([6, 500]);
  });
});

describe("the worker's actions, with the Browser closed", () => {
  const rows = async (h: ReturnType<typeof host>) => { const d = await worker["browser.widget.readLater.v1"]({}, h); return d.kind === "list" ? d.items : []; };
  it("saves a pasted link with the title it had in history, marks it as read, and Undo puts it back", async () => {
    const h = host({ [KV.history]: [{ url: "https://news.example/", title: "Old", visitedAt: 1, by: "you" }, { url: "https://news.example/", title: "News", visitedAt: 2, by: "you" }] });
    await worker["browser.readLater.add.v1"]({ url: "news.example" }, h);
    const [row] = await rows(h);
    expect(row).toMatchObject({ title: "News" });
    await worker["browser.readLater.done.v1"](row?.action?.input, h);
    expect(await rows(h)).toEqual([]);
    expect(h.kv.get(KV.readLater)).toMatchObject({ items: [{ title: "News", readAt: expect.any(Number) }] });
    await worker["browser.readLater.done.v1"](row?.action?.undo?.input, h);
    expect(await rows(h)).toMatchObject([{ title: "News" }]);
  });
  it("refuses in plain words what is not a web address, and never writes over a list it does not know", async () => {
    const h = host();
    for (const url of ["buy some milk", "javascript:alert(1)"]) await expect(worker["browser.readLater.add.v1"]({ url }, h)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["browser.readLater.done.v1"]({}, h)).rejects.toMatchObject({ code: "invalid_input" });
    const newer = host({ [KV.readLater]: { v: 2, pages: {} } });
    await expect(worker["browser.readLater.add.v1"]({ url: "a.example" }, newer)).rejects.toThrow(/could not be read/);
    expect(newer.kv.get(KV.readLater)).toEqual({ v: 2, pages: {} });
  });
  it("answers only the person: no agent, no other app, no run on their behalf", async () => {
    for (const who of [{ actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" }, task: { id: "t" } }, {}]) {
      const h = host({ [KV.readLater]: listOf(page("a")) }, who);
      await expect(worker["browser.readLater.add.v1"]({ url: "b.example" }, h)).rejects.toMatchObject({ code: "forbidden" });
      await expect(worker["browser.readLater.done.v1"]({ id: "a" }, h)).rejects.toMatchObject({ code: "forbidden" });
      await expect(worker["browser.widget.readLater.v1"]({}, h)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await rows(host({ [KV.readLater]: listOf(page("a")) }, { actor: { kind: "app", appId: "dev.mini.browser" } }))).toHaveLength(1);
  });
});
