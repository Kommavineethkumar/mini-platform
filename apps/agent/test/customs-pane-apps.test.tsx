// @vitest-environment happy-dom
// Customs, round fifty-one (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on Terminal and Editor panes. The hub's
// "a wall hangs on Rooms, not panes: move a pane into the other Room and it moves behind the wall". Round forty-two walled
// Browser tabs and Notes notes the person put in a Room; a Terminal session or a pinned Editor file in Client Atlas was still
// open to a run in Client Birch. Now the same panes record walls them, with the walls rounds thirty-eight to forty-nine
// built for run-written files and run-used shells.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { carriedWords, keptOut } from "../src/core/customs-carried";
import { EDITOR_APP } from "../src/core/customs-files";
import { asPaneStop, paneAppsCallStop, paneFileRooms, paneSessionRooms, reachedPaneFileNote, wallPaneAppsOutput } from "../src/core/customs-pane-apps";
import { PANES_KEY, UNKNOWN_PANES_ROOM, notePanes, panesCustomsNote, readPaneRooms } from "../src/core/customs-panes";
import { TERMINAL_APP } from "../src/core/customs-terminal";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import type { Step } from "../src/core/types";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name, workspace: "w" } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name, workspace: "w" } };
const inHallway = { context: { room: HALLWAY, workspace: "w" } };
const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
const PINNED = "briefs/Atlas pricing.md";
/** The shell's `room` message: the window in Birch; Atlas holds a pinned Editor file and a Terminal session. */
const SHELL_ROOM = {
  ...BIRCH,
  panes: [
    { ...ATLAS, items: [{ app: EDITOR_APP, id: PINNED }, { app: TERMINAL_APP, id: "pty_atlas" }] },
    { ...BIRCH, items: [{ app: EDITOR_APP, id: "briefs/birch-brief.md" }, { app: TERMINAL_APP, id: "pty_birch" }] },
  ],
};
const here = (room: { id: string; name?: string }) => ({ room, workspace: "w" });
const sent = (p: FakePlatform) => JSON.stringify(p.requests.map((r) => [r.system, r.messages]));
/** The calls the model made: the loop's own look for instruction files (AGENTS.md and the like) and hooks left out. */
const calls = (p: FakePlatform) => p.invocations.filter((x) => !/((AGENTS?|CLAUDE)\.md|\.mini\/hooks\.json)$/.test(String((x.input as { path?: unknown } | undefined)?.path ?? ""))).map((x) => x.action);

async function panes() {
  const kv = new MemoryKv();
  await notePanes(kv, SHELL_ROOM);
  const rooms = await readPaneRooms(kv); if (!rooms) throw new Error("no panes record"); return rooms;
}

/** Files, the Editor and the Terminal on fake data: Atlas's price is in the pinned file and in Atlas's shell. */
function platform() {
  const files = new Map<string, string>([[PINNED, ATLAS_PRICE], ["briefs/birch-brief.md", "Birch brief: last quote 9% off"]]);
  const screens = new Map<string, string>([["pty_atlas", `$ cat "${PINNED}"\n${ATLAS_PRICE}\n`], ["pty_birch", "$ ls\nbirch-brief.md\n"]]);
  const p = new FakePlatform({
    actions: [
      action("files.list.v1"), action("files.read.v1"), action("editor.read.v1"),
      action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local"), action("terminal.clear.v1", "local"),
    ],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { path?: string; sessionId?: string; data?: string };
      if (a === "files.list.v1") return { status: "ok", output: { path: "briefs", entries: [...files.keys()].map((k) => ({ path: k, name: k.split("/").pop(), kind: "file", size: 1 })) } };
      if (a === "files.read.v1" || a === "editor.read.v1") return { status: "ok", output: { path: i.path, content: files.get(i.path ?? "") ?? "", size: 1 } };
      if (a === "terminal.sessions.v1") return { status: "ok", output: { sessions: [...screens.keys()].map((id) => ({ id, title: `shell ${id}`, cwd: "/w", status: "running" })) } };
      if (a === "terminal.output.v1") return { status: "ok", output: { sessionId: i.sessionId, text: screens.get(i.sessionId ?? "") ?? "" } };
      if (a === "terminal.input.v1") return { status: "ok", output: { ok: true, sessionId: i.sessionId } };
      if (a === "terminal.clear.v1") return { status: "ok", output: { cleared: true } };
      return { status: "ok", output: {} };
    },
  });
  return p;
}

