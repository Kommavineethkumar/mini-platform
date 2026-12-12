// @vitest-environment happy-dom
// Customs, round forty-two (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on panes. The hub: "A wall hangs on
// Rooms, not panes: move a pane into the other Room and it moves behind the wall." While the lab is on the shell tells the
// Agent what each Room holds (`room.panes`, by app and entry id); a run in another Room, or the hallway, never gets a Browser
// tab or a Notes note the person put in Client Atlas, and cannot read or act on one by its id.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { keptOut, carriedWords } from "../src/core/customs-carried";
import { PANES_BROWSER, PANES_KEY, PANES_NOTES, UNKNOWN_PANES_ROOM, notePanes, panesCallStop, panesCustomsNote, readPaneRooms, wallPanesOutput } from "../src/core/customs-panes";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inHallway = { context: { room: HALLWAY } };
const PORTAL = "https://atlas.example/portal";
/** The shell's `room` message: the window in Birch; Atlas holds the portal tab and a note the person dragged in. */
const SHELL_ROOM = {
  ...BIRCH,
  panes: [
    { ...ATLAS, items: [{ app: PANES_BROWSER, id: "t_portal" }, { app: PANES_NOTES, id: "n_pricing" }] },
    { ...BIRCH, items: [{ app: PANES_BROWSER, id: "t_birch" }] },
  ],
};
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

/** A Browser and a Notes app on fake data; the person's tabs are in Atlas, Birch and the hallway. */
function platform() {
  const tabs = [
    { id: "t_portal", url: PORTAL, title: "Atlas portal: 400 seats, renews 1 June" },
    { id: "t_birch", url: "https://birch.example/quotes", title: "Birch quotes" },
    { id: "t_loose", url: "https://news.example", title: "Morning news" },
  ];
  const notes = [{ id: "n_pricing", text: "Atlas pricing: 400 seats at 12% off" }, { id: "n_shared", text: "Birch brief: last quote 9% off" }];
  const p = new FakePlatform({
    actions: [
      action("browser.tabs.list.v1", "none"), action("browser.read.v1", "none"), action("browser.tabs.group.v1", "local"),
      action("notes.list.v1", "none"), action("notes.get.v1", "none"),
    ],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { tabId?: string; id?: string };
      if (a === "browser.tabs.list.v1") return { status: "ok", output: { tabs: tabs.map((t) => ({ ...t })) } };
      if (a === "browser.read.v1") { const t = tabs.find((x) => x.id === i.tabId) ?? tabs[2]; return { status: "ok", output: { url: t.url, title: t.title, text: t.title } }; }
      if (a === "browser.tabs.group.v1") return { status: "ok", output: { grouped: 1 } };
      if (a === "notes.list.v1") return { status: "ok", output: { notes: notes.map((n) => ({ ...n })) } };
      if (a === "notes.get.v1") return { status: "ok", output: notes.find((n) => n.id === i.id) ?? {} };
      return { status: "ok", output: {} };
    },
  });
  return p;
}

