// @vitest-environment happy-dom
// The Share window (docs/design/builder-share.md): who gets the app, what goes with it, what is shared now, and how it stops. Nothing
// leaves before the Share press, and the app's records never go with the app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps, layout } from "../../state/store";
import * as made from "../../frame/madeCommands";
import * as builder from "../../state/builderHook";
import { ShareApp } from "./ShareApp";

const ID = "com.asha.lunch";
const pkg = { appId: ID, name: "Team lunch", version: "1.0.2", base64: "UEsDBA==" };
const tree = (role: string) => ({ local: [], accounts: [{ id: "acc", portalUrl: "https://p.example", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/ws_1", name: "Sales", role, projects: [] }] }] }], active: { account: "acc", org: "org_1", workspace: "acc/ws_1" } }) as never;
const alone = { local: [{ id: "personal", name: "Personal" }], accounts: [], active: { workspace: "personal" } } as never;
const PEOPLE = [{ userId: "me", name: "Asha" }, { userId: "u_r", name: "Ravi", email: "r@x" }, { userId: "u_p", name: "Priya", email: "p@x" }];
const listing = (id: string, status: string, over: object = {}) => ({ id, version: "1.0.2", status, scopeKind: "workspace", scopeId: "ws_1", requestedBy: { id: "me" }, requestedAt: 1, ...over });

let mayShare: boolean | undefined, asks: object | undefined;
let root: HTMLElement, versions: object[], members: object[], calls: [string, string, unknown][], shelf: object[] | null, status: string, features: string[];
const onClose = vi.fn(), toast = vi.fn(), publish = vi.fn();
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  mayShare = undefined; asks = undefined; versions = []; members = PEOPLE; calls = []; shelf = []; status = "approved"; features = ["listing.people"];
  apps.value = []; layout.value = { mode: 1, items: [] };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body: unknown) => {
    calls.push([method, path, body]);
    if (path.endsWith("/members")) return { members, ...(mayShare === undefined ? {} : { mayShareAlone: mayShare }) };
    if (path === "health") return { features };
    if (path.startsWith("catalog?")) { if (!shelf) throw new Error("offline"); return { items: shelf }; }
    if (path.startsWith("vibe?")) { if (!asks) throw new Error("not found"); return asks; }
    if (method === "GET") return { versions };
    if (path.endsWith("/unshare")) return { withdrawn: 1, stillSharedBy: [] };
    return { listing: { status } };
  }) as never);
  publish.mockImplementation(async () => ({ listing: { status } }));
  vi.spyOn(api, "publish").mockImplementation(publish as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); apps.value = []; });

const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (t: never = tree("admin")) => { act(() => render(h(ShareApp, { pkg, tree: t, onClose, toast }), root)); await settle(); };
/** The package's fingerprint is worked out first, which takes a few turns: wait for what it says. */
const says = (what: string) => vi.waitFor(async () => { await settle(); expect(text()).toContain(what); });
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const choose = async (label: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label) || x.textContent?.endsWith(label));
  const input = l?.querySelector<HTMLInputElement>("input") ?? (l?.htmlFor ? document.getElementById(l.htmlFor) : null);
  if (!input) throw new Error(`no choice "${label}" in ${text()}`);
  act(() => input.click()); await settle();
};
const changes = () => calls.filter(([m]) => m !== "GET");

it("shares with everyone in one press, and nothing is sent before it", async () => {
  await open();
  expect(text()).toContain("Everyone in Sales");
  expect(text()).toContain("2 people besides you");
  expect(text()).toContain("The app only. This does not share your records");
  expect(text()).toContain("Words and examples written into the app itself go along, so look it over first.");
  expect(publish).not.toHaveBeenCalled();
  expect(changes()).toEqual([]);
  await press("Share"); await says("Shared with everyone in Sales");
  expect(publish).toHaveBeenCalledExactlyOnceWith({ base64: pkg.base64, account: "acc", scope: { kind: "workspace", id: "ws_1" } });
  expect(text()).toContain("in the inbox and the Library");
});

