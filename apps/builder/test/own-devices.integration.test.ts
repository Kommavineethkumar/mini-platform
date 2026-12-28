// One person with a made app on two computers, with nothing pretended (docs/design/builder-own-devices.md): a real Portal, a real
// Mini for each computer, and the app's installed page as the host serves it. Skips itself without MINI_E2E_BINARY.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { hasOlder, moduleOf, team, until, type Version } from "../../../tools/e2e/two-people";
import type * as History from "../src/core/app/history";
import type * as Blueprints from "../src/core/blueprints";
import type * as Package from "../src/core/package";

const APP = "local.deals";
const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Deals</title>
<script type="application/json" data-mini-tables>{"deals":{"one":"deal","many":"deals","title":"name","fields":{"name":"text!","stage":"text","note":"text"}}}</script></head><body><main class="page"><h1>Deals</h1><ul id="list"></ul></main><script>
  const deals = mini.table("deals"), views = mini.views && mini.views("deals"), draw = function () { document.getElementById("list").textContent = deals.all().map(function (r) { return r.name + " " + (r.stage || "-") + " " + (r.note || "-"); }).sort().join("|"); };
  deals.onChange(draw); draw();
  window.deals = deals; window.views = views; window.starts = mini.starts && mini.starts("deals"); window.local = localStorage;
