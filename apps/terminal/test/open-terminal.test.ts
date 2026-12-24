import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { ASK_COMMAND_MAX, readTerminalAsk } = await import("../src/openTerminal");

it("takes a full path, a home path and the workspace folder as they are, and reads any other path from the workspace folder", () => {
  for (const cwd of ["/w/app", "~", "~/code", WORKSPACE, `${WORKSPACE}/src`, "C:\\work", "\\\\nas\\work"]) expect(readTerminalAsk({ cwd })).toEqual({ cwd });
  expect(readTerminalAsk({ cwd: "src/lib" })).toEqual({ cwd: `${WORKSPACE}/src/lib` });
  expect(readTerminalAsk({})).toEqual({});
  expect(readTerminalAsk(null)).toEqual({});
  expect(readTerminalAsk({ cwd: "/w/a\nb" })).toEqual({ noFolder: "That folder is gone or can't be opened, so no terminal was opened." });
});

it("keeps one plain line as the command, and refuses anything that could run or mislead", () => {
  expect(readTerminalAsk({ command: "  npm test  ", name: " Tests " })).toEqual({ command: "npm test", name: "Tests" });
  for (const command of ["npm test\nrm -rf x", "npm test\rls", "a\u0003b", "a\u001b[A", "ls \u202egnp.sh", "a\u2028b"]) {
    const ask = readTerminalAsk({ cwd: "/w", command });
    expect(ask.command).toBeUndefined();
    expect(ask).toMatchObject({ cwd: "/w", refused: "The command was left out: it is not one line of plain text." });
  }
  expect(readTerminalAsk({ command: "x".repeat(ASK_COMMAND_MAX) }).command).toHaveLength(ASK_COMMAND_MAX);
  expect(readTerminalAsk({ command: "x".repeat(ASK_COMMAND_MAX + 1) })).toEqual({ refused: "The command was left out: it is too long to put at the prompt." });
  expect(readTerminalAsk({ command: 7, name: "a\tb" })).toEqual({});
});

it("takes the session a command first ran in, only with a command and only an id", () => {
  expect(readTerminalAsk({ command: "npm test", session: "s-1" })).toEqual({ command: "npm test", session: "s-1" });
  expect(readTerminalAsk({ session: "s-1" })).toEqual({});
  for (const session of ["", "a b", "a\nb", 7, "x".repeat(201)]) expect(readTerminalAsk({ command: "ls", session })).toEqual({ command: "ls" });
  expect(readTerminalAsk({ command: "a\nb", session: "s-1" }).session).toBeUndefined();
});
