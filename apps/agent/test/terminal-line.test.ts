// Which code blocks hold one line for a terminal's prompt, and what that line is.
import { describe, expect, it } from "vitest";
import { terminalLine } from "../src/ui/terminalLine";

describe("terminalLine", () => {
  it.each([
    ["npm test", "bash", "npm test"],
    ["$ npm test", "console", "npm test"],
    ["# run the tests\n$ npm test\n", "sh", "npm test"],
    ["cd apps/agent && npm test | tail -5", "zsh", "cd apps/agent && npm test | tail -5"],
    ["docker run \\\n  -p 80:80 \\\n  web", "bash", "docker run  -p 80:80  web"],
    ["$ npm test", "", "npm test"],
    ["set -x PATH a b", "fish", "set -x PATH a b"],
    ["npm test", 'bash title="Run"', "npm test"],
  ])("%j in a %j block", (code, lang, line) => expect(terminalLine(code, lang)?.replace(/ +/g, " ")).toBe(line.replace(/ +/g, " ")));

  it.each([
    ["npm test", ""], ["npm test", "text"], ["const a = 1", "ts"], ["$ a\n$ b", ""],
    ["npm i\nnpm test", "bash"], ["$ npm test\n2 failed", "console"], ["# only a comment", "sh"], ["", "sh"], ["$ ", "sh"],
    ["cat <<EOF\nhi\nEOF", "bash"], ["echo 'a\\\nb'", "bash"], ["npm test \\", "bash"],
    ["echo a\tb", "bash"], [`echo ${String.fromCharCode(27)}[2J`, "bash"], ["echo a\u202Eb", "bash"], ["echo a\rrm b", "bash"], ["x".repeat(2001), "bash"],
  ])("offers nothing for %j in a %j block", (code, lang) => expect(terminalLine(code, lang)).toBeUndefined());
});
