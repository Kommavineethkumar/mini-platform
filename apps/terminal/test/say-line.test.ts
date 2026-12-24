// Labs, Say what you want done: what may be put at a prompt and when, what the field finds with no model, and where the panel stands.
import { describe, expect, it } from "vitest";
import { matchNote, matchesFor, type Sources } from "../src/sayit/find";
import { commandLine, isRemote, plainText, promptBusy, somethingTyped, type PromptNow } from "../src/sayit/line";
import { PANEL_MIN, spotFor } from "../src/sayit/place";

const line = (s: unknown) => { const r = commandLine(s); return r.ok ? r.line : `NO: ${r.why}`; };

describe("commandLine", () => {
  it("takes one command, without the prompt sign or backticks it was written with", () => {
    expect(line("find . -size +100M")).toBe("find . -size +100M");
    expect(line("  `ls -la`  ")).toBe("ls -la");
    expect(line("$ git status")).toBe("git status");
    expect(line("$HOME/bin/tool -x")).toBe("$HOME/bin/tool -x");
    expect(line("echo `date`")).toBe("echo `date`");
    expect(line("Get-ChildItem -Recurse -File")).toBe("Get-ChildItem -Recurse -File");
    expect(line("X=1 ./run.sh 'Größe größer'")).toBe("X=1 ./run.sh 'Größe größer'");
    expect(line("tar\txzf a.tgz")).toBe("tar xzf a.tgz");
    expect(line("as -o a.o a.s".replace("as", "gas"))).toBe("gas -o a.o a.s");
  });
  it("refuses more than one line, in every way a line can break", () => {
    for (const s of ["ls\nrm -rf /", "ls\rrm x", "ls\u2028rm x", "ls\u0085rm x"]) expect(line(s)).toMatch(/^NO: .*(more than one line|control characters)/);
  });
  it("refuses what does more than it shows", () => {
    for (const s of ["ls \x1b[201~\x1b[A", "ls\x03", "ls \x7f", "a\0b"]) expect(line(s)).toMatch(/control characters/);
    for (const s of ["ls \u202egnp.x", "l\u200bs", "ls\u2066 x", "ls \u{e0041}"]) expect(line(s)).toMatch(/cannot be seen/);
  });
  it("refuses nothing, remarks, sentences and endless lines", () => {
    for (const s of ["", "   ", undefined, 7, null, "``"]) expect(line(s)).toMatch(/^NO:/);
    expect(line("# there is no such command")).toMatch(/remark/);
    expect(line("You can use the find command for this.")).toMatch(/sentence/);
    expect(line("Sorry, that cannot be done")).toMatch(/sentence/);
    expect(line("Files are listed with ls.")).toMatch(/sentence/);
    expect(line(`echo ${"x".repeat(1001)}`)).toMatch(/too long/);
  });
});

it("plainText is one paragraph with nothing hidden in it, and it ends", () => {
  expect(plainText(" a\n\nb\x1b[31m\u202e c ")).toBe("a b [31m c");
  expect(plainText({})).toBe("");
  expect(plainText("x".repeat(500), 20)).toHaveLength(20);
});

describe("the prompt", () => {
  const free: PromptNow = { accepting: true, fullscreen: false, running: false, secret: false, agent: false, remote: false, typed: false };
  it("says why nothing can be put there, and allows the prompt of another computer", () => {
    expect(promptBusy(free)).toBeNull();
    expect(promptBusy({ ...free, accepting: false })).toMatch(/ended or is not connected/);
    expect(promptBusy({ ...free, agent: true, running: true })).toMatch(/coding agent/);
    expect(promptBusy({ ...free, fullscreen: true, running: true })).toMatch(/full-screen/);
    expect(promptBusy({ ...free, running: true })).toMatch(/program is running/);
    expect(promptBusy({ ...free, running: true, remote: true })).toBeNull();
    expect(promptBusy({ ...free, running: true, remote: true, secret: true })).toMatch(/password/);
    expect(promptBusy({ ...free, typed: true })).toMatch(/typed at the prompt already/);
  });
  it("tells typing from keys that went to a pager", () => {
    expect(somethingTyped("", "me@pc ~ $ ", "")).toBe(false);
    expect(somethingTyped("rm -rf ", "me@pc ~ $ rm -rf ", "")).toBe(true);
    expect(somethingTyped("q", "me@pc ~ $ ", "")).toBe(false); // q closed less
    expect(somethingTyped(null, "me@pc ~ $ ", "")).toBe(false); // arrows in less, then q
    expect(somethingTyped(null, "~/work ❯ ", "")).toBe(false);
    expect(somethingTyped(null, "me@pc ~ $ git sta", "")).toBe(true); // Tab was pressed
    expect(somethingTyped(null, "me@pc ~ $ ", "git status")).toBe(true); // Home was pressed
  });
  it("knows a connection to another computer", () => {
    expect(isRemote("ssh", null)).toBe(true);
    expect(isRemote("/usr/bin/mosh-client", null)).toBe(true);
    expect(isRemote("vim", "ssh box")).toBe(false);
    expect(isRemote(undefined, "ssh me@box")).toBe(true);
    expect(isRemote(undefined, "git push")).toBe(false);
  });
});

