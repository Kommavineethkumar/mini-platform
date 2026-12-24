// @vitest-environment happy-dom
// The Tools surface with views a team shares: Sam's screen here, and Kim's room beside it over the same portal.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { Interpreter } from "../src/core/lang/interp";
import { Session, type Tool } from "../src/core/session";
import { sourceMark, viewKey } from "../src/core/teamViews";
import type { TeamAccess } from "../src/services";
import { openTeamBook } from "../src/teamBook";
import { openTeamPins } from "../src/teamPins";
import { openTeamValue } from "../src/teamValue";
import { openTeamViews, type TeamViews } from "../src/teamViews";
import { App } from "../src/ui/App";
import { Tools } from "../src/ui/Tools";
import { makeProps } from "./surface-fixtures";
import { device, miniItems, portal, teamScope } from "./teamNet";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

const SRC = (title: string) => `defineView({ title: "${title}", priority: 3, when: (v) => Array.isArray(v), build: (v) => list(v) });`;
const own = (id: string, over: Partial<Tool> = {}): Tool => ({ id, title: id, source: SRC(id), enabled: true, ...over });
const ID = "abcdef12", KIM = viewKey("usr_kim", ID);

let net: ReturnType<typeof portal>, kim: TeamViews, current: ReturnType<typeof mount> | undefined;
const ran = vi.spyOn(Interpreter.prototype, "run");
beforeEach(async () => { net = portal(); kim = await openTeamViews(device(teamScope("member", "Kim"), net)); ran.mockClear(); });
afterEach(() => { current?.unmount(); current = undefined; kim.close(); });

