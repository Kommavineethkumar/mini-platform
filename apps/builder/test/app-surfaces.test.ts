// @vitest-environment happy-dom
// How a generated html app becomes part of Mini (core/app/surfaces.ts, docs/design/builder-app-surfaces.md): a
// home widget, an "Add to" action, reminders while closed, and file import and export. The worker is evaluated as the host
// reads it (its default export) against a stub of `ctx.cap`; the page side runs in a fresh happy-dom window.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkWidgetData } from "@mini/sdk";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { deriveCaps } from "../src/core/app/permissions";
import { BUILT_IN, PLATFORM, platformPromptLines } from "../src/core/app/platform";
import { briefSystemPrompt, estimateTokens, systemPrompt } from "../src/core/app/prompt";
import { type AppHost, KV_PREFIX, appBootSource } from "../src/core/app/runtime";
import { sanitize } from "../src/core/app/sanitize";
import { smokeDoc } from "../src/core/app/smoke";
import {
  INBOX_PREFIX,
  LS_PREFIX,
  REMINDED_PREFIX,
  SURFACE_LIMITS,
  WIDGET_TEXT,
  appWorkerSource,
  reminderTools,
  surfaceActionIds,
  surfaceManifest,
  surfaceNotes,
  surfacesOf,
  widgetData,
} from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc, previewSandbox } from "../src/core/preview";
import { manifestProblems, validateDraft } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";
import type { AppDraft, Draft } from "../src/core/types";

