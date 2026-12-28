// @vitest-environment happy-dom
// Moving an app that was made in Builder (docs/design/builder-carry.md, "Moving"), from the press to Undo: the window and its steps, with
// what Builder really does behind them in both workspaces. It is there before it goes from here, and no step that fails loses it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, snapshotSha, withApp } from "../../../../apps/builder/src/core/app/history";
import { sanitize } from "../../../../apps/builder/src/core/app/sanitize";
import { draftOf } from "../../../../apps/builder/src/core/blueprints";
import { copiesOf, type KvAll, parcelHere, takeApp } from "../../../../apps/builder/src/core/carry";
import { movedApps, moveStep } from "../../../../apps/builder/src/core/carryMove";
import { Store } from "../../../../apps/builder/src/core/persist";
import type { Draft, SentTo } from "../../../../apps/builder/src/core/types";
import { api } from "../api/client";
import { BUILDER_APP, builderCarryRequest } from "../state/builderHook";
import { type CarryParcel, readParcel } from "../state/carryApp";
import { readMoves } from "../state/moveWork";
import { labProjects } from "../state/labSignals";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { projectsKey } from "../state/projectsStore";
import { apps, contexts, layout, toasts } from "../state/store";
import { BuilderDialog } from "./BuilderDialog";
import { wireCarryBuilder } from "./carryBuilder";
import { finishCut } from "./carryMove";

const HOME = "local:home", GARDEN = "acc/g", INN = "bcc/i";
const org = (acc: string, name: string, ws: string, wsName: string, role = "admin") => ({ id: acc, portalUrl: "https://p.example", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: `org_${acc}`, name, role: "member", workspaces: [{ id: ws, name: wsName, role, projects: [] }] }] });
const tree = (role = "admin", active: object = { workspace: HOME }) => ({ local: [{ id: HOME, name: "Home" }], accounts: [org("acc", "Acme", GARDEN, "Garden", role), org("bcc", "Beta", INN, "Inn")], active }) as never;
const inGarden = { account: "acc", org: "org_acc", workspace: GARDEN };
const builder = { id: BUILDER_APP, enabled: true, scope: { kind: "user" }, manifest: { name: "Builder", capabilities: [], views: [{ id: "main", title: "Builder", slots: ["pane"] }], actions: [] } } as never;

