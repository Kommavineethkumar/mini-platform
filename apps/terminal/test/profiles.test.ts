import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE, expandSnippet, exportName, exportText, placeholders, readProfiles, readSnippets, searchSnippets, snippetInput, snippetParts, spawnArgs, splitArgs, isSshHost, sshArgs, sshHost,
} from "../src/profiles";
import { CommandHistory } from "../src/history";
import { SCHEME_IDS, contrast, schemeIsDark, schemeTheme } from "../src/theme";

describe("profiles", () => {
  it("keeps the default first and validates stored ones", () => {
    const list = readProfiles([
      { id: "node", name: "Node", shell: "node", args: ["--inspect", 3], env: { NODE_ENV: "dev", "BAD KEY": "x", N: 1 }, scheme: "midnight" },
      { id: "node", name: "Dup" },
      { id: "", name: "No id" },
      { id: "x", name: "Bad scheme", scheme: "neon" },
    ]);
    expect(list.map((p) => p.id)).toEqual(["default", "node", "x"]);
    expect(list[1]).toMatchObject({ shell: "node", args: ["--inspect"], env: { NODE_ENV: "dev" }, scheme: "midnight" });
    expect(list[2].scheme).toBe("");
    expect(readProfiles(null)).toEqual([DEFAULT_PROFILE]);
    // One for each server adds up.
    expect(readProfiles(Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, name: `Server ${i}`, shell: "ssh" })))).toHaveLength(61);
  });
  it("splits argument lines with quotes", () => {
    expect(splitArgs(`-l -c "npm run dev" 'a b' x\\ y`)).toEqual(["-l", "-c", "npm run dev", "a b", "x\\", "y"]);
    // Quotes inside a word, as a shell takes them, and the folders of Windows.
    expect(splitArgs(`--rcfile="/my files/rc" -o ProxyCommand='ssh -W %h:%p jump' ""`)).toEqual(["--rcfile=/my files/rc", "-o", "ProxyCommand=ssh -W %h:%p jump", ""]);
    expect(splitArgs(String.raw`-File "C:\Program Files\x.ps1" "say \"hi\""`)).toEqual(["-File", String.raw`C:\Program Files\x.ps1`, 'say "hi"']);
    expect(splitArgs(`a "b c`)).toEqual(["a", '"b', "c"]);
  });
  it("turns a profile into spawn options; the caller's folder wins", () => {
    const [, p] = readProfiles([{ id: "f", name: "Fish", shell: "fish", args: ["-l"], cwd: "~/x", env: { A: "1" } }]);
    expect(spawnArgs(p, { cols: 80, rows: 24 })).toEqual({ cols: 80, rows: 24, shell: "fish", args: ["-l"], cwd: "~/x", env: { A: "1" }, name: "Fish" });
    expect(spawnArgs(p, { cols: 80, rows: 24, cwd: "/w/tree", name: "agent" })).toMatchObject({ cwd: "/w/tree", name: "agent" });
    expect(spawnArgs(DEFAULT_PROFILE, { cols: 10, rows: 5 })).toEqual({ cols: 10, rows: 5 });
  });
});

describe("ssh profiles", () => {
  it("shares one connection per host and notices a dead link", () => {
    const args = sshArgs("deploy@build.example.com");
    expect(args).toEqual(expect.arrayContaining(["ControlMaster=auto", "ControlPersist=10m", "ServerAliveInterval=15", "ServerAliveCountMax=3", "ConnectTimeout=10"]));
    expect(args.find((a) => a.startsWith("ControlPath="))).toBe("ControlPath=~/.ssh/mini-%C");
    expect(args.slice(-2)).toEqual(["--", "deploy@build.example.com"]);
    expect(args).not.toContain("BatchMode=yes");
  });
  it("leaves out connection sharing on Windows, whose OpenSSH has none, and still recognises those profiles", () => {
    const args = sshArgs("build", "win");
    expect(args.some((a) => a.startsWith("Control"))).toBe(false);
    expect(args).toEqual(expect.arrayContaining(["ServerAliveInterval=15", "ConnectTimeout=10"]));
    expect(sshHost({ shell: "ssh", args })).toBe("build");
    expect(sshHost({ shell: "ssh", args: [...args.slice(0, -1), "-oProxyCommand=x"] })).toBeNull();
  });
  it("hands the pty host the ssh program and its arguments, as for any profile", () => {
    const p = readProfiles([{ id: "s", name: "Build", shell: "ssh", args: sshArgs("build") }]).at(1);
    if (!p) throw new Error("the ssh profile was dropped");
    expect(spawnArgs(p, { cols: 80, rows: 24 })).toMatchObject({ shell: "ssh", args: sshArgs("build"), name: "Build" });
  });
  it("recognises its own profiles and nothing else", () => {
    const p = readProfiles([{ id: "s", name: "Build", shell: "ssh", args: sshArgs("build") }]).at(1);
    if (!p) throw new Error("the ssh profile was dropped");
    expect(sshHost(p)).toBe("build");
    expect(sshHost({ shell: "ssh", args: ["build"] })).toBeNull();
    expect(sshHost({ shell: "fish", args: sshArgs("build") })).toBeNull();
    expect(sshHost({ shell: "ssh", args: sshArgs("-oProxyCommand=x") })).toBeNull();
  });
  it("refuses a host that ssh would read as an option", () => {
    expect(isSshHost("me@host.example")).toBe(true);
    for (const bad of ["", "-oProxyCommand=x", "a b", "host;rm"]) expect(isSshHost(bad)).toBe(false);
  });
});