it("once shared, one press goes to the page of the team's apps, when that is the workspace on screen", async () => {
  const run = vi.spyOn(made, "runMadeCommand").mockReturnValue(true);
  await open(); await press("Share"); await says("Shared with everyone in Sales");
  await press("See your team’s apps");
  expect(onClose).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledExactlyOnceWith("made.all");
  act(() => render(null, root));
  await open({ ...(tree("admin") as object), active: { workspace: "personal" } } as never);
  await press("Share"); await says("Shared with everyone in Sales");
  expect(button("See your team’s apps")).toBeUndefined();
});

it("shares with chosen people only, and not before someone is chosen", async () => {
  await open();
  await choose("Only people I choose");
  expect(button("Share")?.disabled).toBe(true);
  expect(text()).not.toMatch(/Asha/);
  await choose("Ravi");
  await press("Share"); await says("Shared with Ravi");
  expect(publish.mock.calls[0]?.[0]).toMatchObject({ people: ["u_r"] });
});

it("reads out how many people a search leaves, and when it leaves nobody", async () => {
  members = [...PEOPLE, ...Array.from({ length: 9 }, (_, i) => ({ userId: `u_${i}`, name: `Person ${i}`, email: `p${i}@x` }))];
  await open(); await choose("Only people I choose");
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Search people"]')!, said = field.closest(".sha-people")!.querySelector('[role="status"]');
  const type = (v: string) => act(() => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
  type("Ravi"); await vi.waitFor(() => expect(said?.textContent).toBe("1 found"), 2000);
  type("zzz"); await vi.waitFor(() => expect(said?.textContent).toBe("Nobody here matches that."), 2000);
});

it("a member shares without asking where the Portal lets them", async () => {
  mayShare = true;
  await open(tree("member"));
  expect(text()).not.toContain("says yes before anyone gets it");
  await press("Share"); await says("Shared with everyone in Sales");
});

it("a person who is not an admin asks where the Portal wants that, and hears that it waits", async () => {
  status = "pending";
  await open(tree("member"));
  expect(text()).toContain("An admin of Sales says yes before anyone gets it.");
  const told = vi.spyOn(builder, "tellBuilderSent");
  await press("Ask to share"); await says("Waiting for an admin");
  // Builder makes another version from now on: this one can no longer change.
  expect(told).toHaveBeenCalledExactlyOnceWith(ID, "1.0.2", "asked");
  expect(text()).not.toContain("Shared with");
});

it("says what is shared now, sends a newer version to the same people, and stops", async () => {
  versions = [{ version: "1.0.1", sha256: "old", listings: [{ ...listing("l1", "approved", { people: [{ id: "u_r", name: "Ravi" }] }), version: "1.0.1" }] }];
  await open();
  expect(text()).toContain("Shared with Ravi");
  expect(text()).toContain("They have an earlier version.");
  await press("Send this version"); await says("New version sent");
  expect(publish.mock.calls[0]?.[0]).toMatchObject({ people: ["u_r"] });
  act(() => render(null, root));
  await open();
  await press("Stop sharing");
  expect(text()).toContain("People who added it keep their copy, with their own records.");
  expect(changes()).toEqual([]);
  await press("Stop sharing");
  expect(changes()).toEqual([["POST", `packages/${ID}/unshare`, { scopeKind: "workspace", scopeId: "ws_1" }]]);
  expect(text()).toContain("Sharing stopped");
});

it("with nothing new to send, the one press left is Done", async () => {
  versions = [{ version: "1.0.2", sha256: "x", listings: [listing("l1", "approved")] }];
  await open();
  expect(text()).toContain("They can get this version.");
  await press("Done");
  expect(onClose).toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it("a waiting request can be taken back, and an admin's no is told with its reason", async () => {
  versions = [{ version: "1.0.2", sha256: "x", listings: [listing("l1", "pending")] }];
  await open(tree("member"));
  expect(text()).toContain("You asked to share it with everyone in Sales.");
  versions = [{ version: "1.0.2", sha256: "x", listings: [listing("l0", "rejected", { note: "Use the team colours" })] }];
  await press("Take it back");
  expect(changes()).toEqual([["POST", "listings/l1/withdraw", {}]]);
  expect(text()).toContain("An admin said no");
  expect(text()).toContain("Use the team colours");
});

it("records are a choice of their own: sharing the app opens the app's own question, and says who would see them", async () => {
  apps.value = [{ id: ID, enabled: true, scope: { kind: "user" }, manifest: { id: ID, name: "Team lunch", views: [{ id: "main", title: "Main", slots: ["pane"] }], actions: [{ id: `${ID}.lunch.change-shared.v1` }], capabilities: [] } }] as never;
  await open();
  expect(text()).toContain("Everyone starts with their own.");
  await choose("Only people I choose"); await choose("Ravi");
  await choose("The app and its records");
  expect(text()).toContain("Everyone in Sales who has the app then sees and changes the same ones, not only the people you chose.");
  await press("Share"); await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(publish).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(publish.mock.calls)).not.toContain("record");
  expect(layout.value.items.find((i) => i.appId === ID)?.params).toEqual({ shareRecords: expect.any(Number) });
});

it("a newer version of an app that is shared does not say its records are not: they may well be", async () => {
  apps.value = [{ id: ID, enabled: true, scope: { kind: "user" }, manifest: { id: ID, name: "Team lunch", views: [{ id: "main", title: "Main", slots: ["pane"] }], actions: [{ id: `${ID}.lunch.change-shared.v1` }], capabilities: [] } }] as never;
  versions = [{ version: "1.0.1", sha256: "old", listings: [{ ...listing("l1", "approved"), version: "1.0.1" }] }];
  await open();
  expect(text()).toContain("Records you already share in the app stay shared.");
  expect(text()).not.toContain("Everyone starts with their own.");
});

it("alone, it gives the app as a file and shares with nobody", async () => {
  const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
  await open(alone);
  expect(text()).toContain("Share Team lunch as a file");
  // Nothing about a team to someone who has none.
  expect(text()).not.toMatch(/outside|workspace/);
  expect([...document.querySelectorAll(".sha-list li")].map((l) => l.textContent)).toEqual([
    "Press Save the file. You get Team lunch.minipkg in your downloads.", "Send that file to the person, for example by mail or chat.",
    "In their Mini, they open Library, press More, then Install from file, and choose it.",
  ]);
  expect(text()).toContain("Your records are not in the file. Words written into the app itself are, so look the app over first.");
  expect(text()).toContain("A file you have sent cannot be taken back.");
  expect(document.querySelector('p[role="status"]')?.textContent).toBe("");
  await press("Save the file");
  expect(document.querySelector('p[role="status"]')?.textContent).toBe("Team lunch.minipkg is in your downloads. Now send it to the person.");
  expect(saved).toHaveBeenCalledTimes(1);
  expect((saved.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe("Team lunch.minipkg");
  expect(calls).toEqual([]);
});

it("in a team, the file is one press away, says who it is for, and goes back", async () => {
  await open();
  await press("Send as a file");
  expect(text()).toContain("Share Team lunch as a file");
  expect(text()).toContain("For someone who is not in Sales. Anyone who has Mini can add the app from a file.");
  expect(text()).toContain("Your records are not in the file, and nothing else from Sales is.");
  expect(publish).not.toHaveBeenCalled();
  await press("Back");
  expect(text()).toContain("Who gets it");
});

it("a workspace with nobody else in it says so", async () => {
  members = PEOPLE.slice(0, 1);
  await open();
  expect(text()).toContain("You are the only one in Sales");
  expect(button("Share")).toBeUndefined();
});

it("a Portal that cannot keep an app to chosen people does not offer it, so nobody else gets the app by mistake", async () => {
  features = [];
  await open();
  expect(text()).toContain("Everyone in Sales");
  expect(text()).not.toContain("Only people I choose");
});

const CLEAR = { verdict: "clear", style: { id: "house", name: "House style" }, items: [{ rule: "One main button on a screen", state: "ok", by: "measured" }] };
const LOOK = { verdict: "look", style: { id: "house", name: "House style" }, items: [{ rule: "One main button on a screen", state: "off", why: "Two buttons are filled.", where: "Save", by: "model" }] };
const MAKER = { check: { mode: "maker" }, decides: true };
const reads = (result: object | Error) => vi.spyOn(api, "vibeCheck").mockImplementation(async () => { if (result instanceof Error) throw result; return { sha256: "x", result }; });

it("a place that asks for a vibe check has the app read, and the yes goes with what it found", async () => {
  asks = MAKER; const check = reads(CLEAR);
  await open();
  expect(check).toHaveBeenCalledExactlyOnceWith({ account: "acc", scope: { kind: "workspace", id: "ws_1" }, pkg: pkg.base64 });
  expect(text()).toContain("Vibe check"); expect(text()).toContain("Clear"); expect(text()).toContain("Checked against House style.");
  await press("Share"); await says("Shared with everyone in Sales");
  expect(publish.mock.calls[0]?.[0]).toMatchObject({ vibe: { result: CLEAR, confirmed: true } });
});

it("nothing can be shared while the app is still being read", async () => {
  asks = MAKER; vi.spyOn(api, "vibeCheck").mockImplementation(() => new Promise(() => {}));
  await open();
  expect(text()).toContain("Reading the app against the style here…");
  expect(button("Share")?.disabled).toBe(true);
});

it("something to look at is shown first, and the person can still share it and say why", async () => {
  asks = MAKER; reads(LOOK);
  await open();
  expect(text()).toContain("Two buttons are filled.");
  const why = [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.placeholder.startsWith("Two main buttons"));
  act(() => { if (why) { why.value = "People do both"; why.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Share anyway"); await says("Shared with everyone in Sales");
  expect(publish.mock.calls[0]?.[0]).toMatchObject({ vibe: { result: LOOK, confirmed: true, note: "People do both" } });
});

it("a check that can't run says why, and is never called clear", async () => {
  asks = MAKER; reads(new Error("The vibe check needs Builder."));
  await open();
  expect(text()).toContain("Not checked"); expect(text()).toContain("The vibe check needs Builder."); expect(text()).not.toContain("Clear");
  expect(button("Share anyway")).toBeTruthy();
});

it("where a bot looks first, the window says so and the share waits, also for someone who may share alone", async () => {
  asks = { check: { mode: "bot", bot: "b1", botName: "Taste bot", whenClear: "publish" }, decides: false }; mayShare = true; status = "pending"; const check = reads(CLEAR);
  await open(tree("member"));
  expect(check).not.toHaveBeenCalled();
  expect(text()).toContain("Taste bot checks how it looks and reads first, and shares it when that is clear.");
  await press("Ask to share"); await says("Waiting for Taste bot");
  expect(publish.mock.calls[0]?.[0]).not.toHaveProperty("vibe");
});

it("somebody whose app an admin will look at can check it first", async () => {
  asks = { check: { mode: "admin" }, decides: false }; mayShare = true; status = "pending"; reads(CLEAR);
  await open(tree("member"));
  expect(text()).toContain("An admin of Sales checks how it looks and reads before anyone gets it.");
  await press("Check it yourself first");
  expect(text()).toContain("Clear");
  await press("Ask to share"); await says("Waiting for an admin");
  expect(publish.mock.calls[0]?.[0]).toMatchObject({ vibe: { result: CLEAR, confirmed: true } });
});

it("a version people here already have is not read again when only the people change", async () => {
  asks = MAKER; const check = reads(CLEAR); versions = [{ version: "1.0.2", listings: [listing("l1", "approved")] }];
  await open();
  expect(check).not.toHaveBeenCalled(); expect(text()).not.toContain("Vibe check");
});

const PASS = { check: { mode: "maker", mustPass: true }, decides: true };
const withBuilder = () => { vi.spyOn(builder, "builderInstalled").mockReturnValue(true); return vi.spyOn(builder, "fixVibeInBuilder").mockReturnValue(true); };

it("where only apps that pass are shared, an admin has no way past what the check found, and Builder fixes it", async () => {
  asks = PASS; reads(LOOK); const opened = withBuilder();
  await open();
  expect(text()).toContain("Only apps that pass can be shared in Sales."); expect(text()).toContain("Two buttons are filled.");
  expect(button("Share")).toBeUndefined(); expect(button("Share anyway")).toBeUndefined();
  expect(text()).not.toContain("Why it is different");
  await press("Fix it in Builder");
  expect(opened).toHaveBeenCalledExactlyOnceWith(pkg.appId);
  expect(publish).not.toHaveBeenCalled(); expect(onClose).toHaveBeenCalled();
});

it("one that could not be checked is not shared there either, and can be checked again", async () => {
  asks = PASS; const check = reads(new Error("Your model is not set up yet."));
  await open();
  expect(button("Share anyway")).toBeUndefined();
  reads(CLEAR); await press("Check again");
  expect(check).toHaveBeenCalled(); expect(text()).not.toContain("Only apps that pass");
  await press("Share"); await says("Shared with everyone in Sales");
});

it("a bot sent it back: the window says so, and offers the fix for that version", async () => {
  asks = { check: { mode: "bot", bot: "b1", botName: "Taste bot", whenClear: "publish", mustPass: true }, decides: false }; mayShare = true; const opened = withBuilder();
  const back = (version: string) => listing("l1", "rejected", { version, decidedAt: 2, note: "It does not pass the vibe check: One main button", vibe: { check: { mode: "bot", botName: "Taste bot", mustPass: true }, held: "failed", checks: [{ ...LOOK, kind: "bot", botName: "Taste bot" }] } });
  versions = [{ version: "1.0.2", listings: [back("1.0.2")] }];
  await open(tree("member"));
  expect(text()).toContain("Taste bot sent it back"); expect(text()).not.toContain("An admin said no");
  expect(text()).toContain("What does not pass comes back to you.");
  await press("Fix it in Builder");
  expect(opened).toHaveBeenCalledExactlyOnceWith(pkg.appId);
});

// An app nobody else should see (docs/design/builder-share.md): the person's own account keeps it, for the other computers they sign in on.
const mine = (over: object = {}) => ({ id: "l_me", version: "1.0.2", status: "approved", scopeKind: "user", scopeId: "me", requestedBy: { id: "me" }, requestedAt: 1, ...over });

it("puts an app on the person's own other computers, for nobody else, and only at the press there", async () => {
  await open();
  await press("Put it on your other computers");
  expect(text()).toContain("Team lunch on your other computers");
  expect(text()).toContain("Sign in to Mini there as a@x, and the Library has it at the top. Nobody else finds it.");
  expect(publish).not.toHaveBeenCalled();
  versions = [];
  publish.mockImplementation(async () => { versions = [{ version: "1.0.2", listings: [mine()] }]; return { listing: { status: "approved" } }; });
  await press("Put it there"); await says("open the Library. It is at the top.");
  expect(publish).toHaveBeenCalledExactlyOnceWith({ base64: pkg.base64, account: "acc", scope: { kind: "user", id: "me" } });
  expect(text()).toContain("They can get this version.");
  await press("Take it off"); await says("no longer find it");
  expect(changes()).toEqual([["POST", "listings/l_me/withdraw", {}]]);
});

it("says when the other computers have an earlier version, and sends this one", async () => {
  versions = [{ version: "1.0.1", listings: [mine({ version: "1.0.1" })] }];
  await open(); await press("Put it on your other computers");
  expect(text()).toContain("They have an earlier version. This one is not sent yet.");
  await press("Send this version"); await says("offered this version as an update");
});

it("someone alone in their workspace can still have it on their own computers; what is shared here is there already; signed in nowhere, it is not offered", async () => {
  members = PEOPLE.slice(0, 1);
  await open();
  expect(button("Put it on your other computers")).toBeDefined();
  act(() => render(null, root)); members = PEOPLE; versions = [{ version: "1.0.2", listings: [listing("l1", "approved")] }];
  await open();
  expect(text()).toContain("Shared with everyone in Sales");
  expect(button("Put it on your other computers")).toBeUndefined();
  act(() => render(null, root));
  await open(alone);
  expect(button("Put it on your other computers")).toBeUndefined();
});

// Another app has the name already.
const listed = (packageId: string, by: string, over: object = {}) => ({ packageId, name: "Team  LUNCH", description: "Who eats what on Friday.", scopeKind: "workspace", scopeId: "ws_1", publisher: { id: `u_${by}`, name: by }, ...over });
const taken = "already";

it("says so before the press when an app here has the name, and shares under it all the same", async () => {
  shelf = [listed("com.priya.lunch", "Priya")];
  await open();
  expect(text()).toContain("Priya already shares an app called Team lunch here");
  expect(text()).toContain("Who eats what on Friday.");
  expect(calls.find(([, path]) => path.startsWith("catalog?"))?.[1]).toBe("catalog?org=org_1&workspace=ws_1");
  // Made somewhere else, so there is nothing here to change its name with.
  expect(button("Change the name")).toBeUndefined();
  await press("Share"); await says("Shared with everyone in Sales");
  expect(publish).toHaveBeenCalledOnce();
});

it("goes to the app that has the name, on the page of the team's apps", async () => {
  shelf = [listed("com.priya.lunch", "Priya")];
  const one = vi.spyOn(made, "openMadeApp").mockReturnValue("pane");
  await open(); await press("See that app");
  expect(onClose).toHaveBeenCalledOnce();
  expect(one).toHaveBeenCalledExactlyOnceWith("com.priya.lunch");
  expect(publish).not.toHaveBeenCalled();
});

it("goes to all of the team's apps when several have the name, and nowhere when another workspace is on screen", async () => {
  shelf = [listed("com.priya.lunch", "Priya"), listed("com.ravi.lunch", "Ravi")];
  const run = vi.spyOn(made, "runMadeCommand").mockReturnValue(true);
  await open();
  expect(text()).toContain("2 apps here are already called Team lunch");
  await press("See them");
  expect(run).toHaveBeenCalledExactlyOnceWith("made.all");
  act(() => render(null, root));
  await open({ ...(tree("admin") as object), active: { workspace: "personal" } } as never);
  expect(text()).toContain("2 apps here are already called Team lunch");
  expect(button("See them")).toBeUndefined();
});

it("takes the person to change the name in Builder, where the app is made", async () => {
  shelf = [listed("com.me.lunch", "me", { publisher: { id: "me", name: "Asha" } })];
  vi.spyOn(builder, "builderInstalled").mockReturnValue(true); vi.spyOn(builder, "hasLocalHome").mockReturnValue(true);
  const rename = vi.spyOn(builder, "renameToShare").mockReturnValue(true);
  await open();
  expect(text()).toContain("You already share another app called Team lunch here");
  await press("Change the name");
  expect(rename).toHaveBeenCalledExactlyOnceWith(ID);
  expect(onClose).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
});

it("says nothing for a name of its own, an app's next version, one asked for already, or a list it cannot read", async () => {
  const quiet = async () => { await open(); expect(text()).toContain("Who gets it"); expect(text()).not.toContain(taken); act(() => render(null, root)); };
  shelf = [listed("com.priya.lunch", "Priya", { name: "Team dinner" }), listed("com.priya.old", "Priya", { retired: { at: 1 } }), listed("com.shop.lunch", "Shop", { scopeKind: "public" })];
  await quiet();
  shelf = [listed("com.priya.lunch", "Priya"), listed(ID, "me")];
  await quiet();
  shelf = null;
  await quiet();
  shelf = [listed("com.priya.lunch", "Priya")]; versions = [{ version: "1.0.2", listings: [listing("l1", "pending")] }];
  await quiet();
});

it("says when Mini's own app has the name", async () => {
  apps.value = [{ id: "dev.mini.lunch", firstParty: true, enabled: true, scope: { kind: "local" }, manifest: { name: "Team lunch" } }] as never;
  await open();
  expect(text()).toContain("Mini has its own app called Team lunch");
  expect(button("See that app")).toBeUndefined();
});
