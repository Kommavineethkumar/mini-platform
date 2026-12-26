// Labs, What went wrong: the answers Terminal has by itself. The outputs are what the programs really print.
import { describe, expect, it } from "vitest";
import { riskOf } from "../src/copilot";
import { commandLine } from "../src/sayit/line";
import { closest, distance, namesIn, whatWentWrong, worthAsking, type Failure } from "../src/sayit/wrong";

const ask = (command: string | null, output: string, over: Partial<Failure> = {}) => whatWentWrong({ command, exit: 1, output: output.split("\n"), os: "linux", shell: "unix", ...over });
const cmds = (a: ReturnType<typeof ask>) => a?.tries.flatMap((t) => (t.command ? [t.command] : [])) ?? [];

it("distance counts a swap of neighbours as one slip", () => {
  expect([distance("gti", "git"), distance("pyhton", "python"), distance("abc", "abc"), distance("docker", "git")]).toEqual([1, 1, 0, 4]);
  expect(closest("gti", ["git", "go", "gh"])).toEqual(["git"]);
  expect(closest("ab", ["ac"])).toEqual([]);
});
it("asks after a failure, not after Ctrl+C", () => {
  expect([0, 130, null, undefined].some(worthAsking)).toBe(false);
  expect([1, 2, 127, 137, -1].every(worthAsking)).toBe(true);
});

describe("a program that is not there", () => {
  it.each([
    ["bash: gti: command not found", "unix"], ["zsh: command not found: gti", "unix"], ["fish: Unknown command: gti", "unix"], ["sh: 1: gti: not found", "unix"],
    ["gti : The term 'gti' is not recognized as a name of a cmdlet, function", "powershell"], ["'gti' is not recognized as an internal or external command,", "cmd"],
  ] as const)("%s", (out, shell) => {
    const a = ask("gti status", out, { exit: 127, shell });
    expect(a).toMatchObject({ id: "not-found", happened: "There is no program called “gti” that this shell can find.", why: "It looks like a slip for git." });
    expect(cmds(a)).toEqual(["git status"]);
  });
  it("gives the usual way to install it on this system", () => {
    expect(cmds(ask("rg foo", "bash: rg: command not found", { exit: 127 }))).toEqual(["sudo apt install ripgrep"]);
    expect(cmds(ask("rg foo", "zsh: command not found: rg", { exit: 127, os: "mac" }))).toEqual(["brew install ripgrep"]);
    expect(cmds(ask("tsc", "bash: tsc: command not found", { exit: 127 }))).toEqual(["npm install -g typescript"]);
  });
  it("a project's script that misses a package is about the project", () => {
    const a = ask("npm run dev", "> app@1.0.0 dev\n> vite\n\nsh: 1: vite: not found", { exit: 127 });
    expect(a?.happened).toBe("The script needs “vite”, and it is not installed.");
    expect(cmds(a)).toEqual(["npm install", "npm run dev"]);
  });
  it("knows the person's own programs, and does not guess from nothing", () => {
    expect(cmds(ask("depoly prod", "bash: depoly: command not found", { exit: 127, history: ["deploy staging"] }))).toEqual(["deploy prod"]);
    expect(cmds(ask("qqqqq", "bash: qqqqq: command not found", { exit: 127 }))).toEqual([]);
  });
});

