// @vitest-environment happy-dom
// Links to shared items in the shell: Copy link in a view's options and in the command bar, and the same link pasted into the
// command bar, which names the item where this computer knows it and opens it with its key alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { parseItemLink } from "@mini/types/itemLink";
import { titleOfLink } from "../state/itemLinks";
import { sharedForgot, sharedInfos, sharedRef, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { paletteCommands, runCommand } from "./commands";
import { COPY_LINK } from "./discussionCommands";
import { Palette } from "./Palette";
import { PaneMenu } from "./ViewActions";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));

const CANVAS = "dev.mini.canvas";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const project = { ...team, project: "prj" };
const PANE = { id: "p", appId: CANVAS, viewId: "main", slot: "pane" } as unknown as ViewItem;

let root: HTMLElement;
const copied = vi.fn(async (_text: string) => {});
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const go = (active: object, role = "member") => {
  contexts.value = { active, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", user: { id: "u", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [{ id: "prj", name: "Launch", role }] }] }] }] } as never;
};
const showing = (over: object = {}) => {
  sharedSaid("p", { appId: CANVAS, viewId: "main", key: "Team/Q4 plan", title: "Launch plan", bound: must(contexts.value?.active) as never, ...over });
  return must(sharedViews.value.get("p"));
};
const available = () => { sharedInfos.value = new Map([[sharedRef(must(sharedViews.value.get("p")).scope.key, CANVAS, "Team/Q4 plan"), { available: true, comments: 0, unread: 0, resolved: false }]]); };
const menu = () => act(() => render(h(PaneMenu, { item: PANE, x: 0, y: 0, onClose: () => {} }), root));
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (name: string) => rows().find((r) => r.querySelector(".t")?.textContent === name);
const said = () => toasts.value.map((t) => t.text);

beforeEach(() => {
  copied.mockReset().mockResolvedValue(undefined);
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copied);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", entry: { ui: "ui/index.html" }, capabilities: [], actions: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }, { id: "side", title: "Side", slots: ["pane"] }, { id: "save", title: "Save", slots: ["pane"], unlisted: true }] } }] as never;
  layout.value = { mode: 1, items: [PANE] } as never;
  focusedId.value = "p";
  toasts.value = [];
  winW.value = 1400; winH.value = 900;
  go(team);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  sharedForgot("p"); sharedInfos.value = new Map();
  apps.value = []; layout.value = emptyLayout(); paletteOpen.value = false; focusedId.value = null; contexts.value = null;
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("Copy link in a view's options", () => {
  it("copies a link that names the app, the key and the Portal's own workspace, and says who it opens for", async () => {
    showing(); available(); menu();
    expect(rows().slice(0, 4).map((r) => r.querySelector(".t")?.textContent)).toEqual(["Discuss", "Hand to a teammate…", "Keep for the team", "Copy link"]);
    act(() => must(row("Copy link")).click());
    await flush();
    expect(copied.mock.calls).toEqual([["mini://open?app=dev.mini.canvas&item=Team%2FQ4%20plan&ws=ws"]]);
    expect(said()).toEqual(["Link to Launch plan copied. It opens for people in Design."]);
  });

  it("names the project, and a view that is not the app's first", async () => {
    go(project);
    showing({ viewId: "side" }); menu();
    act(() => must(row("Copy link")).click());
    await flush();
    expect(parseItemLink(copied.mock.calls[0]?.[0])).toEqual({ app: CANVAS, view: "side", key: "Team/Q4 plan", workspace: "ws", project: "prj" });
    expect(said()).toEqual(["Link to Launch plan copied. It opens for people in Launch."]);
  });

  it("is there for someone who may only look, who has nothing else to do with the item", () => {
    go(team, "viewer");
    showing(); menu();
    expect(row("Copy link")).toBeTruthy();
    expect(row("Discuss")).toBeUndefined();
  });

  it("is not there without an item, nor for one that nobody else can open", () => {
    menu();
    expect(row("Copy link")).toBeUndefined();
    act(() => render(null, root));
    sharedSaid("p", { appId: CANVAS, viewId: "main", key: "k", title: "Mine", bound: { workspace: "local:me" } as never });
    menu();
    expect(row("Copy link")).toBeUndefined();
  });

  it("says so when the clipboard is not to be had", async () => {
    copied.mockRejectedValue(new Error("denied"));
    showing(); menu();
    act(() => must(row("Copy link")).click());
    await flush();
    expect(said()).toEqual(["Mini could not copy a link to Launch plan."]);
  });
});

describe("the command bar", () => {
  const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"));
  const paste = async (text: string) => {
    act(() => { paletteOpen.value = true; render(h(Palette, {}), root); });
    await flush();
    act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  };
  const enter = async () => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush(); };
  const lead = () => must(root.querySelector('.pal-item[aria-selected="true"]')).textContent ?? "";
  const opened = () => layout.value.items.filter((i) => i.params).map((i) => i.params);
  const LINK = "mini://open?app=dev.mini.canvas&item=Team%2FQ4%20plan&ws=ws";

  it("copies the link of the pane in front", async () => {
    showing();
    expect(paletteCommands().find((c) => c.name === COPY_LINK)?.title).toBe("Copy link to Launch plan");
    act(() => { runCommand(COPY_LINK); });
    await flush();
    expect(copied).toHaveBeenCalledWith(LINK);
    act(() => { focusedId.value = null; layout.value = { mode: 1, items: [] } as never; sharedForgot("p"); });
    expect(paletteCommands().some((c) => c.name === COPY_LINK)).toBe(false);
  });

  it("names the item in a pasted link where this computer knows it, and opens it with its key alone", async () => {
    showing();
    await paste(LINK);
    expect(lead()).toContain("Open Launch plan in Canvas");
    await enter();
    expect(opened()).toEqual([{ sharedItem: "Team/Q4 plan" }]);
    expect(said()).toEqual([]);
  });

  it("says which app when it does not, and never says the key", async () => {
    await paste("mini://open?app=dev.mini.canvas&item=brd_9f2&ws=ws");
    expect(lead()).toContain("Open an item in Canvas");
    expect(lead()).not.toContain("brd_9f2");
  });

  it("opens nothing for a workspace the reader is not in, or a link with more in it", async () => {
    await paste("mini://open?app=dev.mini.canvas&item=a&go=s1:2");
    expect(lead()).toContain("Nothing opens.");
    await enter();
    expect(opened()).toEqual([]);
  });
});

describe("the name of an item in a link", () => {
  it("is known only for a place that is the reader's", () => {
    showing();
    const at = (o: object) => titleOfLink({ app: CANVAS, key: "Team/Q4 plan", ...o });
    expect(at({})).toBe("Launch plan");
    expect(at({ workspace: "ws" })).toBe("Launch plan");
    expect(at({ workspace: "ws", project: "prj" })).toBeUndefined();
    expect(at({ workspace: "other" })).toBeUndefined();
    expect(titleOfLink({ app: "dev.mini.notes", key: "Team/Q4 plan" })).toBeUndefined();
  });
});
