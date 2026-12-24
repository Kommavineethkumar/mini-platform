// The commands a README's shell block or a selected line holds, one by one, for a terminal's prompt.
import { describe, expect, it } from "vitest";
import { commandOf, shellCommands } from "./shellLines";

describe("shellCommands", () => {
  it.each([
    ["npm ci\nnpm test", "bash", ["npm ci", "npm test"]],
    ["# first\nnpm ci   # takes a while\n\n$HOME/bin/x '# kept' \"a # b\"", "sh", ["npm ci", "$HOME/bin/x '# kept' \"a # b\""]],
    ["$ npm test\n2 failed\n$ npm run fix", "console", ["npm test", "npm run fix"]],
    ["$ npm ci\n$ npm test", "", ["npm ci", "npm test"]],
    ["docker run \\\n  -e 'A=1' \\\n  web\nnpm test", "bash", ["docker run -e 'A=1' web", "npm test"]],
    ["for f in *.ts; do wc -l $f; done\nls", "zsh", ["for f in *.ts; do wc -l $f; done", "ls"]],
    ["cd apps/cart && npm test", "sh", ["cd apps/cart && npm test"]],
    ["npm run a#b", "sh", ["npm run a#b"]],
  ])("%j in a %j block", (code, lang, all) => expect(shellCommands(code, lang)).toEqual(all));

  it.each([
    ["npm test", ""], ["const a = 1", "ts"], ["npm test\n2 failed", "console"], ["#!/bin/sh\nnpm test", "sh"], ["# only a comment", "sh"], ["", "sh"],
    ["ls\ncat <<EOF\nhi\nEOF", "bash"], ["if true; then\n  ls\nfi", "bash"], ["f() {\n  ls\n}", "bash"], ["echo 'a\nb'", "bash"], ["ls |\n  wc", "bash"], ["npm test \\", "bash"],
    [`npm ci\n${"x".repeat(2001)}`, "bash"], [`ls\necho ${String.fromCharCode(27)}[2J`, "bash"], ["ls\necho a\u202Eb", "bash"], ["ls\n".repeat(21), "sh"],
  ])("offers nothing for %j in a %j block", (code, lang) => expect(shellCommands(code, lang)).toEqual([]));
});

it("reads the command on one line", () => {
  expect(commandOf("  $ npm test  # all of them\n")).toBe("npm test");
  expect(commandOf("echo '#1'")).toBe("echo '#1'");
  for (const no of ["", "# a comment", "npm ci\nnpm test", "echo 'open", "ls \\", "while true; do", "a".repeat(2001), "echo \u200bhi"]) expect(commandOf(no)).toBeUndefined();
});
