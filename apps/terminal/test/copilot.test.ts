import { describe, expect, it } from "vitest";
import { CATALOGUE, CATALOGUE_MIN, copilotView, explain, riskOf, suggest, tokenize, type ScreenLine } from "../src/copilot";
import { LineTracker } from "../src/linetrack";

const risky = (line: string) => { const r = riskOf(line); return r ? { level: r.level, part: line.slice(r.start, r.end) } : null; };
const screen = (before: string, after = "", room = 80 - before.length): ScreenLine => ({ before, after, room });

describe("tokenize", () => {
  it("splits words and operators and keeps quoted text whole", () => {
    expect(tokenize(`echo "rm -rf /" && ls -la|wc`).map((t) => t.text)).toEqual(["echo", "rm -rf /", "&&", "ls", "-la", "|", "wc"]);
    expect(tokenize("a\\ b 'c d' >> out").map((t) => t.text)).toEqual(["a b", "c d", ">>", "out"]);
  });
  it("keeps each word's place in the line", () => {
    const t = tokenize("git  push -f");
    expect(t.map((x) => [x.start, x.end])).toEqual([[0, 3], [5, 9], [10, 12]]);
  });
});

describe("riskOf: destructive commands get a warning and the part to check", () => {
  it("rm: recursive and forced is danger, the flags are the part", () => {
    expect(risky("rm -rf dist/old")).toEqual({ level: "danger", part: "-rf" });
    expect(risky("rm -r -f build")).toEqual({ level: "danger", part: "-r -f" });
    expect(risky("rm --recursive --force x")).toEqual({ level: "danger", part: "--recursive --force" });
    expect(risky("rm -r build")).toEqual({ level: "danger", part: "-r" });
    expect(risky("rm notes.txt")).toEqual({ level: "caution", part: "rm" });
    expect(riskOf("rm -rf ~")!.why).toMatch(/everything under that folder/);
  });
  it("git: force push, hard reset, clean, discarding changes, deleting a branch", () => {
    expect(risky("git push --force origin main")).toEqual({ level: "danger", part: "--force" });
    expect(risky("git push -f")).toEqual({ level: "danger", part: "-f" });
    expect(risky("git push origin +main")).toEqual({ level: "danger", part: "+main" });
    expect(risky("git push --force-with-lease")).toEqual({ level: "caution", part: "--force-with-lease" });
    expect(risky("git reset --hard HEAD~1")).toEqual({ level: "danger", part: "--hard" });
    expect(risky("git clean -fdx")).toEqual({ level: "danger", part: "-fdx" });
    expect(risky("git checkout -- .")).toEqual({ level: "danger", part: "-- ." });
    expect(risky("git branch -D topic")).toEqual({ level: "danger", part: "-D" });
    expect(riskOf("git push origin main")).toBeNull();
    expect(riskOf("git status")).toBeNull();
  });
  it("disks: dd onto a target, mkfs, a redirect onto a device", () => {
    expect(risky("dd if=image.iso of=/dev/sdb bs=4M")).toEqual({ level: "danger", part: "of=/dev/sdb" });
    expect(riskOf("dd if=/dev/zero bs=1 count=1")).toBeNull();
    expect(risky("sudo mkfs.ext4 /dev/sdb1")).toEqual({ level: "danger", part: "mkfs.ext4" });
    expect(risky("sudo mkfs /dev/sdb1")).toEqual({ level: "danger", part: "mkfs" });
    expect(risky("cat x > /dev/sda")).toEqual({ level: "danger", part: "/dev/sda" });
    expect(riskOf("echo hi > out.txt")).toBeNull();
  });
  it("other heuristics: curl into a shell, chmod 777, find -delete, the fork bomb, publishing, rsync to a host", () => {
    expect(risky("curl -fsSL https://x.example/install.sh | sh")).toEqual({ level: "danger", part: "sh" });
    expect(riskOf("curl https://x.example | jq .")).toBeNull();
    expect(risky("chmod -R 777 site")).toEqual({ level: "danger", part: "-R 777" });
    expect(risky("find . -name '*.log' -delete")).toEqual({ level: "danger", part: "-delete" });
    expect(riskOf(":(){ :|:& };:")!.level).toBe("danger");
    expect(risky("npm publish")).toEqual({ level: "caution", part: "publish" });
    expect(risky("rsync -av dist/ deploy@staging.example:/var/www")).toEqual({ level: "caution", part: "deploy@staging.example:/var/www" });
    expect(riskOf("rsync -av dist/ deploy@staging.example:/var/www")!.why).toContain("deploy@staging.example");
    expect(risky("kubectl delete pod web-1")).toEqual({ level: "danger", part: "delete" });
    expect(risky("Remove-Item -Recurse -Force .\\build")).toEqual({ level: "danger", part: "-Recurse -Force" });
  });
  it("looks at every command in the line, and danger wins over caution", () => {
    expect(risky("npm publish && rm -rf dist")).toEqual({ level: "danger", part: "-rf" });
    expect(risky("cd x; git reset --hard")).toEqual({ level: "danger", part: "--hard" });
  });
  it("is not fooled by the words inside quotes, and sees through sudo and env prefixes", () => {
    expect(riskOf(`echo "rm -rf /"`)).toBeNull();
    expect(riskOf(`git commit -m "rm -rf the old build"`)).toBeNull();
    expect(risky("sudo -u root rm -rf /var/tmp/x")).toEqual({ level: "danger", part: "-rf" });
    expect(riskOf("sudo rm -rf /tmp/x")!.why).toMatch(/administrator/);
    expect(risky("FOO=1 env BAR=2 rm -rf x")).toEqual({ level: "danger", part: "-rf" });
    expect(risky("/bin/rm -rf x")).toEqual({ level: "danger", part: "-rf" });
  });
});

