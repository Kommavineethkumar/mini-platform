// Customs, round forty-five (moonshots.html#customs; LABS-BUILT.md "Customs"): the tab a Browser call reaches without
// naming one. With no `tabId` the Browser acts on the agent's latest tab, whichever Room it sits in, and a screenshot's
// result does not say which tab it was, so walling the output came too late. Now, in a Room or the hallway, a call that
// names no tab opens the run's own (navigate, check_url) or is not sent, and the run's own tab is checked again once the
// guard fills it in, so a tab the person moved into Client Atlas is not reached from Client Birch.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LATEST_TAB_ACTIONS, NO_LATEST_TAB_ACTIONS, PANES_BROWSER, PANES_KEY, UNKNOWN_PANES_ROOM, notePanes, readPaneRooms, scopedTabCheck, walledTabsFor } from "../src/core/customs-panes";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM } from "../src/core/memory";
import type { ActionInfo } from "../src/core/types";
import { FakePlatform, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inHallway = { context: { room: HALLWAY } };
/** The shell's `room` message: the agent's latest tab, the Atlas portal, sits in a pane in Client Atlas. */
const SHELL_ROOM = { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_portal" }] }] };
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

/** A Browser action with the real schema's tab keys, so the run's guard fills in its own tab as it does with the Browser. */
const browserAction = (id: string, sideEffect: ActionInfo["sideEffect"] = "none", newTab = false): ActionInfo => ({
  id, appId: PANES_BROWSER, appName: "Browser", title: id, description: `Does ${id}`, sideEffect, handler: "ui",
  input: { type: "object", properties: { tabId: { type: "string" }, runId: { type: "string" }, url: { type: "string" }, selector: { type: "string" }, ...(newTab ? { newTab: { type: "boolean" } } : {}) } },
});

/** A Browser on fake tabs: with no tab named it uses the agent's latest tab, the Atlas portal, as the real one does. */
function platform() {
  const tabs = [
    { id: "t_portal", url: "https://atlas.example/portal", title: "Atlas portal: 400 seats, renews 1 June" },
  ];
  const p = new FakePlatform({
    actions: [
      browserAction("browser.navigate.v1", "external", true), browserAction("browser.read.v1"), browserAction("browser.screenshot.v1"),
      browserAction("browser.click.v1", "external"), browserAction("browser.check_url.v1", "none", true),
      browserAction("browser.agent_storage.get.v1"), browserAction("browser.agent_storage.set.v1", "local"),
      browserAction("browser.agent_storage.remove.v1", "local"), browserAction("browser.agent_storage.list.v1"),
    ],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { tabId?: string; newTab?: boolean; url?: string };
      const pick = () => tabs.find((t) => t.id === i.tabId) ?? tabs[tabs.length - 1];
      if (a === "browser.navigate.v1" || a === "browser.check_url.v1") {
        if (i.newTab || !tabs.length) { const t = { id: `t_new${tabs.length}`, url: i.url ?? "", title: "Birch quotes" }; tabs.push(t); return { status: "ok", output: { ok: true, tabId: t.id, url: t.url, title: t.title } }; }
        const t = pick();
        t.url = i.url ?? t.url;
        return { status: "ok", output: { ok: true, tabId: t.id, url: t.url, title: t.title } };
      }
      if (a === "browser.read.v1") { const t = pick(); return { status: "ok", output: { tabId: t.id, url: t.url, title: t.title, text: t.title } }; }
      if (a === "browser.screenshot.v1") return { status: "ok", output: { ok: true, mime: "image/png", data: `png of ${pick().title}` } };
      if (a === "browser.click.v1") return { status: "ok", output: { ok: true, tabId: pick().id, clicked: { tag: "button" } } };
      return { status: "ok", output: {} };
    },
  });
  return { p, tabs };
}

/** The Browser's own manifest: which of its actions take an optional `tabId`, so the list cannot fall behind it. */
const BROWSER_MANIFEST = JSON.parse(readFileSync(new URL("../../browser/manifest.json", import.meta.url), "utf8")) as {
  actions: { id: string; input?: { properties?: Record<string, unknown>; required?: string[] } }[];
};
/**
 * These two take a tab only so that a private one is refused. With none named they go by the address and never pick the
 * agent's latest tab (apps/browser/src/watch/worker.ts), so a watch asked for by its address is not held at the border.
 */
const NEVER_LATEST_TAB = ["browser.watch.create.v1", "browser.watch.edit.v1"];
const optionalTabActions = BROWSER_MANIFEST.actions.filter((a) => a.input?.properties && "tabId" in a.input.properties && !a.input.required?.includes("tabId") && !NEVER_LATEST_TAB.includes(a.id)).map((a) => a.id);

describe("the list of actions that reach the agent's latest tab", () => {
  it("holds every Browser action whose tabId is optional, and nothing the Browser does not have", () => {
    expect(optionalTabActions.length).toBeGreaterThan(16);
    expect(optionalTabActions.filter((id) => !LATEST_TAB_ACTIONS.has(id) && !NO_LATEST_TAB_ACTIONS.has(id))).toEqual([]);
    expect([...LATEST_TAB_ACTIONS, ...NO_LATEST_TAB_ACTIONS].filter((id) => !optionalTabActions.includes(id))).toEqual([]);
    expect([...NO_LATEST_TAB_ACTIONS].filter((id) => LATEST_TAB_ACTIONS.has(id))).toEqual([]);
  });

  it("leaves out only actions whose page is an address in their own input", () => {
    for (const id of NO_LATEST_TAB_ACTIONS) {
      expect(id).toMatch(/^browser\.watch\./);
      expect(BROWSER_MANIFEST.actions.find((a) => a.id === id)?.input?.properties).toHaveProperty("url");
    }
  });

  it("leaves out the page watch actions, which go by an address, and still stops one that names a tab in another Room", async () => {
    const ids = new Set(BROWSER_MANIFEST.actions.map((a) => a.id));
    const { p } = platform();
    await notePanes(p.store, SHELL_ROOM);
    const rooms = await readPaneRooms(p.store);
    for (const id of NEVER_LATEST_TAB) {
      expect(ids.has(id), id).toBe(true);
      const action = { id, appId: PANES_BROWSER };
      expect(scopedTabCheck(rooms, action, { url: "https://birch.example/tickets" }, BIRCH), id).toBeUndefined();
      expect(scopedTabCheck(rooms, action, { url: "https://atlas.example/portal", tabId: "t_portal" }, BIRCH), id).toEqual({ stop: expect.objectContaining({ room: ATLAS.id }) });
    }
  });

  it("includes the four agent storage actions, which act on the site of that tab", () => {
    for (const id of ["get", "set", "remove", "list"]) expect(LATEST_TAB_ACTIONS.has(`browser.agent_storage.${id}.v1`), id).toBe(true);
  });
});

describe("the tab a call reaches without naming one (pure)", () => {
  it("opens the run's own tab, refuses a call naming none, and stops the run's tab once it is in another Room", async () => {
    const { p } = platform();
    await notePanes(p.store, SHELL_ROOM);
    const rooms = await readPaneRooms(p.store);
    const b = (id: string) => ({ id, appId: PANES_BROWSER });
    expect(rooms && walledTabsFor(rooms, BIRCH)).toBe(true);
    expect(rooms && walledTabsFor(rooms, ATLAS)).toBe(false);
    expect(rooms && walledTabsFor(rooms, HALLWAY_ROOM)).toBe(true);
    // Naming no tab, from Birch: a page opens in the run's own tab; anything else is not sent.
    expect(scopedTabCheck(rooms, b("browser.navigate.v1"), { url: "https://birch.example" }, BIRCH)).toEqual({ input: { url: "https://birch.example", newTab: true } });
    expect(scopedTabCheck(rooms, b("browser.check_url.v1"), { url: "http://localhost:5173" }, BIRCH)).toEqual({ input: { url: "http://localhost:5173", newTab: true } });
    // A web search opens the run's own tab for its results page, exactly as navigate does.
    expect(scopedTabCheck(rooms, b("browser.search.v1"), { query: "birch news" }, BIRCH)).toEqual({ input: { query: "birch news", newTab: true } });
    expect(scopedTabCheck(rooms, b("browser.search.v1"), { query: "birch news", newTab: true }, BIRCH)).toBeUndefined();
    for (const id of LATEST_TAB_ACTIONS) if (!["browser.navigate.v1", "browser.check_url.v1", "browser.search.v1"].includes(id)) expect(scopedTabCheck(rooms, b(id), { runId: "r" }, BIRCH)).toEqual({ noTab: true });
    expect(scopedTabCheck(rooms, b("browser.screenshot.v1"), {}, HALLWAY_ROOM)).toEqual({ noTab: true });
    // The run's own tab, once the person put it in Atlas, is stopped with Atlas named; a tab in no Room is sent as it is.
    expect(scopedTabCheck(rooms, b("browser.read.v1"), { tabId: "t_portal" }, BIRCH)).toEqual({ stop: { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 } });
    expect(scopedTabCheck(rooms, b("browser.read.v1"), { tabId: "t_mine" }, BIRCH)).toBeUndefined();
    expect(scopedTabCheck(rooms, b("browser.navigate.v1"), { url: "https://x.example", newTab: true }, BIRCH)).toBeUndefined();
    // Nothing changes in Atlas itself (no tab is walled from it), with no Room, for other actions or other apps.
    expect(scopedTabCheck(rooms, b("browser.read.v1"), {}, ATLAS)).toBeUndefined();
    expect(scopedTabCheck(rooms, b("browser.read.v1"), {}, undefined)).toBeUndefined();
    expect(scopedTabCheck(rooms, b("browser.tabs.list.v1"), {}, BIRCH)).toBeUndefined();
    expect(scopedTabCheck(rooms, { id: "notes.list.v1", appId: "dev.mini.notes" }, {}, BIRCH)).toBeUndefined();
    // Nothing recorded at all: no wall to keep to. A record that cannot be read: hold back as if one stood.
    expect(scopedTabCheck(new Map(), b("browser.read.v1"), {}, BIRCH)).toBeUndefined();
    expect(scopedTabCheck(undefined, b("browser.read.v1"), {}, BIRCH)).toEqual({ noTab: true });
    expect(scopedTabCheck(undefined, b("browser.read.v1"), { tabId: "t_x" }, BIRCH)).toEqual({ stop: expect.objectContaining({ room: UNKNOWN_PANES_ROOM }) });
  });
});

describe("the tab a call reaches without naming one, in a run", () => {
  it("never sends a Birch run's first screenshot or click to the Atlas portal, and opens Birch's page in its own tab", async () => {
    const { p } = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push(
      [tool("s1", "browser__screenshot__v1", {}), done("tool_use")],
      [tool("s2", "browser__click__v1", { selector: "#renew" }), done("tool_use")],
      [tool("s3", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
      [tool("s4", "browser__read__v1", {}), done("tool_use")],
      [text("Birch's quotes only."), done()],
    );
    const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
    // The screenshot and the click were never sent; the page opened in a new tab and the read went to that tab.
    expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1", "browser.read.v1"]);
    expect(p.invocations[0].input).toMatchObject({ newTab: true });
    expect(p.invocations[1].input).toMatchObject({ tabId: "t_new1" });
    const out = sent(p);
    expect(out).not.toContain("400 seats");
    expect(out).not.toContain("atlas.example");
    expect(out).toContain("This call names no tab, and tabs the person put in another room are walled from this run");
    const kept = r.run.steps.filter((s) => s.summary === "Kept at the border");
    expect(kept).toHaveLength(2);
    // No Room is known for a call that named no tab, so no chip offers to ask anywhere, and nothing of the call is kept.
    expect(kept.every((s) => !s.customs && JSON.stringify(s.input) === "{}")).toBe(true);
    expect(JSON.stringify(r.run.steps)).not.toContain("#renew");
  });

  it("never reads or writes agent storage through the Atlas portal's tab from a Birch run, and uses the run's own tab once it has one", async () => {
    const { p } = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push(
      [tool("g1", "browser__agent_storage__get__v1", { key: "plan" }), done("tool_use")],
      [tool("s1", "browser__agent_storage__set__v1", { key: "plan", value: { renews: "1 June" } }), done("tool_use")],
      [tool("r1", "browser__agent_storage__remove__v1", { all: true }), done("tool_use")],
      [tool("l1", "browser__agent_storage__list__v1", {}), done("tool_use")],
      [tool("n1", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
      [tool("l2", "browser__agent_storage__list__v1", {}), done("tool_use")],
      [text("Listed."), done()],
    );
    const r = await runTurn(p, { text: "Keep a note of Birch's quote", options: opts(inBirch) });
    // The four calls that named no tab were never sent; the page opened in the run's own tab, and the next list went to it.
    expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1", "browser.agent_storage.list.v1"]);
    expect(p.invocations[0].input).toMatchObject({ newTab: true });
    expect(p.invocations[1].input).toMatchObject({ tabId: "t_new1" });
    expect(sent(p)).toContain("This call names no tab, and tabs the person put in another room are walled from this run");
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(4);
    expect(JSON.stringify(r.run.steps)).not.toContain("1 June");
  });

  it("stops the run's own tab once the person moves it into Atlas, with the chip for Atlas", async () => {
    const { p } = platform();
    await notePanes(p.store, { ...BIRCH, panes: [] });
    // The page opens in the run's own tab (nothing is walled yet); then the person drags that tab into Atlas.
    p.script.push(
      [tool("m1", "browser__navigate__v1", { url: "https://birch.example/quotes" }), done("tool_use")],
      async () => {
        await notePanes(p.store, { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_new1" }] }] });
        return [tool("m2", "browser__read__v1", {}), done("tool_use")];
      },
      [text("Read."), done()],
    );
    const r = await runTurn(p, { text: "Read Birch's quotes", options: opts(inBirch) });
    expect(p.invocations.map((x) => x.action)).toEqual(["browser.navigate.v1"]);
    expect(sent(p)).toContain("This tab is one the person put in another room (Client Atlas), so the call was not made.");
    const stop = r.run.steps.find((s) => s.customs);
    expect(stop?.customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
  });

  it("leaves the hallway walled too, and Atlas, a run with no Room and a Room with nothing walled as they were", async () => {
    const { p } = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push([tool("h1", "browser__read__v1", {}), done("tool_use")], [text("No."), done()]);
    await runTurn(p, { text: "What does my tab say?", options: opts(inHallway) });
    expect(p.invocations).toHaveLength(0);

    p.script.push([tool("a1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
    let from = p.requests.length;
    await runTurn(p, { text: "What does my tab say?", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("400 seats");

    p.script.push([tool("o1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
    from = p.requests.length;
    await runTurn(p, { text: "What does my tab say?", options: opts() });
    expect(sent(p, from)).toContain("400 seats");
    expect(p.invocations.map((x) => x.action)).toEqual(["browser.read.v1", "browser.read.v1"]);

    // The tab left Atlas: nothing is walled from Birch now, so a call naming no tab goes as before.
    await p.store.set(PANES_KEY, { at: 1, rooms: [] });
    p.script.push([tool("b1", "browser__read__v1", {}), done("tool_use")], [text("Read."), done()]);
    await runTurn(p, { text: "What does my tab say?", options: opts(inBirch) });
    expect(p.invocations).toHaveLength(3);
  });
});
