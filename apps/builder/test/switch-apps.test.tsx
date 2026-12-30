// @vitest-environment happy-dom
// Going from one app to another on the working screen (docs/design/builder-no-code.md): nothing of one app is written into the
// other, nothing a person did while a change ran is lost, and a copy that was only looked at is never written back.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterTurn } from "../src/core/afterTurn";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { pageOf } from "../src/core/hand";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const page = (label: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
</head>
<body>
<main>
<h1>${label}</h1>
<button id="add">Add</button>
</main>
<script>
document.getElementById("add").addEventListener("click", () => localStorage.setItem("app:count", "1"));
</script>
</body>
</html>`;
const header = (name: string): AppHeader => ({ name, description: "Count things.", icon: "check", permissions: [] });
const reply = (name: string, label: string) => `@@SAY Made ${label}.\n@@APP\n${JSON.stringify(header(name))}\n@@END\n${page(label)}`;
const passed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

/** Every reply waits for `release()`. */
function gated(replies: string[]) {
  let released = 0;
  const m: HostModel & { calls: number; release: () => void } = {
    calls: 0, release: () => { released += 1; },
    complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
      if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
      const n = m.calls++;
      while (released <= n) await new Promise((r) => setTimeout(r, 5));
      yield { type: "text", text: replies[n] ?? "" };
      yield { type: "done" };
    },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  };
  return m;
}

let root: HTMLElement;
let press: { app: (id: string) => unknown };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); for (const m of document.querySelectorAll('[role="menu"], [role="dialog"], .mini-toasts')) m.remove(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await wait(20); }
  throw new Error(`Timed out waiting for ${what}`);
}
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = (name: string) => act(async () => { const b = button(name); if (!b) throw new Error(`No ${name}`); b.click(); });
const box = () => root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
const type = (text: string) => act(async () => { const b = box(); if (!b) throw new Error("No box"); b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); });
const name = () => root.querySelector("h1 > .bd-work-name")?.textContent?.trim();

/** Two kept apps, and Builder on the first with Mini's sidebar beside it. */
async function two(over: Partial<Host> = {}) {
  const mem = new Map<string, unknown>();
  const store = new Store({ get: async (k: string) => mem.get(k), set: async (k: string, v: unknown) => { mem.set(k, v); } } as never);
  const made: Draft[] = [];
  for (const n of ["Alpha", "Beta"]) {
    const d = await store.create(n);
    const app = await commit(undefined, { html: page(n), header: header(n), ask: `make ${n}`, status: "done", reply: "@@SAY done", at: 1 });
    const full = { ...withApp(d, app), name: n };
    await store.save(full);
    made.push(full);
  }
  const [a, b] = made as [Draft, Draft];
  await store.save(a);
  const on: Record<string, (x: never) => unknown> = {};
  const side = { me: "v1", shown: () => true, api: { list: async () => [], upsert: async () => 0, remove: async () => 0, on: (n: string, fn: (x: never) => unknown) => { on[n] = fn; return () => {}; } } };
  press = { app: (id) => on.activate?.({ id: `app:${id}` } as never) };
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: gated([reply("Alpha", "Alpha two")]), smoke: async () => passed(), side: side as never, ...over,
  };
  await act(async () => { render(h(App, { initial: await store.project(a.projectId!), host }), root); });
  await wait(30);
  return { store, a, b, ids: { a: a.projectId!, b: b.projectId! }, host };
}
const go = async (id: string, to: string) => { await act(async () => { press.app(id); }); await until(() => name() === to, to); };

describe("going from one app to another", () => {
  it("keeps typed words with the app they were typed for", async () => {
    const { ids } = await two();
    await type("make the button blue");
    await go(ids.b, "Beta");
    expect(box()?.value).toBe("");
    await go(ids.a, "Alpha");
    expect(box()?.value).toBe("make the button blue");
  });

  it("does not put an offer's words in the box of the next app, nor in the same box twice", async () => {
    const { ids } = await two();
    await click("More");
    await act(async () => { buttons().find((b) => b.textContent?.trim() === "About this app")?.click(); });
    await click("Remind me");
    expect(box()?.value).toMatch(/^Remind me/);
    await type("");
    await go(ids.b, "Beta");
    expect(box()?.value).toBe("");
    await go(ids.a, "Alpha");
    expect(box()?.value).toBe("");
  });

  it("closes About this app and What changed, which are about the app that was open", async () => {
    const { ids } = await two();
    await click("Show changes");
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await go(ids.b, "Beta");
    expect(document.querySelector('.mini-sheet:not([data-exit]) .bd-changes-ask')).toBeNull();
  });

  it("does not write back an app that was only looked at, so a newer copy from another view stays", async () => {
    const { store, ids } = await two();
    const newer = { ...(await store.project(ids.a)), name: "Alpha from another view" };
    await wait(450);
    await store.save(newer);
    await go(ids.b, "Beta");
    expect((await store.project(ids.a)).name).toBe("Alpha from another view");
  });
});

describe("while a change runs", () => {
  it("keeps the name the person typed meanwhile", async () => {
    const model = gated([reply("Alpha", "Alpha two")]);
    const { store, ids } = await two({ model });
    await type("say two");
    await click("Send");
    await until(() => model.calls === 1, "the change to run");
    await act(async () => { root.querySelector<HTMLButtonElement>("h1 > .bd-work-name")!.click(); });
    await act(async () => {
      const f = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
      f.value = "My tally";
      f.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("as soon as the change that is running is done");
    await click("Save");
    expect(name()).toBe("Alpha");
    model.release();
    await until(() => root.textContent.includes("Made Alpha two."), "the change");
    await until(() => name() === "My tally", "the new name");
    await until(async () => (await store.project(ids.a)).name === "My tally" && (await store.project(ids.a)).app?.turns.length === 3, "both kept");
  });

  it("pins another app and asks for its name from its row, and stays on the app that is open", async () => {
    let kept: unknown, send: (p: unknown) => void = () => {};
    const openView = vi.fn();
    const { ids, host } = await two({
      openView, startPrefs: { get: async () => kept, set: async (p) => { kept = p; } }, onViewParams: ((fn: (p: unknown) => void) => { send = fn; return () => {}; }) as never,
    });
    const on: Record<string, (x: never) => unknown> = {};
    const upserts: { id: string; actions?: { id: string }[] }[] = [];
    Object.assign(host.side!.api, { on: (n: string, fn: (x: never) => unknown) => { on[n] = fn; return () => {}; }, upsert: async (e: typeof upserts) => { upserts.push(...e); return 0; } });
    // The rows are listened to again on a side of their own.
    await act(async () => { render(h(App, { initial: await host.store.project(ids.a), host: { ...host, side: { ...host.side! } } }), root); });
    await act(async () => { on.action?.({ id: `app:${ids.b}`, action: "pin" } as never); });
    await until(() => (kept as { pins?: string[] } | undefined)?.pins?.includes(ids.b) === true, "the pin");
    await until(() => upserts.some((r) => r.id === `app:${ids.b}` && r.actions?.[0]?.id === "unpin"), "the row's pin");
    await act(async () => { on.action?.({ id: `app:${ids.b}`, action: "name" } as never); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.builder", view: "main", params: { nameProject: ids.b } });
    await act(async () => { send(openView.mock.calls[0][0].params); });
    await until(() => !!document.querySelector('[role="dialog"]'), "the dialog");
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Beta");
    expect(name()).toBe("Alpha");
  });

  it("opens a hand-off in another view, so the change goes on", async () => {
    const model = gated([reply("Alpha", "Alpha two")]);
    const another = vi.fn();
    let send: (p: unknown) => void = () => {};
    await two({ model, another, onViewParams: ((fn: (p: unknown) => void) => { send = fn; return () => {}; }) as never });
    await type("say two");
    await click("Send");
    await until(() => model.calls === 1, "the change to run");
    const params = { handoff: { v: 1, id: "abc12345def", from: "canvas", title: "Trip planner", at: Date.now(), prefill: "A trip planner" } };
    await act(async () => { send(params); });
    await wait(20);
    expect(another).toHaveBeenCalledWith(params);
    expect(name()).toBe("Alpha");
    model.release();
    await until(() => root.textContent.includes("Made Alpha two."), "the change");
  });

  it("puts a turn on top of what changed meanwhile, and says when another app is open", () => {
    const base = { ...draftOf("focus"), projectId: "p1", name: "Alpha", version: "1.0.0" };
    const next = { ...base, name: "Alpha!", description: "New" };
    expect(afterTurn(base, next, base)).toBe(next);
    expect(afterTurn(base, next, { ...base, version: "1.0.1", notes: ["Short words"] })).toMatchObject({ name: "Alpha!", description: "New", version: "1.0.1", notes: ["Short words"] });
    expect(afterTurn(base, next, { ...base, name: "Mine" })?.name).toBe("Mine");
    expect(afterTurn(base, next, { ...base, projectId: "p2" })).toBeNull();
  });
});

describe("a narrow window", () => {
  const was = window.innerWidth;
  afterEach(() => { Object.defineProperty(window, "innerWidth", { value: was, configurable: true }); });

  it("turns to the chat when a question is being answered there", async () => {
    Object.defineProperty(window, "innerWidth", { value: 420, configurable: true });
    const model = gated(["It counts things."]);
    await two({ model, settings: () => ({ labsAskAbout: true }) });
    const side = () => root.querySelector(".bd-working")?.getAttribute("data-side");
    expect(side()).toBe("app");
    await type("what does it count?");
    await click("Ask a question");
    await until(() => side() === "chat", "the chat");
    model.release();
    await until(() => root.textContent.includes("It counts things."), "the answer");
  });
});

/** What the stage says when a part of the page is pressed in Edit. */
async function pressPart(html: string) {
  const f = root.querySelector('iframe[title="Your app"]') as HTMLIFrameElement;
  const channel = /"channel":"([0-9-]+)"/.exec(f.getAttribute("srcdoc") ?? "")?.[1], src = html.indexOf("<h1");
  const part = { kind: "heading", name: "Alpha", path: "body > main > h1", at: { src, rel: "" }, count: 1, texts: [{ src, n: 0, text: "Alpha" }], now: { color: "rgb(0, 0, 0)", background: "transparent", size: 24, weight: 600 }, up: "", box: { x: 0, y: 0, w: 200, h: 30 }, palette: [] };
  await act(async () => { window.dispatchEvent(new MessageEvent("message", { source: f.contentWindow, origin: "null", data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "pointed", kind: part.kind, text: part.name, path: part.path, html: "<h1>", part }) } } as MessageEventInit)); });
}

describe("a change by hand that is not a version yet", () => {
  /** The heading of the open app typed over on the stage, and nothing pressed after it. */
  const typedOver = async (store: Store, id: string) => {
    const html = pageOf((await store.project(id)).app?.html ?? "");
    await until(() => button("Edit") !== undefined, "Edit");
    await click("Edit");
    await pressPart(html);
    const words = root.querySelector<HTMLInputElement>(".bd-hand-words input");
    if (!words) throw new Error("No panel");
    await act(async () => { words.value = "By hand"; words.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const settings = () => ({ labsPointAt: true });

  it("is kept with its app when another one opens from Mini's sidebar", async () => {
    const { store, ids } = await two({ settings });
    await typedOver(store, ids.a);
    await go(ids.b, "Beta");
    await wait(450);
    const a = await store.project(ids.a);
    expect(a.app?.html).toContain(">By hand</h1>");
    expect(a.app?.turns).toHaveLength(2);
    expect((await store.project(ids.b)).app?.html).not.toContain("By hand");
  });

  it("is kept when Mini puts Builder out of sight, and Mini is told while something is not kept", async () => {
    let hide = () => {};
    const said: boolean[] = [], parent = { postMessage: (m: { type?: string; on?: boolean }) => { if (m.type === "unsaved") said.push(m.on === true); } };
    const was = vi.spyOn(window, "parent", "get").mockReturnValue(parent as never);
    const { store, ids } = await two({ settings, onHidden: (f: () => void) => { hide = f; return () => {}; } });
    await wait(450);
    said.length = 0;
    await typedOver(store, ids.a);
    expect(said).toEqual([true]);
    await act(async () => { hide(); });
    await until(async () => (await store.project(ids.a)).app?.html.includes(">By hand</h1>") === true, "the version");
    await wait(20);
    expect(said.at(-1)).toBe(false);
    was.mockRestore();
  });
});

describe("Publish while things change", () => {
  const slow = () => { let done: (r: SmokeResult) => void = () => {}; return { smoke: () => new Promise<SmokeResult>((r) => { done = r; }), finish: () => done(passed()) }; };

  it("sends nothing for an app the person left during the check", async () => {
    const check = slow(), install = vi.fn();
    const { store, ids } = await two({ smoke: check.smoke, install });
    await click("Publish");
    await click("Add to my Mini");
    await go(ids.b, "Beta");
    check.finish();
    await wait(500);
    expect(install).not.toHaveBeenCalled();
    expect(name()).toBe("Beta");
    expect((await store.project(ids.a)).sent).toBeUndefined();
  });

  it("keeps the published id and version when a change sent before it ends after it", async () => {
    const model = gated([reply("Alpha", "Alpha two")]);
    const check = slow(), install = vi.fn();
    const { store, ids } = await two({ model, smoke: check.smoke, install });
    await click("Publish");
    await click("Add to my Mini");
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await type("say two");
    await click("Send");
    await until(() => model.calls === 1, "the change to run");
    check.finish();
    await until(() => install.mock.calls.length === 1, "the package");
    const sent = await store.project(ids.a);
    model.release();
    await wait(30);
    check.finish();
    await until(() => root.textContent.includes("Made Alpha two."), "the change");
    await wait(450);
    const kept = await store.project(ids.a);
    expect(kept.id).toBe(sent.id);
    expect(kept.sent?.[0]?.version).toBe(kept.version);
    expect(kept.app?.turns).toHaveLength(2);
  });
});
