// @vitest-environment happy-dom
// Move or copy an app to another workspace (docs/design/builder-carry.md): Builder is told only yes or no, the window says what goes and what
// stays, and nothing leaves before the press.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { BUILDER_APP, builderCarryRequest } from "../state/builderHook";
import type { CarryParcel } from "../state/carryApp";
import { labProjects } from "../state/labSignals";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { projectsKey } from "../state/projectsStore";
import { apps, contexts, layout, toasts } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { BuilderDialog } from "./BuilderDialog";
import { CARRY_COMMAND, wireCarryBuilder } from "./carryBuilder";

const GARDEN = { id: "acc/g", name: "Garden", role: "admin", projects: [] }, YARD = { id: "acc/y", name: "Yard", role: "admin", projects: [] };
const tree = (workspaces: object[]) => ({ local: [{ id: "local:home", name: "Home" }], accounts: workspaces.length ? [{ id: "acc", portalUrl: "https://p.example", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces }] }] : [], active: { workspace: "local:home" } }) as never;
const parcel: CarryParcel = { project: "p1", name: "Tally", about: "", picture: "", header: { name: "Tally" }, html: "<h1>x</h1>", number: 5, version: "a".repeat(64), keeps: true, uses: ["board.cards.list.v1"], fromTeam: false, shown: false };
const row = (id: string, name: string, enabled = true, actions: string[] = []) => ({ id, enabled, scope: { kind: "user" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }], actions: actions.map((a) => ({ id: a })) } }) as never;

