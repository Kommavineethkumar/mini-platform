import { describe, expect, it } from "vitest";
import { commandAndOutput } from "../src/copyBlock";

const out = (text: string, cut = false) => ({ text, cut });

describe("commandAndOutput", () => {
  it("puts the command over its output in one block, and says how much", () => {
    expect(commandAndOutput("npm test", out("one\n\ntwo"))).toEqual({ text: "```\n$ npm test\none\n\ntwo\n```", said: "Copied the command and 3 lines" });
    expect(commandAndOutput("pwd", out("/w")).said).toBe("Copied the command and 1 line");
  });
  it("marks the further lines of a command, so they are not read as output", () => {
    expect(commandAndOutput("for f in *\ndo echo $f; done", out("a")).text).toBe("```\n$ for f in *\n> do echo $f; done\na\n```");
  });
  it("is ended by nothing in the command or the output", () => {
    expect(commandAndOutput("cat README.md", out("```sh\nls\n```")).text).toBe("````\n$ cat README.md\n```sh\nls\n```\n````");
    expect(commandAndOutput("echo '````'", out("x")).text.startsWith("`````\n")).toBe(true);
  });
  it("says when it printed nothing, and when the start of it is gone", () => {
    expect(commandAndOutput("true", out(""))).toEqual({ text: "```\n$ true\n```", said: "Copied the command. It printed nothing" });
    expect(commandAndOutput("seq 9", out("8\n9", true)).said).toBe("Copied the command and 2 lines. The rest had scrolled out of the terminal");
  });
  it("covers what looks like a secret in the command and says so, and leaves the rest of the line", () => {
    const token = `ghp_${"aB3dE6gH9".repeat(4)}`, { text, said } = commandAndOutput(`gh repo clone ${token} here`, out("ok"));
    expect(text).toBe("```\n$ gh repo clone [covered] here\nok\n```");
    expect(said).toBe("Copied the command and 1 line. What looked like a secret in the command is covered");
  });
});