describe("walls on panes (pure)", () => {
  it("records what each Room holds from the shell's room message only, and only a change", async () => {
    const kv = new MemoryKv();
    expect(await notePanes(kv, null)).toBe(false); // the lab off: nothing recorded
    expect(await notePanes(kv, { ...BIRCH })).toBe(false); // nothing in any Room, and nothing recorded before
    expect(await notePanes(kv, SHELL_ROOM, 5)).toBe(true);
    expect(await notePanes(kv, SHELL_ROOM, 6)).toBe(false);
    const map = await readPaneRooms(kv);
    expect(map?.get(`${PANES_BROWSER}\u0000t_portal`)).toEqual(ATLAS);
    expect(map?.get(`${PANES_NOTES}\u0000n_pricing`)).toEqual(ATLAS);
    expect(map?.has(`${PANES_BROWSER}\u0000t_loose`)).toBe(false);
    // The tab moved out of Atlas: the next message records less. A message with no Room (the lab off) changes nothing.
    expect(await notePanes(kv, { ...BIRCH, panes: [] }, 7)).toBe(true);
    expect(await notePanes(kv, null)).toBe(false);
    expect((await readPaneRooms(kv))?.size).toBe(0);
    expect(await readPaneRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
  });

  it("stops a call that names a tab or note in another Room, and nothing else", async () => {
    const kv = new MemoryKv();
    await notePanes(kv, SHELL_ROOM);
    const rooms = await readPaneRooms(kv);
    const browser = (id: string) => ({ id, appId: PANES_BROWSER });
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
    expect(panesCallStop(rooms, browser("browser.tabs.group.v1"), { groups: [{ name: "Work", tabIds: ["t_loose", "t_portal"] }] }, BIRCH)).toMatchObject({ room: ATLAS.id, itemId: "tab" });
    expect(panesCallStop(rooms, browser("browser.tabs.group.v1"), { ungroup: ["t_portal"] }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id });
    expect(panesCallStop(rooms, { id: "notes.get.v1", appId: PANES_NOTES }, { id: "n_pricing" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "note", kind: "panes", count: 1 });
    // Its own Room, the hallway's tab, a call naming none, another app, or no Room at all: no stop.
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, ATLAS)).toBeUndefined();
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_birch" }, BIRCH)).toBeUndefined();
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_loose" }, BIRCH)).toBeUndefined();
    expect(panesCallStop(rooms, browser("browser.read.v1"), {}, BIRCH)).toBeUndefined();
    expect(panesCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { id: "n_pricing" }, BIRCH)).toBeUndefined();
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_portal" }, undefined)).toBeUndefined();
    // A Birch tab is walled from Atlas and from the hallway.
    expect(panesCallStop(rooms, browser("browser.read.v1"), { tabId: "t_birch" }, HALLWAY_ROOM)).toMatchObject({ room: BIRCH.id });
    // A record that cannot be read stops a call that names a tab, naming no Room.
    expect(panesCallStop(undefined, browser("browser.read.v1"), { tabId: "t_x" }, BIRCH)).toMatchObject({ room: UNKNOWN_PANES_ROOM });
  });

  it("takes tabs and notes in another Room out of what the Browser and Notes return, counting them per Room", async () => {
    const kv = new MemoryKv();
    await notePanes(kv, SHELL_ROOM);
    const rooms = await readPaneRooms(kv);
    const list = { tabs: [{ id: "t_portal", url: PORTAL, title: "Atlas portal" }, { id: "t_loose", url: "https://news.example", title: "News" }] };
    const w = wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, BIRCH);
    expect(JSON.stringify(w.output)).not.toContain("atlas");
    expect(JSON.stringify(w.output)).toContain("News");
    expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 }]);
    expect(wallPanesOutput(rooms, { id: "notes.get.v1", appId: PANES_NOTES }, { id: "n_pricing", text: "12% off" }, HALLWAY_ROOM).output).toEqual({ customs: "This note is in another room." });
    // In its own Room, or with no Room, the output is the same object, untouched.
    expect(wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, ATLAS)).toEqual({ output: list, stops: [] });
    expect(wallPanesOutput(rooms, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, undefined)).toEqual({ output: list, stops: [] });
    // A record that cannot be read holds back what looks like a tab.
    const unread = wallPanesOutput(undefined, { id: "browser.tabs.list.v1", appId: PANES_BROWSER }, list, BIRCH);
    expect(unread.output).toEqual({ tabs: [] });
    expect(unread.stops).toEqual([{ room: UNKNOWN_PANES_ROOM, itemId: "tab", kind: "panes", count: 2 }]);
  });

  it("is a stop of its own kind: one chip per Room and app, read back from storage, counted at the border", () => {
    const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes" as const, count: 2 };
    expect(stopKey(stop)).toBe(`panes:${ATLAS.id}:tab`);
    expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
    expect(customsChipText(stop)).toBe("2 tabs you put in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText({ ...stop, itemId: "note", count: 1 })).toBe("1 note you put in Client Atlas stays there. The agent did not see it.");
    const kept = keptOut([stop, { ...stop, itemId: "note", count: 1 }]);
    expect(kept).toEqual([expect.objectContaining({ room: ATLAS.id, tabs: 2, notes: 1 })]);
    expect(carriedWords(kept[0])).toBe("1 note and 2 tabs");
    expect(panesCustomsNote(stop)).toContain("2 tabs the person put in another room (Client Atlas) were left out");
    expect(panesCustomsNote({ ...stop, count: 1 }, { refused: true })).toContain("so the call was not made");
  });
});

