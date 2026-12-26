import { describe, expect, it } from "vitest";
import { STEP_COMMAND_MAX, blanksIn, fillStep, hasSteps, looksLikeCommand, stepParts, stepsOf } from "./noteSteps";

const sh = (body: string, lang = "sh") => `\`\`\`${lang}\n${body}\n\`\`\``;
const commands = (note: string) => stepsOf(note).map((s) => s.command);
const brief = (note: string) => stepsOf(note).map((s) => [s.command, s.words]);

describe("which blocks", () => {
  it.each(["sh", "bash", "zsh", "fish", "shell", "powershell", "pwsh", "ps1", "cmd", "bat", "BASH", 'sh title="Release"', "{.bash}"])("reads every line of a %s block", (lang) => {
    expect(commands(sh("npm ci\nour-own-tool run", lang))).toEqual(["npm ci", "our-own-tool run"]);
  });

  it.each(["js", "json", "yaml", "diff", "sql", "text", "python", "ts", "dockerfile", "mermaid"])("leaves a %s block alone", (lang) => {
    expect(stepsOf(sh("npm ci\n$ npm test", lang))).toEqual([]);
  });

  it("reads a block with no language only when every line is plainly a command", () => {
    expect(commands(sh("npm ci\nnpm test", ""))).toEqual(["npm ci", "npm test"]);
    expect(commands(sh("# Look around\nls -la\n./scripts/build.sh --fast\nFOO=1 sudo -E make install", ""))).toEqual(["ls -la", "./scripts/build.sh --fast", "FOO=1 sudo -E make install"]);
    expect(stepsOf(sh("npm ci\nadded 12 packages in 3s", ""))).toEqual([]);
    expect(stepsOf(sh("src/\n  index.ts\n  app.ts", ""))).toEqual([]);
    expect(stepsOf(sh("make sure the server is up\nfind the owner", ""))).toEqual([]);
    expect(stepsOf(sh("{\n  \"name\": \"shop\"\n}", ""))).toEqual([]);
    expect(stepsOf(sh("", ""))).toEqual([]);
  });

  it("leaves a script file alone: it is written down, not worked through", () => {
    expect(stepsOf(sh("#!/usr/bin/env bash\nset -e\nnpm ci"))).toEqual([]);
  });

  it("reads tilde fences, longer fences, and one that is never closed", () => {
    expect(commands("~~~bash\nnpm ci\n~~~")).toEqual(["npm ci"]);
    expect(commands("````sh\necho '```'\n````\n")).toEqual(["echo '```'"]);
    expect(commands("```sh\nnpm ci\nnpm test")).toEqual(["npm ci", "npm test"]);
  });
});

describe("a copied screen", () => {
  it("takes what follows a prompt, and leaves what was printed", () => {
    expect(commands(sh("$ node --version\nv22.1.0\n$ npm test\n\n> shop@1.0.0 test\n> vitest run\n\n 3 passed", "console"))).toEqual(["node --version", "npm test"]);
    expect(commands(sh("$ node --version\nv22.1.0\n$ npm test\n3 passed", "console"))).toEqual(["node --version", "npm test"]);
  });

  it("knows other prompts: a host and folder, zsh, a virtualenv, root", () => {
    expect(commands(sh("me@box:~/shop$ git pull\nAlready up to date.\n(venv) $ pytest -q", "terminal"))).toEqual(["git pull", "pytest -q"]);
    expect(commands(sh("% brew update\n% brew upgrade", "console"))).toEqual(["brew update", "brew upgrade"]);
    expect(commands(sh("# apt update\n# apt install nginx", "console"))).toEqual(["apt update", "apt install nginx"]);
    expect(commands(sh("PS C:\\Users\\me> Get-Process\nPS C:\\Users\\me> cd C:\\work", "powershell"))).toEqual(["Get-Process", "cd C:\\work"]);
    expect(commands(sh("C:\\work>dir\n Volume in drive C", "cmd"))).toEqual(["dir"]);
  });

  it("reads a $ prompt in a bash block and in one with no language too, with # as words there", () => {
    expect(brief(sh("# First\n$ npm ci\nadded 12 packages\n$ npm test", "bash"))).toEqual([["npm ci", "First"], ["npm test", ""]]);
    expect(commands(sh("$ whatever-tool\nits output", ""))).toEqual(["whatever-tool"]);
  });

  it("takes the rest of a command the shell asked for", () => {
    expect(commands(sh("$ docker run \\\n>   -p 80:80 \\\n>   nginx\nabc123\n$ docker ps", "console"))).toEqual(["docker run \\\n  -p 80:80 \\\n  nginx", "docker ps"]);
  });

  it("with no prompt at all, is read only when every line is plainly a command", () => {
    expect(commands(sh("npm ci\nnpm test", "terminal"))).toEqual(["npm ci", "npm test"]);
    expect(stepsOf(sh("npm ci\nadded 12 packages", "terminal"))).toEqual([]);
  });
});