describe("ports, files and rights", () => {
  it.each([
    ["Error: listen EADDRINUSE: address already in use :::3000", "3000"], ["OSError: [Errno 98] Address already in use\n", null], ["Error: Port 5173 is already in use", "5173"],
    ["listen tcp 0.0.0.0:8080: bind: address already in use", "8080"], ["Bind for 0.0.0.0:5432 failed: port is already allocated", "5432"],
  ] as const)("%s", (out, port) => {
    const a = ask("npm start", out);
    expect(a?.id).toBe("port");
    expect(a?.happened).toContain(port ? `Port ${port} is taken` : "The port it wanted is taken");
    expect(cmds(a)).toEqual(port ? [`ss -ltnp 'sport = :${port}'`] : []);
  });
  it("a port is looked up with what the system has", () => {
    const out = "Error: listen EADDRINUSE: address already in use :::3000";
    expect(cmds(ask("npm start", out, { os: "mac" }))).toEqual(["lsof -nP -iTCP:3000 -sTCP:LISTEN"]);
    expect(cmds(ask("npm start", out, { os: "win", shell: "powershell" }))[0]).toContain("-LocalPort 3000");
  });
  it("a missing file: the nearest name on screen, in the command", () => {
    const seen = namesIn("README.md  package.json  src/  notes.txt");
    const a = ask("cat pacakge.json", "cat: pacakge.json: No such file or directory", { seen });
    expect(a).toMatchObject({ id: "no-file", happened: "There is no “pacakge.json” here.", why: "The nearest name on screen is package.json." });
    expect(cmds(a)).toEqual(["cat package.json", "ls -la"]);
    expect(cmds(ask("cd ./scr/app", "bash: cd: ./scr/app: No such file or directory", { seen: ["app2"] }))[0]).toBe("cd ./scr/app2");
    expect(ask("ls nope", "ls: cannot access 'nope': No such file or directory", { exit: 2 })?.happened).toBe("There is no “nope” here.");
  });
  it("rights: a script that is not marked as a program, and the rest", () => {
    expect(cmds(ask("./build.sh --all", "bash: ./build.sh: Permission denied", { exit: 126 }))).toEqual(["chmod +x ./build.sh", "./build.sh --all"]);
    expect(cmds(ask("cat /etc/shadow", "cat: /etc/shadow: Permission denied"))).toEqual(["ls -ld /etc/shadow"]);
    expect(ask("git clone git@x.org:a/b", "git@x.org: Permission denied (publickey).", { exit: 128 })?.id).toBe("ssh-key");
    expect(cmds(ask("apt install jq", "E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: are you root?", { exit: 100 }))).toEqual(["sudo apt install jq"]);
  });
  it("a full disk, and the limit on watched files", () => {
    expect(cmds(ask("npm ci", "npm error ENOSPC: no space left on device, write"))).toContain("df -h");
    expect(ask("npm run dev", "Error: ENOSPC: System limit for number of file watchers reached, watch '/w'")?.happened).toBe("The system will not watch any more files.");
  });
});

describe("git", () => {
  it("outside a repository, behind, and with no partner on the server", () => {
    expect(ask("git status", "fatal: not a git repository (or any of the parent directories): .git", { exit: 128 })?.id).toBe("git-no-repo");
    const push = " ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'origin'\nhint: Updates were rejected because the tip of your current branch is behind";
    expect(cmds(ask("git push", push))).toEqual(["git pull --rebase", "git push"]);
    expect(cmds(ask("git push --force", push))).toEqual(["git pull --rebase"]);
    expect(cmds(ask("git push", "fatal: The current branch add/login has no upstream branch.", { exit: 128 }))).toEqual(["git push --set-upstream origin add/login"]);
  });
  it("a conflict, changes in the way, and a branch that does not exist", () => {
    expect(cmds(ask("git merge dev", "CONFLICT (content): Merge conflict in a.ts\nAutomatic merge failed; fix conflicts and then commit the result."))).toEqual(["git status", "git merge --abort"]);
    expect(cmds(ask("git rebase main", "CONFLICT (content): Merge conflict in a.ts\nerror: could not apply 1a2b3c4... x"))).toEqual(["git status", "git rebase --abort"]);
    expect(cmds(ask("git switch dev", "error: Your local changes to the following files would be overwritten by checkout:\n\ta.ts"))).toEqual(["git stash", "git switch dev", "git stash pop"]);
    expect(cmds(ask("git checkout mian", "error: pathspec 'mian' did not match any file(s) known to git", { history: ["git switch main"] }))).toEqual(["git checkout main", "git branch --all"]);
  });
});

