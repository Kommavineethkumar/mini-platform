// dashboard.widgets.read.v1: the first widgets the Dashboard last drew, handed back to another app's page. Read-only, and it
// only ever hands back what the open Dashboard wrote down: a worker cannot resolve an app's widget itself.
import { PAGES_KEY } from "../src/core/pages";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { DOC_KEY } from "../src/core/doc";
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
    expect(major > 1 || minor >= 5).toBe(true);
  });

  it("returns the stored widgets in the Dashboard's order, ready to draw", async () => {
    const { out, calls } = await run(note(entry("a"), entry("b", { privacy: "public" })));
    expect(out.widgets.map((w) => w.id)).toEqual(["a", "b"]);
    expect(out.widgets[0]).toMatchObject({ id: "a", title: "Widget a", data: { kind: "metric", value: 1 } });
    expect(out.widgets[1].privacy).toBe("public");
    expect(calls).toEqual([["storage.kv", "get", { key: START_KEY }], ["storage.kv", "get", { key: PAGES_KEY }], ["storage.kv", "get", { key: DOC_KEY }]]); // the note, then the layout; nothing else, and writes nothing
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

// Recent activity is built fresh by the worker; the rest is the note, as long as it is fresh; and "stale" says there is more to see.
describe("dashboard.widgets.read.v1 with the Dashboard closed for a while", () => {
  const OLD = NOW - START_MAX_AGE_MS - 60_000;
  const layout = (...items: { id: string; ref: unknown; style?: unknown }[]) => ({ v: 1, items: items.map((i) => ({ size: "s", ...i })), customs: {}, edited: true, seeded: [] });
  const activityItem = { id: "act", ref: { t: "builtin", id: "activity" } };
  const appItem = (id: string) => ({ id, ref: { t: "app", app: "dev.mini.notes", widget: id } });
  const row = (id: string, summary: string) => ({ id, kind: "action", result: "ok", at: NOW - 5000, app: "dev.mini.notes", action: "notes.create.v1", summary, actor: "agent" });
  const world = (kv: Record<string, unknown>, activity: unknown | Error) => {
    const calls: unknown[][] = [];
    const ctx = {
      cap: async (...a: unknown[]) => {
        calls.push(a);
        if (a[0] === "activity.read") { if (activity instanceof Error) throw activity; return activity; }
        return { value: kv[(a[2] as { key: string }).key] };
      },
      log: () => {},
    } as never;
    return { ctx, calls };
  };
  const read = async (kv: Record<string, unknown>, activity: unknown | Error = []) => {
    const w = world(kv, activity);
    return { out: await worker["dashboard.widgets.read.v1"](undefined, w.ctx), calls: w.calls };
  };
  const staleActivity = entry("act", { title: "Recent activity", at: OLD, data: { kind: "list", title: "Recent activity", items: [{ id: "old", title: "OLD COPY" }] } });

  it("hands back a freshly built Recent activity card instead of the note's old copy", async () => {
    const { out, calls } = await read({ [START_KEY]: note(staleActivity), [DOC_KEY]: layout(activityItem) }, [row("r1", "NEW ROW")]);
    expect(out.stale).toBeUndefined();
    expect(out.widgets.map((w) => w.id)).toEqual(["act"]);
    const card = out.widgets[0];
    expect(card.at).toBeGreaterThanOrEqual(NOW);
    expect(card.privacy).toBe("private");
    expect(JSON.stringify(card.data)).not.toContain("OLD COPY");
    expect(card.data.kind).toBe("list");
    expect(calls).toContainEqual(["activity.read", "list", { limit: 200 }]);
  });

  it("builds it fresh even when the note's copy is still young, and keeps the Dashboard's order and the card's look", async () => {
    const kv = {
      [START_KEY]: note(entry("n1"), entry("act", { title: "Recent activity", data: { kind: "list", items: [{ id: "x", title: "YOUNG COPY" }] } }), entry("n2")),
      [DOC_KEY]: layout(appItem("n1"), { ...activityItem, style: { preset: "glass", mode: "dark" } }, appItem("n2")),
    };
    const { out } = await read(kv, [row("r1", "NEW ROW")]);
    expect(out.widgets.map((w) => w.id)).toEqual(["n1", "act", "n2"]);
    expect(JSON.stringify(out.widgets[1].data)).not.toContain("YOUNG COPY");
    expect(out.widgets[1].style).toMatchObject({ preset: "glass", mode: "dark" });
  });

  it("drops what the person took off the Dashboard since the note was written", async () => {
    const kv = { [START_KEY]: note(entry("n1"), entry("gone")), [DOC_KEY]: layout(appItem("n1")) };
    expect((await read(kv)).out.widgets.map((w) => w.id)).toEqual(["n1"]);
  });

  it("leaves Recent activity out, and never uses the old copy, when the activity log cannot be read (area taken back)", async () => {
    const kv = { [START_KEY]: note(staleActivity), [DOC_KEY]: layout(activityItem) };
    const { out } = await read(kv, new Error("access taken back"));
    expect(out.widgets).toEqual([]);
    expect(out.stale).toBe(true);
  });

  it("does not read the activity log when Recent activity is not on the Dashboard", async () => {
    const kv = { [START_KEY]: note(entry("n1")), [DOC_KEY]: layout(appItem("n1")) };
    const { out, calls } = await read(kv);
    expect(out.widgets.map((w) => w.id)).toEqual(["n1"]);
    expect(calls.some((c) => c[0] === "activity.read")).toBe(false);
  });

  it("says so (stale) when the note is old and nothing can be built fresh", async () => {
    const kv = { [START_KEY]: note(entry("a", { at: OLD }), entry("b", { at: OLD })), [DOC_KEY]: layout(appItem("a"), appItem("b")) };
    expect(await read(kv).then((r) => r.out)).toEqual({ widgets: [], stale: true });
  });

  it("says so when there is no layout to read either, and still hands back young cards when there are some", async () => {
    expect((await read({ [START_KEY]: note(entry("a", { at: OLD })) })).out).toEqual({ widgets: [], stale: true });
    const mixed = await read({ [START_KEY]: note(entry("a", { at: OLD }), entry("b")) });
    expect(mixed.out.widgets.map((w) => w.id)).toEqual(["b"]);
    expect(mixed.out.stale).toBeUndefined();
  });

  it("says nothing for a person who never opened the Dashboard", async () => {
    const { out, calls } = await read({ [DOC_KEY]: layout(activityItem) });
    expect(out).toEqual({ widgets: [] });
    expect(calls.some((c) => c[0] === "activity.read")).toBe(false); // no note: nothing is read or built
  });

  it("says nothing when the Dashboard was used but had no widget that could show", async () => {
    expect((await read({ [START_KEY]: note(), [DOC_KEY]: layout() })).out).toEqual({ widgets: [] });
  });

  it("declares the optional stale field in the manifest, without a new version of the action", () => {
    const a = manifest.actions.find((x) => x.id === "dashboard.widgets.read.v1");
    expect(a?.output.properties).toHaveProperty("stale");
    expect(a?.output.required).toEqual(["widgets"]);
  });
});