describe("lines that belong together", () => {
  it.each([
    ["a line that ends in \\", "docker run \\\n  --rm \\\n  nginx"],
    ["a pipe", "cat log.txt |\n  grep error |\n  wc -l"],
    ["&&", "npm ci &&\nnpm test"],
    ["||", "test -d dist ||\n  mkdir dist"],
    ["a quote", "git commit -m \"First line\n\nSecond line\""],
    ["a bracket", "files=(\n  a.txt\n  b.txt\n)"],
    ["$( … )", "echo $(\n  date\n)"],
    ["a heredoc", "cat > .env <<EOF\nPORT=80\n# not a comment\nEOF"],
    ["a heredoc with quotes and tabs", "cat <<-'END' > a.txt\n\tone\n\tEND"],
    ["if", "if [ -f .env ]; then\n  echo yes\nfi"],
    ["for", "for f in *.txt; do\n  echo \"$f\"\ndone"],
    ["while on lines of its own", "while true\ndo\n  sleep 1\ndone"],
    ["case", "case $1 in\n  a) echo a ;;\nesac"],
    ["a function", "greet() {\n  echo hi\n}"],
    ["a function with its bracket below", "greet()\n{\n  echo hi\n}"],
  ])("%s", (_, text) => {
    expect(commands(sh(`${text}\nls`))).toEqual([text, "ls"]);
  });

  it("does not join what is finished: cd, redirections, a hash or a bracket inside a word, a quoted word", () => {
    const lines = ["cd app", "npm ci > log.txt 2>&1", "echo a#b", "find . -name '*.o' -exec rm {} \\;", "echo \"it's done\"", "echo done if", "sleep 5 &", "make -j4 2>&1 | tee out.txt", "cat <<< hello"];
    expect(commands(sh(lines.join("\n")))).toEqual(lines);
  });

  it("a lone apostrophe does not swallow the steps after it", () => {
    expect(commands(sh("echo don't\nnpm test\nnpm publish"))).toEqual(["echo don't", "npm test", "npm publish"]);
  });

  it("PowerShell goes on after a backtick and in a bracket, and a folder may end in \\", () => {
    expect(commands(sh("cd C:\\work\\\nGet-ChildItem `\n  -Recurse\nforeach ($f in $files) {\n  Remove-Item $f\n}", "powershell"))).toEqual(["cd C:\\work\\", "Get-ChildItem `\n  -Recurse", "foreach ($f in $files) {\n  Remove-Item $f\n}"]);
    expect(brief(sh("REM Clean first\ndel /q build\ncopy a ^\n  b", "bat"))).toEqual([["del /q build", "Clean first"], ["copy a ^\n  b", ""]]);
  });
});

describe("the note's own words", () => {
  it("are the comment above a command, on several lines too, else what stands above the block for its first one", () => {
    const note = `# Release\n\nMake sure **main** is green:\n\n${sh("git pull\n# Tag it,\n# and push the tag\ngit tag v1\ngit push --tags\n\n# Publish\n\nnpm publish")}`;
    expect(brief(note)).toEqual([["git pull", "Make sure main is green"], ["git tag v1", "Tag it, and push the tag"], ["git push --tags", ""], ["npm publish", "Publish"]]);
  });

  it("are the heading, the item or the paragraph, without their marks or numbers", () => {
    expect(brief(`## 2. Build [the site](https://x.y) ##\n${sh("make")}`)).toEqual([["make", "Build the site"]]);
    expect(brief(`Two lines\nof \`text\`.\n\n${sh("make")}`)).toEqual([["make", "Two lines of text."]]);
    expect(brief(`1. Build it:\n   ${sh("make").replace(/\n/g, "\n   ")}\n2. Ship it\n\n   ~~~sh\n   make ship\n   ~~~`)).toEqual([["make", "Build it"], ["make ship", "Ship it"]]);
  });

  it("belong to one block: the next one does not repeat them, nor what stood above a line across", () => {
    expect(brief(`Set up\n${sh("npm ci")}\n${sh("npm test")}\nOld words\n\n---\n${sh("ls")}`)).toEqual([["npm ci", "Set up"], ["npm test", ""], ["ls", ""]]);
  });

  it("take a comment at the end of a line off the command: a shell would read it as words of the command", () => {
    expect(brief(sh("npm test  # takes a minute\necho '# not one'"))).toEqual([["npm test", "takes a minute"], ["echo '# not one'", ""]]);
  });

  it("are cut when they are very long, and lose what can't be seen", () => {
    const [step] = stepsOf(`${"word ".repeat(200)}\u202e\n${sh("ls")}`);
    expect(step?.words.length).toBeLessThanOrEqual(300);
    expect(step?.words).toMatch(/…$/);
    expect(brief(`Bu\u200bild\u202e it\n${sh("ls")}`)[0]?.[1]).toBe("Bu ild it");
  });
});