let root: HTMLElement, there: never[], copies: object[], fail: string | null, asked: Record<string, unknown>[], taken: { input: Record<string, unknown>; context: unknown }[];
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  there = [row(BUILDER_APP, "Builder"), row("dev.mini.board", "Board")]; copies = []; fail = null; taken = []; asked = [];
  apps.value = [row(BUILDER_APP, "Builder"), row("dev.mini.board", "Board", true, ["board.cards.list.v1"])];
  layout.value = { mode: 1, items: [] }; toasts.value = []; contexts.value = tree([GARDEN]);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "shellApps").mockImplementation(async () => there);
  vi.spyOn(api, "policyIn").mockImplementation((async () => ({ policy: null })) as never);
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string; input: Record<string, unknown>; context: unknown }) => {
    if (r.action === "builder.app.copies.v1") { asked.push(r.input); return { status: "ok", output: { copies } }; }
    taken.push({ input: r.input, context: r.context });
    if (fail) throw new Error(fail);
    return { status: "ok", output: { project: "new1", name: "Tally", number: 1 } };
  }) as never);
});
afterEach(() => { act(() => { builderCarryRequest.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; localStorage.clear(); labProjects.value = false; resetOtherWorkspaceForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; toasts.value = []; contexts.value = null; });

const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (over: Partial<CarryParcel> = {}) => { act(() => { builderCarryRequest.value = { parcel: { ...parcel, ...over }, from: "local:home" }; render(h(BuilderDialog, {}), root); }); await settle(); };
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const choose = async (label: string) => {
  const input = [...document.querySelectorAll("label.mini-radio")].find((x) => x.textContent?.startsWith(label))?.querySelector("input");
  if (!input) throw new Error(`no choice "${label}" in ${text()}`);
  act(() => input.click()); await settle();
};

describe("the window", () => {
  it("says what goes and what stays, and copies in one press when there is one place", async () => {
    await open();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Move or copy Tally to another workspace");
    for (const words of ["Garden", "Acme", "The app as it is now, version 5", "What people put in it", "Only you see it in Garden, until you show it to the team."]) expect(text()).toContain(words);
    expect(taken).toEqual([]);
    await press("Copy to Garden");
    expect(taken).toMatchObject([{ context: { account: "acc", org: "org_1", workspace: "acc/g" }, input: { name: "Tally", html: "<h1>x</h1>", from: { workspace: "local:home", app: "p1", number: 5 } } }]);
    expect(taken[0]?.input).not.toHaveProperty("onto");
    expect(builderCarryRequest.value).toBeNull();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Tally is in Garden too.", action: "Undo", undo: true, second: { label: "Open it there" } });
  });
  it("asks which one where there are several, and chooses none by itself", async () => {
    contexts.value = tree([GARDEN, YARD]);
    await open();
    expect(document.querySelectorAll("label.mini-radio input:checked")).toHaveLength(0);
    expect(button("Copy")?.disabled).toBe(true);
    await choose("Yard");
    await press("Copy to Yard");
    expect(taken).toMatchObject([{ context: { workspace: "acc/y" } }]);
  });
  it("offers to bring a copy that is there to this version, or to make another", async () => {
    copies = [{ project: "c1", name: "Tally", number: 3, version: "b".repeat(64), changed: true }];
    await open();
    expect(text()).toContain("Garden has a copy from version 3.");
    expect(text()).toContain("It was changed there since.");
    await choose("Make another copy");
    expect(button("Copy to Garden")).toBeTruthy();
    await choose("Bring that copy to version 5");
    await press("Bring it to version 5");
    expect(taken).toMatchObject([{ input: { onto: "c1" } }]);
  });
  it("puts both together in the app it was copied from, and says to try it there", async () => {
    copies = [{ project: "s1", name: "Tally", number: 1, version: "b".repeat(64), changed: true, news: true, now: 6, at: "c".repeat(64), source: true, both: true }];
    await open({ origin: { workspace: "acc/g", app: "s1" }, took: [{ workspace: "acc/g", app: "s1", number: 1, version: "b".repeat(64), page: "b".repeat(64), time: 1 }, { workspace: "acc/y", app: "q", number: 1, version: "b".repeat(64), page: "b".repeat(64), time: 2 }] });
    expect(asked.at(-1)).toMatchObject({ origin: "s1", took: [{ workspace: "acc/g" }], html: "<h1>x</h1>", version: parcel.version });
    expect(asked.at(-1)?.took).toHaveLength(1);
    expect(text()).toContain("Garden has the app this was copied from.");
    expect(text()).toContain("Try it there before you use it: Mini can’t check that both changes work well together.");
    await press("Put both together");
    expect(taken).toMatchObject([{ context: { workspace: "acc/g" }, input: { onto: "s1", origin: "s1", at: "c".repeat(64), both: true } }]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Tally in Garden has version 1 now.", action: "Undo", undo: true, second: { label: "Open it there" } });
  });
  it("brings the app here to the version there when nothing is new here, and tells Builder to look", async () => {
    const newer = { ...parcel, project: "s1", number: 7, version: "c".repeat(64), html: "<h1>newer</h1>", uses: [] };
    copies = [{ project: "s1", name: "Tally", number: 1, version: "b".repeat(64), changed: true, news: false, now: 7, at: newer.version, source: true, newer }];
    const got: Record<string, unknown>[] = [];
    const r = registerFrame({ itemId: "b-1", appId: BUILDER_APP, win: { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    markReady(r.ctx);
    await open({ origin: { workspace: "acc/g", app: "s1" } });
    expect(text()).toContain("The app as it is in Garden, version 7");
    await press("Bring this app to version 7");
    expect(taken).toMatchObject([{ context: { workspace: "local:home" }, input: { html: "<h1>newer</h1>", from: { workspace: "acc/g", app: "s1", number: 7 }, onto: "p1", at: parcel.version } }]);
    expect(got).toContainEqual(expect.objectContaining({ name: CARRY_COMMAND, args: expect.objectContaining({ look: true }) }));
    r.unregister();
    // Not while Builder is making a change to it.
    await open({ origin: { workspace: "acc/g", app: "s1" }, busy: true });
    expect(button("Bring this app to version 7")?.disabled).toBe(true);
    expect(text()).toContain("Builder is still making a change to this app.");
  });
  it("leaves the newer version where it is when it may not be taken out of that workspace, asked again at the press", async () => {
    const newer = { ...parcel, project: "s1", number: 7, version: "c".repeat(64), html: "<h1>newer</h1>", uses: [] };
    copies = [{ project: "s1", name: "Tally", number: 1, version: "b".repeat(64), changed: true, news: false, now: 7, at: newer.version, source: true, newer }];
    const policy = vi.spyOn(api, "policyIn"), admin = contexts.value, viewer = tree([{ ...GARDEN, role: "viewer" }]);
    for (const [who, rules, words] of [
      [viewer, async () => ({ policy: null }), "Only people who can change things in Garden can take an app out of it."],
      [admin, async () => ({ policy: { data: { allowExport: false } } }), "Acme doesn’t let work be taken out of a workspace."],
      [admin, async () => { throw new Error("offline"); }, "Mini couldn’t check what Acme allows. Close this and try again."],
    ] as const) {
      contexts.value = who; policy.mockImplementation(rules as never);
      await open({ origin: { workspace: "acc/g", app: "s1" } });
      expect(text()).toContain(words);
      expect(text()).not.toContain("Bring this app to version 7");
      expect(button("Copy to Garden")?.disabled).toBe(false);
      act(() => { builderCarryRequest.value = null; });
    }
    contexts.value = admin; policy.mockImplementation((async () => ({ policy: null })) as never);
    await open({ origin: { workspace: "acc/g", app: "s1" } });
    policy.mockImplementation((async () => ({ policy: { data: { allowExport: false } } })) as never);
    await press("Bring this app to version 7");
    expect(taken).toEqual([]);
    expect(text()).toContain("Acme doesn’t let work be taken out of a workspace.");
    expect(button("Bring this app to version 7")).toBeUndefined();
  });
  it("makes no empty change to a copy that has this version", async () => {
    copies = [{ project: "c1", name: "Tally", number: 5, version: parcel.version, changed: false }];
    await open();
    expect(text()).toContain("Garden has a copy of this version already.");
    await press("Make another copy");
    expect(taken[0]?.input).not.toHaveProperty("onto");
  });
  it("says so when an app it works with is off there, and copies all the same", async () => {
    there = [row(BUILDER_APP, "Builder"), row("dev.mini.board", "Board", false)];
    await open();
    expect(text()).toContain("It works with Board, which is off in Garden. That part waits until Board is on.");
    expect(button("Copy to Garden")?.disabled).toBe(false);
  });
  it("has nothing to press while Builder is off there", async () => {
    there = [row(BUILDER_APP, "Builder", false)];
    await open();
    expect(text()).toContain("Builder is off in Garden. Turn it on there to move or copy this app.");
    expect(button("Copy to Garden")).toBeUndefined();
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it("stays open and says why when it fails, and can be pressed again", async () => {
    await open();
    fail = "Builder couldn't save the copy.";
    await press("Copy to Garden");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Builder couldn't save the copy.");
    expect(builderCarryRequest.value).not.toBeNull();
    expect(toasts.value).toEqual([]);
    fail = null;
    await press("Copy to Garden");
    expect(builderCarryRequest.value).toBeNull();
  });
  it("goes away when the window goes to another workspace", async () => {
    await open();
    await act(async () => { contexts.value = { ...(tree([GARDEN]) as object), active: { account: "acc", org: "org_1", workspace: "acc/g" } } as never; });
    expect(builderCarryRequest.value).toBeNull();
  });
});

describe("into a project there (Labs, Projects)", () => {
  const file = (over = {}) => JSON.stringify({ v: 1, projects: [{ id: "pj_abcdefgh", name: "Spring", color: "blue", apps: [], items: [], openedAt: 1, createdAt: 1 }], ...over });
  const pick = async (value: string) => { const s = document.querySelector("select"); if (!s) throw new Error("no select"); act(() => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
  it("puts the copy in the chosen one, in that workspace's own file", async () => {
    labProjects.value = true; localStorage.setItem(projectsKey("acc/g"), file());
    await open();
    await pick("pj_abcdefgh");
    await press("Copy to Garden");
    expect(JSON.parse(localStorage.getItem(projectsKey("acc/g")) ?? "{}").projects[0].items).toMatchObject([{ appId: BUILDER_APP, id: "app:new1", kind: "item", title: "Tally" }]);
    expect(localStorage.getItem(projectsKey("local:home"))).toBeNull();
  });
  it("offers none with the lab off, or from a file a newer Mini wrote, which it never changes", async () => {
    localStorage.setItem(projectsKey("acc/g"), file());
    await open();
    expect(document.querySelector("select")).toBeNull();
    act(() => { builderCarryRequest.value = null; });
    labProjects.value = true; localStorage.setItem(projectsKey("acc/g"), file({ v: 9 }));
    await open();
    expect(document.querySelector("select")).toBeNull();
    await press("Copy to Garden");
    expect(localStorage.getItem(projectsKey("acc/g"))).toBe(file({ v: 9 }));
  });
});

describe("Builder is told that there is another workspace", () => {
  const listen = (appId: string) => {
    const got: Record<string, unknown>[] = [];
    const r = registerFrame({ itemId: `${appId}-1`, appId, win: { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    markReady(r.ctx);
    return { r, args: () => got.filter((m) => m.name === CARRY_COMMAND).map((m) => m.args) };
  };
  it("yes or no and nothing more, and no other app", () => {
    contexts.value = tree([]);
    wireCarryBuilder();
    const builder = listen(BUILDER_APP), other = listen("com.other.app");
    expect(builder.args()).toEqual([]);
    contexts.value = tree([GARDEN]);
    contexts.value = tree([GARDEN, YARD]);
    contexts.value = tree([]);
    expect(builder.args()).toEqual([{ on: true }, { on: false }]);
    expect(other.args()).toEqual([]);
    builder.r.unregister(); other.r.unregister();
  });
});