/** One workspace's Builder. */
const place = () => {
  const kept = new Map<string, unknown>();
  const kv: KvAll = {
    get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); },
    setAll: async (all) => { for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); },
  };
  return { kv, names: async () => (await new Store(kv).projects()).map((p) => p.name), only: async () => { const [p] = await new Store(kv).projects(); return p ? new Store(kv).project(p.id) : undefined; } };
};
type Fault = "before" | "after" | undefined;
const of = (ws: string) => { const p = at[ws]; if (!p) throw new Error(`no workspace ${ws}`); return p; };
let root: HTMLElement, at: Record<string, ReturnType<typeof place>>, faults: Record<string, Fault[]>, log: string[], policy: () => Promise<unknown>;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  at = { [HOME]: place(), [GARDEN]: place(), [INN]: place() }; faults = {}; log = []; policy = async () => ({ policy: null });
  apps.value = [builder]; layout.value = { mode: 1, items: [] }; toasts.value = []; contexts.value = tree();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "shellApps").mockImplementation(async () => [builder]);
  vi.spyOn(api, "policyIn").mockImplementation((() => policy()) as never);
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string; input: Record<string, unknown>; context: { workspace: string } }) => {
    const { kv } = of(r.context.workspace), name = r.action === "builder.app.move.v1" ? String(r.input.step) : r.action.split(".")[2] ?? "";
    const fault = faults[name]?.shift();
    if (fault === "before") throw new Error("The line dropped.");
    log.push(`${name} ${r.context.workspace}`);
    const output = name === "copies" ? await copiesOf(kv, r.input) : name === "take" ? await takeApp(kv, r.input) : name === "parcel" ? await parcelHere(kv, r.input) : await moveStep(kv, r.input);
    // It was done, and only its answer is lost.
    if (fault === "after") throw new Error("The line dropped.");
    return { status: "ok", output };
  }) as never);
});
afterEach(() => { act(() => { builderCarryRequest.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; localStorage.clear(); labProjects.value = false; resetOtherWorkspaceForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; toasts.value = []; contexts.value = null; });

const page = (words: string) => sanitize(`<!doctype html><html><head><title>Tally</title></head><body><h1>${words}</h1></body></html>`).html;
const header = { name: "Tally", description: "Counts things.", icon: "list", permissions: [] };
/** Tally is made in a workspace, and what Builder hands over is what the window gets. `out`: who has a version of it. */
async function make(where = HOME, out?: SentTo[], id = "p1"): Promise<void> {
  const app = await commit(undefined, { html: page("Tally"), header, ask: "A tally", status: "done" }), d = { ...withApp(draftOf("focus"), app), projectId: id, id: `com.acme.${id}`, name: "Tally" };
  const sent: Draft & { projectId: string } = out ? { ...d, id: `org.acme.${id}-a1b2c3`, version: "1.0.2", sent: [{ version: "1.0.2", turn: app.turns[0]?.id ?? "", sha: await snapshotSha(app.html), out }] } : d;
  await new Store(of(where).kv).save(sent);
}
const settle = () => act(async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 0)); });
const text = () => document.body.textContent ?? "";
async function open(from = HOME, over: Partial<CarryParcel> = {}, id = "p1"): Promise<void> {
  const parcel = readParcel({ ...(await parcelHere(of(from).kv, { app: id })) });
  if (!parcel) throw new Error("no parcel");
  act(() => { builderCarryRequest.value = { parcel: { ...parcel, ...over }, from }; render(h(BuilderDialog, {}), root); });
  await settle();
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const choose = async (label: string) => { const x = [...document.querySelectorAll("label.mini-radio")].find((l) => l.textContent?.startsWith(label))?.querySelector("input"); if (!x) throw new Error(`no choice "${label}" in ${text()}`); act(() => x.click()); await settle(); };
const move = async (to = "Garden") => { await choose(to); await press("Move"); };
const said = () => toasts.value.at(-1)?.text;
const undo = async () => { const t = toasts.value.find((x) => x.undo); if (!t?.onAction) throw new Error("nothing to undo"); act(() => t.onAction?.()); await settle(); };
const homeOf = (id: string) => JSON.parse(localStorage.getItem("mini.builder.homes") ?? "{}")[id];
const steps = () => log.filter((l) => !l.startsWith("copies"));
/** The window is closed right after this step: nothing that comes later is done. */
const cutAfter = (step: string) => { const real = vi.mocked(api.invoke).getMockImplementation(); if (!real) throw new Error("nothing answers"); let cut = false; vi.mocked(api.invoke).mockImplementation((async (r: never) => { if (cut) return new Promise(() => {}); const name = (r as { input: { step?: string }; action: string }).input.step ?? (r as { action: string }).action.split(".")[2]; const out = await real(r); if (name === step) { cut = true; return new Promise(() => {}); } return out; }) as never); return () => { vi.mocked(api.invoke).mockImplementation(real); }; };

describe("a move", () => {
  it("says before the press who will see it and what happens here, and puts it there before it goes from here", async () => {
    await make();
    await open();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Move or copy Tally to another workspace");
    expect(button("Move")?.disabled).toBe(true);
    await choose("Garden");
    for (const words of ["Who can see it there", "Only me", "Moving puts the app away here. You can bring it back later from Start in Builder."]) expect(text()).toContain(words);
    await press("Move");
    expect(steps()).toEqual([`take ${GARDEN}`, `parcel ${GARDEN}`, `leave ${HOME}`]);
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([[], ["Tally"]]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Moved “Tally” to Garden.", action: "Undo", undo: true, private: true, second: { label: "Open it there" } });
    expect(readMoves()).toMatchObject({ going: [], moved: [{ app: BUILDER_APP, key: "p1", title: "Tally", from: { workspace: HOME }, to: inGarden }] });
    // Everything it had is kept, to be brought back.
    expect(await movedApps(of(HOME).kv)).toMatchObject([{ app: "p1" }]);
  });
  it("hands on the app that this person's Mini has, so that its next version is the same app, and Undo hands it back", async () => {
    await make(HOME, ["mini"]);
    await open();
    await choose("Garden");
    expect(text()).toContain("The version in your Mini stays, with what is in it. Your next one is published from there.");
    await press("Move");
    expect(steps().at(-1)).toBe(`own ${GARDEN}`);
    expect(await of(GARDEN).only()).toMatchObject({ id: "org.acme.p1-a1b2c3", version: "1.0.2" });
    expect(homeOf("org.acme.p1-a1b2c3")).toMatchObject({ workspace: GARDEN });
    await undo();
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], []]);
    expect(await of(HOME).only()).toMatchObject({ projectId: "p1", id: "org.acme.p1-a1b2c3" });
    expect(homeOf("org.acme.p1-a1b2c3")).toMatchObject({ workspace: HOME });
  });
  it("uses the copy of this version that is there, and Undo leaves that one", async () => {
    await make();
    await open(); await choose("Garden"); await press("Copy to Garden");
    toasts.value = []; log = [];
    await open(); await choose("Garden");
    expect(text()).toContain("Garden has this version already, so moving adds nothing there.");
    await press("Move");
    expect(steps()).toEqual([`parcel ${GARDEN}`, `leave ${HOME}`]);
    expect(await of(GARDEN).names()).toEqual(["Tally"]);
    await undo();
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], ["Tally"]]);
  });
  it("goes back to the workspace it was moved from as the app it was there, with its chat", async () => {
    await make();
    await open(); await move();
    const there = (await of(GARDEN).only())?.projectId ?? "";
    contexts.value = tree("admin", inGarden); toasts.value = [];
    // The way home is a copy: what is in an organisation's workspace is not taken out of it.
    await open(GARDEN, {}, there); await choose("Home");
    expect(text()).toContain("Home still keeps the app this was moved from, with your chat and earlier versions.");
    expect(text()).toContain("Moving would take it out of Acme, so it can only be copied to Home.");
    expect(button("Move")).toBeUndefined();
    await press("Bring it back there");
    expect(await of(HOME).only()).toMatchObject({ projectId: "p1" });
    expect(readMoves().moved).toEqual([]);
  });
});