describe("list items", () => {
  it("numbered and to-do items that are one command, or words that end in one", () => {
    expect(brief("1. `npm ci`\n2. Run `npm test`.\n- [ ] Push it with `git push`\n- [x] `./deploy.sh staging`")).toEqual([["npm ci", ""], ["npm test", "Run"], ["git push", "Push it with"], ["./deploy.sh staging", ""]]);
  });

  it("not a plain bullet, prose, a file, a name, or an item with more to say", () => {
    expect(stepsOf("- `npm test` runs the tests\n- `npm ci`\nRun `npm test` first.\n1. Open `package.json`\n2. Set the branch to `main`\n3. `config.yml`\n4. `build()`\n5. `npm ci` or `yarn`\n6. Use `npm ci` when you can")).toEqual([]);
  });

  it("reads Terminal's own “Copy as steps” back", () => {
    const steps = "1. `npm ci`\n2. `` echo `date` ``\n3. ```sh\n   for f in *; do\n     echo $f\n\n   done\n   ```\n4. `our-tool`\n10. ````sh\n    echo '```'\n    ls\n    ````";
    expect(commands(steps)).toEqual(["npm ci", "echo `date`", "for f in *; do\n  echo $f\n\ndone", "our-tool", "echo '```'", "ls"]);
  });
});

describe("parts to fill in", () => {
  it("finds {{name}} and <server name>, each once, and fills them everywhere", () => {
    const c = "ssh <user>@<server name> 'deploy {{version}} && echo {{ version }}'";
    expect(blanksIn(c)).toEqual(["user", "server name", "version"]);
    expect(fillStep(c, { user: "me", "server name": "web-1", version: "$1.2" })).toBe("ssh me@web-1 'deploy $1.2 && echo $1.2'");
    expect(stepParts("git tag v<version>", {})).toEqual([{ text: "git tag v", empty: false }, { text: "version", empty: true }]);
    expect(stepsOf(sh("git tag v<version>"))[0]?.fill).toEqual(["version"]);
  });

  it("a < that reads from a file is not one, nor a heredoc, a bracket in $( or a template of a tool", () => {
    for (const c of ["sort < names.txt > out.txt", "sort <names.txt >out.txt", "sort <names >sorted", "wc <in>out", "cat <<EOF", "diff <(ls a) <(ls b)", "docker ps --format '{{.Names}}'", "echo $((1<2)) > 3", "a 2>&1 <b"]) expect(blanksIn(c)).toEqual([]);
  });

  it("a name every object has is still a part to fill in", () => {
    expect(fillStep("run <constructor>", {})).toBe("run ");
  });
});