describe("snippets", () => {
  it("validates, searches and expands placeholders", () => {
    const list = readSnippets([{ id: "1", name: "Test one", text: "npm test -- {{ pattern }} {{pattern}} {{flag}}", run: true }, { id: "1", name: "dup", text: "x" }, { id: "2", name: "", text: "x" }]);
    expect(list).toHaveLength(1);
    expect(placeholders(list[0].text)).toEqual(["pattern", "flag"]);
    expect(expandSnippet(list[0].text, { pattern: "git", flag: "-u" })).toBe("npm test -- git git -u");
    expect(searchSnippets(list, "npm one")).toHaveLength(1);
    expect(searchSnippets(list, "cargo")).toHaveLength(0);
  });
  it("types multi-line snippets line by line and presses Enter only when asked", () => {
    expect(snippetInput("a\nb\n", false)).toBe("a\rb");
    expect(snippetInput("a\r\nb", true)).toBe("a\rb\r");
    // A tab that is typed has the shell complete the line; pasted, it is a tab.
    expect(snippetInput("for i in 1; do\n\techo $i\ndone", true, true)).toBe("for i in 1; do\r\x1b[200~\techo $i\x1b[201~\rdone\r");
    expect(snippetInput("a\tb", true, false)).toBe("a\tb\r");
  });
});

describe("export", () => {
  it("names the file after the session and the time", () => {
    expect(exportName("zsh · mini", new Date(2026, 10, 16, 9, 5))).toBe("terminal-zsh-mini-2026-11-16-0905.txt");
    expect(exportName("***", new Date(2026, 0, 1, 0, 0))).toBe("terminal-session-2026-01-01-0000.txt");
  });
  it("writes a header and trims trailing spaces", () => {
    const t = exportText("zsh", "/w", "a   \nb\n\n", new Date(Date.UTC(2026, 0, 1)));
    expect(t).toBe("# zsh\n# /w · exported 2026-01-01T00:00:00.000Z\n\na\nb\n");
  });
});

describe("kept history", () => {
  it("round-trips and filters secrets again on restore", () => {
    const h = new CommandHistory();
    h.add("ls"); h.add("git status");
    const stored = [...h.toJSON(), "export API_KEY=abc", 42];
    const back = new CommandHistory();
    back.add("pwd");
    back.restore(stored);
    expect(back.list()).toEqual(["pwd", "git status", "ls"]);
    back.restore("junk");
    expect(back.list()).toHaveLength(3);
  });
});

describe("colour schemes", () => {
  it("every fixed scheme keeps ANSI colours readable on its background", () => {
    for (const id of SCHEME_IDS) {
      if (id === "mini") continue;
      for (const dark of [true, false]) {
        const t = schemeTheme(id, dark);
        expect(contrast(t.foreground!, t.background!), `${id} fg`).toBeGreaterThanOrEqual(7);
        for (const k of ["red", "green", "yellow", "blue", "magenta", "cyan", "brightRed", "brightGreen", "brightBlue"] as const) {
          expect(contrast((t as Record<string, string>)[k], t.background!), `${id}/${dark} ${k}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(t.brightBlack!, t.background!), `${id} brightBlack`).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it("knows which schemes are dark", () => {
    expect(schemeIsDark("midnight", false)).toBe(true);
    expect(schemeIsDark("paper", true)).toBe(false);
    expect(schemeIsDark("contrast", true)).toBe(true);
    expect(schemeIsDark("mini", false)).toBe(false);
  });
});

it("a part to fill in may be called like something every object has", () => {
  const text = "new {{constructor}} {{valueOf}}";
  expect(expandSnippet(text, {})).toBe("new  ");
  expect(snippetParts(text, { valueOf: "7" }).map((p) => [p.text, p.empty])).toEqual([["new ", false], ["constructor", true], [" ", false], ["7", false]]);
});
