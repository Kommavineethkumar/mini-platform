// Terminal on Windows: folder names, tab titles, file links and the copy and paste keys, next to what macOS and Linux keep.
import { describe, expect, it } from "vitest";
import { copilotView, explain, riskOf } from "../src/copilot";
import { pasteChord, shortcutFor, type KeyLike } from "../src/keys";
import { oscTitleShown, shellName, shortCwd, titleFor, toView } from "../src/sessions";
import { findFileLinks, parseOsc7, resolvePath } from "../src/shellint";
import type { PtySession } from "@mini/sdk";

const CMD = "C:\\Windows\\System32\\cmd.exe";
const s = (o: Partial<PtySession>): PtySession => ({ id: "p1", ...o }) as PtySession;
const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe("tab titles and folders", () => {
  it("names the shell the way Windows does, and the folder by its last name", () => {
    expect(titleFor(s({ shell: CMD, cwd: "\\\\?\\C:\\Users\\Pat\\mini" }))).toBe("Command Prompt · mini");
    expect(titleFor(s({ shell: "C:\\Program Files\\PowerShell\\7\\pwsh.exe", cwd: "D:\\work" }))).toBe("PowerShell · work");
    expect(shellName("C:\\Program Files\\Git\\bin\\bash.exe")).toBe("Git Bash");
    expect(shellName("C:\\Windows\\System32\\bash.exe")).toBe("Bash");
    expect(titleFor(s({ shell: "/bin/zsh", cwd: "/Users/pat/mini" }))).toBe("zsh · mini");
    expect(titleFor(s({ shell: "/usr/local/bin/pwsh", cwd: "/home/pat/mini" }))).toBe("pwsh · mini");
  });

  it("does not show the program path the console sets as its title", () => {
    expect(titleFor(s({ shell: CMD, cwd: "C:\\Users\\Pat\\mini", oscTitle: "C:\\WINDOWS\\system32\\cmd.exe" }))).toBe("Command Prompt · mini");
    expect(titleFor(s({ shell: CMD, cwd: "C:\\x", oscTitle: "C:\\WINDOWS\\system32\\cmd.exe - npm  run dev" }))).toBe("npm  run dev");
    expect(oscTitleShown("Administrator: C:\\WINDOWS\\system32\\cmd.exe")).toBe("Administrator: Command Prompt");
    expect(oscTitleShown("Administrator: C:\\WINDOWS\\system32\\cmd.exe - ping mini.dev")).toBe("Administrator: ping mini.dev");
    for (const t of ["vim notes.md", "pat@host: ~/mini", "about cmd.exe and friends", "claude"]) expect(oscTitleShown(t)).toBe(t);
  });

  it("shows a folder without the long-path prefix, and Git Bash's as a Windows folder", () => {
    expect(toView(s({ shell: CMD, cwd: "\\\\?\\C:\\Users\\Pat\\mini" })).cwd).toBe("C:\\Users\\Pat\\mini");
    expect(toView(s({ shell: "/bin/zsh", cwd: "/Users/pat/mini" })).cwd).toBe("/Users/pat/mini");
    expect(parseOsc7("file:///C:/Users/Pat/My%20code")).toBe("C:\\Users\\Pat\\My code");
    expect(parseOsc7("file://host/home/pat")).toBe("/home/pat");
    expect(shortCwd("C:\\Users\\Pat\\mini", "C:\\Users\\Pat")).toBe("~\\mini");
  });
});