</script></body></html>`;
// biome-ignore lint/suspicious/noExplicitAny: what the page hands out, and answers of the host
type Json = any;
type Person = Awaited<ReturnType<Awaited<ReturnType<typeof team>>["join"]>>;

/** The installed page in a window of its own, started the way Mini's window starts it. */
async function open(p: Person) {
  const entry = await p.call("POST", `/apps/${APP}/token`, { view: "main", instance: `main-${Math.random()}`, context: p.context });
  const html = await (await fetch(p.url + entry.entryUrl)).text(), win = new Window({ url: p.url + entry.entryUrl }) as Json;
  const scripts = [...html.matchAll(/<script\b(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
  win.document.write(html.replace(/<script\b(?![^>]*type="application\/json")[^>]*>[\s\S]*?<\/script>/g, ""));
  // The shell passes on what the host says to this app (ui/shell/src/frame/bridge.ts).
  let socket: WebSocket | null = null;
  const shell = {
    postMessage(m: Json) {
      if (m?.type !== "events.sub" || !m.types?.length || socket) return;
      const s = new WebSocket(`${p.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(entry.token)}`);
      socket = s;
      s.onopen = () => s.send(JSON.stringify({ type: "events.sub", types: ["portal.collab.ops", "portal.resync", "events.lagged"] }));
      s.onmessage = (e) => { if (typeof e.data === "string") win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, type: "host.event", event: JSON.parse(e.data) } })); };
    },
  };
  const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, WebSocket, MutationObserver: win.MutationObserver, EventTarget: win.EventTarget, Node: win.Node };
  // In a page a script's `var` is on the window; here it would end with the function.
  new Function(...Object.keys(env), `${scripts[0]}\nwindow.__mbTeam = __mbTeam;`)(...Object.values(env));
  const started = new Function("window", "document", "__mb", `return ${scripts[1]}`)(win, win.document, win.__mb);
  win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, type: "init", hostUrl: p.url, token: entry.token, theme: "light", context: p.context, app: { id: APP, version: "1.0.0" }, collab: await p.scope() } }));
  await started;
  const bar = () => (win.document.querySelector("[data-mini-team-bar]") as HTMLElement | null)?.textContent ?? "";
  return {
    win, bar, list: () => win.document.getElementById("list").textContent as string, deals: win.deals as Json, views: win.views as Json, starts: win.starts as Json, local: win.local as Storage,
    press: async (label: string) => {
      const b = await until(`“${label}” in: ${bar()}`, () => [...win.document.querySelectorAll("[data-mini-team-bar] button")].find((x: Json) => x.textContent === label && !x.disabled) as Json);
      const e = new win.MouseEvent("click", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "isTrusted", { value: true });
      b.dispatchEvent(e);
    },
    close: () => { socket?.close(); return win.happyDOM.close(); },
  };
}

/** The app as Builder of that version packs it. */
const dealsApp = async (by: Version = "newer", version = "1.0.0") => {
  const part = <T>(name: string) => moduleOf<T>(by, `apps/builder/src/core/${name}.ts`);
  const [{ withApp }, { draftOf }, { installPackage }] = await Promise.all([part<typeof History>("app/history"), part<typeof Blueprints>("blueprints"), part<typeof Package>("package")]);
  return installPackage({ ...withApp(draftOf("focus"), { html: HTML, header: { name: "Deals", description: "Deals.", icon: "grid", permissions: [] } } as never), id: APP, name: "Deals", version, teamKey: "k3y9" });
};

it.skipIf(!process.env.MINI_E2E_BINARY)("Kim finds the records, views and layout of a made app on the other computer; both change something and nothing is lost; Lee sees none of it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim", "Lee"], apps: [] });
  try {
    const file = join(dir, `${APP}.minipkg`);
    writeFileSync(file, await dealsApp());
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), lee = t.of("Lee"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    expect(laptop.id).toBe(desk.id);
    for (const p of [desk, laptop, lee]) await p.install(file);

    const a = await at(desk);
    a.deals.add({ name: "Acme", stage: "New" });
    a.deals.add({ name: "Birch", stage: "New" });
    await a.views.save({ name: "Big ones", state: { sort: "name" } });
    a.local.setItem("app:view:deals", "board");
    await until("the offer", () => a.bar().includes("Use on my other computers"));
    // Off until Kim says so: the other computer has nothing yet.
    const before = await at(laptop);
    await until("the line there", () => before.bar());
    expect(before.list()).toBe("");
    await before.close();

    await a.press("Use on my other computers");
    await until("the question", () => a.bar().includes("where only you can see it"));
    expect(a.bar()).toContain("A copy of your 2 records");
    await a.press("Use on my other computers");
    await until("that it is on", () => a.bar().includes("They are on your other computers too."));

    const b = await at(laptop);
    await until("both records on the laptop", () => b.list() === "Acme New -|Birch New -");
    await until("the view on the laptop", () => b.views.list().some((v: Json) => v.name === "Big ones"));
    await until("the layout on the laptop", () => b.local.getItem("app:view:deals") === "board");
    expect(b.bar()).toContain("These are the records you use on your other computers.");
    await b.press("Got it");

    // While both are open it goes both ways.
    const id = (o: Json, name: string) => o.deals.all().find((r: Json) => r.name === name)?.id;
    b.deals.update(id(b, "Acme"), { stage: "Won" });
    await until("the laptop's change at the desk", () => a.list().includes("Acme Won"));
    a.deals.remove(id(a, "Birch"));
    await until("the removal on the laptop", () => b.list() === "Acme Won -");
    await b.views.save({ name: "Mine", state: { sort: "stage" } });
    await until("both views at the desk", () => a.views.list().length === 2);

    // The laptop is offline: another field of the same record goes together by itself, the same field is asked about.
    b.deals.add({ name: "Cedar", stage: "New" });
    await until("Cedar at the desk", () => a.list().includes("Cedar"));
    await laptop.offline();
    b.deals.update(id(b, "Acme"), { note: "From the train" });
    b.deals.update(id(b, "Cedar"), { stage: "Lost" });
    await until("that it waits", () => b.bar().includes("offline"), 60_000);
    a.deals.update(id(a, "Acme"), { stage: "Paid" });
    a.deals.update(id(a, "Cedar"), { stage: "Won" });
    await new Promise((r) => setTimeout(r, 3000));
    await laptop.online();
    await until("both changes of Acme, on both", () => [a, b].every((x) => x.list().includes("Acme Paid From the train")), 90_000);
    await until("the question on the laptop", () => b.bar().includes("You changed Cedar on two computers."), 30_000);
    expect(b.list()).toContain("Cedar Won");
    await b.press("Choose");
    await until("both answers", () => b.bar().includes("This computer: Lost") && b.bar().includes("Other computer: Won"));
    await b.press("Use this computer's");
    await until("the choice at the desk", () => a.list().includes("Cedar Lost"));

    // Lee is in the same workspace with the same app: nothing of it is there, in the app or by asking the Portal.
    const l = await at(lee);
    await until("Lee's line", () => l.bar());
    await new Promise((r) => setTimeout(r, 1500));
    expect([l.list(), l.bar()]).toEqual(["", expect.not.stringContaining("another computer")]);

    // Kim stops it: the copy is gone, and each computer keeps what it has.
    await a.press("My computers");
    await a.press("Stop everywhere and delete the copy");
    await until("that it is off on the laptop", () => b.bar().includes("What is here stays here."), 30_000);
    expect([a.list(), b.list()]).toEqual(["Acme Paid From the train|Cedar Lost -", "Acme Paid From the train|Cedar Lost -"]);
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("records Kim shares with the workspace open on the other computer without being asked again; Lee is asked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim", "Lee"], apps: [] });
  try {
    const file = join(dir, `${APP}.minipkg`);
    writeFileSync(file, await dealsApp());
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), lee = t.of("Lee"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    for (const p of [desk, laptop, lee]) await p.install(file);
    const a = await at(desk);
    a.deals.add({ name: "Acme", stage: "New" });
    await a.press("Share");
    await a.press("Share with my 1 record");
    await until("that they are shared", () => a.bar().includes("Shared with Studio"));

    const b = await at(laptop);
    await until("the shared record on the laptop", () => b.list() === "Acme New -");
    expect(b.bar()).toContain("Shared with Studio");
    const l = await at(lee);
    await until("the question for Lee", () => l.bar().includes("Open the shared records"));
    expect(l.list()).toBe("");
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

// The Portal and each computer are updated one by one (docs/dev/TESTING.md, "Old and new Minis together").
const updates = it.skipIf(!hasOlder);
updates("with a Portal from before nothing is offered and the app works as it did; once it is updated the records come along", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim"], apps: [], portal: "older" });
  try {
    const file = join(dir, `${APP}.minipkg`);
    writeFileSync(file, await dealsApp());
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    for (const p of [desk, laptop]) await p.install(file);
    const a = await at(desk);
    a.deals.add({ name: "Acme", stage: "New" });
    await until("the line at the desk", () => a.bar().includes("Only you can see"));
    await new Promise((r) => setTimeout(r, 2000));
    expect([a.list(), a.bar()]).toEqual(["Acme New -", expect.not.stringContaining("other computers")]);
    await a.close();

    await t.portal.stop();
    await t.portal.start("newer");
    const again = await at(desk);
    expect(again.list()).toBe("Acme New -");
    await until("the offer", () => again.bar().includes("Use on my other computers"), 30_000);
    await again.press("Use on my other computers");
    await until("the question", () => again.bar().includes("where only you can see it"));
    await again.press("Use on my other computers");
    await until("that it is on", () => again.bar().includes("They are on your other computers too."));
    const b = await at(laptop);
    await until("the record on the laptop", () => b.list() === "Acme New -");
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

updates("a computer whose Mini is from before keeps its own records and takes none away; once it is updated each has all of them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim"], apps: [] });
  try {
    const file = join(dir, `${APP}.minipkg`);
    writeFileSync(file, await dealsApp());
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), laptop = await t.join({ name: "Laptop", sameAs: "Kim", mini: "older" });
    for (const p of [desk, laptop]) await p.install(file);
    const a = await at(desk);
    a.deals.add({ name: "Acme", stage: "New" });
    await until("the offer", () => a.bar().includes("Use on my other computers"));
    await a.press("Use on my other computers");
    await until("the question", () => a.bar().includes("where only you can see it"));
    await a.press("Use on my other computers");
    await until("that it is on", () => a.bar().includes("They are on your other computers too."));

    const b = await at(laptop);
    await until("the line on the laptop", () => b.bar());
    b.deals.add({ name: "Birch", stage: "New" });
    await new Promise((r) => setTimeout(r, 2500));
    expect([b.list(), b.bar(), a.list()]).toEqual(["Birch New -", expect.not.stringContaining("other computers"), "Acme New -"]);
    await b.close();

    await laptop.update();
    const c = await at(laptop);
    await until("both, on both", async () => { if (c.bar().includes("Add this computer")) await c.press("Add this computer"); return [a, c].every((x) => x.list() === "Acme New -|Birch New -"); }, 30_000);
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

/** The names of somebody's own templates. */
const names = (o: Json) => o.starts.list().map((v: Json) => v.name).sort().join(", ");
const turnOn = async (o: Json) => {
  await o.press("Use on my other computers");
  await until("the question", () => o.bar().includes("where only you can see it"));
  await o.press("Use on my other computers");
  await until("that it is on", () => o.bar().includes("They are on your other computers too."));
};

it.skipIf(!process.env.MINI_E2E_BINARY)("Kim's own templates come along: made, changed and removed on either computer, both at once with no connection too; Lee has none", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim", "Lee"], apps: [] });
  try {
    const file = join(dir, `${APP}.minipkg`);
    writeFileSync(file, await dealsApp());
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), lee = t.of("Lee"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    for (const p of [desk, laptop, lee]) await p.install(file);
    const a = await at(desk), yard = { set: { stage: "New", note: "Ask for half first" } };
    // A template alone, before there is any record.
    await a.starts.save({ name: "Yard", state: yard });
    await a.starts.save({ name: "Shop", state: { set: { stage: "Won" } } });
    a.deals.add({ name: "Acme", stage: "New" });
    await turnOn(a);
    const b = await at(laptop);
    await until("both templates on the laptop", () => names(b) === "Shop, Yard");
    expect(b.starts.list().find((v: Json) => v.name === "Yard")).toMatchObject({ state: yard, team: false, may: true });

    // Both open: a new one, a change and a removal go over.
    await b.starts.save({ name: "Train", state: { set: { note: "From the train" } } });
    await until("the laptop's at the desk", () => names(a) === "Shop, Train, Yard");
    const id = (o: Json, name: string) => o.starts.list().find((v: Json) => v.name === name)?.id;
    await a.starts.remove(id(a, "Shop"));
    await until("the removal on the laptop", () => names(b) === "Train, Yard");

    // No connection on the laptop: one more on each, another one changed on each.
    await laptop.offline();
    await b.starts.save({ name: "Tunnel", state: { set: { stage: "Lost" } } });
    await b.starts.save({ id: id(b, "Train"), name: "Train", state: { set: { note: "Changed on the train" } } });
    await a.starts.save({ name: "Office", state: { set: { stage: "Paid" } } });
    await a.starts.save({ id: id(a, "Yard"), name: "Yard, spring", state: yard });
    await new Promise((r) => setTimeout(r, 3000));
    await laptop.online();
    await until("all of it, on both", () => [a, b].every((x) => names(x) === "Office, Train, Tunnel, Yard, spring"), 90_000);
    for (const x of [a, b]) expect(x.starts.list().find((v: Json) => v.name === "Train").state.set.note).toBe("Changed on the train");
    expect(b.bar()).not.toContain("on two computers");

    const l = await at(lee);
    await until("Lee's line", () => l.bar());
    await new Promise((r) => setTimeout(r, 1500));
    expect(l.starts.list()).toEqual([]);
    // Kim stops it: each computer keeps what it has.
    await a.press("My computers");
    await a.press("Stop everywhere and delete the copy");
    await until("that it is off on the laptop", () => b.bar().includes("What is here stays here."), 30_000);
    expect([names(a), names(b)]).toEqual(["Office, Train, Tunnel, Yard, spring", "Office, Train, Tunnel, Yard, spring"]);
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

updates("templates and a computer whose app is from an older Builder: it takes none away, and has them once the app is updated", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-own-devices-")), pages: { close(): Promise<void> }[] = [];
  const t = await team({ people: ["Kim"], apps: [] });
  try {
    const now = join(dir, "now.minipkg"), was = join(dir, "was.minipkg");
    writeFileSync(now, await dealsApp("newer", "1.1.0"));
    writeFileSync(was, await dealsApp("older"));
    const at = async (p: Person) => { const o = await open(p); pages.push(o); return o; };
    const desk = t.of("Kim"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    await desk.install(now);
    await laptop.install(was);
    const a = await at(desk);
    a.deals.add({ name: "Acme", stage: "New" });
    await a.starts.save({ name: "Yard", state: { set: { note: "Ask for half first" } } });
    await turnOn(a);

    const b = await at(laptop);
    await until("the line on the laptop", () => b.bar());
    b.deals.add({ name: "Birch", stage: "New" });
    b.local.setItem("app:view:deals", "board");
    await new Promise((r) => setTimeout(r, 4000));
    expect([names(a), b.starts]).toEqual(["Yard", undefined]);
    await a.starts.save({ name: "Shop", state: { set: { stage: "Won" } } });
    await new Promise((r) => setTimeout(r, 2500));
    await b.close();

    await laptop.install(now);
    const c = await at(laptop);
    await until("both templates and both records, on both", async () => { if (c.bar().includes("Add this computer")) await c.press("Add this computer"); return [a, c].every((x) => names(x) === "Shop, Yard" && x.list() === "Acme New -|Birch New -"); }, 30_000);
    await c.starts.save({ name: "Train", state: { set: { note: "From the train" } } });
    await until("the laptop's at the desk", () => names(a) === "Shop, Train, Yard");
  } finally { await Promise.all(pages.map((p) => p.close().catch(() => {}))); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an app Kim keeps for one person alone is in the Library of the other computer and can be added there; Lee never sees it", async () => {
  const t = await team({ people: ["Kim", "Lee"], apps: [] });
  try {
    const desk = t.of("Kim"), lee = t.of("Lee"), laptop = await t.join({ name: "Laptop", sameAs: "Kim" });
    // What the Share window sends (ui/shell/src/pages/library/ShareApp.tsx).
    const r = await desk.call("POST", "/packages/publish", { base64: Buffer.from(await dealsApp()).toString("base64"), account: desk.account, scope: { kind: "user", id: desk.id } });
    expect(r.listing).toMatchObject({ status: "approved", scopeKind: "user" });
    const has = async (p: Person): Promise<Json> => ((await p.call("GET", "/catalog?context=current&refresh=1")) as Json[]).find((e) => e.packageId === APP);
    const there = await until("the app in the other Library", () => has(laptop));
    expect(there).toMatchObject({ scopeKind: "user", source: `portal:${laptop.account}` });
    await laptop.add({ kind: "catalog", from: laptop.account, packageId: APP, version: "1.0.0" });
    expect((await has(laptop)).installed).toBeTruthy();
    expect(await has(lee)).toBeUndefined();
    // Taken off again: a new computer no longer finds it, and the copy that was added stays.
    await desk.call("POST", `/portal/${desk.account}/listings/${r.listing.id}/withdraw`, {});
    await until("it is gone from the Library", async () => (await has(desk)) === undefined || (await has(desk)).source === "local");
  } finally { await t.end(); }
}, 240_000);
