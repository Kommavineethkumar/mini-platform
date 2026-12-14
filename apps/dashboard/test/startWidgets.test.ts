// dashboard.widgets.read.v1: the first widgets the Dashboard last drew, handed back to another app's page. Read-only, and it
// only ever hands back what the open Dashboard wrote down: a worker cannot resolve an app's widget itself.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { START_KEY, START_MAX, START_MAX_AGE_MS, noteOf, readStart, startLimit } from "../src/core/startWidgets";

const NOW = Date.now();
const metric = (n: number) => ({ kind: "metric", value: n, caption: `Number ${n}` });
const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Widget ${id}`, data: metric(1), at: NOW - 1000, ...over });
const note = (...widgets: unknown[]) => ({ v: 1, widgets });
const ctxWith = (value: unknown) => {
  const calls: unknown[][] = [];
  const ctx = { cap: async (...a: unknown[]) => { calls.push(a); return { value }; }, log: () => {} } as never;
  return { ctx, calls };
};
const run = async (value: unknown, input?: { limit?: number }) => {
  const { ctx, calls } = ctxWith(value);
  const out = await worker["dashboard.widgets.read.v1"](input, ctx);
  return { out, calls };
};

describe("dashboard.widgets.read.v1 (the action)", () => {
  it("is declared read-only, on the worker, with a limit of 1 to 4", () => {
    const a = manifest.actions.find((x) => x.id === "dashboard.widgets.read.v1");
    expect(a?.sideEffect).toBe("none");
    expect(a?.handler).toBe("worker");
    expect(a?.input.properties.limit).toMatchObject({ type: "integer", minimum: 1, maximum: START_MAX });
    expect(a?.title).not.toMatch(/\.v1|dashboard\./);
  });

  it("keeps the manifest version past the one without the action", () => {
    const [major, minor] = manifest.version.split(".").map(Number);
    expect(major > 1 || minor >= 4).toBe(true);
  });

  it("returns the stored widgets in the Dashboard's order, ready to draw", async () => {
    const { out, calls } = await run(note(entry("a"), entry("b", { privacy: "public" })));
    expect(out.widgets.map((w) => w.id)).toEqual(["a", "b"]);
    expect(out.widgets[0]).toMatchObject({ id: "a", title: "Widget a", data: { kind: "metric", value: 1 } });
    expect(out.widgets[1].privacy).toBe("public");
    expect(calls).toEqual([["storage.kv", "get", { key: START_KEY }]]); // reads one key; nothing else, and writes nothing
  });

  it("gives at most four, and fewer when asked", async () => {
    const five = note(...["a", "b", "c", "d", "e"].map((id) => entry(id)));
    expect((await run(five)).out.widgets).toHaveLength(START_MAX);
    expect((await run(five, { limit: 2 })).out.widgets.map((w) => w.id)).toEqual(["a", "b"]);
    expect((await run(five, {})).out.widgets).toHaveLength(START_MAX);
  });

  it("gives an empty list, not an error, when nothing was written", async () => {
    expect((await run(undefined)).out).toEqual({ widgets: [] });
    expect((await run(null)).out).toEqual({ widgets: [] });
    expect((await run("nonsense")).out).toEqual({ widgets: [] });
    expect((await run({ v: 2, widgets: [entry("a")] })).out).toEqual({ widgets: [] });
    expect((await run(note())).out).toEqual({ widgets: [] });
  });

  it("skips a widget that is broken, old or empty, and still returns the others", async () => {
    const stale = entry("old", { at: Date.now() - START_MAX_AGE_MS - 60_000 });
    const fresh = (id: string) => entry(id, { at: Date.now() - 1000 });
    const { out } = await run(note(
      fresh("first"),
      null,
      "text",
      { id: "x" },
      { ...fresh("no-data"), data: undefined },
      { ...fresh("empty"), data: { kind: "empty" } },
      { ...fresh("unknown-kind"), data: { kind: "nope" } },
      { ...fresh("no-title"), title: "  " },
      stale,
      fresh("last"),
    ));
    expect(out.widgets.map((w) => w.id)).toEqual(["first", "last"]);
  });

  it("rejects input that is not an object with a whole limit from 1 to 4", async () => {
    const { ctx, calls } = ctxWith(note(entry("a")));
    for (const bad of ["3", 3, [], { limit: 0 }, { limit: 5 }, { limit: 1.5 }, { limit: "2" }, { limit: Number.NaN }, { limit: null }]) {
      await expect(worker["dashboard.widgets.read.v1"](bad as never, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(calls).toEqual([]); // refused before touching storage
  });
});

describe("start note (core)", () => {
  it("startLimit defaults to four", () => {
    expect(startLimit(undefined)).toBe(START_MAX);
    expect(startLimit({})).toBe(START_MAX);
    expect(startLimit({ limit: 3 })).toBe(3);
  });

  it("drops anything older than the age limit (a few hours), or stamped in the future", () => {
    const raw = note(entry("old", { at: NOW - START_MAX_AGE_MS - 1 }), entry("future", { at: NOW + 10 * 60_000 }), entry("ok", { at: NOW - START_MAX_AGE_MS + 1000 }));
    expect(readStart(raw, 4, NOW).map((w) => w.id)).toEqual(["ok"]);
  });

  it("keeps a widget's own look, read as untrusted, and leaves the default look out", () => {
    const raw = note(
      entry("a", { style: { preset: "glass", mode: "dark", tint: "ok", onclick: "bad()" } }),
      entry("b", { style: { preset: "glass", mode: "auto" } }),
      entry("c", { style: "nope" }),
    );
    const [a, b, c] = readStart(raw, 4, NOW);
    expect(a?.style).toEqual({ preset: "glass", mode: "dark", split: true, tint: "ok" });
    expect(b?.style).toBeUndefined();
    expect(c?.style).toBeUndefined();
  });

  it("cleans the data it hands back and trims the title", () => {
    const [w] = readStart(note(entry("a", { title: "  Sales  ", data: { kind: "metric", value: 5, html: "<b>x</b>", onclick: "bad()" } })), 4, NOW);
    expect(w.title).toBe("Sales");
    expect(w.data).not.toHaveProperty("html");
    expect(w.data).not.toHaveProperty("onclick");
  });

  it("does not hand back a widget too big to keep", () => {
    const big = { kind: "list", items: Array.from({ length: 100 }, (_, n) => ({ title: `${n}`.padEnd(300, "x"), subtitle: "y".repeat(400) })) };
    expect(readStart(note(entry("big", { data: big }), entry("small")), 4, NOW).map((w) => w.id)).toEqual(["small"]);
  });

  it("noteOf keeps the first four that can be drawn", () => {
    const drawn = [entry("e", { data: { kind: "empty" } }), ...["a", "b", "c", "d", "f"].map((id) => entry(id))];
    const n = noteOf(drawn, NOW);
    expect(n.v).toBe(1);
    expect(n.widgets.map((w) => w.id)).toEqual(["a", "b", "c", "d"]);
  });
});