describe("walls on Terminal and Editor panes (pure)", () => {
  it("reads the pinned files and the sessions each Room holds from the panes record, a path with spaces included", async () => {
    const rooms = await panes();
    const files = paneFileRooms(rooms); if (!files) throw new Error("no pinned files");
    expect([...files.values()]).toEqual(expect.arrayContaining([expect.objectContaining({ path: PINNED, room: ATLAS.id, roomName: ATLAS.name })]));
    const sessions = paneSessionRooms(rooms); if (!sessions) throw new Error("no sessions");
    expect(sessions.get("pty_atlas")).toMatchObject({ room: ATLAS.id });
    expect(paneFileRooms(undefined)).toBeUndefined();
    expect(paneSessionRooms(undefined)).toBeUndefined();
    // An id with a control character or a space at either end is still dropped.
    const kv = new MemoryKv();
    await notePanes(kv, { ...BIRCH, panes: [{ ...ATLAS, items: [{ app: EDITOR_APP, id: " a.md" }, { app: EDITOR_APP, id: "b\n.md" }, { app: EDITOR_APP, id: "Résumé ok.md" }] }] });
    const kept = JSON.stringify(await kv.get(PANES_KEY));
    expect(kept).toContain("Résumé ok.md");
    expect(kept).not.toContain(" a.md");
    expect(kept).not.toContain("b\\n.md");
  });

  it("stops a Files, Editor or Terminal call that names a file or shell the person put in another Room, and nothing else", async () => {
    const rooms = await panes();
    const fileStop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 };
    expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: "briefs/atlas PRICING.md" }, here(BIRCH))).toEqual({ stop: fileStop });
    expect(paneAppsCallStop(rooms, { id: "editor.read.v1", appId: EDITOR_APP }, { path: PINNED }, here(HALLWAY_ROOM))).toEqual({ stop: fileStop });
    expect(paneAppsCallStop(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_atlas" }, here(BIRCH))).toEqual({ stop: { ...fileStop, itemId: "session" } });
    expect(paneAppsCallStop(rooms, { id: "terminal.input.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", data: `cat "Atlas pricing.md"` }, here(BIRCH))).toEqual({ stop: fileStop });
    expect(paneAppsCallStop(rooms, { id: "terminal.input.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", data: "grep -r seats ." }, here(BIRCH))).toEqual({ stop: fileStop, reached: true });
    expect(paneAppsCallStop(rooms, { id: "terminal.clear.v1", appId: TERMINAL_APP }, {}, here(BIRCH))).toEqual({ noSession: true });
    // Its own Room, what Birch holds, other apps, and a run with no Room: no stop.
    expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: PINNED }, here(ATLAS))).toBeUndefined();
    expect(paneAppsCallStop(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch" }, here(BIRCH))).toBeUndefined();
    expect(paneAppsCallStop(rooms, { id: "notes.get.v1", appId: "dev.mini.notes" }, { path: PINNED }, here(BIRCH))).toBeUndefined();
    expect(paneAppsCallStop(rooms, { id: "files.read.v1", appId: "dev.mini.files" }, { path: PINNED }, undefined)).toBeUndefined();
    // A record that cannot be read stops a call that names a path or a session, naming no Room.
    expect(paneAppsCallStop(undefined, { id: "files.read.v1", appId: "dev.mini.files" }, { path: "x.md" }, here(BIRCH))).toMatchObject({ stop: { room: UNKNOWN_PANES_ROOM } });
  });

  it("takes them out of what comes back, and leaves out output lines that name the file", async () => {
    const rooms = await panes();
    const list = wallPaneAppsOutput(rooms, { id: "files.list.v1", appId: "dev.mini.files" }, { entries: [{ path: PINNED }, { path: "briefs/birch-brief.md" }] }, here(BIRCH));
    expect(list.output).toEqual({ entries: [{ path: "briefs/birch-brief.md" }] });
    expect(list.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 }]);
    const read = wallPaneAppsOutput(rooms, { id: "editor.read.v1", appId: EDITOR_APP }, { path: PINNED, content: ATLAS_PRICE }, here(BIRCH));
    expect(JSON.stringify(read.output)).not.toContain("400 seats");
    const sessions = wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, { sessions: [{ id: "pty_atlas", title: "Atlas" }, { id: "pty_birch" }] }, here(BIRCH));
    expect(sessions.output).toEqual({ sessions: [{ id: "pty_birch" }] });
    expect(sessions.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "panes", count: 1 }]);
    const lines = wallPaneAppsOutput(rooms, { id: "terminal.output.v1", appId: TERMINAL_APP }, { sessionId: "pty_birch", text: "briefs/Atlas pricing.md\nbriefs/birch-brief.md" }, here(BIRCH));
    expect((lines.output as { text: string }).text).toBe("briefs/birch-brief.md");
    // In Atlas, and with no Room, nothing changes.
    const same = { sessions: [{ id: "pty_atlas" }] };
    expect(wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, same, here(ATLAS)).output).toBe(same);
    expect(wallPaneAppsOutput(rooms, { id: "terminal.sessions.v1", appId: TERMINAL_APP }, same, undefined).output).toBe(same);
  });

  it("is a panes stop with its own words: the chip, the run page, the model and storage", () => {
    const file = asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "f_123", kind: "files", count: 2 });
    const session = asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 });
    expect(file).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 2 });
    expect(stopKey(file)).not.toBe(stopKey(session));
    expect(cleanStop(JSON.parse(JSON.stringify(session)))).toEqual(session);
    expect(customsChipText(file)).toBe("2 workspace files you put in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText(session)).toBe("1 terminal session you put in Client Atlas stays there. The agent did not see it.");
    expect(carriedWords(keptOut([file, session])[0])).toBe("2 workspace files and 1 terminal session");
    expect(panesCustomsNote(session, { refused: true })).toBe("This terminal session is one the person put in another room (Client Atlas), so the call was not made. Do not try to reach it another way; suggest the person ask in that room, or start a session of your own.");
    expect(panesCustomsNote(file)).toContain("2 workspace files the person put in another room (Client Atlas) were left out");
    expect(reachedPaneFileNote(file)).toContain("Name the files this task needs instead.");
    expect(JSON.stringify([file, session])).not.toContain("pricing");
  });

  it("draws the chip with Ask in that Room instead and no bring", () => {
    const step = { id: "s1", kind: "tool", action: "files.read.v1", title: "Kept at the border", status: "ok", summary: "Kept at the border", customs: asPaneStop({ room: ATLAS.id, roomName: ATLAS.name, itemId: "f_1", kind: "files", count: 1 }) } as unknown as Step;
    const root = document.createElement("div");
    render(<StepRow step={step} />, root);
    expect(root.querySelector("[aria-label='Customs: workspace files you put in another room']")).not.toBeNull();
    expect(root.textContent).toContain("1 workspace file you put in Client Atlas stays there.");
    expect(root.textContent).not.toContain("Bring");
  });
});