describe("limits and odd characters", () => {
  it("shows a command with characters that can't be seen, and says so; an emoji is fine", () => {
    expect(stepsOf(sh("rm -rf \u202eexe.txt"))[0]).toMatchObject({ cannot: "unseen" });
    expect(stepsOf(sh("ls \u200b-la"))[0]?.cannot).toBe("unseen");
    expect(stepsOf(sh("ls \u001b[31m"))[0]?.cannot).toBe("unseen");
    expect(stepsOf(sh("git commit -m '👩‍💻 ❤️‍🔥'"))[0]?.cannot).toBeUndefined();
  });

  it("reads a copied hard space as a space, and a tab too: a shell would complete at it", () => {
    expect(commands(sh("npm\u00a0run\tbuild"))).toEqual(["npm run build"]);
  });

  it("cuts a command that is too long, and says so", () => {
    const [s] = stepsOf(sh(`echo ${"x".repeat(3000)}`));
    expect(s?.cannot).toBe("long");
    expect(s?.command.length).toBe(STEP_COMMAND_MAX);
  });

  it("stops at 60, or where it is told", () => {
    const note = sh(Array.from({ length: 90 }, (_, i) => `echo ${i}`).join("\n"));
    expect(stepsOf(note)).toHaveLength(60);
    expect(stepsOf(note, 61)).toHaveLength(61);
  });

  it("reads a long note quickly, also one made to be slow", () => {
    const t = performance.now();
    stepsOf(`${"`".repeat(5000)} ${"[".repeat(5000)}\n`.repeat(8) + sh(`${"echo '\n".repeat(400)}`) + "_*".repeat(20_000));
    expect(performance.now() - t).toBeLessThan(1500);
  });

  it("reads Windows line ends", () => {
    expect(commands("Go\r\n```sh\r\nnpm ci\r\nnpm test\r\n```\r\n")).toEqual(["npm ci", "npm test"]);
  });
});

describe("real notes", () => {
  it("a release note", () => {
    const note = `# How we release\n\nOnly from \`main\`, never on a Friday.\n\n## 1. Check\n\n\`\`\`bash\ngit switch main && git pull\nnpm ci\nnpm test   # all green?\n\`\`\`\n\n## 2. Version\n\nPick the number with \`npm version\`:\n\n\`\`\`sh\nnpm version <patch or minor>\ngit push --follow-tags\n\`\`\`\n\n## 3. Tell people\n\n- [ ] Write the post\n- [ ] Post it with \`gh release create v{{version}} --generate-notes\`\n\n\`\`\`json\n{ "channel": "releases" }\n\`\`\`\n`;
    expect(stepsOf(note).map((s) => [s.command, s.words, s.fill.join()])).toEqual([
      ["git switch main && git pull", "Check", ""], ["npm ci", "", ""], ["npm test", "all green?", ""],
      ["npm version <patch or minor>", "Pick the number with npm version", "patch or minor"], ["git push --follow-tags", "", ""],
      ["gh release create v{{version}} --generate-notes", "Post it with", "version"],
    ]);
    expect(stepsOf(note).map((s) => s.blockIndex)).toEqual([0, 0, 0, 1, 1, 2]);
  });

  it("a server's README", () => {
    const note = `Setup\n=====\n\nYou need Node 22.\n\n    $ ignored, indented\n\n\`\`\`\n$ ssh root@<server>\nroot@web:~# apt update && apt upgrade -y\nReading package lists... Done\nroot@web:~# exit\n\`\`\`\n\nThen write the settings:\n\n\`\`\`bash\ncat > /etc/shop.env <<EOF\nPORT=8080\nEOF\nsystemctl restart shop\ncurl -fsS localhost:8080/health | jq .\n\`\`\`\n\nLogs look like\n\n\`\`\`\n2026-12-24 10:00 start\n2026-12-24 10:01 ready\n\`\`\`\n`;
    expect(commands(note)).toEqual(["ssh root@<server>", "apt update && apt upgrade -y", "exit", "cat > /etc/shop.env <<EOF\nPORT=8080\nEOF", "systemctl restart shop", "curl -fsS localhost:8080/health | jq ."]);
  });

  it("what Terminal writes back into a note is not read as steps", () => {
    expect(stepsOf("## Runs\n\n**Dec 24, 3:14 PM**: 4 of 5 steps done\n- Failed with exit code 1: `npm test`\n- Skipped: `npm publish`\n")).toEqual([]);
  });

  it("an ordinary note has none, and that is quick to say", () => {
    expect(hasSteps("Buy milk, `eggs` and bread\n1. Call Sam")).toBe(false);
    expect(hasSteps("no code at all")).toBe(false);
    expect(hasSteps(sh("ls"))).toBe(true);
  });
});

describe("what looks like a command", () => {
  it.each(["npm test", "sudo -E apt install nginx", "NODE_ENV=production node server.js", "./run", "go build ./...", "make", "make build", "open .", "test -f a", "find . -name '*.ts'", "Get-ChildItem -Recurse", "for f in *; do echo $f; done", "echo hello"])("%s", (c) => { expect(looksLikeCommand(c)).toBe(true); });
  it.each(["", "make sure it works", "open the page", "go to Settings", "main", "package.json", "v1.2.3", "src/index.ts", "TODO", "Test the app.", "| a | b |", "git is a tool", "SELECT * FROM users"])("not: %s", (c) => { expect(looksLikeCommand(c)).toBe(false); });
});
