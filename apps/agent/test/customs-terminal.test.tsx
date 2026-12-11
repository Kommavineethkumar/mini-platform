// @vitest-environment happy-dom
// Customs, round forty-seven (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on the Terminal. The hub's "the risk
// that could kill it" names a terminal `cat`. A run in Client Atlas that types into a shell left Atlas's words in that
// shell's scrollback, where a later run in Client Birch could read them or type there again; and a run in Birch could `cat`
// a file a run wrote in Atlas, which Files and the Editor already keep from it. Now the shells a run uses in a Room are
// recorded (`customs:terminal`), and a run in any other Room, or the hallway, never gets them from the Terminal, cannot read
// or type into them, and cannot type a command that names a file written in another Room.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { carryingSummary, keptOut } from "../src/core/customs-carried";
import { FILES_ROOMS_KEY, roomsByFile } from "../src/core/customs-files";
import {
  TERMINAL_APP, TERMINAL_ROOMS_KEY, UNKNOWN_TERMINAL_ROOM, commandWords, isTerminalAction, namedWalledFile, readSessionRooms, readTerminalRooms,
  recordSessionUse, terminalCallStop, terminalCustomsNote, wallTerminalOutput,
} from "../src/core/customs-terminal";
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
const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
const PATH = "briefs/atlas-pricing.md";
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });

const sessions = new Map([["pty_a", { id: "pty_a", title: "atlas shell", cwd: "/clients/atlas" }]]);
const sessionRooms = new Map([["pty_a", { session: "pty_a", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]]);
const fileRooms = roomsByFile([{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);

/** A small Terminal: start, list, type and read output, on an in-memory scrollback per session. */
function terminalPlatform() {
  const screens = new Map<string, string>([["pty_shared", "$ "]]);
  let n = 0;
  let active = "pty_shared";
  const p = new FakePlatform({
    actions: [action("terminal.start.v1", "local"), action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local"), action("terminal.clear.v1", "local")],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { sessionId?: string; data?: string };
      if (a === "terminal.start.v1") {
        const id = `pty_${++n}`;
        screens.set(id, "$ ");
        active = id;
        return { status: "ok", output: { sessionId: id } };
      }
      if (a === "terminal.sessions.v1") return { status: "ok", output: { sessions: [...screens.keys()].map((id) => ({ id, title: `shell ${id}`, cwd: "/w", status: "running", exitCode: null })) } };
      if (a === "terminal.input.v1") {
        const sid = i.sessionId ?? "";
        const said = (i.data ?? "").includes("cat") ? ATLAS_PRICE : "ok";
        screens.set(sid, `${screens.get(sid) ?? ""}${i.data}\n${said}\n`);
        active = sid;
        return { status: "ok", output: { ok: true, sessionId: sid, bytes: (i.data ?? "").length } };
      }
      if (a === "terminal.output.v1") {
        const sid = i.sessionId ?? active;
        return { status: "ok", output: { sessionId: sid, title: `shell ${sid}`, text: screens.get(sid) ?? "" } };
      }
      if (a === "terminal.clear.v1") return { status: "ok", output: { cleared: true } };
      return { status: "ok", output: {} };
    },
  });
  return { p, screens };
}

/** A run in Atlas starts a shell and prints Atlas's pricing into it. */
async function workInAtlas(p: FakePlatform) {
  p.script.push(
    [tool("t1", "terminal__start__v1", {}), done("tool_use")],
    [tool("t2", "terminal__input__v1", { sessionId: "pty_1", data: "cat pricing.txt", appendNewline: true }), done("tool_use")],
    [text("Printed it."), done()],
  );
  return await runTurn(p, { text: "Show the Atlas pricing in a terminal", options: opts(inAtlas) });
}

describe("walls on the Terminal (pure)", () => {
  it("covers only the Terminal's own actions", () => {
    expect(isTerminalAction({ id: "terminal.output.v1", appId: TERMINAL_APP })).toBe(true);
    expect(isTerminalAction({ id: "terminal.output.v1", appId: "dev.mini.other" })).toBe(false);
    expect(isTerminalAction({ id: "files.read.v1", appId: TERMINAL_APP })).toBe(false);
  });

  it("stops reading or typing into a shell used in another Room, and nothing else", () => {
    const out = terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, here(BIRCH));
    expect(out).toEqual({ stop: { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 } });
    expect(JSON.stringify(out)).not.toContain("pty_a");
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.input.v1", { sessionId: "pty_a", data: "ls" }, here(HALLWAY_ROOM))).toMatchObject({ stop: { room: ATLAS.id } });
    // Its own Room, a shell no Room used, a list, a new shell, or no Room at all: no stop.
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, here(ATLAS))).toBeUndefined();
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.input.v1", { sessionId: "pty_b", data: "npm test" }, here(BIRCH))).toBeUndefined();
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.sessions.v1", {}, here(BIRCH))).toBeUndefined();
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.start.v1", {}, here(BIRCH))).toBeUndefined();
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.output.v1", { sessionId: "pty_a" }, undefined)).toBeUndefined();
    // A record that cannot be read stops a call that names a shell, naming no Room.
    expect(terminalCallStop(undefined, fileRooms, "terminal.output.v1", { sessionId: "pty_b" }, here(BIRCH))).toMatchObject({ stop: { room: UNKNOWN_TERMINAL_ROOM } });
  });

  it("does not clear a screen while a shell used in another Room is open", () => {
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toEqual({ noSession: true });
    expect(terminalCallStop(sessionRooms, fileRooms, "terminal.clear.v1", {}, here(ATLAS))).toBeUndefined();
    expect(terminalCallStop(new Map(), fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toBeUndefined();
    expect(terminalCallStop(undefined, fileRooms, "terminal.clear.v1", {}, here(BIRCH))).toEqual({ noSession: true });
  });

  it("stops a typed command that names a file written in another Room, by path, name or pattern", () => {
    const named = (data: string, at = here(BIRCH)) => namedWalledFile(fileRooms, data, at)?.path;
    expect(commandWords(`cat "briefs/atlas pricing.md" | grep 'x'`)).toContain("briefs/atlas pricing.md");
    expect(namedWalledFile(roomsByFile([{ path: "briefs/atlas pricing.md", room: ATLAS.id, at: 1 }]), `cat "atlas pricing.md"`, here(BIRCH))).toBeDefined();
    expect(named("cat briefs/atlas-pricing.md")).toBe(PATH);
    expect(named("less /Users/me/ws/briefs/Atlas-Pricing.md")).toBe(PATH);
    expect(named("cd briefs && cat ./atlas-pricing.md")).toBe(PATH);
    expect(named("head -n 5 atlas-pricing.md;echo done")).toBe(PATH);
    expect(named("cat briefs/*.md")).toBe(PATH);
    expect(named("cat atlas-*")).toBe(PATH);
    expect(named("cat **/atlas-pricing.?d")).toBe(PATH);
    expect(named("cat briefs/atlas\\-pricing.md")).toBe(PATH);
    // Another file, a pattern that cannot match, its own Room, another workspace: typed as asked.
    expect(named("cat briefs/birch-brief.md")).toBeUndefined();
    expect(named("ls *.ts")).toBeUndefined();
    expect(named("cat notes/*.md")).toBeUndefined();
    expect(named("cat briefs/atlas-pricing.md", here(ATLAS))).toBeUndefined();
    expect(namedWalledFile(roomsByFile([{ path: PATH, room: ATLAS.id, workspace: "ws_a", at: 1 }]), "cat atlas-pricing.md", here(BIRCH, "ws_b"))).toBeUndefined();
    const stop = terminalCallStop(new Map(), fileRooms, "terminal.input.v1", { sessionId: "pty_b", data: "cat briefs/atlas-pricing.md" }, here(BIRCH));
    expect(stop).toMatchObject({ stop: { room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 } });
    expect(JSON.stringify(stop)).not.toContain("atlas-pricing");
  });

  it("takes shells from another Room out of the list and the widget, and holds back their output", () => {
    const list = { sessions: [{ id: "pty_a", title: "atlas shell", cwd: "/clients/atlas" }, { id: "pty_b", title: "build", cwd: "/w" }] };
    const w = wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, BIRCH);
    expect(JSON.stringify(w.output)).not.toContain("atlas");
    expect(JSON.stringify(w.output)).toContain("pty_b");
    expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 }]);
    const widget = { kind: "list", title: "Running sessions", subtitle: "2 running", items: [{ id: "pty_a", title: "atlas shell" }, { id: "pty_b", title: "build" }], footer: { text: "Open Terminal" } };
    expect(wallTerminalOutput(sessionRooms, "terminal.widget.sessions.v1", widget, HALLWAY_ROOM).output).toEqual({ ...widget, subtitle: "1 running", items: [{ id: "pty_b", title: "build" }] });
    // The active shell's output, read with no id, is held back whole when it is Atlas's.
    const read = wallTerminalOutput(sessionRooms, "terminal.output.v1", { sessionId: "pty_a", text: ATLAS_PRICE }, BIRCH);
    expect(read.output).toEqual({ customs: "This terminal session was used in another room." });
    expect(read.stops).toEqual([expect.objectContaining({ room: ATLAS.id, kind: "terminal" })]);
    expect(wallTerminalOutput(sessionRooms, "terminal.output.v1", { text: ATLAS_PRICE }, BIRCH).output).toEqual({ customs: "This terminal session was used in another room." });
    // Another shell, its own Room, or no Room: untouched.
    const own = { sessionId: "pty_b", text: "ok" };
    expect(wallTerminalOutput(sessionRooms, "terminal.output.v1", own, BIRCH)).toEqual({ output: own, stops: [] });
    expect(wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, ATLAS)).toEqual({ output: list, stops: [] });
    expect(wallTerminalOutput(sessionRooms, "terminal.sessions.v1", list, undefined)).toEqual({ output: list, stops: [] });
    // A record that cannot be read holds back every shell.
    expect(wallTerminalOutput(undefined, "terminal.sessions.v1", list, BIRCH).output).toEqual({ sessions: [] });
  });

  it("records a shell a run starts or types into in a Room, never in the hallway or with no Room", async () => {
    const kv = new MemoryKv();
    expect(await recordSessionUse(kv, "terminal.start.v1", {}, { sessionId: "pty_1" }, ATLAS, 5)).toBe("pty_1");
    expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_2", data: "ls" }, { ok: true, sessionId: "pty_2" }, BIRCH, 6)).toBe("pty_2");
    expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_3", data: "ls" }, { ok: true, sessionId: "pty_3" }, HALLWAY_ROOM, 7)).toBeUndefined();
    expect(await recordSessionUse(kv, "terminal.input.v1", { sessionId: "pty_4", data: "ls" }, {}, undefined, 8)).toBeUndefined();
    expect(await recordSessionUse(kv, "terminal.output.v1", { sessionId: "pty_5" }, { sessionId: "pty_5", text: "" }, ATLAS, 9)).toBeUndefined();
    const map = await readTerminalRooms(kv);
    expect([...(map?.keys() ?? [])].sort()).toEqual(["pty_1", "pty_2"]);
    expect(map?.get("pty_1")).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
    expect(await readTerminalRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
    expect(readSessionRooms([{ session: "bad id!", room: ATLAS.id }, { session: "pty_x", room: HALLWAY }, "junk"])).toEqual([]);
  });

  it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
    const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal" as const, count: 2 };
    expect(stopKey(stop)).toBe(`terminal:${ATLAS.id}`);
    expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
    expect(customsChipText(stop)).toBe("2 terminal sessions used in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText({ ...stop, count: 1 })).toBe("1 terminal session used in Client Atlas stays there. The agent did not see it.");
    expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, sessions: 2, notes: 0 })]);
    expect(carryingSummary({ room: BIRCH.id, roomName: BIRCH.name, here: { notes: 1, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] }, [stop]))
      .toBe("Carrying Client Birch and no room: 1 note. 2 terminal sessions stayed in Client Atlas.");
    expect(terminalCustomsNote(stop)).toContain("2 terminal sessions used in another room (Client Atlas) were left out");
    expect(terminalCustomsNote(stop, { refused: true })).toContain("so the call was not made");
  });
});