describe("explain: one plain line", () => {
  it("explains known commands, with their arguments where it helps", () => {
    expect(explain("git status")).toBe("Shows which files changed and what is staged for the next commit.");
    expect(explain("ls")).toBe("Lists the files in this folder.");
    expect(explain("ls src")).toBe("Lists the files in src.");
    expect(explain("cd ..")).toBe("Moves up to the folder that contains this one.");
    expect(explain("cd src/app")).toBe("Moves to the folder src/app.");
    expect(explain("git log --oneline -5")).toBe("Lists recent commits, one per line.");
  });
  it("prefers the longest matching entry, and counts the commands after it", () => {
    expect(explain("git stash pop")).toBe("Brings back the changes you last put aside with git stash.");
    expect(explain("npm test && npm run build")).toBe("Runs this project's tests. Then one more command.");
    expect(explain("sudo ls /root")).toBe("Lists the files in /root. It runs as administrator.");
  });
  it("a risky line is explained by its risk; an unknown command gets nothing", () => {
    expect(explain("git push -f")).toMatch(/^Overwrites the branch on the remote/);
    expect(explain("frobnicate --all")).toBeNull();
    expect(explain("")).toBeNull();
  });
  it("every catalogue entry is explained in a sentence and suggestable ones need no argument", () => {
    for (const e of CATALOGUE) {
      expect(e.explain, e.cmd).toMatch(/\.$/);
      if (!e.noSuggest && e.explain.includes("{args}")) expect(e.bare, e.cmd).toBeTruthy();
      expect(e.cmd).not.toMatch(/[<>{}]/);
    }
  });
});