describe("walls on Terminal and Editor panes in a run", () => {
  it("keeps Atlas's pinned file and shell from a Birch run: listed out, reads never sent", async () => {
    const p = platform();
    await notePanes(p.store, SHELL_ROOM);
    p.script.push(
      [tool("t1", "files__list__v1", {}), done("tool_use")],
      [tool("t2", "editor__read__v1", { path: PINNED }), done("tool_use")],
      [tool("t3", "terminal__sessions__v1", {}), done("tool_use")],
      [tool("t4", "terminal__output__v1", { sessionId: "pty_atlas" }), done("tool_use")],
      [tool("t5", "terminal__input__v1", { sessionId: "pty_birch", data: "cat 'briefs/Atlas pricing.md'" }), done("tool_use")],
      [text("I can only see Birch's brief."), done()],
    );
    const r = await runTurn(p, { text: "Compare Atlas pricing with Birch's last quote", options: opts(inBirch) });
    const out = sent(p);
    expect(out).not.toContain("400 seats");
    expect(out).not.toContain("pty_atlas\\\",\\\"title");
    expect(out).toContain("birch-brief.md");
    expect(out).toContain("1 workspace file the person put in another room (Client Atlas) was left out of this result.");
    expect(out).toContain("This workspace file is one the person put in another room (Client Atlas), so the call was not made.");
    expect(out).toContain("This terminal session is one the person put in another room (Client Atlas), so the call was not made.");
    expect(calls(p)).toEqual(["files.list.v1", "terminal.sessions.v1"]);
    const chips = r.run.steps.filter((s) => s.customs).map((s) => s.customs);
    expect(chips).toEqual([
      { room: ATLAS.id, roomName: ATLAS.name, itemId: "file", kind: "panes", count: 1 },
      { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "panes", count: 1 },
    ]);
    expect(JSON.stringify(r.run.steps)).not.toContain("400 seats");
  });

  it("walls them from the hallway too, and lets Atlas and a run with no Room reach them", async () => {
    const hall = platform();
    await notePanes(hall.store, SHELL_ROOM);
    hall.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
    await runTurn(hall, { text: "Read the pricing file", options: opts(inHallway) });
    expect(calls(hall)).toEqual([]);
    expect(sent(hall)).not.toContain("400 seats");

    const own = platform();
    await notePanes(own.store, SHELL_ROOM);
    own.script.push([tool("t1", "terminal__output__v1", { sessionId: "pty_atlas" }), done("tool_use")], [text("ok"), done()]);
    await runTurn(own, { text: "Read the shell", options: opts(inAtlas) });
    expect(sent(own)).toContain("400 seats");

    const off = platform();
    await notePanes(off.store, SHELL_ROOM);
    off.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
    await runTurn(off, { text: "Read the pricing file", options: opts({ context: { workspace: "w" } }) });
    expect(sent(off)).toContain("400 seats");
  });

  it("follows the pane: moved out of Atlas, the file is no longer walled", async () => {
    const p = platform();
    await notePanes(p.store, SHELL_ROOM);
    await notePanes(p.store, { ...BIRCH, panes: [{ ...BIRCH, items: [{ app: EDITOR_APP, id: PINNED }] }] });
    p.script.push([tool("t1", "files__read__v1", { path: PINNED }), done("tool_use")], [text("ok"), done()]);
    await runTurn(p, { text: "Read the pricing file", options: opts(inBirch) });
    expect(calls(p)).toEqual(["files.read.v1"]);
  });
});