describe("walls on panes in a run", () => {
  it("keeps the Atlas portal tab out of a Birch run's tab list and never sends a read of it", async () => {
    const p = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push(
      [tool("t1", "browser__tabs__list__v1", {}), done("tool_use")],
      [tool("t2", "browser__read__v1", { tabId: "t_portal" }), done("tool_use")],
      [text("I can only see Birch's quotes."), done()],
    );
    const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
    const out = sent(p);
    expect(out).not.toContain("atlas.example");
    expect(out).not.toContain("400 seats");
    expect(out).not.toContain("t_portal\\\",\\\"url"); // the tab never reached the model as a row
    expect(out).toContain("Birch quotes");
    expect(out).toContain("1 tab the person put in another room (Client Atlas) was left out of this result.");
    expect(out).toContain("This tab is one the person put in another room (Client Atlas), so the call was not made.");
    expect(p.invocations.map((x) => x.action)).toEqual(["browser.tabs.list.v1"]);
    const stops = r.run.steps.filter((s) => s.customs);
    expect(stops).toHaveLength(1); // one chip per Room and app per run
    expect(stops[0].customs).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 });
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(1);
    expect(JSON.stringify(r.run.steps)).not.toContain("atlas.example");
  });

  it("walls a note the person put in Atlas from the hallway, and lets Atlas and a run with no Room read everything", async () => {
    const p = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push([tool("t3", "notes__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
    let from = p.requests.length;
    await runTurn(p, { text: "List my notes", options: opts(inHallway) });
    expect(sent(p, from)).not.toContain("12% off");
    expect(sent(p, from)).toContain("9% off");

    p.script.push([tool("t4", "browser__read__v1", { tabId: "t_portal" }), done("tool_use")], [text("Read."), done()]);
    from = p.requests.length;
    const own = await runTurn(p, { text: "Read the portal", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("400 seats");
    expect(own.run.steps.some((s) => s.customs)).toBe(false);

    p.script.push([tool("t5", "browser__tabs__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
    from = p.requests.length;
    const off = await runTurn(p, { text: "List tabs", options: opts() });
    expect(sent(p, from)).toContain("atlas.example");
    expect(off.run.steps.some((s) => s.customs)).toBe(false);
  });
});

describe("the chip for what the person put in another Room", () => {
  function makeController() {
    const kv = new Map<string, unknown>();
    const askInRoom = vi.fn(async () => ({ ok: true }));
    const listeners: ((r: unknown) => void)[] = [];
    const mini = {
      context: { workspace: "w" }, settings: {}, room: SHELL_ROOM,
      on: (ev: string, f: (r: unknown) => void) => { if (ev === "room") listeners.push(f); return () => {}; },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    return { c, askInRoom, kv, listeners };
  }
  const stop: Step = { id: "step_1", kind: "tool", action: "browser.read.v1", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "tab", kind: "panes", count: 1 } } as Step;
  const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What does the Atlas portal say?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

  it("records the shell's panes, says what stayed, offers only asking in that Room, and refuses a bring", async () => {
    const { c, askInRoom, kv, listeners } = makeController();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(JSON.stringify(kv.get(PANES_KEY))).toContain("t_portal");
    // The shell says the tab left Atlas: the record follows.
    for (const f of listeners) f({ ...BIRCH });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(JSON.stringify(kv.get(PANES_KEY))).not.toContain("t_portal");

    c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    expect(root.textContent).toContain("1 tab you put in Client Atlas stays there. The agent did not see it.");
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Ask in Client Atlas instead");
    expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
    expect(await c.openBring("run_1", "step_1")).toBe(false);
    expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    expect(await c.crossOver()).toBe(true);
    expect(askInRoom).toHaveBeenCalledWith(ATLAS.id, expect.any(String));
    render(null, root);
    root.remove();
  });
});