describe("when a step fails", () => {
  it("there: nothing was moved, the window stays, and the next press makes no second one", async () => {
    await make();
    faults.take = ["after"];
    await open(); await move();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("The line dropped.");
    expect([await of(HOME).names(), toasts.value]).toEqual([["Tally"], []]);
    await press("Move");
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([[], ["Tally"]]);
  });
  it("when it can't be seen there: it stays here too, and says so", async () => {
    await make();
    faults.parcel = ["before"];
    await open(); await move();
    expect(said()).toBe("“Tally” is in Garden now, and still here. The line dropped.");
    expect(await of(HOME).names()).toEqual(["Tally"]);
    expect(readMoves()).toEqual({ going: [], moved: [] });
    await undo();
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], []]);
  });
  it.each(["before", "after"] as const)("when it can't be put away here (%s it was done): it is in both places", async (when) => {
    await make(HOME, ["mini"]);
    faults.leave = [when];
    await open(); await move();
    expect(said()).toContain("is in Garden now, and still here.");
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], ["Tally"]]);
    // Only the one here goes on as the app that Mini has.
    expect((await of(HOME).only())?.id).toBe("org.acme.p1-a1b2c3");
    expect((await of(GARDEN).only())?.id).not.toBe("org.acme.p1-a1b2c3");
    expect(readMoves()).toEqual({ going: [], moved: [] });
  });
  it("when the rest can't be handed on: it moved, and Mini hands it on the next time it starts", async () => {
    await make(HOME, ["mini"]);
    faults.own = ["before", "before"];
    await open(); await move();
    expect(said()).toBe("Moved “Tally” to Garden.");
    expect(readMoves().going).toHaveLength(1);
    await finishCut();
    expect((await of(GARDEN).only())?.id).toBe("org.acme.p1-a1b2c3");
    expect(readMoves().going).toEqual([]);
  });
});

describe("Undo", () => {
  it("after a copy takes only that one away, and out of the project it was put in", async () => {
    await make();
    labProjects.value = true;
    localStorage.setItem(projectsKey(GARDEN), JSON.stringify({ v: 1, projects: [{ id: "pj_abcdefgh", name: "Spring", color: "blue", apps: [], items: [], openedAt: 1, createdAt: 1 }] }));
    await open(); await choose("Garden");
    act(() => { const s = document.querySelector("select"); if (!s) throw new Error("no select"); s.value = "pj_abcdefgh"; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    await press("Copy to Garden");
    const items = () => JSON.parse(localStorage.getItem(projectsKey(GARDEN)) ?? "{}").projects[0].items;
    expect(items()).toHaveLength(1);
    await undo();
    expect([await of(HOME).names(), await of(GARDEN).names(), items()]).toEqual([["Tally"], [], []]);
    expect(toasts.value.filter((t) => !t.undo)).toEqual([]);
  });
  it("keeps the one there when it was changed since, and says so", async () => {
    await make();
    await open(); await move();
    const d = await of(GARDEN).only();
    if (!d?.app) throw new Error("no app");
    await new Store(of(GARDEN).kv).save({ ...d, app: await commit(d.app, { html: page("Changed"), ask: "Bigger", status: "done" }) });
    await undo();
    expect(said()).toBe("It is back here. It was changed or used in Garden, so it stays there too.");
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], ["Tally"]]);
    expect(readMoves().moved).toEqual([]);
  });
  it("brings it back here first: when that fails it is still there, and nothing is taken away", async () => {
    await make();
    await open(); await move();
    faults.back = ["before"]; log = [];
    await undo();
    expect(said()).toBe("The line dropped. It is still in Garden.");
    expect([log, await of(GARDEN).names()]).toEqual([[], ["Tally"]]);
    // And when only the second half fails, it is in both.
    faults.untake = ["before"];
    await undo();
    expect(said()).toBe("It is back here. The line dropped. It is still in Garden.");
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([["Tally"], ["Tally"]]);
  });
});

