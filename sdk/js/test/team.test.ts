// @vitest-environment happy-dom
// The organisation a team workspace belongs to (CONTRACT § 5 `team`): in `init.team` and with `team` messages. `mini.team` is
// null until the shell says, each change is heard once, and a colour or logo that is not one is left out.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

function start(init: Record<string, unknown> = {}) {
  const shell = makeShell({ init });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  return { shell, mini };
}

describe("mini.team", () => {
  it("is null in a personal workspace and with an older shell", async () => {
    const { mini } = start();
    await mini.ready();
    expect(mini.team).toBeNull();
  });

  it("takes the look from init and follows its changes, each told once", async () => {
    const { shell, mini } = start({ team: { name: "Acme", color: "#2c9f6b", logoSvg: "<svg/>" } });
    await mini.ready();
    expect(mini.team).toEqual({ name: "Acme", color: "#2c9f6b", logoSvg: "<svg/>" });
    await tick();
    const heard: unknown[] = [];
    mini.on("team", (t) => heard.push(t));
    shell.send({ type: "team", team: { name: "Acme" } });
    shell.send({ type: "team", team: { name: "Acme" } });
    shell.send({ type: "team", team: null });
    await tick();
    expect(heard).toEqual([{ name: "Acme" }, null]);
    expect(mini.team).toBeNull();
  });

  it("leaves out what is no colour or no logo, and takes nothing without a name", async () => {
    const { shell, mini } = start({ team: { name: "Acme", color: "red", logoSvg: "<img onerror=x>", extra: 1 } });
    await mini.ready();
    expect(mini.team).toEqual({ name: "Acme" });
    shell.send({ type: "team", team: { color: "#000000" } });
    await tick();
    expect(mini.team).toBeNull();
  });
});
