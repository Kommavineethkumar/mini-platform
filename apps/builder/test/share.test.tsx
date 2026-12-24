// @vitest-environment happy-dom
// Share (docs/design/builder-share.md): the button beside Publish checks the app, packs it under one id and hands it to Mini's
// own Share window. A version always means the same app: the same content is sent again under the version it had.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { Store } from "../src/core/persist";
import { sendingOf } from "../src/core/sending";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { App, type Host } from "../src/ui/App";
import { forLocalInstall } from "../src/ui/PublishMenu";
import type { SharePackage } from "../src/ui/ShareButton";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const pageOf = (title: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1></main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: pageOf("Tally"), header, ask: "A tally", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), id: "com.acme.projectabc123", name: "Tally", version: "1.0.0", surfaces: ["main"] };
}
const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const passed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
const failed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: false, steps: [] }, problems: [{ code: "js.error", severity: "error", message: "count is not defined" }], sample: {} });
const manifestOf = (base64: string) => JSON.parse(unzipStored(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))["manifest.json"] ?? "{}") as { id: string; version: string; name: string };

let shared: SharePackage[], installed: string[];
const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model, smoke: async () => passed(), install: (_n, b) => { installed.push(manifestOf(b).version); }, share: (p) => { shared.push(p); }, ...over,
});
let root: HTMLElement;
beforeEach(() => { shared = []; installed = []; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="dialog"], .mini-toasts')) m.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) { if (check()) return; await settle(); }
  throw new Error(`Timed out waiting for ${what}`);
}
const named = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const press = async (label: string) => { const b = named(label); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); }); };
async function mount(over: Partial<Host> = {}, initial?: Draft) {
  const d = initial ?? await appDraft();
  await act(async () => { render(h(App, { initial: d, host: host(over) }), root); });
  await settle();
}

function first<T>(all: readonly T[]): T { const x = all[0]; if (x === undefined) throw new Error("nothing was sent"); return x; }

describe("the Share button", () => {
  it("hands Mini the app with its id, version and name, and says nothing about who gets it", async () => {
    await mount();
    named("Share")?.focus();
    await press("Share");
    // The button keeps the keyboard while the app is checked, so it is there again when Mini's window closes. A second press waits.
    expect(named("Share")?.textContent).toContain("Checking");
    expect(named("Share")?.disabled).toBe(false);
    await press("Share");
    await until(() => shared.length > 0, "the package");
    await settle();
    expect(shared).toHaveLength(1);
    expect(document.activeElement).toBe(named("Share"));
    // WebKit forgets the button while Mini's window has the keyboard; it is given back once, and never taken from another control.
    named("Share")?.blur();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(named("Share"));
    named("Share")?.blur();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).not.toBe(named("Share"));
    const p = first(shared);
    expect(Object.keys(p).sort()).toEqual(["appId", "base64", "name", "records", "version"]);
    expect(p).toMatchObject({ version: "1.0.1", name: "Tally", records: false });
    expect(manifestOf(p.base64)).toMatchObject({ id: p.appId, version: p.version, name: "Tally" });
    expect(p.appId).toMatch(/^com\.acme\.tally-[0-9a-f]{6}$/);
  });
  it("sends the same version again while the app has not changed, and adding it here gives that same version", async () => {
    await mount({ installed: async () => [] });
    await press("Share"); await until(() => shared.length === 1, "the first share");
    await settle();
    await press("Share"); await until(() => shared.length === 2, "the second share");
    expect(shared[1]).toEqual(shared[0]);
    await press("Publish"); await settle();
    await press("Add to my Mini"); await until(() => installed.length === 1, "the install");
    expect(installed).toEqual([first(shared).version]);
  });
  it("shares nothing when the app has a problem, and offers to fix it", async () => {
    await mount({ smoke: async () => failed() });
    await press("Share");
    await until(() => Boolean(named("Try to fix it")), "the way to fix it");
    expect(document.body.textContent).toContain("Fix a problem before you share it.");
    expect(document.body.textContent).toContain("count is not defined");
    expect(shared).toEqual([]);
  });
  it("is not there without Mini, and the Publish panel has no second way to share", async () => {
    await mount({ share: undefined });
    expect(named("Share")).toBeUndefined();
    await press("Publish");
    expect(document.querySelector('[role="dialog"][aria-label="Publish"]')?.textContent).not.toMatch(/share|review/i);
  });
});

describe("what a version means", () => {
  const next = (d: Draft) => forLocalInstall(d, "a1b2c3");
  it("a change, or a new name, is a new version; the same app is not", async () => {
    const d = await appDraft();
    const one = await sendingOf(d, next(d));
    expect(one.draft.version).toBe("1.0.1");
    const kept = revive(JSON.parse(JSON.stringify(one.draft)), "focus");
    expect((await sendingOf(kept, next(kept))).base64).toBe(one.base64);
    expect((await sendingOf(kept, next(kept), false)).draft.version).toBe("1.0.2");
    const renamed = { ...kept, name: "Count" };
    expect((await sendingOf(renamed, next(renamed))).draft.version).toBe("1.0.2");
    const changed = withApp(kept, await commit(kept.app, { html: pageOf("Tally two"), header, ask: "Two", status: "done", reply: "@@SAY done", at: 2 }));
    expect((await sendingOf(changed, next(changed))).draft.version).toBe("1.0.2");
  });
  it("going back to an older version sends it as the newest one, so people who have the app get it", async () => {
    const d = await appDraft();
    const one = (await sendingOf(d, next(d))).draft;
    const edited = withApp(one, await commit(one.app, { html: pageOf("Tally two"), header, ask: "Two", status: "done", reply: "@@SAY done", at: 2 }));
    const two = (await sendingOf(edited, next(edited))).draft;
    const back = { ...two, app: one.app };
    expect((await sendingOf(back, next(back))).draft.version).toBe("1.0.3");
  });
});
