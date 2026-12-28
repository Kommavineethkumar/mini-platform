// @vitest-environment happy-dom
// Going on with a published app, on screen (docs/design/builder-updates.md): the header says which version people have, Publish says
// what is new and what they would stop seeing, an earlier version goes back on screen, and Mini's own menu leads here. Also with two
// Builder views on one app, and with a change an agent was asked for.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { changeKey, Store, type KvLike } from "../src/core/persist";
import { draftOf } from "../src/core/blueprints";
import { keptAfter, markedOut } from "../src/core/published";
import { sendingOf } from "../src/core/sending";
import type { Draft, SentTo } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { App, type Host } from "../src/ui/App";
import { forLocalInstall } from "../src/ui/PublishMenu";
import type { SharePackage } from "../src/ui/ShareButton";

const ID = "com.acme.leads-a1b2c3";
const header: AppHeader = { name: "Leads", description: "Sales leads.", icon: "list", permissions: ["storage.kv"] };
const page = (fields: Record<string, string>) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Leads</title></head><body><main><h1>Leads</h1></main>
<script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "company", fields } })}</script><script>mini.table("leads").all();</script></body></html>`;
const V1 = { company: "text!", phone: "text" };
const change = async (d: Draft, fields: Record<string, string>, ask: string): Promise<Draft> => withApp(d, await commit(d.app, { html: page(fields), header, ask, status: "done" }));
/** Version 1, published to `to`. */
async function published(to: SentTo = "mini"): Promise<Draft> {
  const app = await commit(undefined, { html: page(V1), header, ask: "Track leads", status: "done", at: 1 });
  const d: Draft = { ...withApp(draftOf("focus"), app), projectId: "p1", id: ID, name: "Leads", version: "1.0.0", surfaces: ["main"] };
  const out = await sendingOf(d, forLocalInstall(d, "a1b2c3"), false);
  return markedOut(keptAfter(d, out.draft), out.draft.version, to);
}
const memoryKv = (): KvLike & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: async (k) => data.get(k), set: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); } };
};
const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const passed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement, shared: SharePackage[], installs: number, shown: () => void, params: (p: unknown) => void, sent: (id: string, v: string, to: SentTo) => void;
const host = (store: Store, over: Partial<Host> = {}): Host => ({
  store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, smoke: async () => passed(),
  installed: async () => [{ id: ID, version: "1.0.1" }], install: () => { installs++; }, share: (p) => { shared.push(p); },
  onShown: (f) => { const was = shown; shown = () => { was(); f(); }; return () => {}; },
  onViewParams: (f) => { params = (p) => { void f(p); }; return () => {}; },
  onSent: (f) => { sent = f; return () => {}; }, ...over,
});
beforeEach(() => { shared = []; installs = 0; shown = () => {}; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="dialog"], .mini-toasts')) m.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) { if (check()) return; await settle(); }
  throw new Error(`Timed out waiting for ${what}: ${document.body.textContent}`);
}
const named = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const press = async (label: string) => { const b = named(label); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); }); await settle(); };
const head = () => root.querySelector("header")?.textContent ?? "";
const panel = () => document.querySelector('[role="dialog"][aria-label="Publish"]')?.textContent ?? "";
const box = () => root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
async function mount(d: Draft, over: Partial<Host> = {}) {
  const kv = memoryKv(), store = new Store(kv);
  await store.save(d);
  const initial = await store.project("p1");
  await act(async () => { render(h(App, { initial, host: host(store, over) }), root); });
  await settle();
  return { kv, store };
}

describe("a published app that is worked on", () => {
  it("says which version people have, and what is new since", async () => {
    await mount(await change(await published(), { ...V1, value: "number" }, "Add a value"));
    expect(head()).toContain("version 1 is published");
    await press("Publish");
    expect(panel()).toContain("New since then:");
    expect(panel()).toContain("Add a value");
    expect(panel()).not.toContain("stop seeing");
    expect(named("Update in my Mini")).toBeDefined();
  });

  it("warns before a field with things in it goes away, puts the way to keep it in the box, and still lets the person go on", async () => {
    await mount(await change(await published(), { company: "text!", mobile: "text" }, "Call it mobile"));
    await press("Publish");
    expect(panel()).toContain("People would stop seeing some of what they put in");
    expect(panel()).toContain("phone");
    await press("Ask Builder to keep it");
    expect(box()?.value).toContain("phone");
    expect(installs).toBe(0);
    await press("Publish"); await press("Update anyway");
    await until(() => installs === 1, "the package");
  });

  it("shows what is there in the field that took its place, in one press, and has nothing left to warn about", async () => {
    await mount(await change(await published(), { company: "text!", mobile: "text" }, "Call it mobile"));
    await press("Publish");
    await press("Show it in Mobile");
    await until(() => !panel().includes("stop seeing"), "the note to go");
    await press("Update in my Mini");
    await until(() => installs === 1, "the package");
  });

  it("offers the same before it is shared", async () => {
    await mount(await change(await published("shared"), { company: "text!", mobile: "text" }, "Call it mobile"));
    await press("Share");
    await press("Show it in Mobile");
    await until(() => !(document.querySelector('[role="dialog"]')?.textContent ?? "").includes("stop seeing"), "the note to go");
    expect(shared).toEqual([]);
  });

  it("asks the same before it is shared, and hands nothing over until then", async () => {
    await mount(await change(await published("shared"), { company: "text!" }, "Drop the phone"));
    await press("Share");
    expect(document.body.textContent).toContain("Share this version?");
    expect(shared).toEqual([]);
    await press("Share anyway");
    await until(() => shared.length === 1, "the package");
  });

  it("asks what is new before people get the next version, and sends it with the app", async () => {
    await mount(await change(await published("shared"), { ...V1, value: "number" }, "Add a value"));
    await press("Share");
    const text = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
    expect(text()?.value).toBe("New for each lead: value.");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Add a value");
    await press("Cancel");
    expect(shared).toEqual([]);
    await press("Share");
    await act(async () => { const t = text(); if (t) { t.value = "Say what a lead is worth."; t.dispatchEvent(new Event("input", { bubbles: true })); } });
    const go = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Share");
    await act(async () => { go?.click(); });
    await until(() => shared.length === 1, "the package");
    expect(unzipStored(Uint8Array.from(atob(shared[0]?.base64 ?? ""), (c) => c.charCodeAt(0)))["listing/listing.json"]).toContain("Say what a lead is worth.");
    // The same version goes to someone else: its words are there to be read, and the package stays the same.
    await settle(); await press("Share");
    expect(text()?.value).toBe("Say what a lead is worth.");
  });

  it("Publish offers to share the version on screen too, once people have an earlier one", async () => {
    await mount(await published("shared"));
    await press("Publish");
    expect(named("Share this version")).toBeUndefined();
    await act(async () => { render(null, root); });
    await mount(await change(await published("shared"), { ...V1, value: "number" }, "Add a value"));
    await press("Publish");
    await press("Share this version");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("What is new in it?");
    expect(shared).toEqual([]);
  });

  it("a version that waits for an admin keeps its package, and the next one is asked about and is a new one", async () => {
    const first = await published("asked");
    const { store } = await mount(first);
    expect(head()).not.toContain("is published");
    await press("Share");
    await until(() => shared.length === 1, "the package");
    expect(shared[0]?.version).toBe(first.version);
    await act(async () => { render(null, root); });
    await store.save(await change(await store.project("p1"), { company: "text!" }, "Drop the phone"));
    await act(async () => { render(h(App, { initial: await store.project("p1"), host: host(store) }), root); });
    await settle(); await press("Share");
    expect(document.body.textContent).toContain("People would stop seeing");
    await press("Share anyway");
    await until(() => shared.length === 2, "the next package");
    expect(shared[1]?.version).not.toBe(first.version);
  });

  it("keeps what the person wrote about a version until it goes out", async () => {
    const bad = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: false, steps: [] }, problems: [], sample: {} });
    await mount(await change(await published("shared"), { ...V1, value: "number" }, "Add a value"), { smoke: async () => bad() });
    const text = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
    const go = () => act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Share")?.click(); });
    await press("Share");
    await act(async () => { const t = text(); if (t) { t.value = "Say what a lead is worth."; t.dispatchEvent(new Event("input", { bubbles: true })); } });
    await press("Cancel"); await press("Share");
    expect(text()?.value).toBe("Say what a lead is worth.");
    await go(); await until(() => document.body.textContent?.includes("Fix a problem before you share it.") ?? false, "the problem");
    expect(shared).toEqual([]);
    await press("Share");
    expect(text()?.value).toBe("Say what a lead is worth.");
  });

  it("puts an earlier version back on screen and publishes nothing by itself", async () => {
    const { store } = await mount(await change(await published(), { ...V1, value: "number" }, "Add a value"));
    await press("Publish"); await press("Earlier versions");
    expect(panel()).toContain("Nobody's version changes before that.");
    await press("Put back version 1");
    await until(() => head().includes("Version 3"), "version 3");
    expect(installs).toBe(0);
    await settle();
    expect((await store.project("p1")).app?.html).toBe(page(V1));
  });

  it("notes where Mini sent a version", async () => {
    const d = await published();
    const { store } = await mount({ ...d, sent: d.sent?.map(({ out: _out, ...s }) => s) });
    await act(async () => { sent(ID, "1.0.1", "shared"); });
    await settle(); await settle();
    expect((await store.project("p1")).sent?.[0]?.out).toEqual(["shared"]);
  });
});

describe("the way back to where an app is made", () => {
  it("opens the app Mini asks for, and says so when it is not kept here", async () => {
    const d = await published();
    const { store } = await mount(d);
    await store.save({ ...draftOf("focus"), projectId: "p2", id: "com.acme.other-ffffff", name: "Other", app: d.app } as Draft);
    await act(async () => { params({ changeApp: "com.acme.other-ffffff" }); }); await settle();
    await until(() => head().includes("Other"), "the other app");
    await act(async () => { params({ changeApp: "com.acme.gone-000000" }); }); await settle();
    await until(() => (root.textContent ?? "").includes("That app isn't among your apps here."), "the reason");
  });

  it("goes on from what is kept when another Builder view changed the app, not from its own old copy", async () => {
    const d = await published();
    const { store, kv } = await mount(d);
    await new Store(kv).save(await change(await store.project("p1"), { ...V1, value: "number" }, "Add a value"));
    expect(head()).not.toContain("Version 2");
    await act(async () => { shown(); });
    await until(() => head().includes("Version 2"), "what the other view made");
    expect((await store.project("p1")).app?.turns).toHaveLength(2);
  });

  it("puts a change an agent was asked for in the box once, and sends nothing", async () => {
    let asked = 0;
    const { kv } = await mount(await published(), { model: { ...model, complete: async function* () { asked++; yield { type: "done" as const }; } } });
    kv.data.set(changeKey("p1"), { text: "Add the city of each lead" });
    await act(async () => { shown(); });
    await until(() => box()?.value === "Add the city of each lead", "the words");
    expect(root.textContent).toContain("An agent wrote this change for you.");
    expect(asked).toBe(0);
    expect(kv.data.get(changeKey("p1"))).toBeNull();
  });
});
