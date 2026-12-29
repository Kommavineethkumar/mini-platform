// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { BUILDER_APP, builderCustomiseRequest, canCustomiseApp, carryOnInBuilder, customiseAppInBuilder } from "../state/builderHook";
import { BUILDER_SOURCE_FORMAT } from "../state/customiseApp";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { readAnew } from "../state/sameRead";
import { apps, contexts, layout, toasts } from "../state/store";
import { BuilderDialog } from "./BuilderDialog";

const TEAM_WS = { id: "acc/team", name: "Design", role: "member", projects: [] };
const makeTree = (team = true, active = team ? { account: "acc", org: "org_1", workspace: "acc/team" } : { workspace: "local:default" }) => ({
  local: [{ id: "local:default", name: "Personal" }],
  accounts: team ? [{ id: "acc", portalUrl: "https://p.example", user: { id: "u1", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [TEAM_WS] }] }] : [],
  active,
}) as never;

const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  enabled: true,
  source: "portal:acc",
  scope: { kind: "org", id: "org_1" },
  manifest: { name, publisher: { id: "acme", name: "Acme" }, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] },
  ...extra,
}) as never;

const SAMPLE_SOURCE = {
  format: BUILDER_SOURCE_FORMAT,
  version: 1,
  appId: "com.acme.standup-a1b2c3",
  appVersion: "1.0.0",
  name: "Team Standup",
  about: "Daily check-in",
  header: { name: "Team Standup", description: "Daily check-in", icon: "check", permissions: ["storage.kv"] },
  html: "<!doctype html><html><body><h1>Standup</h1></body></html>",
};

let root: HTMLElement;
let invoked: { action: string; input: Record<string, unknown>; context: unknown }[];

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  invoked = [];
  apps.value = [row(BUILDER_APP, "Builder"), row("com.acme.standup-a1b2c3", "Team Standup", { customisable: true })];
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
  contexts.value = makeTree(true);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "shellApps").mockResolvedValue([row(BUILDER_APP, "Builder")]);
  vi.spyOn(api, "appSource").mockResolvedValue({ source: SAMPLE_SOURCE });
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string; input: Record<string, unknown>; context: unknown }) => {
    invoked.push(r);
    return { status: "ok", output: { project: "p_custom_1", name: "Team Standup", number: 1 } };
  }) as never);
  vi.spyOn(api, "setActive").mockImplementation((async (c: unknown) => c) as never);
});

afterEach(() => {
  act(() => { builderCustomiseRequest.value = null; render(null, root); });
  root.remove();
  document.body.innerHTML = "";
  localStorage.clear();
  resetOtherWorkspaceForTests();
  readAnew();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  apps.value = [];
  toasts.value = [];
  contexts.value = null;
});

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

