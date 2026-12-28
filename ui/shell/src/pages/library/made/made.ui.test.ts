// @vitest-environment happy-dom
// "Made in <workspace>": the apps shared here and those in the making, one app's page, the ways in, and what it says when there is nothing or the Portal is away.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextsTree, MiniEvent } from "@mini/types";
import { HostError, api } from "../../../api/client";
import { madePaletteCommands, runMadeCommand } from "../../../frame/madeCommands";
import { apps, connection, contexts, eventTaps } from "../../../state/store";
import { appAsksSheet, closeAppAsks } from "../../../state/appAsksOpen";
import { LibraryPage } from "..";
import type { RichEntry } from "../logic";

const hook = vi.hoisted(() => ({ openTeam: vi.fn(() => true), make: vi.fn(() => true), core: vi.fn(), has: true }));
vi.mock("../../../state/builderHook", async (actual) => ({ ...(await actual<object>()), builderInstalled: () => hook.has, openTeamAppInBuilder: hook.openTeam, makeAppInBuilder: hook.make }));
vi.mock("../../../state/store", async (actual) => ({ ...(await actual<object>()), openCore: hook.core }));
const room = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../../../state/coreRooms", async (actual) => ({ ...(await actual<object>()), readTeamRoom: room.read }));

const entry = (id: string, name: string, o: Partial<RichEntry> = {}): RichEntry => ({ packageId: id, version: "1.0.2", name, publisher: "Asha", description: `${name} helps`, category: "productivity", scopeKind: "workspace", scopeId: "ws_1", availability: "available", installed: false, updateAvailable: false, source: "portal:acc", capabilities: [], ...o } as RichEntry);
const app = (id: string, name: string) => ({ id, source: "portal:acc", enabled: true, scope: { kind: "user" }, version: "1.0.2", sha256: "a".repeat(64), installedAt: 1, dir: "/x", required: false, manifest: { id, version: "1.0.2", name, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } });
const tree = (role = "member", active: object = { account: "acc", org: "org_1", workspace: "ws_1" }) => ({ active, local: [{ id: "home", name: "Home", projects: [] }], accounts: [{ id: "acc", portalUrl: "http://127.0.0.1:9", status: "online", user: { id: "me", name: "Ravi", email: "" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Sales", role, projects: [] }] }] }] }) as unknown as ContextsTree;
const draft = (o: object = {}, by = "u1") => ({ id: `app~rota~${by}`, by, at: Date.now(), seq: 1, value: { v: 1, name: "Rota", about: "Who works when", by: "Ben", number: 2, question: "Is it clear?", mark: { glyph: "cal", colour: "#2255aa" }, ...o } });

/** Loaded when an app is first tried: read here, so that a busy machine is not mistaken for an app that never comes. */
beforeAll(() => import("./sealedDoc"));

let root: HTMLElement, params: Record<string, unknown>, catalog: RichEntry[];
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const navigate = vi.fn((_: string, to?: Record<string, unknown>) => { params = to ?? {}; draw(); });
const draw = () => render(h(LibraryPage, { params, navigate, openApp: vi.fn(), toast: vi.fn() }), root);
const open = async (to: Record<string, unknown>) => { params = to; await act(async () => draw()); await settle(); };
const button = (name: string) => { const all = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")]; const b = all.find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name); if (!b) throw new Error(`no ${name}: ${all.map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); return b; };
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const until = async (is: () => unknown) => { for (let i = 0; i < 200; i++) { if (is()) return; await settle(); } throw new Error(`never: ${text()}`); };
const frame = () => root.querySelector<HTMLIFrameElement>(".made-try iframe");
const SOURCE = { format: "mini.builder.source", version: 1, appId: "local.lunch", appVersion: "1.0.2", name: "Lunch", about: "", header: { name: "Lunch" }, html: "<!doctype html><html><head><title>L</title></head><body><h1>Lunch</h1><script>document.title='x'</script></body></html>" };
const text = () => root.textContent ?? "";

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  hook.has = true; contexts.value = tree(); connection.value = "online";
  catalog = [entry("com.asha.lunch", "Lunch picker"), entry("com.me.trips", "Trip log", { publisher: "Ravi", installed: true }), entry("dev.mini.notes", "Notes", { source: "local", scopeKind: "public", publisher: "Mini" })];
  apps.value = [app("com.me.trips", "Trip log")] as never;
  room.read.mockReset().mockResolvedValue([draft()]);
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "contexts").mockImplementation(async () => contexts.peek() as never);
  vi.spyOn(api, "apps").mockImplementation(async () => apps.peek() as never);
  vi.spyOn(api, "listedSource").mockResolvedValue({ source: null });
  vi.spyOn(api, "catalogWithStatus").mockImplementation(async () => ({ entries: catalog, uncheckedUpdates: [] }) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; contexts.value = null; apps.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("a newer version of an app one has", () => {
  it("is offered, and the version they have still opens", async () => {
    catalog = catalog.map((e) => (e.packageId === "com.me.trips" ? { ...e, version: "1.1.0", installedVersion: "1.0.2", updateAvailable: true, whatsNew: "- Trips can have two drivers.\n- Faster search." } as RichEntry : e));
    await open({ made: "com.me.trips" });
    expect(root.querySelector('[aria-labelledby="made-news-h"]')?.textContent).toBe("New in version 1.1.0Trips can have two drivers.Faster search.What you put in stays when you update.");
    expect(button("Update Trip log").classList.contains("primary")).toBe(true);
    expect(button("Open Trip log").classList.contains("primary")).toBe(false);
  });
});

describe("its live view", () => {
  const live = (o: object = {}) => { const a = app("com.me.trips", "Trip log"); return { ...a, ...o, manifest: { ...a.manifest, widgets: [{ id: "live", title: "Trip log", description: "What is in it now", action: "com.me.trips.live.v1", sizes: ["s", "m", "l"], defaultSize: "m", placements: ["dashboard", "sidebar"], refreshSec: 60 }] } }; };
  it("can be put where one looks each day, by somebody who has the app", async () => {
    apps.value = [live()] as never;
    await open({ made: "com.me.trips" });
    expect(root.querySelector('[aria-labelledby="made-glance-h"]')?.textContent).toContain("A small live view shows what is in it now.");
    await press("Add Trip log");
    expect(button("Add to sidebar")).toBeTruthy();
  });
  it("is not spoken of when the app has none, is off, or is not added", async () => {
    await open({ made: "com.me.trips" });
    expect(root.querySelector("#made-glance-h")).toBeNull();
    apps.value = [live({ enabled: false })] as never;
    await open({ made: "com.me.trips" });
    expect(root.querySelector("#made-glance-h")).toBeNull();
    apps.value = [];
    await open({ made: "com.asha.lunch" });
    expect(root.querySelector("#made-glance-h")).toBeNull();
  });
});

describe("the list", () => {
  it("has every app shared here, one's own and added ones too, and then those in the making", async () => {
    await open({ made: "all" });
    expect(root.querySelector("h1")?.textContent).toBe("Made in Sales");
    expect([...root.querySelectorAll(".made-group")].map((g) => [g.querySelector("h2")?.textContent, ...[...g.querySelectorAll(".made-card-n")].map((n) => n.textContent)])).toEqual([["Ready to use", "Lunch picker", "Trip log"], ["In the making", "Rota"]]);
    expect(text()).toContain("Shared by you");
    expect(text()).not.toContain("Notes");
    expect([button("Add Lunch picker"), button("Open Trip log")]).toHaveLength(2);
    expect(document.activeElement?.textContent).toBe("Made in Sales");
  });
  it("sends an app in the making to Builder, by its key", async () => {
    await open({ made: "all" });
    expect(text()).toContain("“Is it clear?”");
    await press("Try it: Rota");
    expect(hook.openTeam).toHaveBeenCalledExactlyOnceWith("app~rota~u1");
    // Its card opens like the cards of the apps above it: anywhere on it.
    await act(async () => { root.querySelector<HTMLElement>("[data-draft] button.made-card-n")?.click(); });
    expect(hook.openTeam).toHaveBeenCalledTimes(2);
  });
  it("is read again when a teammate shows another", async () => {
    await open({ made: "all" });
    room.read.mockResolvedValue([draft(), { ...draft({ name: "Snack list" }), id: "app~snack~u1" }]);
    const ev = { type: "portal.collab.ops", account: "acc", orgId: "org_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { id: "dev.mini.builder/team-apps" }, data: {} } as unknown as MiniEvent;
    await act(async () => { for (const t of eventTaps) t(ev); });
    await settle();
    expect(text()).toContain("Snack list");
  });
  it("keeps the ready ones when the team can't be reached, and says so once", async () => {
    room.read.mockRejectedValue(new Error("away"));
    await open({ made: "all" });
    expect(text()).toContain("Lunch picker");
    expect(root.querySelectorAll('.made-note[role="status"]')).toHaveLength(1);
  });
  it("says nothing of a failure where the room is not this person's to read", async () => {
    room.read.mockRejectedValue(new HostError(403, { code: "forbidden", message: "no" }));
    await open({ made: "all" });
    expect(root.querySelector(".made-note")).toBeNull();
  });
  it("offers to make one when there is none, and not to someone who only looks", async () => {
    catalog = []; room.read.mockResolvedValue([]);
    await open({ made: "all" });
    expect(text()).toContain("No apps from your team yet");
    await press("Make an app");
    expect(hook.make).toHaveBeenCalledOnce();
    act(() => render(null, root)); contexts.value = tree("viewer");
    await open({ made: "all" });
    expect(text()).toContain("No apps from your team yet");
    expect(text()).not.toContain("Make an app");
  });
  it("without Builder, says what an app in the making needs", async () => {
    hook.has = false;
    await open({ made: "all" });
    expect(text()).toContain("Add Builder to try it.");
    expect(text()).not.toContain("Try it: ");
  });
});

describe("one app", () => {
  it("has what it is for, what it may do and one main button, and goes back to its card", async () => {
    catalog = [entry("com.asha.lunch", "Lunch picker", { capabilities: [{ id: "net.fetch", reason: "Menu", hosts: ["menu.example"] }] as never, ...({ manifest: { actions: [{ id: "com.asha.lunch.change-shared.v1" }] } } as object) })];
    await open({ made: "all" });
    await press("Lunch picker");
    expect(root.querySelector("h1")?.textContent).toBe("Lunch picker");
    expect(root.querySelector(".made-side")?.textContent).toContain("Can share its records with everyone in Sales who has it.");
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    await press("Made in Sales");
    expect(document.activeElement?.textContent).toBe("Lunch picker");
  });
  it("one made in Builder: its people can say what is wrong, and whoever made it sees how much it is used", async () => {
    const id = "com.acme.lunch-a1b2c3", manifest = { publisher: { id: "acme" }, actions: [] };
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ now: null, weeks: [{ from: 1, people: 4, few: false }] } as never);
    catalog = [entry(id, "Lunch picker", { manifest } as object)];
    await open({ made: id });
    expect(root.querySelector(".made-side")?.textContent).toContain("Asha gets a message, and answers you.");
    const read = () => portal.mock.calls.filter(([, , path]) => String(path).endsWith("/use"));
    expect(read()).toEqual([]);
    await press("Report a problem or ask for a change…");
    expect(appAsksSheet.value?.appId).toBe(id);
    closeAppAsks();
    act(() => render(null, root));
    catalog = [entry(id, "Lunch picker", { publisher: "Ravi", manifest } as object)];
    await open({ made: id });
    await until(() => read().length > 0 && root.querySelector(".made-use"));
    expect(root.querySelector(".made-side")?.textContent).toContain("4 people opened it last week.");
    expect(read()).toEqual([["acc", "GET", `packages/${id}/use`]]);
    expect(button("What people ask for…")).toBeDefined();
    // One that was made elsewhere has no such list.
    act(() => render(null, root));
    await open({ made: "com.asha.lunch" });
    expect(text()).not.toContain("Report a problem");
  });
  it("says who looks after it, and offers to change that only to whoever may", async () => {
    const says = (owner: object, can: object, offer?: object) => vi.spyOn(api, "portal").mockImplementation((async (_: string, __: string, path: string) => path === "health" ? { features: ["app.keeping"] } : path.includes("/keeping") ? { packageId: "com.asha.lunch", name: "Lunch picker", owner, isOwner: false, can, offer } : {}) as never);
    says({ id: "u1", name: "Asha", here: true }, {});
    await open({ made: "com.asha.lunch" });
    const part = () => root.querySelector('[aria-labelledby="made-keeper-h"]');
    // Whoever shared it, whom the page names at the top already.
    expect(part()).toBeNull();
    act(() => render(null, root));
    says({ id: "u1", name: "Asha", here: false }, { handOver: true });
    await open({ made: "com.asha.lunch" });
    expect(part()?.textContent).toContain("Asha looked after this app, and has left");
    expect(button("Change who looks after Lunch picker, or retire it")).toBeTruthy();
    act(() => render(null, root));
    says({ id: "u1", name: "Asha", here: true }, { answer: true }, { to: { id: "me", name: "Ravi" }, by: { id: "u1", name: "Asha" }, note: "", mine: false });
    await open({ made: "com.asha.lunch" });
    expect([...(part()?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["Answer"]);
  });
  it("lets the person try one before adding it, sealed off, and forgets it all when it starts again", async () => {
    const asked = vi.spyOn(api, "listedSource").mockResolvedValue({ source: SOURCE });
    await open({ made: "com.asha.lunch" });
    await until(() => frame());
    expect(asked).toHaveBeenCalledExactlyOnceWith({ account: "acc", packageId: "com.asha.lunch", version: "1.0.2" });
    expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-modals");
    const doc = frame()?.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("<h1>Lunch</h1>");
    expect(/content="default-src 'none'[^"]*"/.exec(doc)?.[0]).toBeTruthy();
    const first = frame();
    await press("Start Lunch picker again");
    expect(frame()).not.toBe(first);
  });
  it("says so when there is nothing to try, and tries again after a failure", async () => {
    vi.spyOn(api, "listedSource").mockRejectedValue(new HostError(404, { code: "not_found", message: "no page" }));
    await open({ made: "com.asha.lunch" });
    await until(() => text().includes("can’t be tried here"));
    act(() => render(null, root));
    vi.spyOn(api, "listedSource").mockRejectedValueOnce(new HostError(502, { code: "unavailable", message: "The Portal is away." } as never)).mockResolvedValue({ source: SOURCE });
    await open({ made: "com.asha.lunch" });
    await until(() => text().includes("Try again"));
    await press("Try again");
    await until(() => frame());
  });
  it("one that the person has is opened, not tried", async () => {
    const asked = vi.spyOn(api, "listedSource");
    await open({ made: "com.me.trips" });
    expect(button("Open Trip log").className).toContain("primary");
    expect(asked).not.toHaveBeenCalled();
  });
  it("one that was retired keeps its page: who retired it, and a plain Add for its records", async () => {
    const lunch = entry("com.asha.lunch-a1b2c3", "Lunch picker", { manifest: { publisher: { id: "acme" }, actions: [] } } as object), retired = { at: 1, by: { id: "u1", name: "Asha" }, reason: "" };
    catalog = catalog.slice(1);
    vi.spyOn(api, "portal").mockImplementation((async (_: string, __: string, path: string) => path === "health" ? { features: ["app.keeping"] } : path.startsWith("retired-apps") ? { items: [{ ...lunch, publisher: { name: "Asha" }, retired }] } : path.includes("/keeping") ? { packageId: "com.asha.lunch-a1b2c3", name: "Lunch picker", owner: { id: "u1", name: "Asha", here: true }, isOwner: false, can: {}, retired } : {}) as never);
    await open({ made: "com.asha.lunch-a1b2c3" });
    await until(() => root.querySelector("h1")?.textContent === "Lunch picker");
    await until(() => text().includes("Asha retired this app"));
    // Nobody works on it any more, so nobody is asked for a change.
    expect(text()).not.toContain("Report a problem");
    expect(frame()).toBeNull();
    expect(button("Add Lunch picker").classList.contains("primary")).toBe(false);
    await press("Made in Sales");
    expect(text()).toContain("Retired here (1)");
  });
  it("one that is no longer shared says so, with a way on", async () => {
    await open({ made: "com.gone.app" });
    await until(() => text().includes("This app is not shared here"));
    await press("See all your team’s apps");
    expect(root.querySelector("h1")?.textContent).toBe("Made in Sales");
  });
});

describe("ways in", () => {
  it("from Shared with you, the Library's menu and the command bar", async () => {
    await open({});
    await press("See all the apps your team made");
    expect(params).toEqual({ made: "all" });
    await press("Library");
    await press("More Library actions");
    await press("Made by your team");
    expect(root.querySelector("h1")?.textContent).toBe("Made in Sales");
    expect(madePaletteCommands().map((c) => c.title)).toEqual(["Made in Sales"]);
    expect(runMadeCommand("made.all")).toBe(true);
    expect(hook.core).toHaveBeenCalledWith("library", "made", expect.objectContaining({ made: "all" }));
  });
  it("there is none in a personal workspace, whatever the page was opened with", async () => {
    contexts.value = tree("member", { workspace: "home" });
    await open({ made: "all" });
    expect(root.querySelector(".made-page")).toBeNull();
    await press("More Library actions");
    expect(document.body.textContent).not.toContain("Made by your team");
    expect(madePaletteCommands()).toEqual([]);
    expect(runMadeCommand("made.all")).toBe(false);
  });
});