describe("file links in output", () => {
  const link = (text: string, windows = true) => findFileLinks(text, { windows }).map((l) => [l.path, l.line, l.col]);
  it("finds Windows paths with a line and a column", () => {
    expect(link("src\\app.ts:12:4 - error TS2304")).toEqual([["src\\app.ts", 12, 4]]);
    expect(link("At C:\\Users\\Pat\\build.ps1:7 char:3")).toEqual([["C:\\Users\\Pat\\build.ps1", 7, undefined]]);
    expect(link("  --> crates\\mini\\src\\main.rs:3:1")).toEqual([["crates\\mini\\src\\main.rs", 3, 1]]);
    expect(link("src/app.ts(10,2): error")).toEqual([["src/app.ts", 10, 2]]);
    expect(link("see https://mini.dev/a/b.html:80")).toEqual([]);
    expect(link("C:\\Users\\Pat\\build.ps1:7", false)).not.toEqual([["C:\\Users\\Pat\\build.ps1", 7, undefined]]);
  });

  it("resolves them against the session's folder", () => {
    const cwd = "\\\\?\\C:\\Users\\Pat\\mini";
    expect(resolvePath("src\\app.ts", cwd)).toBe("C:\\Users\\Pat\\mini\\src\\app.ts");
    expect(resolvePath("../notes/a.md", cwd)).toBe("C:\\Users\\Pat\\notes\\a.md");
    expect(resolvePath("D:/x/y.rs", cwd)).toBe("D:\\x\\y.rs");
    expect(resolvePath("\\temp\\a.log", cwd)).toBe("C:\\temp\\a.log");
    expect(resolvePath("a.ts", "\\\\nas\\work\\mini")).toBe("\\\\nas\\work\\mini\\a.ts");
    expect(resolvePath("../a.ts", "/home/pat/mini")).toBe("/home/pat/a.ts");
  });
});

describe("Ctrl+C and Ctrl+V", () => {
  it("copies on Windows while text is selected, and stops the program otherwise", () => {
    expect(shortcutFor(k("c", { ctrlKey: true }), "win", true)).toBe("copy");
    expect(shortcutFor(k("c", { ctrlKey: true }), "win", false)).toBeNull();
    for (const os of ["mac", "linux"] as const) expect(shortcutFor(k("c", { ctrlKey: true }), os, true)).toBeNull();
  });
  it("pastes with Ctrl+V on Windows only", () => {
    expect(pasteChord(k("v", { ctrlKey: true }), "win")).toBe(true);
    expect(pasteChord(k("v", { ctrlKey: true, altKey: true }), "win")).toBe(false);
    expect(pasteChord({ ...k("v", { ctrlKey: true }), type: "keyup" }, "win")).toBe(false);
    for (const os of ["mac", "linux"] as const) expect(pasteChord(k("v", { ctrlKey: true }), os)).toBe(false);
  });
});

describe("the co-pilot's suggestions", () => {
  const view = (typed: string, os?: "mac" | "win" | "linux") => copilotView(typed, [], { before: `> ${typed}`, after: "", room: 80 }, os);
  it("offers commands Windows has", () => {
    expect(view("st", "win")).toMatchObject({ ghost: "art .", explain: "Opens this folder in File Explorer." });
    expect(view("di", "win")?.ghost).toBe("r");
    expect(view("git st", "win")?.ghost).toBe("atus");
    expect(view("ope", "win")).toBeNull();
    expect(view("ope", "mac")).toMatchObject({ ghost: "n .", explain: "Opens this folder in the Finder." });
    expect(view("st", "mac")?.ghost).toBeUndefined();
  });
  it("warns before Windows' own ways to lose files", () => {
    expect(riskOf("rd /S /Q build", "win")).toMatchObject({ level: "danger", start: 3, end: 5 });
    expect(riskOf("Remove-Item build -Recurse -Force", "win")?.why).toContain("Recycle Bin");
    expect(riskOf("format D:", "win")?.why).toBe("Erases everything on that drive.");
    expect(riskOf("del a.txt", "win")).toMatchObject({ level: "caution" });
    expect(explain("rd build", "win")).toBe("Deletes the folder build if it is empty.");
    expect(explain("type C:\\Users\\Pat\\a.txt", "win")).toBe("Prints the contents of C:\\Users\\Pat\\a.txt.");
    expect(riskOf("rm -rf build", "win")?.level).toBe("danger");
  });
});