describe("CustomiseApp dialog", () => {
  it("copies a shared Portal app into the person's Personal workspace from a Team workspace", async () => {
    const installed = apps.value[1];
    if (!installed) throw new Error("expected installed app");
    expect(canCustomiseApp(installed)).toBe(true);
    expect(customiseAppInBuilder(installed)).toBe(true);

    act(() => { render(h(BuilderDialog, {}), root); });
    await settle();

    expect(document.body.textContent).toContain("Make a copy of Team Standup");
    expect(document.body.textContent).toContain("Personal");
    expect(document.body.textContent).toContain("Design");

    const go = button("Copy to Personal");
    expect(go).toBeDefined();
    act(() => { go?.click(); });
    await settle();

    expect(api.appSource).toHaveBeenCalledWith("com.acme.standup-a1b2c3");
    expect(invoked).toHaveLength(1);
    expect(invoked[0]).toMatchObject({
      action: "builder.app.take.v1",
      context: { workspace: "local:default" },
      input: { name: "Team Standup", html: SAMPLE_SOURCE.html },
    });
    expect(builderCustomiseRequest.value).toBeNull();
    expect(toasts.value.at(-1)?.text).toContain("Team Standup is in Builder in Personal, ready to change.");
  });

  it("hides the workspace choice when only one workspace exists", async () => {
    contexts.value = makeTree(false);
    const installed = apps.value[1];
    if (!installed) throw new Error("expected installed app");
    expect(customiseAppInBuilder(installed)).toBe(true);

    act(() => { render(h(BuilderDialog, {}), root); });
    await settle();

    expect(document.querySelectorAll("label.mini-radio")).toHaveLength(0);
    const go = button("Make a copy");
    expect(go).toBeDefined();
    act(() => { go?.click(); });
    await settle();

    expect(invoked).toHaveLength(1);
    expect(invoked[0]?.context).toEqual({ workspace: "local:default" });
    expect(layout.value.items.some((i) => i.appId === BUILDER_APP && (i.params as { project?: string } | undefined)?.project === "p_custom_1")).toBe(true);
  });

  describe("with its records", () => {
    const APP = "com.acme.standup-a1b2c3";
    const actions = [{ id: `${APP}.repairs.list.v1`, output: { "x-record": { table: "repairs", one: "repair", many: "repairs", title: "name", fields: { name: "text", photo: "file" } } } }, { id: `${APP}.repairs.change-shared.v1`, output: { "x-shared": "k3y9k3y9" } }];
    const manifest = { name: "Team Standup", publisher: { id: "acme", name: "Acme" }, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Team Standup", slots: ["pane"] }], actions };
    const sales = { id: "acc/sales", name: "Sales", role: "member", projects: [] };
    let rooms: Record<string, unknown>, people: { userId: string; name: string }[], policy: unknown;
    const entries = (all: Record<string, unknown>, can = "edit") => ({ head: 1, entries: Object.fromEntries(Object.entries(all).map(([id, value]) => [id, { value, seq: 1, by: "u2", at: 1 }])), made: { can } });
    const radio = (label: string) => [...document.querySelectorAll("label.mini-radio")].find((l) => l.textContent?.startsWith(label))?.querySelector("input") ?? undefined;
    const open = async () => {
      apps.value = [row(BUILDER_APP, "Builder"), row(APP, "Team Standup", { customisable: true, version: "1.2.0", manifest: { ...manifest, actions: actions.map(({ id }) => ({ id })) } })];
      // The list of apps has the ids of the actions only. The whole manifest is asked for.
      vi.spyOn(api, "app").mockResolvedValue({ manifest } as never);
      const tree = makeTree(true) as unknown as { accounts: { orgs: { workspaces: unknown[] }[] }[] };
      tree.accounts[0]?.orgs[0]?.workspaces.push(sales);
      contexts.value = tree as never;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const name = /\/collab\/workspace\/[^/]+\/([^?]+)\?/.exec(String(url))?.[1];
        const body = name ? rooms[name] : /\/members/.test(String(url)) ? { members: people } : /\/policy/.test(String(url)) ? policy : {};
        return typeof body === "number" ? new Response(JSON.stringify({ error: { code: "forbidden", message: "no" } }), { status: body }) : new Response(JSON.stringify(body ?? {}), { status: 200 });
      }));
      const installed = apps.value[1];
      if (!installed) throw new Error("expected installed app");
      customiseAppInBuilder(installed);
      act(() => { render(h(BuilderDialog, {}), root); });
      await settle();
    };
    beforeEach(() => {
      policy = { policy: {} }; people = [];
      rooms = { "k3y9k3y9.sharing": entries({ sharing: { on: true } }), "k3y9k3y9.t-repairs": entries({ r1: { name: "Broken chair", addedBy: "Ben", photo: { id: "f" } }, r2: { name: "Lamp" } }) };
    });

    it("leaves them unless the person takes them, and shows what goes along before the press", async () => {
      await open();
      // The other team of the organisation comes first, and nothing goes along that was not asked for.
      expect(radio("Sales")?.checked).toBe(true);
      expect(radio("Without its records")?.checked).toBe(true);
      expect(document.body.textContent).toContain("All its records");
      act(() => { button("Copy to Sales")?.click(); });
      await settle();
      expect(invoked[0]).toMatchObject({ context: { workspace: "acc/sales" }, input: { name: "Team Standup" } });
      expect(invoked[0]?.input).not.toHaveProperty("records");
      expect(JSON.stringify(invoked[0])).not.toMatch(/Broken chair|Ben/);
    });
    it("takes them when asked, read anew at the press", async () => {
      await open();
      expect(document.body.textContent).toContain("2 repairs");
      act(() => { radio("With its records")?.click(); });
      expect(document.body.textContent).toContain("2 repairs, like “Broken chair”");
      expect(document.body.textContent).toContain("1 file in the records");
      expect(document.body.textContent).toContain("Only you see the copy and its records in Sales");
      rooms["k3y9k3y9.t-repairs"] = entries({ r2: { name: "Lamp" } });
      act(() => { button("Copy to Sales")?.click(); });
      await settle();
      expect(invoked[0]?.input.records).toEqual({ of: { account: "acc", org: "org_1", workspace: "acc/team" }, tables: [{ table: "repairs", rows: [{ id: "r2", name: "Lamp" }] }] });
    });
    it("copies nothing when the records stopped being shown to them meanwhile", async () => {
      await open();
      act(() => { radio("With its records")?.click(); });
      rooms["k3y9k3y9.t-repairs"] = 403;
      act(() => { button("Copy to Sales")?.click(); });
      await settle();
      expect(invoked).toEqual([]);
      expect(document.body.textContent).toContain("Nothing was copied. The shared records are not shown to you, so they can’t go along.");
      expect(radio("With its records")?.disabled).toBe(true);
    });
    it("offers them to nobody who can't see them, and not out of the organisation", async () => {
      await open();
      act(() => { radio("With its records")?.click(); });
      act(() => { radio("Personal")?.click(); });
      await settle();
      expect(radio("With its records")?.disabled).toBe(true);
      expect(radio("Without its records")?.checked).toBe(true);
      expect(document.body.textContent).toContain("Records of a team stay in its organisation.");
      act(() => { builderCustomiseRequest.value = null; });
      policy = { policy: { data: { allowExport: false } } };
      await open();
      expect(document.body.textContent).toContain("Acme doesn’t let records be copied out of a workspace.");
      expect(radio("With its records")?.disabled).toBe(true);
    });
    it("says whom the app itself names, and names a copy beside it differently", async () => {
      people = [{ userId: "u2", name: "Ben Kumar" }];
      vi.mocked(api.appSource).mockResolvedValue({ source: { ...SAMPLE_SOURCE, html: "<!doctype html><html><body><h1>Ask Ben Kumar</h1></body></html>" } } as never);
      await open();
      expect(document.body.textContent).toContain("The app itself names Ben Kumar.");
      act(() => { radio("Design")?.click(); });
      await settle();
      act(() => { button("Make a copy")?.click(); });
      await settle();
      expect(invoked[0]?.input.name).toBe("Team Standup copy");
    });
  });

  it("opens the very app for whoever looks after it, with what its shared records are kept under", async () => {
    contexts.value = makeTree(false);
    vi.mocked(api.appSource).mockResolvedValue({ source: SAMPLE_SOURCE, teamKey: "k3y9k3y9" } as never);
    act(() => { carryOnInBuilder("com.acme.standup-a1b2c3", "Team Standup", "1.0.0"); render(h(BuilderDialog, {}), root); });
    await settle();
    expect(document.body.textContent).toContain("You go on with the same app.");
    act(() => { button("Open in Builder")?.click(); });
    await settle();
    expect(invoked[0]).toMatchObject({ action: "builder.app.take.v1", input: { same: { id: "com.acme.standup-a1b2c3", version: "1.0.0", teamKey: "k3y9k3y9" } } });
    expect(toasts.value.at(-1)?.text).toContain("What you send next reaches everyone who has it.");
  });

  it("goes on in the workspace the person looks at it in, until they pick another", async () => {
    contexts.value = makeTree(true);
    const team = (contexts.value as unknown as { accounts: { id: string; orgs: { id: string; workspaces: { id: string }[] }[] }[] }).accounts[0];
    const here = { account: team?.id, org: team?.orgs[0]?.id, workspace: team?.orgs[0]?.workspaces[0]?.id };
    contexts.value = { ...(contexts.value as object), active: here } as never;
    act(() => { carryOnInBuilder("com.acme.standup-a1b2c3", "Team Standup", "1.0.0"); render(h(BuilderDialog, {}), root); });
    await settle();
    act(() => { button("Open in Builder")?.click(); });
    await settle();
    expect((invoked[0]?.context as { workspace?: string })?.workspace).toBe(here.workspace);
  });

  it("asks for the update first when a newer version is out, so that nothing in it is lost", async () => {
    apps.value = [row(BUILDER_APP, "Builder"), row("com.acme.standup-a1b2c3", "Team Standup", { customisable: true, version: "1.0.0" })];
    act(() => { carryOnInBuilder("com.acme.standup-a1b2c3", "Team Standup", "1.0.3"); render(h(BuilderDialog, {}), root); });
    await settle();
    expect(document.body.textContent).toContain("Update Team Standup first");
    expect(button("Open in Builder")).toBeUndefined();
    expect(invoked).toEqual([]);
  });
});