describe("matchesFor", () => {
  const src: Sources = { os: "linux", shell: "unix", history: ["docker compose up -d", "git switch main", "find . -name '*.log' -size +10M"], snippets: [
    { id: "a", name: "Restart the web server", text: "sudo systemctl restart nginx", run: true }, { id: "b", name: "Deploy", text: "deploy {{where}}", run: false }, { id: "c", name: "Two", text: "git add .\ngit commit", run: false },
  ] };
  const found = (q: string, over: Partial<Sources> = {}) => matchesFor(q, { ...src, ...over }).map((m) => m.command);
  it("finds the person's own commands first, by every word typed", () => {
    expect(found("docker comp")[0]).toBe("docker compose up -d");
    expect(found("web server")[0]).toBe("sudo systemctl restart nginx");
    expect(matchesFor("web server", src)[0]).toMatchObject({ from: "snippet", note: "Restart the web server", all: true });
  });
  it("finds an everyday task from a sentence, for this system and shell", () => {
    expect(found("find files bigger than 100 MB here")).toContain("find . -type f -size +100M");
    expect(found("find files bigger than 100 MB here", { os: "win", shell: "powershell" })[0]).toMatch(/^Get-ChildItem/);
    expect(found("how much disk space do I have free")).toContain("df -h");
    expect(found("which programs are listening on a port", { os: "mac" })[0]).toBe("lsof -nP -iTCP -sTCP:LISTEN");
  });
  it("offers nothing for one word of many, two letters or less, and nothing that needs filling in or has more lines", () => {
    expect(found("convert this video to a smaller size")).toEqual([]);
    expect(found("d")).toEqual([]);
    expect(found("deploy where")).toEqual([]);
    expect(found("git add commit")).not.toContain("git add .\ngit commit");
  });
  it("shows five at most, each once, with a warning on the risky ones", () => {
    const many = Array.from({ length: 40 }, (_, i) => `git log -${i}`);
    expect(found("git log", { history: many })).toHaveLength(5);
    const m = matchesFor("discard changes", src)[0];
    expect(m?.command).toBe("git restore .");
    expect(m && matchNote(m, "linux")).toEqual({ risky: true, text: "Throws away the uncommitted changes in your files. This cannot be undone." });
  });
  it("is quick with a full history", () => {
    const history = Array.from({ length: 200 }, (_, i) => `some command number ${i} ${"word ".repeat(80)}`);
    const from = performance.now();
    for (let i = 0; i < 10; i++) matchesFor("find large files number word", { ...src, history });
    expect((performance.now() - from) / 10).toBeLessThan(40);
  });
});

describe("spotFor", () => {
  it("stands under the prompt when there is room, else right above it", () => {
    expect(spotFor(600, { top: 20, bottom: 40 }, true)).toEqual({ side: "below", at: 46, max: 548 });
    expect(spotFor(600, { top: 560, bottom: 580 }, true)).toEqual({ side: "above", at: 46, max: 548 });
  });
  it("about an output, it leaves the end of that in sight", () => {
    const s = spotFor(600, { top: 560, bottom: 580 }, false);
    expect(s.side).toBe("top");
    expect(560 - s.at - s.max).toBeGreaterThanOrEqual(80);
    expect(spotFor(600, { top: 560, bottom: 580 }, false, 900)).toEqual({ side: "right", at: 6, max: 588 });
  });
  it("in a small pane it takes what there is", () => {
    for (const near of [true, false]) for (const top of [0, 40, 90, 130, -300, 900]) {
      const s = spotFor(150, { top, bottom: top + 20 }, near);
      expect(s.max).toBeLessThanOrEqual(138);
      expect(s.at + s.max).toBeLessThanOrEqual(150);
    }
    expect(spotFor(400, { top: 200, bottom: 220 }, true).max).toBeGreaterThanOrEqual(Math.min(PANEL_MIN, 188));
  });
});