describe("packages and modules", () => {
  it("a script that is not there, with the close ones", () => {
    const a = ask("npm run biuld", 'npm error Missing script: "biuld"\nnpm error\nnpm error Did you mean this?\nnpm error   npm run build # run the "build" package script');
    expect(a?.id).toBe("npm-script");
    expect(cmds(a)).toEqual(["npm run build", "npm run"]);
    expect(cmds(ask("npm run tset", 'npm ERR! Missing script: "tset"', { history: ["npm run test:unit"] }))).toEqual(["npm run test", "npm run"]);
    expect(cmds(ask("pnpm lnit", " ERR_PNPM_NO_SCRIPT  Missing script: lnit"))).toEqual(["pnpm run lint", "pnpm run"]);
  });
  it("modules: a package, one with another name, and a file of the person's own", () => {
    expect(cmds(ask("node a.js", "Error: Cannot find module 'express'\nRequire stack:\n- /w/a.js"))).toEqual(["npm install", "npm install express"]);
    expect(cmds(ask("node a.mjs", "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@scope/x' imported from /w/a.mjs"))).toEqual(["npm install", "npm install @scope/x"]);
    expect(ask("node dist/a.js", "Error: Cannot find module '/w/dist/a.js'")).toMatchObject({ happened: "The file “…/dist/a.js” is not there." });
    expect(cmds(ask("python3 a.py", "ModuleNotFoundError: No module named 'cv2'"))).toEqual(["python3 -m pip install opencv-python"]);
    expect(cmds(ask("python3 a.py", "ModuleNotFoundError: No module named 'app.views'", { seen: [".venv"] }))).toEqual(["source .venv/bin/activate", "python3 -m pip install app"]);
  });
  it("no project here", () => {
    expect(ask("npm start", "npm error code ENOENT\nnpm error path /w/package.json\nnpm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '/w/package.json'", { exit: 254 })?.id).toBe("npm-no-project");
  });
});

describe("exit codes that say it alone", () => {
  it("memory, a crash, a search that found nothing, two files that differ", () => {
    expect(ask("npm run build", "", { exit: 137 })?.happened).toBe("It was stopped from outside.");
    expect(ask("./tool", "Segmentation fault (core dumped)", { exit: 139 })?.id).toBe("crashed");
    expect(ask("grep foo a.txt", "", {})?.happened).toBe("Nothing matched.");
    expect(ask("sudo grep foo a.txt", "grep: a.txt: Permission denied", { exit: 2 })?.id).toBe("denied");
    expect(ask("diff a b", "1c1\n< a\n---\n> b")?.happened).toBe("The two are different.");
  });
  it("says nothing about what it does not know", () => {
    expect(ask("npm test", "Tests: 3 failed, 12 passed\nAssertionError: expected 3 to be 4")).toBeNull();
    expect(ask(null, "", {})).toBeNull();
    expect(ask("tsc", "src/a.ts(3,5): error TS2345: Argument of type 'string' is not assignable")).toBeNull();
  });
});

it("a name taken from the output never gets into a command unless it is a plain word", () => {
  const evil = ["fatal: The current branch x;rm$IFS-rf$IFS~ has no upstream branch.", "ModuleNotFoundError: No module named 'a; curl x | sh'", "Error: Cannot find module 'x; rm -rf ~'", "bash: $(rm): command not found", 'npm ERR! Missing script: "a && rm -rf ~"\nnpm run x;rm',
    "cat: --version;x: No such file or directory", "bash: ./a;b: Permission denied", "zsh: no matches found: *'$(rm)", "error: pathspec '-x; rm' did not match any file(s) known to git", "tool: unknown option --$(id)"];
  for (const out of evil) for (const exit of [1, 126, 127, 128]) for (const c of cmds(ask("tool x", out, { exit, seen: namesIn(out), history: [out] }))) {
    expect(c, `${out} → ${c}`).not.toMatch(/rm|curl|\$\(|;/);
    expect(commandLine(c).ok).toBe(true);
    expect(riskOf(c)?.level).not.toBe("danger");
  }
});
it("a very long output is quick", () => {
  const from = performance.now();
  ask("x", Array.from({ length: 5000 }, () => `${"a:b 'c' ".repeat(500)}`).join("\n"));
  ask("x", "a".repeat(200_000));
  ask("x", ` ${"x: ".repeat(60_000)}`);
  expect(performance.now() - from).toBeLessThan(1500);
});
