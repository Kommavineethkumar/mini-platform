import { describe, expect, it } from "vitest";
import { CATALOGUE, catalogueFor, copilotView, explain, tokenize } from "../src/copilot";

// Co-pilot suggests commands the session's own shell has: PowerShell and the Command Prompt never get `ls -la`, `grep` or
// `open .`, and "open this folder" is each system's own command.
const ps = catalogueFor("powershell", "win"), cmd = catalogueFor("cmd", "win");
const has = (list: typeof CATALOGUE, c: string) => list.some((e) => e.cmd === c);
const view = (typed: string, shell: Parameters<typeof catalogueFor>[0], os: Parameters<typeof catalogueFor>[1]) => copilotView(typed, [], { before: `> ${typed}`, after: "", room: 60 }, shell, os);

describe("the commands of the shell a session runs", () => {
  it("PowerShell and the Command Prompt get no Unix-only command", () => {
    for (const c of ["ls -la", "grep", "find . -name", "du -sh", "df -h", "ps aux", "touch", "chmod +x", "export", "which", "open .", "python3"]) {
      expect(has(ps, c), c).toBe(false);
      expect(has(cmd, c), c).toBe(false);
      expect(has(CATALOGUE, c), c).toBe(true);
    }
    for (const c of ["git status", "npm install", "docker ps", "code .", "explorer ."]) { expect(has(ps, c), c).toBe(true); expect(has(cmd, c), c).toBe(true); }
    expect([has(ps, "ls"), has(cmd, "ls"), has(cmd, "dir"), has(cmd, "cls")]).toEqual([true, false, true, true]);
  });
  it("names no command twice", () => {
    for (const l of [ps, cmd]) expect(new Set(l.map((e) => e.cmd)).size).toBe(l.length);
  });
  it("offers and explains them at the prompt", () => {
    expect(view("explo", "powershell", "win")).toMatchObject({ ghost: "rer .", explain: "Opens this folder in File Explorer." });
    expect(view("ls -", "powershell", "win")).toMatchObject({ ghost: "Force", explain: "Lists every file here, hidden ones too, with sizes and dates." });
    expect(view("tas", "cmd", "win")).toMatchObject({ ghost: "klist", explain: "Lists every running program." });
    expect(view("Get-Pr", "powershell", "win")).toMatchObject({ ghost: "ocess" });
    expect(explain("get-process", ps, true)).toBe("Lists every running program.");
  });
  it("reads a Windows path whole", () => {
    expect(explain("cd C:\\Users\\asha", ps, true)).toBe("Moves to the folder C:\\Users\\asha.");
    expect(tokenize("a\\ b").map((t) => t.text)).toEqual(["a b"]);
  });
  it("a Mac keeps its list; a Unix shell elsewhere opens the folder that system's way", () => {
    expect(catalogueFor("posix", "mac")).toBe(CATALOGUE);
    expect(view("ope", "posix", "mac")).toMatchObject({ ghost: "n .", explain: "Opens this folder in the Finder." });
    expect(has(catalogueFor("posix", "linux"), "xdg-open .")).toBe(true);
    expect(has(catalogueFor("posix", "win"), "explorer .")).toBe(true);
    expect(catalogueFor("posix", "linux").some((e) => /Finder/.test(e.explain))).toBe(false);
  });
});
