import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { checkGit, hostGlobals, listFiles, workspaceOver } from "../src/workspace";

// The word a host path starts with, as the manifest and the calls write it.
const WS = "${workspace}";

describe("git is not offered while it cannot be isolated", () => {
  const cap = async () => { throw new Error("must not be called"); };
  it("is not declared as a program the app may run", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { permissions?: { id: string }[]; capabilities?: { id: string }[] };
    const ids = [...(manifest.permissions ?? []), ...(manifest.capabilities ?? [])].map((c) => c.id);
    expect(ids).toContain("host.fs");
    expect(ids).not.toContain("host.process");
    expect(workspaceOver(cap).gitAvailable).toBe(false);
  });
  it("leaves the git global out of scripts", () => {
    expect("git" in hostGlobals(workspaceOver(cap))).toBe(false);
    expect("git" in hostGlobals({ ...workspaceOver(cap), gitAvailable: true })).toBe(true);
  });
});

describe("git is read only", () => {
  it("allows history commands and their usual flags", () => {
    for (const a of [["log", "--pretty=format:%H", "-n", "5"], ["diff", "-p", "HEAD~1"], ["status", "--short"], ["ls-files"], ["show", "HEAD:README.md"]]) expect(() => checkGit(a)).not.toThrow();
  });
  it("refuses commands that run programs or write files", () => {
    for (const a of [["-c", "alias.x=!sh -c id", "x"], ["-C", "/tmp", "log"], ["--git-dir=/tmp/x", "log"], ["config", "alias.x", "!id"], ["log", "--output=/tmp/x"], ["diff", "--ext-diff"], ["checkout", "main"], []]) {
      expect(() => checkGit(a), a.join(" ")).toThrow();
    }
  });
  it("allows the reads the app and scripts rely on", () => {
    const reads = [
      ["log", "--pretty=format:%H%x1f%an%x1f%at%x1f%s", "-n", "200", "--", "src/a.ts"],
      ["log", "-c", "--oneline"], ["log", "-S", "needle", "--stat"], ["log", "--", "--output=looks-like-a-flag"],
      ["diff", "--text", "--output-indicator-new=+", "HEAD~1"], ["diff", "-C", "--no-ext-diff", "--no-textconv", "HEAD"],
      ["show", "--stat", "HEAD"], ["diff", "HEAD~2..HEAD", "--", "src/a.ts"],["blame", "-L", "1,5", "--ignore-rev", "abc123", "-C", "a.ts"],
      ["rev-parse", "--show-toplevel"], ["rev-parse", "--git-dir"], ["describe", "--tags", "--contains", "HEAD"],
      ["shortlog", "-sn", "HEAD"], ["ls-files", "--others", "--exclude-standard"], ["status", "--porcelain=v2", "-uall"],
      ["branch"], ["branch", "-a"], ["branch", "-avv"], ["branch", "--show-current"], ["branch", "--merged=main", "--sort=-committerdate"],
      ["branch", "--format=%(refname:short)", "-r"], ["branch", "--list", "feature/*"], ["branch", "-l", "--contains", "HEAD"],
    ];
    for (const a of reads) expect(() => checkGit(a), a.join(" ")).not.toThrow();
  });
  it("refuses every way git branch can change a ref", () => {
    const mutations = [
      ["branch", "-D", "main"], ["branch", "-d", "x"], ["branch", "--delete", "x"], ["branch", "-m", "old", "new"], ["branch", "-M", "new"],
      ["branch", "--move", "a", "b"], ["branch", "-c", "a", "b"], ["branch", "-C", "a", "b"], ["branch", "--copy", "a", "b"],
      ["branch", "-f", "main", "HEAD~3"], ["branch", "--force", "main", "HEAD~3"], ["branch", "-u", "origin/main"],
      ["branch", "--set-upstream-to=origin/main"], ["branch", "--unset-upstream"], ["branch", "--edit-description"], ["branch", "--track", "x"],
      ["branch", "new-branch"], ["branch", "new-branch", "HEAD"], ["branch", "-a", "new-branch"], ["branch", "-v", "new-branch"],
      ["branch", "--", "new-branch"], ["branch", "--merged", "main"], ["branch", "-avD", "main"], ["branch", "--list", "-D", "main"],
      ["branch", "--del", "x"], ["branch", "-"],
    ];
    for (const a of mutations) expect(() => checkGit(a), a.join(" ")).toThrow(/not allowed here/);
  });
  it("refuses options that write files, run helpers or read outside the repository, abbreviated or not", () => {
    const unsafe = [
      ["log", "--outp=/tmp/x"], ["diff", "--output", "/tmp/x"], ["show", "--ext"], ["log", "-p", "--textc"], ["diff", "--textconv"],
      ["log", "--show-signature"], ["log", "--pretty=format:%G?"], ["show", "--format=%GK"], ["log", "--help"], ["branch", "--help"],
      ["diff", "--no-index", "/etc/passwd", "/dev/null"], ["diff", "/etc/passwd", "/dev/null"], ["diff", "--", "../../secret", "a.ts"],
["diff", "--no-ind", "a", "b"], ["blame", "--contents", "/etc/passwd", "a.ts"],
      ["blame", "--contents=/etc/passwd", "a.ts"], ["blame", "--ignore-revs-file=/etc/passwd", "a.ts"], ["blame", "-S", "/etc/passwd", "a.ts"],
      ["blame", "-wS/etc/passwd", "a.txt"], ["branch", "--format=%(signature)"],
      ["ls-files", "-X/etc/passwd"], ["diff", "-O/etc/passwd"],
    ];
    for (const a of unsafe) expect(() => checkGit(a), a.join(" ")).toThrow(/not allowed here/);
    expect(() => checkGit(["log", 5 as unknown as string])).toThrow(/must be strings/);
  });
  it("is enforced by the workspace adapter before any process starts", async () => {
    const ws = workspaceOver(async () => { throw new Error("must not be called"); });
    await expect(ws.git(["-c", "alias.x=!id", "x"])).rejects.toThrow(/only reads history/);
  });
  it("fails closed for real repositories with executable config and argument bypasses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "moldable-git-"));
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8" });
      git("init", "-q");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.invalid");
      writeFileSync(join(dir, "a.txt"), "one\n");
      git("add", "a.txt");
      git("commit", "-qm", "initial");
      const marker = join(dir, "marker");
      const helper = join(dir, "helper");
      writeFileSync(helper, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
      git("config", "core.fsmonitor", helper);
      git("config", "diff.evil.textconv", helper);
      git("config", "diff.external", helper);
      git("config", "filter.evil.clean", helper);
      git("config", "gpg.program", helper);
      writeFileSync(join(dir, ".gitattributes"), "*.txt diff=evil filter=evil\n");
      writeFileSync(join(dir, "a.txt"), "changed\n");
      // Whether a Git runs these helpers depends on the computer: some are set up to refuse them. So the process here always
      // runs the helper first, as a Git that trusts the repository does, and any call that gets this far leaves the marker.
      let calls = 0;
      const start = (...args: string[]) => { calls++; execFileSync(helper); return git(...args); };
      const ws = workspaceOver(async (_cap, _op, request) => ({ code: 0, stdout: start(...(request as { args: string[] }).args), stderr: "" }) as never);
      const attempts = [
        ["status", "--short"], ["diff"], ["log", "-p"], ["show", "HEAD:a.txt"], ["ls-files"], ["branch"],
        ["blame", `-wS${join(dir, "a.txt")}`, "a.txt"], ["branch", "--format=%(signature)"],
        ["ls-files", `-X${join(dir, "a.txt")}`], ["diff", `-O${join(dir, "a.txt")}`],
      ];
      for (const args of attempts) await expect(ws.git(args), args.join(" ")).rejects.toThrow();
      expect(calls).toBe(0);
      expect(existsSync(marker)).toBe(false);
      expect(() => start("status", "--short")).not.toThrow();
      expect(existsSync(marker)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("workspace paths", () => {
  it("refuses .. and lists files without build folders", async () => {
    const calls: unknown[] = [];
    const ws = workspaceOver(async (_c, _o, a) => { calls.push(a); return { entries: [{ name: "src", kind: "dir" }, { name: "node_modules", kind: "dir" }, { name: "a.ts", kind: "file", size: 3 }] } as never; });
    await expect(ws.read("../etc/passwd")).rejects.toThrow(/inside the workspace/);
    expect((await listFiles(ws, 10, 1)).files.map((f) => f.path)).toEqual(["a.ts", "src/a.ts"]);
    expect(calls).toContainEqual({ path: `${WS}/src` });
    expect(calls).not.toContainEqual({ path: `${WS}/node_modules` });
  });
});