const page = (script: string, body = '<ul id="list"></ul><button id="add">Add</button>') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>:root{--page:#fff;--text:#111}body{background:var(--page)}</style>
</head>
<body>
${body}
<script>
${script}
</script>
</body>
</html>`;

const PLAIN = "const items = JSON.parse(localStorage.getItem('app:items') || '[]');\ndocument.getElementById('add').addEventListener('click', () => { items.push('x'); localStorage.setItem('app:items', JSON.stringify(items)); });";
const WIDGET = `${PLAIN}\nlocalStorage.setItem("app:widget", JSON.stringify({ value: items.length + " left", label: "Tasks" }));`;
const INBOX = `${PLAIN}\nif (typeof mini !== "undefined" && mini.inbox) mini.inbox(function (text) { items.push(text); });`;
const REMINDERS = `${PLAIN}\nlocalStorage.setItem('app:reminders', JSON.stringify([{ at: Date.now() + 60000, text: 'Call' }]));`;
const ALL = `${WIDGET}\nif (typeof mini !== "undefined" && mini.inbox) mini.inbox(function (text) { items.push(text); });\nlocalStorage.setItem('app:reminders', JSON.stringify([]));`;

function appDraft(script: string, icon = "list", body?: string): Draft {
  const html = page(script, body);
  const app: AppDraft = {
    html,
    header: { name: "Tasks", description: "A task list.", icon, permissions: deriveCaps(html, [], []).caps },
    turns: [],
    head: -1,
    snapshots: {},
  };
  return { ...draftOf("focus"), id: "com.acme.tasks", name: "Tasks", app };
}

const files = (d: Draft) => unzipStored(installPackage(d));
const manifest = (d: Draft) => draftToManifest(d) as Record<string, any>;

// ---------------------------------------------------------------------------------------------------- switching on

describe("which conventions an app uses", () => {
  it("comes from the script, and only from it", () => {
    expect(surfacesOf(page(PLAIN))).toEqual({ widget: false, inbox: false, reminders: false });
    expect(surfacesOf(page(WIDGET))).toEqual({ widget: true, inbox: false, reminders: false });
    expect(surfacesOf(page(INBOX))).toEqual({ widget: false, inbox: true, reminders: false });
    expect(surfacesOf(page(REMINDERS))).toEqual({ widget: false, inbox: false, reminders: true });
    expect(surfacesOf(page(ALL))).toEqual({ widget: true, inbox: true, reminders: true });
  });

  it("is not switched on by words on the page, a data block or a look-alike name", () => {
    expect(surfacesOf(page(PLAIN, "<p>app:widget app:reminders mini.inbox</p>"))).toEqual({ widget: false, inbox: false, reminders: false });
    expect(surfacesOf(page(PLAIN, '<script type="application/json">{"k":"app:widget","r":"app:reminders"}</script>'))).toEqual({ widget: false, inbox: false, reminders: false });
    expect(surfacesOf(page(`${PLAIN}\nconst gemini = { inbox() {} }; gemini.inbox(); other.mini.inbox();`)).inbox).toBe(false);
    // Reading the key without ever writing storage is not publishing a widget.
    expect(surfacesOf(page('const w = localStorage.getItem("app:widget");')).widget).toBe(false);
  });

  it("an app that uses none ships with no worker and no actions, plus editable source", () => {
    const d = appDraft(PLAIN);
    expect(Object.keys(files(d)).sort()).toEqual(["builder-source.json", "icon.svg", "manifest.json", "ui/index.html", "ui/tour.js"]);
    const m = manifest(d);
    expect(m.entry).toEqual({ ui: "ui/index.html" });
    expect(m.actions).toBeUndefined();
    expect(m.widgets).toBeUndefined();
    expect(m.background).toBeUndefined();
    expect(surfaceManifest(d, d.app!, ["storage.kv"])).toBeNull();
    expect(appWorkerSource(d, d.app!)).toBeNull();
    expect(files(d)["ui/index.html"]).not.toContain("__mb.plug(");
    expect(surfaceNotes(d.app!)).toEqual([]);
  });

  it("the storage prefix the worker reads is the one the page writes", () => {
    expect(LS_PREFIX).toBe(KV_PREFIX);
    expect(INBOX_PREFIX.startsWith(KV_PREFIX)).toBe(false);
    expect(REMINDED_PREFIX.startsWith(KV_PREFIX)).toBe(false);
  });

  it("derives the permissions the conventions need", () => {
    expect(deriveCaps(page(REMINDERS), [], []).caps).toEqual(["storage.kv", "notify"]);
    expect(deriveCaps(page("mini.inbox(function (t) { document.title = t; });"), [], []).caps).toEqual(["storage.kv"]);
    expect(deriveCaps(page(PLAIN), [], []).caps).toEqual(["storage.kv"]);
  });
});

// ---------------------------------------------------------------------------------------------------- the manifest

describe("the manifest of an app that uses the conventions", () => {
  const d = appDraft(ALL);
  const m = manifest(d);
  const ids = surfaceActionIds("com.acme.tasks");

  it("has a worker, three actions, one widget and a background block", () => {
    expect(m.entry).toEqual({ ui: "ui/index.html", worker: "worker.js" });
    expect(m.actions.map((a: any) => [a.id, a.sideEffect, a.handler])).toEqual([
      [ids.widget, "none", "worker"],
      [ids.add, "local", "worker"],
      [ids.reminders, "local", "worker"],
    ]);
    expect(m.widgets).toHaveLength(1);
    expect(m.widgets[0]).toMatchObject({ id: "summary", title: "Tasks", action: ids.widget, refreshSec: 60, needs: ["storage.kv"], detail: { view: "main" } });
    expect(m.background.triggers).toEqual([
      { id: "start", on: "startup", action: ids.reminders },
      { id: "reminders", on: "interval", action: ids.reminders, everySec: SURFACE_LIMITS.remindersEverySec },
    ]);
    expect(m.background.capabilities).toEqual(["storage.kv", "notify"]);
    expect(m.capabilities.map((c: any) => c.id)).toEqual(["storage.kv", "notify"]);
  });

  it("names the add action after the app and takes one bounded line of text", () => {
    const add = m.actions.find((a: any) => a.id === ids.add);
    expect(add.title).toBe("Add to Tasks");
    expect(add.input).toEqual({
      type: "object",
      properties: { text: { type: "string", minLength: 1, maxLength: SURFACE_LIMITS.inboxText, description: "What to add to Tasks" } },
      required: ["text"],
      additionalProperties: false,
    });
  });

  it("uses action ids that start with the app's own id, since action ids are global in Mini", () => {
    for (const a of m.actions) expect(a.id.startsWith("com.acme.tasks.")).toBe(true);
    expect(Object.values(surfaceActionIds("com.other.app"))).not.toContain(ids.add);
    for (const id of Object.values(ids)) expect(id).toMatch(/^[a-z0-9_.-]+\.v\d+$/);
  });

  it("passes Builder's contract check, and the widget's sample is valid WidgetData", () => {
    expect(manifestProblems(m)).toEqual([]);
    expect(validateDraft(d).filter((i) => i.severity === "error")).toEqual([]);
    expect(checkWidgetData(m.widgets[0].preview)).toBeNull();
    expect(SURFACE_LIMITS.remindersEverySec).toBeGreaterThanOrEqual(60);
  });

  it("each convention alone adds only its own part", () => {
    const w = manifest(appDraft(WIDGET));
    expect([w.actions.length, w.widgets.length, w.background]).toEqual([1, 1, undefined]);
    const i = manifest(appDraft(INBOX));
    expect([i.actions.map((a: any) => a.id), i.widgets, i.background]).toEqual([[ids.add], undefined, undefined]);
    const r = manifest(appDraft(REMINDERS));
    expect([r.actions.map((a: any) => a.id), r.widgets, Boolean(r.background)]).toEqual([[ids.reminders], undefined, true]);
  });

  it("says in plain words what each one does, and that reminders while closed wait for the person", () => {
    const notes = surfaceNotes(d.app!).join(" ");
    expect(notes).toContain("widget");
    expect(notes).toContain("asks you first");
    expect(notes).toContain("right after the app is added");
    expect(notes).not.toMatch(/storage\.kv|background\.|worker|manifest/);
  });

  // The Rust side parses this fixture with mini-contract's own `Manifest` and `validate()`
  // (crates/mini-contract/tests/builder_manifests.rs). Change the shape, run `UPDATE_GOLDEN=1 pnpm test`, commit the file.
  it("matches the fixture the Rust contract validates", () => {
    const GOLDEN = resolve("test/fixtures/app-manifests.golden.json");
    const cases = {
      "app/plain": manifest(appDraft(PLAIN)),
      "app/widget": manifest(appDraft(WIDGET)),
      "app/inbox": manifest(appDraft(INBOX)),
      "app/reminders": manifest(appDraft(REMINDERS)),
      "app/all": m,
      "app/jobs": manifest(appDraft('mini.onJobRun(() => {});', "list", '<script type="text/mini-job" id="report" data-title="Write the report" data-daily="18:00" data-days="weekdays">const a = await mini.ask("q"); await mini.fetch("https://api.example.org/x", { method: "POST", body: a }); mini.notify("Done"); return "Sent";</script><script type="text/mini-job" id="tidy" data-title="Tidy up" data-every="2h">localStorage.setItem("app:x", "1"); return "Tidied";</script>')),
      // Tables: actions for the Agent, commands and a search for the launcher (records.ts, launch.ts).
      "app/tables": manifest({ ...appDraft('mini.table("customers"); mini.table("orders");', "list", '<script type="application/json" data-mini-tables>{"customers":{"one":"customer","title":"name","fields":{"name":"text!","email":"email","since":"date","stage":"choice: New | Regular"}},"orders":{"one":"order","title":"what","fields":{"what":"text","customer":"link: customers","price":"number"}}}</script>'), teamKey: "k3y9k3y9" }),
    };
    const now = `${JSON.stringify(cases, null, 2)}\n`;
    if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, now);
    expect(JSON.parse(readFileSync(GOLDEN, "utf8"))).toEqual(JSON.parse(now));
  });
});

// ---------------------------------------------------------------------------------------------------- the widget data

describe("the widget summary", () => {
  it("is a metric, a list or a plain empty widget, and always valid WidgetData", () => {
    const cases: unknown[] = [
      JSON.stringify({ value: "3 left", label: "Tasks", caption: "2 due today" }),
      { value: 12 },
      JSON.stringify({ label: "Next up", items: [{ title: "Call", subtitle: "Today" }, "Write", { title: "" }, 7] }),
      null,
      "not json",
      "[]",
      JSON.stringify({ value: Number.NaN }),
      JSON.stringify({ items: [] }),
      JSON.stringify({ value: { a: 1 } }),
      42,
    ];
    for (const c of cases) expect(checkWidgetData(widgetData(c, "Tasks")), JSON.stringify(c)).toBeNull();
    expect(widgetData(cases[0], "Tasks")).toEqual({ kind: "metric", title: "Tasks", value: "3 left", caption: "2 due today" });
    expect(widgetData(cases[1], "Tasks")).toEqual({ kind: "metric", title: "Tasks", value: 12 });
    expect(widgetData(cases[2], "Tasks")).toEqual({ kind: "list", title: "Next up", items: [{ title: "Call", subtitle: "Today" }, { title: "Write" }, { title: "7" }] });
    expect(widgetData(null, "Tasks")).toEqual({ kind: "empty", title: "Tasks", empty: { text: "Open Tasks to get started." } });
    expect(widgetData("not json", "Tasks").kind).toBe("empty");
    expect(widgetData(cases[8], "Tasks").kind).toBe("empty");
  });

  it("is a ring, a chart, an agenda or a list with marks when the app says so", () => {
    expect(widgetData({ progress: { value: 340, max: 500 }, label: "Spent", caption: "$160 left" }, "B")).toEqual({ kind: "progress", title: "Spent", progress: { value: 340, max: 500, label: "$160 left" } });
    expect(widgetData({ points: [["Mon", 3], ["Tue", "x"], [2, 5]], chart: "bar", unit: "kg", label: "Week" }, "B")).toEqual({ kind: "chart", title: "Week", chart: "bar", unit: "kg", series: [{ name: "", points: [["Mon", 3], [2, 5]] }] });
    expect(widgetData({ items: [{ title: "Kim", time: 1767258000000 }, { title: "Lee", time: 1767261600000, icon: "cal", tint: "warn", badge: "2" }] }, "B")).toMatchObject({ kind: "timeline", items: [{ time: 1767258000000 }, { icon: "cal", tint: "warn", badge: "2" }] });
    expect(widgetData({ items: [{ title: "Kim", time: 1 }, { title: "Lee" }] }, "B").kind).toBe("list");
    expect(widgetData({ value: 5, delta: -2, good: true }, "B")).toMatchObject({ delta: { value: -2, good: true } });
  });
  it("falls back to what it can draw when a shape is broken", () => {
    // The figure over bars answers the label: what they add up to, or what the app says; never the last day's under "this week".
    const week = { points: [["Mon", 3], ["Tue", 7], ["Wed", 4], ["Thu", 5], ["Fri", 5]], label: "Orders this week" };
    expect(widgetData({ ...week, chart: "bar" }, "B").value).toBe(24);
    expect(widgetData({ ...week, chart: "bar", value: "€240" }, "B").value).toBe("€240");
    for (const level of [{ chart: "area" }, { chart: "bar", unit: "%" }]) expect(widgetData({ ...week, ...level }, "B")).not.toHaveProperty("value");
    // A ring names what is left, and its words do not repeat its numbers.
    const ring = (more: object) => widgetData({ progress: { value: 3, max: 5 }, label: "Delivered today", ...more }, "B");
    expect(ring({ caption: "3 of 5 done", items: [{ title: "Lee Wong", subtitle: "Sunflowers" }] })).toEqual({ kind: "progress", title: "Delivered today", progress: { value: 3, max: 5 }, items: [{ title: "Lee Wong", subtitle: "Sunflowers" }] });
    expect(ring({ caption: "3 of 5 done, 1 late" }).progress).toEqual({ value: 3, max: 5, label: "3 of 5 done, 1 late" });
    const broken: unknown[] = [{ progress: { value: 1, max: 0 }, value: 7 }, { progress: "half" }, { points: [["a", 1]], value: 3 }, { points: [[{}, Infinity], null, 4] }, { items: [{ title: "x", icon: "<svg>", tint: "red", time: "soon", badge: {} }] }, { value: 1, delta: "up" }];
    for (const b of broken) expect(checkWidgetData(widgetData(b, "B")), JSON.stringify(b)).toBeNull();
    expect(widgetData(broken[0], "B")).toMatchObject({ kind: "metric", value: 7 });
    expect(widgetData(broken[4], "B").items).toEqual([{ title: "x" }]);
    expect((widgetData({ points: Array.from({ length: 90 }, (_, i) => [i, i]) }, "B").series as { points: unknown[] }[])[0].points).toHaveLength(SURFACE_LIMITS.widgetPoints);
  });

  it("cuts what the app saved to size and drops control characters", () => {
    const big = widgetData({ value: "v".repeat(500), label: "l\u0000\n".repeat(100), caption: "c".repeat(500), items: "no" }, "Tasks");
    expect(String(big.value)).toHaveLength(SURFACE_LIMITS.widgetValue);
    expect(String(big.title).length).toBeLessThanOrEqual(SURFACE_LIMITS.widgetLabel);
    expect(Array.from(String(big.title)).every((ch) => (ch.codePointAt(0) ?? 0) >= 32)).toBe(true);
    expect(String(big.caption)).toHaveLength(SURFACE_LIMITS.widgetCaption);
    const many = widgetData({ items: Array.from({ length: 40 }, (_, i) => ({ title: `Item ${i} ${"x".repeat(200)}` })) }, "Tasks");
    expect((many.items as unknown[]).length).toBe(SURFACE_LIMITS.widgetItems);
    expect((many.items as { title: string }[])[0].title).toHaveLength(SURFACE_LIMITS.widgetItemText);
  });
});

// ---------------------------------------------------------------------------------------------------- the worker

type Handler = (input: unknown, ctx: { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown> }) => Promise<any>;

/** The worker's default export, read the way the host's runtime reads a worker module. */
function workerOf(d: Draft): Record<string, Handler> {
  const source = appWorkerSource(d, d.app!);
  if (!source) throw new Error("no worker");
  expect(source).not.toMatch(/^\s*import\s/m);
  expect(source.match(/export default/g)).toHaveLength(1);
  return new Function(source.replace("export default", "return"))() as Record<string, Handler>;
}

/** The app's kv as the host keeps it, with the ops the worker uses, and every notification sent. */
function fakeCtx(kv: Record<string, unknown> = {}, opts: { notifyFails?: boolean } = {}) {
  const toasts: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const cap = async (capability: string, op: string, args: Record<string, unknown> = {}) => {
    calls.push(`${capability}/${op}`);
    if (capability === "notify" && op === "toast") {
      if (opts.notifyFails) throw new Error("no notifications");
      toasts.push(args);
      return {};
    }
    if (capability !== "storage.kv") throw new Error(`unexpected ${capability}`);
    if (op === "get") return { value: kv[String(args.key)] ?? null };
    if (op === "set") kv[String(args.key)] = args.value;
    else if (op === "delete") delete kv[String(args.key)];
    else if (op === "deleteMany") for (const k of args.keys as string[]) delete kv[k];
    else if (op === "list") return { keys: Object.keys(kv).filter((k) => k.startsWith(String(args.prefix ?? ""))).sort() };
    else throw new Error(`unexpected op ${op}`);
    return { ok: true };
  };
  return { ctx: { cap }, kv, toasts, calls };
}

describe("the generated worker", () => {
  const d = appDraft(ALL);
  const ids = surfaceActionIds(d.id);

  it("is in the package, one file with a handler for each action of the manifest and no other", () => {
    expect(files(d)["worker.js"]).toBe(appWorkerSource(d, d.app!));
    expect(Object.keys(workerOf(d)).sort()).toEqual(manifest(d).actions.map((a: any) => a.id).sort());
    expect(Object.keys(workerOf(appDraft(INBOX)))).toEqual([ids.add]);
    expect(Object.keys(workerOf(appDraft(WIDGET)))).toEqual([ids.widget]);
    expect(Object.keys(workerOf(appDraft(REMINDERS)))).toEqual([ids.reminders]);
  });

  it("keeps a hostile app name as data", () => {
    const evil = { ...d, name: 'T"); throw new Error("x"); //\u2028</script><script>alert(1)' };
    const source = appWorkerSource(evil, evil.app!)!;
    expect(source).not.toContain("</script>");
    expect(source).not.toMatch(/\u2028/);
    const table = new Function(source.replace("export default", "return"))() as Record<string, Handler>;
    expect(Object.keys(table)).toHaveLength(3);
  });

  it("widget: reads the summary the page saved and changes nothing", async () => {
    const { ctx, calls, kv } = fakeCtx({ "ls:app:widget": JSON.stringify({ value: "3 left", label: "Tasks" }) });
    const out = await workerOf(d)[ids.widget]({}, ctx);
    expect(out).toEqual({ kind: "metric", title: "Tasks", value: "3 left" });
    expect(checkWidgetData(out)).toBeNull();
    expect(calls).toEqual(["storage.kv/get"]);
    expect(Object.keys(kv)).toEqual(["ls:app:widget"]);
  });

  it("widget: nothing saved, or storage that cannot be read, is an empty widget and never an error", async () => {
    expect(await workerOf(d)[ids.widget]({}, fakeCtx().ctx)).toEqual({ kind: "empty", title: "Tasks", empty: { text: "Open Tasks to get started." } });
    const broken = { cap: async () => { throw new Error("locked"); } };
    expect((await workerOf(d)[ids.widget]({}, broken)).kind).toBe("empty");
  });

  it("add: puts one cleaned line under its own key, outside the app's localStorage", async () => {
    const { ctx, kv } = fakeCtx({ "ls:app:items": "[]" });
    const out = await workerOf(d)[ids.add]({ text: "  Buy\u0000 milk\n<img src=x onerror=alert(1)>  " }, ctx);
    expect(out).toEqual({ ok: true, waiting: 1 });
    const keys = Object.keys(kv).filter((k) => k.startsWith(INBOX_PREFIX));
    expect(keys).toHaveLength(1);
    // Stored as text, one line, nothing interpreted: the page hands it to the app as a string.
    expect(kv[keys[0]]).toBe("Buy milk <img src=x onerror=alert(1)>");
    expect(kv["ls:app:items"]).toBe("[]");
  });

  it("add: cuts a long line, and refuses an empty one or a full inbox in plain words", async () => {
    const { ctx, kv } = fakeCtx();
    const add = workerOf(d)[ids.add];
    await add({ text: "x".repeat(5000) }, ctx);
    expect(String(Object.values(kv)[0])).toHaveLength(SURFACE_LIMITS.inboxText);
    for (const bad of [{}, { text: "" }, { text: "   \n" }, { text: 7 }, null, "text"]) await expect(add(bad, ctx)).rejects.toThrow("Give the text to add.");
    const full = fakeCtx(Object.fromEntries(Array.from({ length: SURFACE_LIMITS.inboxMax }, (_, i) => [`${INBOX_PREFIX}${i}`, "x"])));
    await expect(add({ text: "one more" }, full.ctx)).rejects.toThrow(/Tasks has 50 lines waiting/);
    expect(Object.keys(full.kv)).toHaveLength(SURFACE_LIMITS.inboxMax);
  });

  it("add: lines keep the order they came in", async () => {
    const { ctx, kv } = fakeCtx();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      await workerOf(d)[ids.add]({ text: "first" }, ctx);
      vi.setSystemTime(20_000);
      await workerOf(d)[ids.add]({ text: "second" }, ctx);
    } finally {
      vi.useRealTimers();
    }
    expect(Object.keys(kv).sort().map((k) => kv[k])).toEqual(["first", "second"]);
  });

  it("reminders: notifies once for each due one, marks it, and leaves the app's list alone", async () => {
    const now = Date.now();
    const list = JSON.stringify([
      { at: now - 60_000, text: "Call mum" },
      { at: now + 3_600_000, text: "Later" },
      { at: new Date(now - 1000).toISOString(), text: "As a date" },
      { at: now - 3 * 24 * 3_600_000, text: "Long ago" },
      { at: "soon", text: "Bad time" },
      { at: now - 5, text: "   " },
      "junk",
    ]);
    const { ctx, kv, toasts } = fakeCtx({ "ls:app:reminders": list });
    const run = workerOf(d)[ids.reminders];
    expect(await run({}, ctx)).toEqual({ sent: 2 });
    expect(toasts).toEqual([
      { text: "Tasks: Call mum", deliver: true },
      { text: "Tasks: As a date", deliver: true },
    ]);
    expect(kv["ls:app:reminders"]).toBe(list);
    // The one from days ago is marked done without a notification; the future one is not marked.
    expect(Object.keys(kv).filter((k) => k.startsWith(REMINDED_PREFIX))).toHaveLength(3);
    expect(await run({}, ctx)).toEqual({ sent: 0 });
    expect(toasts).toHaveLength(2);
  });

  it("reminders: sends a few per run, cuts the text, and forgets marks of reminders that are gone", async () => {
    const now = Date.now();
    const many = Array.from({ length: 8 }, (_, i) => ({ at: now - 1000 - i, text: `R${i} ${"x".repeat(400)}` }));
    const { ctx, kv, toasts } = fakeCtx({ "ls:app:reminders": JSON.stringify(many), [`${REMINDED_PREFIX}1-old`]: 1 });
    const run = workerOf(d)[ids.reminders];
    expect(await run({}, ctx)).toEqual({ sent: SURFACE_LIMITS.remindersPerRun });
    expect(String(toasts[0].text).length).toBeLessThanOrEqual("Tasks: ".length + SURFACE_LIMITS.reminderText);
    expect(kv[`${REMINDED_PREFIX}1-old`]).toBeUndefined();
    expect(await run({}, ctx)).toEqual({ sent: 3 });
    kv["ls:app:reminders"] = "[]";
    await run({}, ctx);
    expect(Object.keys(kv).filter((k) => k.startsWith(REMINDED_PREFIX))).toEqual([]);
  });

  it("reminders: a notification that fails is not marked, so the next run tries again", async () => {
    const kv = { "ls:app:reminders": JSON.stringify([{ at: Date.now() - 10, text: "Call" }]) };
    const run = workerOf(d)[ids.reminders];
    await expect(run({}, fakeCtx(kv, { notifyFails: true }).ctx)).rejects.toThrow("no notifications");
    expect(Object.keys(kv).filter((k) => k.startsWith(REMINDED_PREFIX))).toEqual([]);
    const again = fakeCtx(kv);
    expect(await run({}, again.ctx)).toEqual({ sent: 1 });
  });

  it("reminders: nothing saved is a quiet run", async () => {
    const { ctx, toasts } = fakeCtx();
    expect(await workerOf(d)[ids.reminders]({}, ctx)).toEqual({ sent: 0 });
    expect(toasts).toEqual([]);
  });

  it("the page and the worker name a reminder's mark the same way", () => {
    const t = reminderTools();
    expect(t.key("p:", 5, "a")).toBe(t.key("p:", 5, "a"));
    expect(t.key("p:", 5, "a")).not.toBe(t.key("p:", 6, "a"));
    expect(t.key("p:", 5, "a")).not.toBe(t.key("p:", 5, "b"));
    expect(t.read('[{"at":5,"text":"a"},{"at":"x","text":"b"}]', 10)).toEqual([{ at: 5, text: "a" }]);
    expect(t.read("{", 10)).toEqual([]);
    expect(t.read(Array.from({ length: 30 }, () => ({ at: 1, text: "a" })), 10)).toHaveLength(10);
  });
});

// ---------------------------------------------------------------------------------------------------- the page side

interface Mb {
  kv(host: AppHost, opts?: { notify?: boolean }): unknown;
  memory(seed?: Record<string, unknown>): AppHost & { dump(): Record<string, unknown> };
  start(fn: (local: Storage, session: Storage, mini: Record<string, any>) => unknown): Promise<void>;
  errors: Array<{ message: string }>;
}

describe("the page side", () => {
  let win: Window;
  const mb = () => (win as unknown as { __mb: Mb }).__mb;
  const boot = (surfaces?: { inbox: boolean; reminders: boolean }) => {
    new Function("window", appBootSource(surfaces))(win);
    return mb();
  };
  /** A host over one kv map, with the ops the page uses. */
  const pageHost = (kv: Record<string, unknown>) => {
    const toasts: Array<Record<string, unknown>> = [];
    const host: AppHost = {
      cap: vi.fn(async (capability: string, op: string, args: Record<string, unknown>) => {
        if (capability === "notify") {
          toasts.push(args);
          return {};
        }
        if (op === "getPrefix") {
          const rows = Object.entries(kv).filter(([k]) => k.startsWith(String(args.prefix))).map(([key, value]) => ({ key, value }));
          return { entries: rows.slice(0, Number(args.limit ?? rows.length)) };
        }
        if (op === "setMany") Object.assign(kv, args.entries);
        if (op === "deleteMany") for (const k of args.keys as string[]) delete kv[k];
        return { ok: true };
      }),
    };
    return { host, toasts };
  };
  const settle = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    win = new Window({ url: "http://localhost:7561/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await win.happyDOM.close();
  });

  it("an app that uses neither gets a `mini` with nothing added", async () => {
    boot().kv(pageHost({}).host);
    let keys: string[] = ["?"];
    await mb().start((_l, _s, mini) => {
      keys = Object.keys(mini);
    });
    expect(keys).toEqual([]);
    expect(appBootSource()).toBe(appBootSource({ inbox: false, reminders: false }));
    expect(appBootSource()).not.toContain("__mb.plug(");
  });

  it("mini.inbox hands over each waiting line once, in order, as text, and clears them", async () => {
    const kv: Record<string, unknown> = {
      [`${INBOX_PREFIX}000000000002000-b`]: "second",
      [`${INBOX_PREFIX}000000000001000-a`]: "first <b>bold</b>",
      [`${INBOX_PREFIX}000000000003000-c`]: { not: "text" },
      "ls:app:items": "[]",
    };
    const { host } = pageHost(kv);
    boot({ inbox: true, reminders: false }).kv(host);
    const got: unknown[] = [];
    let frozen = false;
    await mb().start((_l, _s, mini) => {
      frozen = Object.isFrozen(mini);
      mini.inbox((text: unknown) => got.push(text));
    });
    await settle();
    expect(frozen).toBe(true);
    expect(got).toEqual(["first <b>bold</b>", "second"]);
    expect(Object.keys(kv)).toEqual(["ls:app:items"]);
    // A line that arrives while the app is open is picked up on the next look.
    kv[`${INBOX_PREFIX}000000000004000-d`] = `late ${"x".repeat(2000)}`;
    await settle(SURFACE_LIMITS.pollMs + 10);
    expect(got).toHaveLength(3);
    expect(String(got[2])).toHaveLength(SURFACE_LIMITS.inboxText);
    expect(Object.keys(kv)).toEqual(["ls:app:items"]);
  });

  it("mini.inbox: an error in the app's function is reported like any app error and loses no other line", async () => {
    const kv: Record<string, unknown> = { [`${INBOX_PREFIX}1`]: "boom", [`${INBOX_PREFIX}2`]: "fine" };
    boot({ inbox: true, reminders: false }).kv(pageHost(kv).host);
    const got: string[] = [];
    await mb().start((_l, _s, mini) => {
      mini.inbox((text: string) => {
        if (text === "boom") throw new Error("cannot add");
        got.push(text);
      });
      mini.inbox("not a function");
    });
    await settle();
    expect(got).toEqual(["fine"]);
    expect(mb().errors.map((e) => e.message)).toEqual(["cannot add"]);
  });

  it("mini.inbox does nothing when Mini cannot be reached, and the lines stay", async () => {
    const host: AppHost = { cap: vi.fn(async (_c: string, op: string) => { if (op === "getPrefix") return { entries: [] }; throw new Error("offline"); }) };
    boot({ inbox: true, reminders: false }).kv(host);
    const got: string[] = [];
    await mb().start((_l, _s, mini) => mini.inbox((t: string) => got.push(t)));
    await settle(SURFACE_LIMITS.pollMs * 2);
    expect(got).toEqual([]);
    expect(mb().errors).toEqual([]);
  });

  it("the open app shows a due reminder once, marks it for the background run, and skips one already marked", async () => {
    const now = Date.now();
    const t = reminderTools();
    const list = [
      { at: now - 1000, text: "Due now" },
      { at: now - 2000, text: "Shown by the background run" },
      { at: now + 60_000, text: "In a minute" },
    ];
    const kv: Record<string, unknown> = {
      "ls:app:reminders": JSON.stringify(list),
      [t.key(REMINDED_PREFIX, now - 2000, "Shown by the background run")]: now - 1500,
    };
    const { host, toasts } = pageHost(kv);
    boot({ inbox: false, reminders: true }).kv(host, { notify: true });
    await mb().start(() => undefined);
    await settle(2000);
    expect(toasts).toEqual([{ text: "Due now", deliver: true }]);
    expect(kv[t.key(REMINDED_PREFIX, now - 1000, "Due now")]).toBeTypeOf("number");
    await settle(SURFACE_LIMITS.pollMs * 2);
    expect(toasts).toHaveLength(1);
    // The one a minute away comes due while the app is open.
    await settle(60_000);
    expect(toasts.map((x) => x.text)).toEqual(["Due now", "In a minute"]);
  });

  it("the worker then finds the page's mark and does not notify again", async () => {
    const now = Date.now();
    const kv: Record<string, unknown> = { "ls:app:reminders": JSON.stringify([{ at: now - 1000, text: "Once" }]) };
    const page = pageHost(kv);
    boot({ inbox: false, reminders: true }).kv(page.host, { notify: true });
    await mb().start(() => undefined);
    await settle(2000);
    expect(page.toasts).toHaveLength(1);
    const d = appDraft(REMINDERS);
    const worker = fakeCtx(kv);
    expect(await workerOf(d)[surfaceActionIds(d.id).reminders]({}, worker.ctx)).toEqual({ sent: 0 });
    expect(worker.toasts).toEqual([]);
  });

  it("leaves to Mini what Mini reminds of, also for the background run and before its time", async () => {
    const at = (days: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 9).getTime(); };
    const day = (days: number) => { const d = new Date(at(days)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    vi.setSystemTime(new Date(at(0) + 3_600_000));
    const t = reminderTools(), list = [
      { at: at(0), text: "Send the offer to ACME today" }, { at: at(0), text: "Water the fern" }, { at: at(2), text: "Bolt is due" }, { at: at(1), text: "Bolt is due tomorrow" }, { at: at(30), text: "Cedar is due" },
    ];
    const kv: Record<string, unknown> = { "ls:app:reminders": JSON.stringify(list) }, { host, toasts } = pageHost(kv);
    // The shared records open a moment after the page.
    let said: { title: string; day: string }[] | null = null;
    const m = boot({ inbox: false, reminders: true });
    (m as unknown as { plug(p: () => object): void }).plug(() => ({ reminded: () => said }));
    m.kv(host, { notify: true });
    await m.start(() => undefined);
    await settle(2000);
    expect(toasts).toEqual([]);
    said = [{ title: "Acme", day: day(0) }, { title: "Bolt", day: day(2) }, { title: "Cedar", day: day(30) }];
    await settle(SURFACE_LIMITS.pollMs);
    expect(toasts.map((x) => x.text)).toEqual(["Water the fern"]);
    const marked = (i: number) => { const r = list[i]; return r ? kv[t.key(REMINDED_PREFIX, r.at, r.text)] !== undefined : null; };
    // Another day than Mini's stays the app's own, and what is far away is looked at again later.
    expect([0, 1, 2, 3, 4].map(marked)).toEqual([true, true, true, false, false]);
    const d = appDraft(REMINDERS), worker = fakeCtx(kv);
    expect(await workerOf(d)[surfaceActionIds(d.id).reminders]({}, worker.ctx)).toEqual({ sent: 0 });
  });

  it("does not wait for shared records that never open", async () => {
    const { host, toasts } = pageHost({ "ls:app:reminders": JSON.stringify([{ at: Date.now() - 5, text: "Due" }]) }), m = boot({ inbox: false, reminders: true });
    (m as unknown as { plug(p: () => object): void }).plug(() => ({ reminded: () => null }));
    m.kv(host, { notify: true });
    await m.start(() => undefined);
    await settle(SURFACE_LIMITS.pollMs * (SURFACE_LIMITS.reminderWaitTurns + 1));
    expect(toasts.map((x) => x.text)).toEqual(["Due"]);
  });

  it("in the preview's in-frame store nothing waits, a due reminder goes nowhere, and nothing throws", async () => {
    const m = boot({ inbox: true, reminders: true });
    const store = m.memory({ "app:reminders": JSON.stringify([{ at: Date.now() - 5, text: "Due" }]) });
    m.kv(store, { notify: true });
    const got: string[] = [];
    await m.start((_l, _s, mini) => mini.inbox((t: string) => got.push(t)));
    await settle(SURFACE_LIMITS.pollMs * 3);
    expect(got).toEqual([]);
    expect(m.errors).toEqual([]);
    // What the smoke run samples is still only what the app itself saved.
    expect(Object.keys(store.dump())).toEqual(["app:reminders"]);
  });
});

describe("the preview, the smoke run and the installed page", () => {
  it("carry the page side only for an app that uses it", () => {
    expect(buildAppDoc(page(PLAIN), { theme: "light" })).not.toContain("__mb.plug(");
    expect(buildAppDoc(page(INBOX), { theme: "light" })).toContain("mb.plug(");
    expect(smokeDoc(page(REMINDERS), {}, "c")).toContain("mb.plug(");
    expect(files(appDraft(ALL))["ui/index.html"]).toContain("mb.plug(");
    expect(files(appDraft(WIDGET))["ui/index.html"]).not.toContain("mb.plug(");
  });

  it("an app that uses the conventions passes the checks", () => {
    const html = sanitize(page(ALL)).html;
    expect(checkApp(html, { icon: "list" }).filter((p) => p.severity === "error")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------- files

const FILES = `
const pick = document.getElementById('pick');
pick.addEventListener('change', () => {
  const file = pick.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { document.getElementById('list').textContent = String(reader.result); localStorage.setItem('app:items', JSON.stringify(String(reader.result).split('\\n'))); };
  reader.readAsText(file);
});
document.getElementById('add').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([localStorage.getItem('app:items') || ''], { type: 'text/csv' }));
  a.download = 'tasks.csv';
  a.click();
});`;
const FILES_BODY = '<input id="pick" type="file" accept=".csv,.txt"><ul id="list"></ul><button id="add">Export</button>';
const errors = (html: string) => checkApp(sanitize(html).html, { icon: "list" }).filter((p) => p.severity === "error").map((p) => p.code);

describe("file import and export", () => {
  it("a file input with FileReader and a Blob download pass the checks and need no new permission", () => {
    const html = page(FILES, FILES_BODY);
    expect(errors(html)).toEqual([]);
    expect(sanitize(html).html).toContain('type="file"');
    expect(deriveCaps(html, [], []).caps).toEqual(["storage.kv"]);
    expect(surfacesOf(html)).toEqual({ widget: false, inbox: false, reminders: false });
    expect(errors(page(`${PLAIN}\nconst a = document.createElement("a"); a.href = "data:text/plain," + encodeURIComponent("x"); a.download = "x.txt"; a.click();`))).toEqual([]);
  });

  it("the preview lets the app save a file and hear its forms, and still has no network, navigation, popups or same origin", () => {
    const d = appDraft(FILES);
    const sandbox = previewSandbox(d).split(" ");
    expect(sandbox).toContain("allow-downloads");
    // Without it the browser drops the submit and Save does nothing in the preview. `form-action 'none'` below keeps it from going anywhere.
    expect(sandbox).toContain("allow-forms");
    for (const flag of ["allow-same-origin", "allow-popups", "allow-top-navigation", "allow-top-navigation-by-user-activation", "allow-popups-to-escape-sandbox"]) expect(sandbox).not.toContain(flag);
    expect(previewSandbox(draftOf("focus"))).toBe("allow-scripts");
    const doc = buildAppDoc(page(FILES, FILES_BODY), { theme: "light" });
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(doc)?.[1] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toMatch(/connect-src|https?:|\*/);
  });

  it("the installed page keeps its narrowed policy", () => {
    const doc = files(appDraft(FILES))["ui/index.html"] ?? "";
    expect(doc).toContain("form-action 'none'; frame-src 'none'; object-src 'none'; worker-src blob:");
  });

  it("remote addresses and navigation are still refused", () => {
    const refused: Array<[string, string]> = [
      ['const a = document.createElement("a"); a.href = "https://example.com/file.csv"; a.download = "x"; a.click();', "html.navigate"],
      ['const img = new Image(); img.src="//example.com/p.png";', "html.navigate"],
      ['window.open(URL.createObjectURL(new Blob(["x"])));', "html.navigate"],
      ['location.href = URL.createObjectURL(new Blob(["x"]));', "html.navigate"],
      ['location.assign("blob:x");', "html.navigate"],
      ['fetch("https://example.com/data.json").then(r => r.json());', "html.network"],
      ['const x = new XMLHttpRequest(); x.open("GET", "/file");', "html.network"],
      ['navigator.sendBeacon("/x", new Blob(["x"]));', "html.network"],
    ];
    for (const [script, code] of refused) expect(errors(page(`${PLAIN}\n${script}`)), script).toContain(code);
    expect(errors(page(PLAIN, '<a href="https://example.com/x.csv" download>Get</a><button id="add">Add</button>'))).toContain("html.navigate");
    expect(errors(page(PLAIN, '<form action="/upload"><input type="file"></form><button id="add">Add</button>'))).toContain("html.navigate");
    expect(errors(page(PLAIN, '<img src="https://example.com/p.png"><button id="add">Add</button>'))).toContain("html.navigate");
  });
});

// ---------------------------------------------------------------------------------------------------- what the models are told

describe("what the planner is told", () => {
  const lines = platformPromptLines();
  const brief = briefSystemPrompt();

  it("has a line for each capability and each built-in convention, with the exact call", () => {
    expect(lines).toHaveLength(PLATFORM.length + BUILT_IN.length);
    expect(BUILT_IN.map((b) => b.label)).toEqual(["Records", "Tools", "Reminders", "Scheduled jobs", "Printing", "Home widget", "Added from Mini", "Other apps", "Websites", "Files"]);
    const text = lines.join("\n");
    for (const call of ['"app:reminders"', '"app:widget"', "mini.inbox(", 'type="file"', "URL.createObjectURL(", "a.download"]) expect(text).toContain(call);
    for (const line of lines) expect(brief).toContain(line);
  });

  it("the calls it is shown switch the conventions on and pass the checks", () => {
    const shown = `${PLAIN}
