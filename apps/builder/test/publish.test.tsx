// @vitest-environment happy-dom
// Publish › Add to my Mini (build plan §2 Publish, phase U6): the smoke run first when the app changed, a patch bump, one app id
// for the draft across publishes, the package sent to Mini's install review, and "is in your Mini" with Open only once
// Mini's app list has it (plan-review item 5: the review answers the person, not Builder).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { isReservedId } from "../src/core/validate";
import { revive } from "../src/core/edit";
import { unzipStored } from "../src/core/zip";
import { App, type Host } from "../src/ui/App";
import { appIdFor, bumpPatch, forLocalInstall, type InstalledApp, installedTurn, POLL_MS, WAIT_MS } from "../src/ui/PublishMenu";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1></main></body></html>`;

/** An html app draft as the store makes one: the placeholder id, version 1.0.0. */
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "A tally", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), id: "com.acme.projectabc123", name: "Tally", version: "1.0.0", surfaces: ["main"] };
}

const model: HostModel = {
  complete: async function* () { yield { type: "done" as const }; },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};
const passed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
const failed = (): SmokeResult => ({
  run: { fixture: "Smoke run", passed: false, steps: [] },
  problems: [{ code: "js.error", severity: "error", message: "count is not defined" }],
  sample: {},
});

/** What the fake install review received: the manifest inside each package. */
let sent: { name: string; manifest: { id: string; version: string } }[];
function manifestOf(base64: string): { id: string; version: string } {
  const files = unzipStored(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  return JSON.parse(files["manifest.json"] ?? "{}");
}
const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model, smoke: async () => passed(),
  install: (name, base64) => { sent.push({ name, manifest: manifestOf(base64) }); },
  ...over,
});

let root: HTMLElement;
beforeEach(() => { sent = []; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  render(null, root); root.remove();
  for (const m of document.querySelectorAll('[role="menu"], [role="dialog"], .mini-toasts')) m.remove();
  vi.useRealTimers();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 180; i++) {
    if (check()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const press = (label: string) => act(async () => { buttons().find((b) => b.textContent?.trim() === label)?.click(); });
const publishButton = () => buttons(root.querySelector(".bd-work-head") ?? root).find((b) => b.textContent?.trim() === "Publish");
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Publish"]');
const addRow = () => buttons(panel() ?? root).find((b) => /^(Add to|Update in) my Mini$/.test(b.textContent?.trim() ?? ""));
const page$ = () => document.body.textContent ?? "";

async function mount(over: Partial<Host> = {}, initial?: Draft) {
  await act(async () => { render(h(App, { initial: initial ?? (await appDraft()), host: host(over) }), root); });
  await settle();
}
async function addToMini() {
  await act(async () => { publishButton()?.click(); });
  await act(async () => { addRow()?.click(); });
}

describe("version and app id", () => {
  it("bumps the patch version", () => {
    expect(bumpPatch("1.0.0")).toBe("1.0.1");
    expect(bumpPatch("2.3.9")).toBe("2.3.10");
    expect(bumpPatch("not a version")).toBe("1.0.0");
  });

  it("mints an id once, outside Mini's own namespace, and keeps it after that", () => {
    const d = { id: "com.acme.projectabc123", name: "Tally", publisherId: "acme" };
    const minted = appIdFor(d, "a1b2c3");
    expect(minted).toBe("com.acme.tally-a1b2c3");
    expect(isReservedId(minted)).toBe(false);
    expect(appIdFor({ ...d, id: minted }, "ffffff")).toBe(minted);
    expect(appIdFor({ ...d, id: "com.me.counter" }, "ffffff")).toBe("com.me.counter");
    expect(appIdFor({ ...d, id: "dev.mini.counter" }, "ffffff")).toBe("com.acme.tally-ffffff");
  });

  it("forLocalInstall changes only the id and the version", async () => {
    const d = await appDraft();
    const next = forLocalInstall(d, "a1b2c3");
    expect({ ...next, id: d.id, version: d.version }).toEqual(d);
  });
});

describe("Publish › Add to my Mini", () => {
  it("says what the app reaches outside itself before it is added, and the package asks for exactly that", async () => {
    const weather = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Weather</title></head><body><main><h1>Weather</h1><p id="out"></p></main><script>
mini.net.fetch("https://api.open-meteo.com/v1/forecast").then((r) => r.text()).then((t) => { document.getElementById("out").textContent = t; }).catch((e) => { document.getElementById("out").textContent = e.message; });
</script></body></html>`;
    const uses = [{ id: "net.fetch" as const, reason: "Get the forecast.", hosts: ["api.open-meteo.com"] }];
    const app = await commit(undefined, { html: weather, header: { ...header, name: "Weather", uses }, ask: "Weather", status: "done", reply: "@@SAY done", at: 1 });
    await mount({}, { ...withApp(draftOf("focus"), app), id: "com.acme.projectabc123", name: "Weather", version: "1.0.0", surfaces: ["main"] });
    await act(async () => { publishButton()?.click(); });
    expect(panel()?.textContent).toContain("It will be able to send and receive data with api.open-meteo.com. Mini asks you before it is added.");
    await act(async () => { addRow()?.click(); });
    await until(() => sent.length === 1, "the package");
    expect((sent[0]?.manifest as { capabilities?: unknown } | undefined)?.capabilities).toEqual([{ id: "net.fetch", hosts: ["api.open-meteo.com"], publicOnly: true, reason: "Get the forecast." }]);
  });

  it("says which version this Mini has, and offers Update and Open for it", async () => {
    const openView = vi.fn();
    await mount({ openView, installed: async () => [{ id: "com.acme.tally-a1b2c3", version: "1.0.3" }, { id: "dev.mini.notes", version: "2.0.0" }] }, { ...(await appDraft()), id: "com.acme.tally-a1b2c3" });
    await act(async () => { publishButton()?.click(); });
    await settle();
    // Where it came from is not known, so no number is claimed.
    expect(panel()?.textContent).toContain("In your Mini");
    expect(addRow()?.textContent?.trim()).toBe("Update in my Mini");
    expect(panel()?.textContent).toContain("This version replaces the one you have.");
    expect(panel()?.textContent).not.toContain("Install it here");
    await press("Open");
    expect(openView).toHaveBeenCalledWith({ app: "com.acme.tally-a1b2c3", view: "main" });
    expect(panel()).toBeNull();
  });

  it("asks Mini for its window on what an added app can do, and not before it is added", async () => {
    const settleIn = vi.fn();
    let rows: InstalledApp[] = [];
    await mount({ settle: settleIn, installed: async () => rows }, { ...(await appDraft()), id: "com.acme.tally-a1b2c3" });
    const has = () => buttons(panel() ?? undefined).some((b) => b.textContent === "Make it part of your day");
    await act(async () => { publishButton()?.click(); });
    await settle();
    expect(has()).toBe(false);
    await act(async () => { publishButton()?.click(); });
    rows = [{ id: "com.acme.tally-a1b2c3", version: "1.0.3" }];
    await act(async () => { publishButton()?.click(); });
    await settle();
    expect(has()).toBe(true);
    await press("Make it part of your day");
    expect(settleIn).toHaveBeenCalledWith("com.acme.tally-a1b2c3");
    expect(panel()).toBeNull();
  });

  it("says which of the chat's versions is in this Mini, by the change it was made from", async () => {
    const one = await appDraft();
    const app = await commit(one.app, { html: page.replace("<main>", "<main><p>Two</p>"), header, ask: "Add two", status: "done", reply: "@@SAY done", at: 2 });
    const first = app.turns[0]?.id ?? "";
    const d: Draft = { ...withApp(one, app), id: "com.acme.tally-a1b2c3", version: "1.0.1", sent: [{ version: "1.0.2", turn: "not accepted" }, { version: "1.0.1", turn: first }] };
    expect(installedTurn(d, { id: d.id, version: "1.0.1" })).toEqual({ n: 1, same: false, renamed: false });
    expect(installedTurn(d, { id: d.id, version: "1.0.0" })).toBeNull();
    expect(installedTurn({ ...d, sent: [{ version: "1.0.1", turn: "gone" }] }, { id: d.id, version: "1.0.1" })).toBeNull();
    await mount({ openView: vi.fn(), installed: async () => [{ id: d.id, version: "1.0.1" }] }, d);
    await act(async () => { publishButton()?.click(); });
    await settle();
    expect(panel()?.textContent).toContain("Version 1 is in your Mini");
    expect(panel()?.textContent).toContain("Version 2 replaces version 1.");
    expect(addRow()?.textContent?.trim()).toBe("Update in my Mini");
  });

  it("keeps what was sent with the draft, and drops a broken record of it", () => {
    const one = { version: "1.0.1", turn: "t1" };
    const d = { ...draftOf("focus"), sent: [one] };
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").sent).toEqual([one]);
    // The first Builder that kept this kept one, not a list.
    expect(revive({ ...d, sent: one }, "focus").sent).toEqual([one]);
    expect(revive({ ...d, sent: [{ version: 3 }] }, "focus").sent).toBeUndefined();
  });

  it("does not take another app in this Mini for it", async () => {
    await mount({ installed: async () => [{ id: "dev.mini.notes", version: "2.0.0" }] });
    await act(async () => { publishButton()?.click(); });
    await settle();
    expect(panel()?.textContent).toContain("Not in your Mini yet");
    expect(addRow()?.textContent?.trim()).toBe("Add to my Mini");
  });

  it("shows the first three things an app does in Mini, and the rest on a press", async () => {
    const busy = page.replace("</head>", `<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!"}}}</script></head>`)
      .replace("</main>", `</main><script>mini.table("deals").all(); mini.inbox(function(){}); localStorage.setItem("app:widget","{}"); localStorage.setItem("app:reminders","[]");</script>`);
    const app = await commit(undefined, { html: busy, header, ask: "Deals", status: "done", reply: "@@SAY done", at: 1 });
    await mount({}, { ...(await appDraft()), ...withApp(draftOf("focus"), app), id: "com.acme.projectabc123", name: "Tally" });
    await act(async () => { publishButton()?.click(); });
    const lines = () => panel()?.querySelectorAll(".bd-about-rows > li:not(:has(button))").length;
    expect(lines()).toBe(3);
    const more = buttons(panel() ?? root).find((b) => /more things? it does in Mini/.test(b.textContent ?? ""));
    expect(more).toBeTruthy();
    // The panel opens on what Publish is for, though the "more" button stands above it.
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("Add to my Mini");
    await act(async () => { more?.click(); });
    expect(lines()).toBeGreaterThan(3);
    // The same button stays, so the keyboard keeps its place.
    expect(more?.isConnected).toBe(true);
    expect(more?.textContent).toBe("Show less");
  });

  it("an app that only keeps its own data gets the plain note", async () => {
    await mount();
    await act(async () => { publishButton()?.click(); });
    expect(panel()?.textContent).toContain("Install it here so it opens like any other app.");
  });

  it("the version goes 1.0.0 → 1.0.1, a new one once that is added, and the app id is stable across 2 publishes", async () => {
    const smoke = vi.fn(async () => passed());
    let accepted: InstalledApp[] = [];
    await mount({ smoke, installed: async () => accepted });
    await addToMini();
    await until(() => sent.length === 1, "the first package");
    expect(page$()).toContain("Tally is on its way to your Mini.");
    accepted = sent.map((s) => s.manifest);
    await act(async () => { publishButton()?.click(); });
    await until(() => page$().includes("This version is in your Mini"), "the panel to say so");
    await press("Add again");
    await until(() => sent.length === 2, "the second package");
    const [first, second] = sent;
    expect(first?.manifest.version).toBe("1.0.1");
    expect(second?.manifest.version).toBe("1.0.2");
    expect(first?.manifest.id).toMatch(/^com\.acme\.tally-[0-9a-f]{6}$/);
    expect(second?.manifest.id).toBe(first?.manifest.id);
    expect(first?.name).toBe("Tally");
    // The app did not change between the two, so the smoke run ran once.
    expect(smoke).toHaveBeenCalledTimes(1);
  });

  it("a failed smoke run blocks the publish and shows the problems", async () => {
    await mount({ smoke: async () => failed() });
    await addToMini();
    await until(() => page$().includes("Fix the problems first"), "the failure");
    expect(sent).toHaveLength(0);
    expect(page$()).not.toContain("count is not defined");
    await press("Show problems");
    expect(page$()).toContain("count is not defined");
    expect(buttons().some((b) => b.textContent?.trim() === "Try to fix it")).toBe(true);
  });

  it("says the app is in your Mini, with Open, once Mini lists that version, and adds no message to Mini's own", async () => {
    const openView = vi.fn();
    let listed: InstalledApp[] = [];
    await mount({ openView, installed: async () => listed });
    await addToMini();
    await until(() => sent.length === 1, "the package");
    expect(page$()).toContain("Tally is on its way to your Mini.");
    const m = sent[0]?.manifest;
    listed = [{ id: m?.id ?? "", version: m?.version ?? "" }];
    await act(async () => { await new Promise((r) => setTimeout(r, POLL_MS + 50)); });
    await until(() => !page$().includes("Tally is on its way to your Mini."), "the message to go");
    await act(async () => { publishButton()?.click(); });
    expect(panel()?.textContent).toContain("This version is in your Mini");
    // The version on screen is the one installed, so opening it is the main thing to do.
    expect(buttons(panel() ?? root).filter((b) => b.classList.contains("primary")).map((b) => b.textContent?.trim())).toEqual(["Open"]);
    expect(buttons(panel() ?? root).some((b) => b.textContent?.trim() === "Add again")).toBe(true);
    await press("Open");
    expect(openView).toHaveBeenCalledWith({ app: m?.id, view: "main" });
  });

  it("says after a while that it is still waiting, and stops saying it once the app is in", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let listed: InstalledApp[] = [];
    await mount({ installed: async () => listed });
    await addToMini();
    await until(() => sent.length === 1, "the package");
    await act(async () => { await vi.advanceTimersByTimeAsync(WAIT_MS + POLL_MS); });
    await until(() => page$().includes("Still waiting for your OK in Mini."), "the waiting line");
    listed = sent.map((s) => s.manifest);
    await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS * 4); });
    await until(() => !page$().includes("Still waiting for your OK in Mini."), "the waiting line to go");
  });

  it("outside Mini the row is there but off", async () => {
    await mount({ install: undefined });
    await act(async () => { publishButton()?.click(); });
    expect(addRow()?.disabled).toBe(true);
    expect(page$()).toContain("Builder is running outside Mini");
  });
});