describe("a window that was closed half-way", () => {
  const closed = async (step: string) => {
    await make(HOME, ["mini"]);
    const reopen = cutAfter(step);
    await open(); await move();
    reopen(); act(() => { builderCarryRequest.value = null; render(null, root); });
    expect(readMoves().going).toHaveLength(1);
  };
  it("after it got there: it is still here, and the next move makes no second one", async () => {
    await closed("take");
    await finishCut();
    expect(await of(HOME).names()).toEqual(["Tally"]);
    await open(); await move();
    expect([await of(HOME).names(), await of(GARDEN).names()]).toEqual([[], ["Tally"]]);
    expect((await of(GARDEN).only())?.id).toBe("org.acme.p1-a1b2c3");
  });
  it("after it left: the one there gets the rest when Mini starts again", async () => {
    await closed("leave");
    expect((await of(GARDEN).only())?.id).not.toBe("org.acme.p1-a1b2c3");
    wireCarryBuilder();
    await settle(); await settle();
    expect((await of(GARDEN).only())?.id).toBe("org.acme.p1-a1b2c3");
    expect(readMoves()).toMatchObject({ going: [], moved: [{ key: "p1" }] });
  });
  it("between the two: it did not leave, and no link says that it did", async () => {
    await closed("parcel");
    // The window had just written down where it goes.
    localStorage.setItem("mini.moves.v1", JSON.stringify({ ...readMoves(), moved: [{ app: BUILDER_APP, key: "p1", title: "Tally", from: { workspace: HOME }, to: inGarden, toKey: "x" }] }));
    await finishCut();
    expect(await of(HOME).names()).toEqual(["Tally"]);
    expect(readMoves()).toEqual({ going: [], moved: [] });
  });
});

describe("where only a copy is right", () => {
  const only = async (words: string) => { expect(text()).toContain(words); expect(button("Move")).toBeUndefined(); expect(button("Copy to Garden") ?? button("Copy to Inn"), text()).toBeTruthy(); };
  it("when other people have it from here", async () => {
    await make(HOME, ["mini", "shared"]);
    await open(); await choose("Garden");
    await only("Other people have this app from here, so it can only be copied. They go on getting your changes from here.");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Copy Tally to another workspace");
  });
  it("when the team here sees it, and when it would leave the organisation", async () => {
    contexts.value = tree("admin", inGarden);
    await make(GARDEN);
    await open(GARDEN, { shown: true }); await choose("Inn");
    await only("Garden sees this app here, so it can only be copied. Stop showing it to the team first to move it.");
    act(() => { builderCarryRequest.value = null; });
    await open(GARDEN); await choose("Inn");
    await only("Moving would take it out of Acme, so it can only be copied to Inn.");
  });
});

describe("who may take it out of a workspace", () => {
  it("not someone who only looks at things there, and not where the organisation says no or can't be asked", async () => {
    await make(GARDEN);
    for (const [role, rules, words] of [
      ["viewer", async () => ({ policy: null }), "Only people who can change things in this workspace can take an app out of it."],
      ["admin", async () => ({ policy: { data: { allowExport: false } } }), "Acme doesn’t let work be taken out of a workspace."],
      ["admin", async () => { throw new Error("offline"); }, "Mini couldn’t check what Acme allows. Close this and try again."],
    ] as const) {
      contexts.value = tree(role, inGarden); policy = rules;
      await open(GARDEN);
      expect(text()).toContain(words);
      expect([button("Move"), button("Copy")]).toEqual([undefined, undefined]);
      act(() => { builderCarryRequest.value = null; });
    }
  });
});
