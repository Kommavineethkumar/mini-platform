// What a person changed about the launcher (CONTRACT § 3.17): the cases the host runs too (contract/launcherSettings.cases.json,
// crates/mini-host/src/launcher.rs), and the bounds that are too long to write out there.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LAUNCHER_ALIASES_MAX, LAUNCHER_OWN_MAX, LAUNCHER_ROWS_MAX, NO_LAUNCHER_SETTINGS, changeLauncher, launcherOwnProblem, readLauncherSettings, readOwnCommand,
  type LauncherChange, type LauncherSettings,
} from "@mini/types";

const { own, change, read } = JSON.parse(readFileSync(new URL("../contract/launcherSettings.cases.json", import.meta.url), "utf8")) as {
  own: { name: string; command: unknown; problem: string | null }[];
  change: { name: string; settings: LauncherSettings; change: LauncherChange; result?: LauncherSettings; error?: string }[];
  read: { name: string; value: unknown; settings: LauncherSettings }[];
};

describe("the launcher setting", () => {
  it.each(own)("a command that $name", ({ command, problem }) => {
    expect(launcherOwnProblem(command)).toBe(problem);
    expect(readOwnCommand(command)).toEqual(problem ? null : command);
  });

  it.each(change)("$name", ({ settings, change: c, result, error }) => {
    const before = structuredClone(settings);
    expect(changeLauncher(settings, c)).toEqual(error ?? result);
    expect(settings).toEqual(before);
  });

  it.each(read)("reads $name", ({ value, settings }) => {
    expect(readLauncherSettings(value)).toEqual(settings);
  });

  it("bounds aliases, hidden rows and own commands", () => {
    const list = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
    const aliases = Object.fromEntries(list(LAUNCHER_ALIASES_MAX, (i) => [`page:p${i}`, `a${i}`]));
    expect(changeLauncher({ ...NO_LAUNCHER_SETTINGS, aliases }, { do: "alias", row: "page:more", alias: "more" })).toBe("at most 200 aliases");
    const hidden = list(LAUNCHER_ROWS_MAX, (i) => `page:p${i}`);
    expect(changeLauncher({ ...NO_LAUNCHER_SETTINGS, hidden }, { do: "hide", row: "page:more" })).toBe("at most 500 hidden rows");
    const command = (id: string) => ({ id, title: "C", do: "ask" as const, prompt: "p" });
    const commands = list(LAUNCHER_OWN_MAX, (i) => command(`c${i}`));
    expect(changeLauncher({ ...NO_LAUNCHER_SETTINGS, commands }, { do: "command", command: command("more") })).toBe("at most 100 commands of your own");
    expect(changeLauncher({ ...NO_LAUNCHER_SETTINGS, commands }, { do: "command", command: command("c0") })).toMatchObject({ commands: { length: LAUNCHER_OWN_MAX } });
  });
});
