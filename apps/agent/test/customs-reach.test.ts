// Customs, round forty-nine (moonshots.html#customs; LABS-BUILT.md "Customs"): Terminal commands that reach a file without
// naming it. Round forty-seven kept Client Birch from typing `cat briefs/atlas-pricing.md`, but `grep -r renewal .` printed
// Atlas's pricing line by line and never named the file. Now a command that reads files it does not name is not typed when
// the folders it reaches hold a file written in another Room, and output lines that name such a file are left out.
import { describe, expect, it } from "vitest";
import { FILES_ROOMS_KEY, roomsByFile } from "../src/core/customs-files";
import { commandParts, contentReach, lineNames, programOf, reachedFileCustomsNote, reachedWalledFile, rootReaches, wallOutputLines } from "../src/core/customs-reach";
import { terminalCallStop } from "../src/core/customs-terminal";
import { runTurn } from "../src/core/loop";
import { HALLWAY } from "../src/core/memory";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inHallway = { context: { room: HALLWAY } };
const ATLAS_PRICE = "400 seats at 12% off, renewal 1 June";
const PATH = "briefs/atlas-pricing.md";
const files = roomsByFile([{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
const here = (room: { id: string; name?: string }, workspace?: string) => ({ room, ...(workspace ? { workspace } : {}) });
const reached = (data: string, at = here(BIRCH)) => reachedWalledFile(files, data, at)?.path;

describe("reading a command line", () => {
  it("splits on pipes and separators outside quotes, and takes substitutions out", () => {
    const { parts, substituted } = commandParts(`grep 'a|b' x.txt | wc -l; echo "done && more" && cat $(find . -name '*.md')`);
    expect(parts.map((p) => [p.words[0], p.piped])).toEqual([["grep", true], ["wc", false], ["echo", false], ["cat", false]]);
    expect(parts[0].words).toEqual(["grep", "a|b", "x.txt"]);
    expect(parts[2].words).toEqual(["echo", "done && more"]);
    expect(substituted[0][0].words).toEqual(["find", ".", "-name", "*.md"]);
    expect(commandParts("ls 2>&1 | sort").parts.map((p) => p.words[0])).toEqual(["ls", "sort"]);
  });

  it("finds the program under wrappers, settings and redirections", () => {
    expect(programOf(["sudo", "-u", "me", "LC_ALL=C", "grep", "-r", "x"])?.program).toBe("grep");
    expect(programOf(["env", "-i", "A=1", "/usr/bin/rg", "x"])).toEqual({ program: "rg", args: ["x"] });
    expect(programOf(["timeout", "5", "ag", "x", ">", "out.txt"])).toEqual({ program: "ag", args: ["x"] });
  });

  it("knows which commands read files they do not name, and where", () => {
    const reach = (line: string) => contentReach(commandParts(line).parts[0]);
    expect(reach("grep -rn renewal .")).toEqual(["."]);
    expect(reach("grep -R --include=*.md renewal briefs docs")).toEqual(["briefs", "docs"]);
    expect(reach("grep -r -e renewal")).toBe("all");
    expect(reach("rg renewal")).toBe("all");
    expect(reach("rg -g '*.md' renewal")).toBe("all");
    expect(reach("rg -t md renewal src")).toEqual(["src"]);
    expect(reach("git grep renewal")).toBe("all");
    expect(reach("git diff")).toBe("all");
    expect(reach("git diff HEAD~1 -- src")).toEqual(["src"]);
    expect(reach("git log -p")).toBe("all");
    expect(reach("find . -name '*.md' -exec cat {} +")).toEqual(["."]);
    expect(reach("tar czf out.tgz briefs")).toEqual(["out.tgz", "briefs"]);
    expect(reach("cp -r briefs /tmp/x")).toEqual(["briefs"]);
    expect(reach("xargs cat")).toBe("all");
    // A long flag Mini does not know might take the next word, so the folder can't be told: everything.
    expect(reach("rg --frobnicate md renewal src")).toBe("all");
    // Names only, a plain grep on a named file or a pipe, a plain listing, a log without patches: not a content read.
    for (const line of ["grep -rl renewal .", "rg --files", "grep renewal notes.txt", "ls -la", "find . -name '*.md'", "git log --oneline", "git diff --stat", "git status", "cp a.txt b.txt", "tar xzf out.tgz", "npm test"]) {
      expect(reach(line), line).toBeUndefined();
    }
  });

  it("places a folder against a file's path", () => {
    expect(rootReaches(".", PATH)).toBe(true);
    expect(rootReaches("./", PATH)).toBe(true);
    expect(rootReaches("..", PATH)).toBe(true);
    expect(rootReaches("~/ws", PATH)).toBe(true);
    expect(rootReaches("/Users/me/ws", PATH)).toBe(true);
    expect(rootReaches("src/*", PATH)).toBe(true);
    expect(rootReaches("briefs", PATH)).toBe(true);
    expect(rootReaches("Briefs/", PATH)).toBe(true);
    expect(rootReaches(PATH, PATH)).toBe(true);
    expect(rootReaches("src", PATH)).toBe(false);
    expect(rootReaches("brief", PATH)).toBe(false);
    expect(rootReaches("docs/briefs-old", PATH)).toBe(false);
  });
});

describe("commands that reach a walled file without naming it", () => {
  it("are stopped when the folders they read hold a file written in another Room", () => {
    for (const line of [
      "grep -rn renewal .",
      "grep -r renewal",
      "rg renewal",
      "rg -i renewal briefs/",
      "ag renewal",
      "git grep -n renewal",
      "git diff",
      "git show HEAD",
      "git log -p -3",
      "find . -type f -exec cat {} \\;",
      "find briefs -delete",
      "fd md -x cat",
      "tar czf /tmp/all.tgz .",
      "zip -r out.zip briefs",
      "cp -R briefs /tmp/b",
      "rsync -a ./ /tmp/copy",
      "ls | xargs cat",
      "find . -name '*.md' | xargs head",
      "ls briefs | while read f; do cat \"briefs/$f\"; done",
      "for f in $(ls briefs); do cat briefs/$f; done",
      "cat $(find . -name '*.md')",
      "head `git ls-files`",
      "git ls-files | sh -c 'xargs cat'",
      "cd /tmp && grep -r renewal ~/ws",
    ]) {
      expect(reached(line), line).toBe(PATH);
    }
  });

  it("go ahead when they read elsewhere, name their files, only list names, or run in the file's own Room", () => {
    for (const line of ["grep -rn renewal src", "rg renewal src tests", "git diff -- src", "find src -exec wc -l {} +", "cp -r src /tmp/s", "ls -la", "git status", "grep -rl renewal .", "echo $(pwd)", "cd $(git rev-parse --show-toplevel)", "npm test", "cat README.md"]) {
      expect(reached(line), line).toBeUndefined();
    }
    expect(reached("grep -r renewal .", here(ATLAS))).toBeUndefined();
    expect(reachedWalledFile(roomsByFile([{ path: PATH, room: ATLAS.id, workspace: "ws_a", at: 1 }]), "grep -r renewal .", here(BIRCH, "ws_b"))).toBeUndefined();
    expect(reachedWalledFile(new Map(), "grep -r renewal .", here(BIRCH))).toBeUndefined();
  });

  it("are a files stop with no path, and the model is told to name its files", () => {
    const stop = terminalCallStop(new Map(), files, "terminal.input.v1", { sessionId: "pty_b", data: "grep -rn renewal ." }, here(BIRCH));
    expect(stop).toMatchObject({ stop: { room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 }, reached: true });
    expect(JSON.stringify(stop)).not.toContain("atlas-pricing");
    // Naming the file is still round forty-seven's stop, not this one.
    expect(terminalCallStop(new Map(), files, "terminal.input.v1", { sessionId: "pty_b", data: "cat briefs/atlas-pricing.md" }, here(BIRCH))).not.toHaveProperty("reached");
    const note = reachedFileCustomsNote({ room: ATLAS.id, roomName: ATLAS.name });
    expect(note).toContain("another room (Client Atlas)");
    expect(note).toContain("Name the files this task needs instead.");
    expect(note).not.toContain("atlas-pricing");
  });
});

describe("output lines that name a walled file", () => {
  it("matches a path, or a name as a word of its own", () => {
    expect(lineNames("./briefs/atlas-pricing.md:3: renewal", PATH)).toBe(true);
    expect(lineNames("atlas-pricing.md  birch-brief.md", PATH)).toBe(true);
    expect(lineNames("?? Briefs/Atlas-Pricing.md", PATH)).toBe(true);
    expect(lineNames("old-atlas-pricing.md", PATH)).toBe(false);
    expect(lineNames("atlas-pricing.md.bak", PATH)).toBe(false);
  });

  it("are left out of what a walled run reads, counted per Room", () => {
    const out = { sessionId: "pty_b", title: "shell", text: "$ ls briefs\natlas-pricing.md\nbirch-brief.md\n$ " };
    const wall = wallOutputLines(files, "terminal.output.v1", out, here(BIRCH));
    expect(wall.output).toEqual({ ...out, text: "$ ls briefs\nbirch-brief.md\n$ " });
    expect(wall.stops).toEqual([expect.objectContaining({ room: ATLAS.id, roomName: ATLAS.name, kind: "files", count: 1 })]);
    expect(JSON.stringify(wall.stops)).not.toContain("atlas-pricing");
    // Its own Room, no Room, another action, nothing named: unchanged.
    expect(wallOutputLines(files, "terminal.output.v1", out, here(ATLAS)).output).toBe(out);
    expect(wallOutputLines(files, "terminal.output.v1", out, undefined).output).toBe(out);
    expect(wallOutputLines(files, "terminal.sessions.v1", out, here(BIRCH)).output).toBe(out);
    expect(wallOutputLines(files, "terminal.output.v1", { text: "$ ls\nsrc\n" }, here(BIRCH)).stops).toEqual([]);
    // A record that can't be read holds the text back whole.
    const held = wallOutputLines(undefined, "terminal.output.v1", out, here(BIRCH));
    expect((held.output as { text: string }).text).toBe("");
    expect(held.stops[0]?.room).toBe("_unknown");
  });
});

/** A small Terminal whose shell answers `grep -r` with Atlas's pricing and `ls` with the brief names. */
function terminalPlatform() {
  const screens = new Map<string, string>([["pty_shared", "$ "]]);
  const p = new FakePlatform({
    actions: [action("terminal.sessions.v1"), action("terminal.output.v1"), action("terminal.input.v1", "local")],
    invoke: async (a, input) => {
      const i = (input ?? {}) as { sessionId?: string; data?: string };
      if (a === "terminal.input.v1") {
        const sid = i.sessionId ?? "";
        const data = i.data ?? "";
        const said = data.startsWith("grep") ? `${PATH}:1:${ATLAS_PRICE}` : data.startsWith("ls") ? "atlas-pricing.md\nbirch-brief.md" : "ok";
        screens.set(sid, `${screens.get(sid) ?? ""}${data}\n${said}\n`);
        return { status: "ok", output: { ok: true, sessionId: sid, bytes: data.length } };
      }
      if (a === "terminal.output.v1") {
        const sid = i.sessionId ?? "pty_shared";
        return { status: "ok", output: { sessionId: sid, title: "shell", text: screens.get(sid) ?? "" } };
      }
      return { status: "ok", output: {} };
    },
  });
  return { p, screens };
}

describe("in a run", () => {
  it("never types a recursive search over Atlas's file from Birch or the hallway", async () => {
    const { p, screens } = terminalPlatform();
    await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
    const before = p.invocations.length;
    p.script.push([tool("t1", "terminal__input__v1", { sessionId: "pty_shared", data: "grep -rn renewal .", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
    const r = await runTurn(p, { text: "Find the renewal terms", options: opts(inBirch) });
    expect(p.invocations.slice(before)).toEqual([]);
    expect(screens.get("pty_shared")).toBe("$ ");
    const step = r.run.steps.find((s) => s.action === "terminal.input.v1");
    expect(step?.summary).toBe("Kept at the border");
    expect(step?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
    expect(JSON.stringify(step?.input)).toBe("{}");
    const said = JSON.stringify(p.requests.at(-1)?.messages);
    expect(said).toContain("This command would read files it does not name, in folders that hold a workspace file written in another room (Client Atlas)");
    expect(said).not.toContain("12%");

    p.script.push([tool("t2", "terminal__input__v1", { sessionId: "pty_shared", data: "ls | xargs cat", appendNewline: true }), done("tool_use")], [text("Could not."), done()]);
    await runTurn(p, { text: "Print everything", options: opts(inHallway) });
    expect(p.invocations.slice(before)).toEqual([]);
  });

  it("leaves Atlas's file out of a listing Birch reads, and lets Atlas and a run with no Room read it all", async () => {
    const { p } = terminalPlatform();
    await p.store.set(FILES_ROOMS_KEY, [{ path: PATH, room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
    p.script.push(
      [tool("t3", "terminal__input__v1", { sessionId: "pty_shared", data: "ls briefs", appendNewline: true }), done("tool_use")],
      [tool("t4", "terminal__output__v1", { sessionId: "pty_shared" }), done("tool_use")],
      [text("Listed."), done()],
    );
    const r = await runTurn(p, { text: "List the briefs", options: opts(inBirch) });
    const said = JSON.stringify(p.requests.at(-1)?.messages);
    expect(said).toContain("birch-brief.md");
    expect(said).not.toContain("atlas-pricing");
    expect(said).toContain("1 file written in another room (Client Atlas) was left out of this result.");
    const read = r.run.steps.find((s) => s.action === "terminal.output.v1");
    expect(read?.customs).toMatchObject({ room: ATLAS.id, kind: "files" });
    expect(JSON.stringify(read?.output)).not.toContain("atlas-pricing");

    // Birch's own shell is now kept in Birch (round forty-seven), so each works in a shell of its own.
    for (const [o, sid] of [[inAtlas, "pty_atlas"], [{}, "pty_plain"]] as const) {
      p.script.push([tool("t5", "terminal__input__v1", { sessionId: sid, data: "grep -rn renewal .", appendNewline: true }), done("tool_use")], [tool("t6", "terminal__output__v1", { sessionId: sid }), done("tool_use")], [text("Found."), done()]);
      await runTurn(p, { text: "Find the renewal terms", options: opts(o) });
      expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("12% off");
    }
  });
});
