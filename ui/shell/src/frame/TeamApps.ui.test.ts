// @vitest-environment happy-dom
// Apps the team works in that are not here, in the shell against a small stand-in for the host: when Home offers them, what a press
// adds, and that "Not now" holds. state/teamApps.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { resetBundledAppsForTest } from "../state/bundledApps";
import { apps, contexts, toasts } from "../state/store";
import { resetActivityForTests } from "../state/teamActivity";
import { addTeamApps, appsMissing, resetTeamAppsForTests } from "../state/teamAppsStore";
import { resetShelfForTests, shelfSheet } from "../state/teamShelf";
import { STARTER_COMMANDS, STARTER_PALETTE_COMMANDS } from "./starterCommands";
import { TeamAppsCard } from "./TeamAppsCard";

const CANVAS = "dev.mini.canvas", COOK = "dev.mini.cookbook", NOTES = "dev.mini.notes";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const host = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, unknown>>, here: [] as string[], installs: [] as unknown[], review: "", refuse: "", catalogs: 0 }));
const appRow = (id: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } });
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string) => {
    await Promise.resolve();
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    return method === "GET" ? { head: 9, entries: host.rooms[name] ?? {} } : { applied: [], rejected: [] };
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}),
    shellApps: async () => host.here.map(appRow),
    catalog: async () => { host.catalogs++; return [[CANVAS, "Canvas"], [COOK, "Cookbook"], [NOTES, "Notes"]].map(([packageId, name]) => ({ packageId, name, version: "1.0.0", source: "local" })); },
    install: async (source: { packageId: string }, scope: unknown) => {
      host.installs.push({ source, scope });
      if (host.refuse === source.packageId) throw new Error("There is no room on this computer.");
      if (host.review === source.packageId) return { status: "review" };
      host.here.push(source.packageId); return { status: "installed" };
    } } };
});

let root: HTMLElement;
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const card = () => root.querySelector<HTMLElement>(".team-apps");
const button = (name: string) => must([...must(card()).querySelectorAll("button")].find((b) => b.textContent === name));
const click = async (name: string) => { await act(async () => { button(name).click(); }); await flush(); };
const show = async (quiet = false) => { await act(async () => { render(h(TeamAppsCard, { quiet }), root); }); await flush(); };
const keep = (app: string, key: string, title: string) => {
  host.rooms.shelf ??= {};
  const pos = Object.keys(host.rooms.shelf).length;
  host.rooms.shelf[discussionEntryId(app, key)] = { value: { v: 1, app, view: "main", key, title, by: "u_ben", byName: "Ben", at: Date.now(), pos }, seq: pos + 1, by: "u_ben", at: Date.now() };
};

beforeEach(async () => {
  localStorage.clear(); resetShelfForTests(); resetActivityForTests(); resetBundledAppsForTest(); resetTeamAppsForTests();
  Object.assign(host, { rooms: {}, here: [NOTES], installs: [], review: "", refuse: "", catalogs: 0 });
  apps.value = [appRow(NOTES)] as never; toasts.value = [];
  contexts.value = {
    active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
    accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }],
  } as never;
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); });

it("offers what the shelf needs, adds it in one press, and goes when it is in", async () => {
  keep(CANVAS, "launch", "Launch plan"); keep(COOK, "soup", "Soup"); keep(NOTES, "read", "Read me");
  await show();
  expect(card()?.querySelector("h2")?.textContent).toBe("Your team works in Canvas and Cookbook here");
  expect(card()?.textContent).toContain("“Launch plan” and 1 more thing open in them.");
  expect(card()?.textContent).not.toMatch(/dev\.mini/);
  await click("Add 2 apps");
  expect(host.installs).toEqual([CANVAS, COOK].map((packageId) => ({ source: { kind: "catalog", from: "local", packageId, version: "1.0.0" }, scope: { kind: "user", trustFirstParty: true } })));
  expect(card()).toBeNull();
  expect(toasts.value.at(-1)).toMatchObject({ text: "Added Canvas and Cookbook", action: "See what the team keeps" });
  toasts.value.at(-1)?.onAction?.();
  expect(shelfSheet.value?.workspaceId).toBe("acc/ws");
});
it("says nothing, and asks nothing of the host, when every app is here", async () => {
  keep(NOTES, "read", "Read me"); await show();
  expect(card()).toBeNull(); expect(host.catalogs).toBe(0);
});
it("says nothing about an app that does not come with Mini", async () => { keep("com.acme.crm", "x", "Accounts"); await show(); expect(card()).toBeNull(); expect(host.catalogs).toBe(1); });
it("leaves an app alone that the person turned off", async () => {
  keep(CANVAS, "launch", "Launch plan"); apps.value = [appRow(NOTES), { ...appRow(CANVAS), enabled: false }] as never;
  await show(); expect(card()).toBeNull();
});
it("is held back while Mini is quiet", async () => { keep(CANVAS, "launch", "Launch plan"); await show(true); expect(card()).toBeNull(); });
it("after Not now stays away here until the team uses another, and the command bar still has it", async () => {
  keep(CANVAS, "launch", "Launch plan"); await show();
  await click("Not now"); expect(card()).toBeNull();
  await act(async () => { render(null, root); }); resetTeamAppsForTests(); await show();
  expect(card()).toBeNull(); expect(appsMissing.value.map((a) => a.name)).toEqual(["Canvas"]);
  const command = must(STARTER_PALETTE_COMMANDS.find((c) => c.name === "teamApps"));
  expect(command.available?.()).toBe(true);
  expect(STARTER_COMMANDS).toHaveProperty("teamApps");
  keep(COOK, "soup", "Soup"); resetShelfForTests(); await act(async () => { render(null, root); }); await show();
  expect(card()?.querySelector("h2")?.textContent).toBe("Your team works in Cookbook here");
});
it("adds what it can and says what it could not", async () => {
  keep(CANVAS, "launch", "Launch plan"); keep(COOK, "soup", "Soup"); host.refuse = COOK; await show();
  await click("Add 2 apps");
  expect(toasts.value.map((t) => t.text)).toEqual(["Added Canvas", "Cookbook could not be added. There is no room on this computer."]);
  expect(toasts.value.at(-1)?.action).toBe("Open the Library");
  expect(card()?.querySelector("h2")?.textContent).toBe("Your team works in Cookbook here"); expect(button("Add Cookbook").disabled).toBe(false);
});
it("two presses are one install", async () => {
  keep(CANVAS, "launch", "Launch plan"); await show();
  await act(async () => { await Promise.all([addTeamApps(), addTeamApps()]); });
  expect(host.installs).toHaveLength(1);
});