describe("suggest", () => {
  const history = ["git push origin feature/login", "npm run build", "git status --short"];
  it("completes from the newest history line first", () => {
    expect(suggest("git", history)).toEqual({ line: "git push origin feature/login", rest: " push origin feature/login", source: "history" });
    expect(suggest("git s", history)).toEqual({ line: "git status --short", rest: "tatus --short", source: "history" });
    expect(suggest("n", history)).toMatchObject({ line: "npm run build", source: "history" });
  });
  it("falls back to the catalogue, after a couple of characters, skipping entries that need an argument", () => {
    expect(suggest("do", [])).toEqual({ line: "docker ps", rest: "cker ps", source: "catalogue" });
    expect(suggest("d", [])).toBeNull();
    expect("d".length).toBeLessThan(CATALOGUE_MIN);
    expect(suggest("cd", [])).toEqual({ line: "cd ..", rest: " ..", source: "catalogue" });
    expect(suggest("git add", [])).toEqual({ line: "git add .", rest: " .", source: "catalogue" });
  });
  it("never offers the typed line itself, a line with a control character, or anything for blank input", () => {
    expect(suggest("npm run build", history)).toBeNull();
    expect(suggest("ex", ["ex\rrm -rf /"])).toEqual({ line: "exit", rest: "it", source: "catalogue" }); // the history line is skipped
    expect(suggest("zz", ["zz\ntop"])).toBeNull();
    expect(suggest("   ", history)).toBeNull();
    expect(suggest("", history)).toBeNull();
    expect(suggest("x\x1b", ["x\x1b[A"])).toBeNull();
  });
  it("is case-sensitive like the shell", () => {
    expect(suggest("Git", history)).toBeNull();
  });
});

describe("copilotView: what the screen shows", () => {
  const history = ["rm -rf dist/old", "git status"];
  it("a ghost from history, explained, when the row ends with what was typed and the cells after it are empty", () => {
    const v = copilotView("git", history, screen("~/app ❯ git"));
    expect(v).toEqual({ typed: "git", ghost: " status", source: "history", explain: expect.stringMatching(/^Shows which files changed/), risk: null });
  });
  it("a destructive suggestion carries its risk in the ghost", () => {
    const v = copilotView("rm", history, screen("$ rm"))!;
    expect(v.ghost).toBe(" -rf dist/old");
    expect(v.risk).toMatchObject({ level: "danger" });
    expect(v.explain).toMatch(/cannot be undone/);
  });
  it("a risky line the person typed in full still gets its warning, without a ghost", () => {
    const v = copilotView("git reset --hard", [], screen("$ git reset --hard"))!;
    expect(v.ghost).toBe("");
    expect(v.source).toBeNull();
    expect(v.risk).toMatchObject({ level: "danger" });
  });
  it("shows nothing when the line is not followed, not echoed, blank, or has nothing to say", () => {
    expect(copilotView(null, history, screen("$ git"))).toBeNull(); // the shell edited the line (Tab, arrows)
    expect(copilotView("git", history, screen("Password: "))).toBeNull(); // no echo
    expect(copilotView("", history, screen("$ "))).toBeNull();
    expect(copilotView("frobnicate", history, screen("$ frobnicate"))).toBeNull();
  });
  it("defers to the shell's own autosuggestion or a right prompt in the way, and to a narrow row", () => {
    expect(copilotView("git", history, screen("$ git", " status"))).toBeNull(); // fish already shows one
    expect(copilotView("git", history, screen("$ git", "          ~/app"))).toMatchObject({ ghost: " status" });
    expect(copilotView("git", history, screen("$ git", "", 4))).toBeNull();
  });
});

describe("LineTracker.current", () => {
  it("follows the line as typed and gives up when the shell edits it", () => {
    const t = new LineTracker();
    t.feed("git st");
    expect(t.current).toBe("git st");
    t.feed("\x7f");
    expect(t.current).toBe("git s");
    t.feed("\t");
    expect(t.current).toBeNull();
    t.feed("\r");
    expect(t.current).toBe("");
    t.feed("ls\x1b");
    expect(t.current).toBeNull(); // half an escape sequence: wait
    t.feed("[C");
    expect(t.current).toBeNull(); // an arrow key: the line can no longer be followed
  });
});