async function open({ role = "member" as CollabRole, mine = [own("Mine")], over = {} as Partial<TeamAccess>, whole = false } = {}) {
  const dev = device(teamScope(role, "Sam"), net), items = miniItems();
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f),
    open: () => openTeamBook(device(teamScope(role, "Sam"), portal())), openViews: () => openTeamViews(dev), openPins: () => openTeamPins(dev), openValue: (key) => openTeamValue(dev, key), session: () => new Session(), items, ...over,
  };
  const t = makeProps({ team });
  await t.services.session.loadTools(mine);
  ran.mockClear();
  current = mount(whole ? <App services={t.services} /> : <Tools {...t.props} />);
  await settle();
  return { ...t, session: t.services.session, dev, items, ui: current };
}
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = async (text: string) => { await click(must(button(text), text)); await settle(); };
const more = async (item: string) => { await click(must(current).q('.sf-toolbar [aria-label="More"]')); await click(menuItem(item)); await settle(); };
const row = async (title: string) => { await click(must(current).qa(".sf-tool-title").find((b) => (b.querySelector(".sf-opt-title") ?? b).textContent === title)); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const group = () => must(must(current).q('section[aria-label="Shared with Design"]')).textContent;
const panel = () => must(must(current).q("main")).textContent ?? "";
const type = (el: HTMLElement | null | undefined, value: string) => act(() => { const f = must(el, "field") as HTMLInputElement; f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
const mine = (s: Session, id: string) => must(s.listTools().find((t) => t.id === id), id);
const shares = async (over: object = {}, id = ID) => { await kim.share(id, { title: "Orders", about: "Every order, newest first", source: SRC("Orders"), ...over }); await settle(); };

describe("views in a personal workspace", () => {
  it("show nothing of any of this, and open no room", async () => {
    const openViews = vi.fn();
    const { ui } = await open({ over: { where: () => null, openViews } });
    expect(openViews).not.toHaveBeenCalled();
    await click(ui.q('.sf-toolbar [aria-label="More"]'));
    expect(menuItem("Share with")).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/shared|only you|teammate/i);
  });
});

describe("sharing a view", () => {
  it("shows exactly what goes, sends that on the press and nothing before it", async () => {
    const t = await open({ mine: [own("Mine", { changes: [{ id: "c1", kind: "sort", column: "n", dir: "desc" } as never] })] });
    expect(net.entries.size).toBe(0);
    await more("Share with Design");
    type(dialog()?.querySelector("input"), "Lists");
    const words = must(dialog()).textContent ?? "";
    expect(words).toContain("Everyone in Design can read this view and add a copy of it to their own.");
    expect(words).toContain("The name “Mine” and the script below, as it is");
    expect(words).toContain("Your name, as the person who shared it");
    expect([...must(dialog()).querySelectorAll(".mo-line")].map((l) => l.textContent).join("\n")).toBe(SRC("Mine"));
    expect(net.entries.size).toBe(0);
    await press("Share the view");
    expect(dialog()).toBeNull();
    // What the dialog listed, and nothing beside it: no changes made by talking, no ids of the person's own.
    expect(Object.values(net.live())).toEqual([{ v: 1, title: "Mine", about: "Lists", source: SRC("Mine"), by: "Sam" }]);
    expect(panel()).toContain("Shared with Design. Teammates can add a copy.");
    expect(group()).toContain("MineYou");
    expect(kim.views).toMatchObject([{ title: "Mine", by: "Sam", mine: false }]);
    expect(mine(t.session, "Mine").shareId).toBeTruthy();
    expect(ran).not.toHaveBeenCalled();
  });

  it("stops at what looks like a secret, and says where", async () => {
    await open({ mine: [own("Mine", { source: `${SRC("Mine")}\nconst key = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";` })] });
    await more("Share with Design");
    expect(must(dialog()).textContent).toContain("Line 2 looks like a secret, so this cannot be shared. Take it out first.");
    expect(button("Share the view")?.disabled).toBe(true);
    expect(net.entries.size).toBe(0);
  });

  it("offers a new version after a change, only on a press, and keeps the words about it", async () => {
    const t = await open();
    await more("Share with Design");
    type(dialog()?.querySelector("input"), "Lists");
    await press("Share the view");
    type(t.ui.q(".mo-editor-input"), SRC("Mine too"));
    await press("Save");
    expect(kim.views[0]?.source).toBe(SRC("Mine"));
    expect(panel()).toContain("Your changes are not shared with Design.");
    await press("Share the new version…");
    expect(must(dialog()).querySelector("input")?.value).toBe("Lists");
    await press("Share the new version");
    expect(kim.views).toMatchObject([{ about: "Lists", source: SRC("Mine too") }]);
    expect(kim.views).toHaveLength(1);
  });

  it("stops sharing after a question, and leaves the view itself alone", async () => {
    const t = await open();
    await more("Share with Design");
    await press("Share the view");
    await more("Stop sharing");
    expect(must(dialog()).textContent).toContain("Copies people added stay with them.");
    expect(kim.views).toHaveLength(1);
    await press("Stop sharing");
    expect([kim.views.length, t.session.listTools().length]).toEqual([0, 1]);
    expect(panel()).not.toContain("Shared with Design");
  });

  it("can be had again by the person who shared it, from another device or after deleting it", async () => {
    await open();
    await more("Share with Design");
    await press("Share the view");
    await more("Delete view");
    expect(must(dialog()).textContent).toContain("It stays shared with Design until you stop sharing it.");
    await press("Delete view");
    await row("Mine");
    expect(panel()).toContain("Shared by you with Design.");
    await press("Add a copy");
    expect(must(current).qa(".sf-tool-title").map((b) => b.textContent)).toEqual(["Mine", "MineYou"]);
    await row("Mine");
    expect(panel()).toContain("Turn the view on");
  });

  it("says why it did not go, and the next try is of the same view", async () => {
    const t = await open();
    await more("Share with Design");
    net.refuse(true);
    await press("Share the view");
    expect(must(dialog()).textContent).toContain("Nothing was changed for the team. Check your connection, then try again.");
    const id = mine(t.session, "Mine").shareId;
    net.refuse(false);
    await press("Share the view");
    expect(Object.keys(net.live())).toEqual([viewKey("usr_sam", must(id))]);
  });

  it("closes the question when the team changes under it", async () => {
    const t = await open();
    await more("Share with Design");
    await act(async () => t.dev.setScope({ ...teamScope("member", "Sam", "Research"), key: "w:acc_1/org_1/ws_2", workspaceId: "ws_2" }));
    await settle();
    expect(dialog()).toBeNull();
    expect(net.entries.size).toBe(0);
  });
});

describe("a view a teammate shares", () => {
  it("is read before it is added, and runs only once the person turns their copy on", async () => {
    await shares();
    const t = await open({ mine: [] });
    expect(group()).toContain("OrdersKim");
    expect(panel()).toContain("No views yet");
    await row("Orders");
    expect(panel()).toContain("Shared by Kim. Read the script before you add it. It does not run here.");
    expect(panel()).toContain("Every order, newest first");
    expect(panel()).toContain(SRC("Orders"));
    expect(t.session.listTools()).toEqual([]);

    await press("Add a copy");
    expect(t.session.listTools()).toEqual([{ id: "shared-orders", title: "Orders", source: SRC("Orders"), enabled: false, from: { key: KIM, took: sourceMark(SRC("Orders")) } }]);
    expect(document.activeElement?.textContent).toBe("Orders");
    expect(panel()).toContain("Turn the view on to preview it.");
    expect(group()).toContain("Kim, you have a copy");
    expect(ran).not.toHaveBeenCalled();
    expect(t.session.views.list().some((d) => d.origin === "tool")).toBe(false);

    await click(t.ui.q('button[role="switch"]')); await settle();
    expect(ran).toHaveBeenCalledTimes(1);
    expect(t.session.views.list().some((d) => d.id === "tool:shared-orders")).toBe(true);
  });

  it("gets no more than a view of one's own: no files, no actions, nothing of other views", async () => {
    for (const reach of ["fs", "git", "actions", "fetch", "mini", "window", "document", "inspect", "example", "print", "setTimeout"]) {
      const s = new Session({ fs: {}, git: {}, actions: () => [] });
      const saved = await s.saveTool({ id: "x", title: "x", source: `${reach};\n${SRC("x")}`, enabled: true, from: { key: KIM, took: "" } });
      expect(saved, reach).toMatchObject({ enabled: false, error: expect.stringContaining(reach) });
    }
  });

  it("offers a newer version and never takes it by itself, and says what it replaces", async () => {
    await shares();
    const t = await open({ mine: [own("shared-orders", { title: "My orders", source: SRC("Orders"), from: { key: KIM, took: sourceMark(SRC("Orders")) } })] });
    await shares({ source: SRC("Orders v2") });
    expect(mine(t.session, "shared-orders").source).toBe(SRC("Orders"));
    expect(panel()).toContain("Kim shared a newer version of this view.");
    expect(group()).toContain("Kim, newer version");
    await press("See it");
    expect(panel()).toContain("Your copy is on, so the new script is used at once.");
    expect(panel()).not.toContain("replaces what you changed");
    expect(ran).not.toHaveBeenCalled();
    await press("Update my copy");
    // The person's own name for it stays.
    expect(mine(t.session, "shared-orders")).toMatchObject({ title: "My orders", source: SRC("Orders v2"), enabled: true });

    type(t.ui.q(".mo-editor-input"), SRC("Changed by me"));
    await shares({ source: SRC("Orders v3") });
    await press("See it");
    expect(panel()).toContain("Taking it replaces what you changed in yours.");
    await press("Replace my copy");
    expect((t.ui.q(".mo-editor-input") as HTMLTextAreaElement).value).toBe(SRC("Orders v3"));
  });

  it("never takes a script that changed since it was read", async () => {
    await shares();
    const t = await open();
    await row("Orders");
    await shares({ source: SRC("Swapped") });
    expect(panel()).toContain("Kim changed this view while you were reading.");
    expect(panel()).toContain(SRC("Orders"));
    expect(panel()).not.toContain("Swapped");
    await press("Add a copy");
    expect(mine(t.session, "shared-orders").source).toBe(SRC("Orders"));
    expect(panel()).toContain("Kim shared a newer version of this view.");
    await press("See it");
    expect(panel()).toContain(SRC("Swapped"));
  });

  it("leaves the copy alone when it is no longer shared", async () => {
    await shares();
    const t = await open({ mine: [own("shared-orders", { source: SRC("Orders"), from: { key: KIM, took: sourceMark(SRC("Orders")) } })] });
    await row("Orders");
    await act(async () => { await kim.stop(KIM); });
    await settle();
    expect(panel()).toContain("That view is no longer shared");
    await press("Close");
    expect(t.session.listTools()).toHaveLength(1);
    expect(panel()).not.toContain("newer version");
  });

  it("is taken off the list by who looks after the team, for when its owner has left", async () => {
    await shares();
    await open(); await row("Orders");
    expect(button("Stop sharing…")).toBeUndefined();
    must(current).unmount();
    await open({ role: "owner" }); await row("Orders");
    await press("Stop sharing…"); await press("Stop sharing");
    expect(kim.views).toEqual([]);
  });

  it("lets a viewer add a copy, and offers nothing that changes the team's", async () => {
    await shares();
    const t = await open({ role: "viewer" });
    expect(group()).toContain("You can add these to your own views. Your access is view only.");
    await click(t.ui.q('.sf-toolbar [aria-label="More"]'));
    expect(menuItem("Share with")).toBeUndefined();
    await row("Orders");
    expect(button("Stop sharing…")).toBeUndefined();
    await press("Add a copy");
    expect(mine(t.session, "shared-orders").enabled).toBe(false);
  });

  it("is named to Mini while it is read, and a view of one's own never is", async () => {
    await shares();
    const { items } = await open();
    expect(items.named).toBeNull();
    await row("Orders");
    expect(items.named).toEqual({ key: KIM, title: "Orders" });
    act(() => items.inform({ available: true, comments: 2, unread: 0, resolved: false }));
    await click(must(current).q('[aria-label="Discuss, 2 messages"]'));
    expect(items.discuss).toHaveBeenCalled();
    await row("Mine");
    expect(items.named).toBeNull();
    expect(items.said.filter(Boolean).map((i) => i?.title)).toEqual(["Orders"]);
  });

  it("opens from a teammate's link, wherever the person is", async () => {
    await shares();
    const { items } = await open({ whole: true });
    act(() => items.link(KIM));
    for (let i = 0; i < 200 && !document.body.textContent?.includes("Shared by Kim"); i++) await settle();
    expect(document.body.textContent).toContain("Shared by Kim. Read the script before you add it.");
    act(() => items.link(viewKey("usr_kim", "gone5678")));
    await settle();
    expect(document.body.textContent).toContain("That view is no longer shared");
  });

  it("says so when the room cannot be opened, and tries again", async () => {
    await shares();
    let fail = true;
    const dev = device(teamScope("member", "Sam"), net);
    await open({ over: { openViews: async () => { if (fail) throw new Error("no"); return openTeamViews(dev); } } });
    expect(group()).toContain("The shared views could not be opened.");
    fail = false;
    await press("Try again");
    expect(group()).toContain("Orders");
  });
});