localStorage.setItem("app:reminders", JSON.stringify([{ "at": new Date().getTime(), "text": "short text" }]));
localStorage.setItem("app:widget", JSON.stringify({ value: "3 left", label: "Tasks", caption: "2 due today" }));
function addFromMini(text) { items.push(text); }
if (typeof mini !== "undefined" && mini.inbox) mini.inbox(addFromMini);
const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["x"], { type: "text/csv" })); a.download = "name.csv"; a.click();`;
    expect(surfacesOf(page(shown))).toEqual({ widget: true, inbox: true, reminders: true });
    expect(errors(page(shown))).toEqual([]);
  });

  it("no longer says files, reminders while closed or being reached from Mini are impossible", () => {
    expect(brief).not.toContain("files on disk");
    expect(brief).not.toContain("work in the background while the app is closed,");
    expect(brief).not.toContain("shown as due the next time the app opens");
    expect(brief).toContain("a file the person saves");
    expect(brief).toContain("mini.inbox");
  });

  it("teaches only widget shapes that Mini draws, in the prompt and in the skill, and one for each form", () => {
    for (const text of [WIDGET_TEXT, readFileSync(resolve(process.cwd(), "static/skills/design-widget/SKILL.md"), "utf8")]) {
      const shapes = text.split("\n").flatMap((line) => { const m = /\{"(?:progress|points|items|value)".*"label".*?\}(?=[`,]| *$)/.exec(line); return m ? [widgetData(m[0], "App")] : []; });
      expect(shapes.map((d) => d.kind).sort()).toEqual(["chart", "list", "metric", "progress", "timeline"]);
      for (const d of shapes) expect(checkWidgetData(d), JSON.stringify(d)).toBeNull();
    }
  });

  it("stays well inside the planner's budget, and the builder's own prompt names each call in one short line", () => {
    // The first prompt has to give a finished app, so both say more than they did: with the page and the longest brief they stay near half the budget.
    expect(estimateTokens(brief)).toBeLessThan(8700);
    for (const call of ["mini.notify(", "mini.fetch(", "mini.ask(", "mini.use(", "mini.inbox(", '"app:reminders"', '"app:widget"']) expect(systemPrompt()).toContain(call);
    expect(estimateTokens(systemPrompt())).toBeLessThan(8700);
  });
});