describe("walls on the Terminal in a run", () => {
  it("records the shell a run uses in Atlas, and keeps it and its output from Birch", async () => {
    const { p, screens } = terminalPlatform();
    await workInAtlas(p);
    expect(screens.get("pty_1")).toContain("12% off");
    expect((await readTerminalRooms(p.store))?.get("pty_1")).toMatchObject({ room: ATLAS.id });

    const before = p.invocations.length;
    const from = p.requests.length;
    p.script.push(
      [tool("t3", "terminal__sessions__v1", {}), done("tool_use")],
      [tool("t4", "terminal__output__v1", { sessionId: "pty_1" }), tool("t5", "terminal__input__v1", { sessionId: "pty_1", data: "history", appendNewline: true }), done("tool_use")],
      [tool("t6", "terminal__output__v1", {}), done("tool_use")],
      [text("Only the shared shell."), done()],
    );
    const r = await runTurn(p, { text: "What is open in the terminal?", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    // The model named that shell itself; the Terminal's list never did.
    expect(JSON.stringify(r.run.steps.find((s) => s.action === "terminal.sessions.v1")?.output)).not.toContain("pty_1");
    expect(out).toContain("pty_shared");
    expect(out).toContain("1 terminal session used in another room (Client Atlas) was left out of this result.");
    expect(out).toContain("This terminal session was used in another room (Client Atlas) and stays there, so the call was not made.");
    // The list and the active shell's read went (they only read, and came back walled); the read and the typing by id did not.
    expect(p.invocations.slice(before).map((x) => x.action)).toEqual(["terminal.sessions.v1", "terminal.output.v1"]);
    expect(r.run.steps.filter((s) => s.customs?.kind === "terminal")).toHaveLength(1); // one chip per Room per run
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border" && s.action?.startsWith("terminal."))).toHaveLength(2);
    expect(JSON.stringify(r.run.steps)).not.toContain("12%");
  });

  it("never types a command naming a file written in Atlas, from Birch or the hallway", async () => {
    const { p, screens } = terminalPlatform();
    await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
    const before = p.invocations.length;
    p.script.push([tool("t7", "terminal__input__v1", { sessionId: "pty_shared", data: "cat briefs/atlas-pricing.md", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
    const r = await runTurn(p, { text: "Print the pricing brief", options: opts(inBirch) });
    expect(p.invocations.slice(before)).toEqual([]);
    expect(screens.get("pty_shared")).toBe("$ ");
    const step = r.run.steps.find((s) => s.action === "terminal.input.v1");
    expect(step?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
    expect(JSON.stringify(step?.input)).toBe("{}");
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This command names a workspace file written in another room (Client Atlas), which stays there, so it was not typed.");

    p.script.push([tool("t8", "terminal__input__v1", { sessionId: "pty_shared", data: "cat briefs/*", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
    await runTurn(p, { text: "Print the briefs", options: opts(inHallway) });
    expect(p.invocations.slice(before)).toEqual([]);
  });

  it("lets Atlas use its own shell, changes nothing with no Room, and keeps a hallway shell shared", async () => {
    const { p } = terminalPlatform();
    await workInAtlas(p);
    p.script.push([tool("t9", "terminal__output__v1", { sessionId: "pty_1" }), done("tool_use")], [text("Here."), done()]);
    let from = p.requests.length;
    const own = await runTurn(p, { text: "Read the shell", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("12%");
    expect(own.run.steps.some((s) => s.customs)).toBe(false);

    p.script.push([tool("t10", "terminal__output__v1", { sessionId: "pty_1" }), done("tool_use")], [text("Here."), done()]);
    from = p.requests.length;
    const off = await runTurn(p, { text: "Read the shell", options: opts() });
    expect(sent(p, from)).toContain("12%");
    expect(off.run.steps.some((s) => s.customs)).toBe(false);

    p.script.push([tool("t11", "terminal__input__v1", { sessionId: "pty_shared", data: "npm test", appendNewline: true }), done("tool_use")], [text("Ran."), done()]);
    await runTurn(p, { text: "Run the tests", options: opts(inHallway) });
    expect((await readTerminalRooms(p.store))?.has("pty_shared")).toBe(false);
    expect(readSessionRooms(await p.store.get(TERMINAL_ROOMS_KEY)).map((r) => r.session)).toEqual(["pty_1"]);
  });
});

describe("the chip for terminal sessions", () => {
  function makeController() {
    const kv = new Map<string, unknown>();
    const askInRoom = vi.fn(async () => ({ ok: true }));
    const mini = {
      context: { workspace: "w" }, settings: {}, room: BIRCH,
      on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    return { c, askInRoom };
  }
  const stop: Step = { id: "step_1", kind: "tool", action: "terminal.sessions.v1", title: "List terminal sessions", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "session", kind: "terminal", count: 1 } } as Step;
  const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What is open in the terminal?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

  it("says what stayed in that Room, offers only asking there, and refuses a bring", async () => {
    const { c, askInRoom } = makeController();
    c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    expect(root.textContent).toContain("1 terminal session used in Client Atlas stays there. The agent did not see it.");
    expect(root.querySelector('[aria-label="Customs: terminal sessions kept in another room"]')).not.toBeNull();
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
