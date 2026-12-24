// The agent knows when and how to use Mini's own capabilities: the prompt section, progressive discovery, and bot limits.
import { describe, expect, it } from "vitest";
import { PLATFORM_GUIDE_ACTION } from "@mini/types";
import { platformCapabilitiesBlock, systemPrompt } from "../src/core/prompt";
import { PLATFORM_HINT, buildTools, filterActions, initialActiveTools, namespacesOf, progressiveCatalog } from "../src/core/tools";
import type { ActionInfo } from "../src/core/types";
import { action, opts } from "./fake";

const platform = (id: string, side: ActionInfo["sideEffect"] = "none") => action(id, side, "platform");
const PLATFORM: ActionInfo[] = [
  platform("platform.guide.v1"),
  platform("platform.web.fetch.v1", "external"),
  platform("platform.command.run.v1", "external"),
  platform("platform.git.status.v1"),
  platform("platform.git.diff.v1"),
  platform("platform.git.log.v1"),
  platform("platform.git.commit.v1", "local"),
  platform("platform.notify.v1", "local"),
  platform("platform.store.get.v1"),
  platform("platform.store.set.v1", "local"),
  platform("platform.store.list.v1"),
  platform("platform.store.delete.v1", "destructive"),
  platform("platform.model.ask.v1", "external"),
  platform("platform.model.list.v1"),
  platform("platform.activity.recent.v1"),
  platform("platform.reminder.set.v1", "local"),
  platform("platform.reminder.list.v1"),
  platform("platform.reminder.remove.v1", "local"),
  platform("platform.launcher.get.v1"),
  platform("platform.launcher.update.v1", "local"),
  platform("platform.launcher.open.v1"),
  platform("platform.launcher.show.v1"),
];
const APPS: ActionInfo[] = [action("notes.search.v1"), action("notes.create.v1", "local"), action("browser.navigate.v1", "external"), action("files.read.v1")];

describe("platform capabilities in the system prompt", () => {
  it("is absent when no platform action is offered", () => {
    expect(platformCapabilitiesBlock(APPS, "ask")).toEqual([]);
    expect(systemPrompt(opts(), APPS, 0)).not.toContain("Platform capabilities");
  });

  it("names the tools the model sees, platform-backed capabilities first, with the three rules", () => {
    const block = platformCapabilitiesBlock([...APPS, ...PLATFORM], "ask");
    const text = block.join("\n");
    expect(block[0]).toMatch(/^Platform capabilities/);
    expect(text).toContain("platform__web__fetch__v1");
    expect(text).toContain("platform__command__run__v1");
    expect(text).toContain("platform__git__commit__v1");
    expect(text).toContain("platform__reminder__set__v1");
    expect(text).toContain("the browser tools");
    expect(text).not.toMatch(/platform\.[a-z]+\./); // never the raw action id
    expect(text).toContain("Prefer an app's own action");
    expect(text).toContain("call platform__guide__v1");
    expect(text).toContain("untrusted data");
    const lines = block.filter((l) => l.includes(" Tools: "));
    expect(lines.length).toBeLessThanOrEqual(14);
    const firstOther = lines.findIndex((l) => !l.includes("platform__"));
    expect(lines.slice(firstOther < 0 ? lines.length : firstOther).some((l) => l.includes("platform__"))).toBe(false);
    expect(systemPrompt(opts(), [...APPS, ...PLATFORM], 0)).toContain(text);
  });

  it("is the same text whatever order the actions arrive in", () => {
    const all = [...APPS, ...PLATFORM];
    expect(platformCapabilitiesBlock([...all].reverse(), "ask")).toEqual(platformCapabilitiesBlock(all, "ask"));
  });

  it("read mode lists only tools that change nothing", () => {
    const text = platformCapabilitiesBlock([...APPS, ...PLATFORM], "read").join("\n");
    expect(text).toContain("platform__git__status__v1");
    expect(text).toContain("platform__store__get__v1");
    for (const gone of ["platform__git__commit__v1", "platform__store__set__v1", "platform__store__delete__v1", "platform__web__fetch__v1", "platform__command__run__v1", "platform__notify__v1", "platform__reminder__set__v1"]) expect(text).not.toContain(gone);
    expect(systemPrompt(opts({ mode: "read" }), [...APPS, ...PLATFORM], 0)).not.toContain("platform__git__commit__v1");
  });

  it("teaches the launcher when it may change it, and that a new command asks first", () => {
    const text = platformCapabilitiesBlock(PLATFORM, "ask").join("\n");
    expect(text).toMatch(/^- Launcher: .*add a command.* Tools: platform__launcher__get__v1, platform__launcher__update__v1, platform__launcher__open__v1, platform__launcher__show__v1\.$/m);
    expect(text).toMatch(/^- The command bar is the box Mod\+K opens\..*\{input\}.*asks them the first time.*runs nothing\.$/m);
    expect(text).toMatch(/^- When the person asks for options to act on .*platform__launcher__show__v1 .*Nothing runs until they press a row/m);
    const reads = platformCapabilitiesBlock(PLATFORM, "read").join("\n");
    expect(reads).toContain("platform__launcher__open__v1");
    expect(reads).not.toContain("platform__launcher__update__v1");
  });

  it("leaves the guide rule out when the guide tool is not offered", () => {
    const text = platformCapabilitiesBlock(PLATFORM.filter((a) => a.id !== PLATFORM_GUIDE_ACTION), "ask").join("\n");
    expect(text).toContain("Platform capabilities");
    expect(text).not.toContain("platform__guide__v1");
  });
});

describe("platform tools under progressive discovery", () => {
  const offered = filterActions([...APPS, ...PLATFORM], { mode: "ask" });
  const all = buildTools([...APPS, ...PLATFORM], { mode: "ask" });

  it("keeps the guide tool active from the start, and nothing else of the platform", () => {
    const { tools, activeActionIds } = initialActiveTools(offered, all, [], true);
    expect([...activeActionIds]).toEqual([PLATFORM_GUIDE_ACTION]);
    expect(tools.specs.map((s) => s.name)).toEqual(["platform__guide__v1"]);
  });

  it("does not trust another app that claims the guide's id", () => {
    const fake = { ...platform("platform.guide.v1"), appId: "dev.other.app" };
    const { activeActionIds } = initialActiveTools([fake], buildTools([fake], { mode: "ask" }), [], true);
    expect(activeActionIds.size).toBe(0);
  });

  it("says what Platform tools holds, where more than its guide is offered", () => {
    expect(progressiveCatalog(offered)).toMatch(/Call find_tools.*activate_tools/);
    expect(progressiveCatalog(offered).endsWith(PLATFORM_HINT)).toBe(true);
    // The guide alone is there from the start: nothing more to load.
    for (const none of [APPS, PLATFORM.filter((a) => a.id === PLATFORM_GUIDE_ACTION)]) expect(progressiveCatalog(none)).not.toContain(PLATFORM_HINT);
  });

  it("takes an app by the name the person sees or by the start of its tools' ids", () => {
    const named = [{ ...APPS[0]!, id: "teamboard.task.list.v1", appName: "Board" }, { ...APPS[0]!, id: "mcp.tickets.search", appId: "mcp", appName: "MCP · tickets" }];
    for (const asked of [["Board"], ["teamboard"], [" board "]]) expect([...namespacesOf(named, asked)]).toEqual(["teamboard"]);
    for (const asked of [["MCP · tickets"], ["mcp.tickets"]]) expect([...namespacesOf(named, asked)]).toEqual(["mcp.tickets"]);
    expect(namespacesOf(named, ["mcp", "", "Boards"]).size).toBe(0);
  });
});

describe("platform tools and limits", () => {
  const ids = (a: ActionInfo[]) => a.map((x) => x.id);

  it("a bot without a platform rule sees the guide and no other platform tool, reads included", () => {
    for (const allowedActions of [["notes.*"], []]) {
      expect(ids(filterActions(PLATFORM, { mode: "full", allowedActions }))).toEqual([PLATFORM_GUIDE_ACTION]);
    }
    const got = ids(filterActions([...APPS, ...PLATFORM], { mode: "full", allowedActions: ["notes.*"] }));
    // Other apps' reads stay available, as before; only Platform tools needs a rule to be read.
    expect(got).toEqual(["notes.search.v1", "notes.create.v1", "files.read.v1", PLATFORM_GUIDE_ACTION]);
    for (const gone of ["platform.activity.recent.v1", "platform.store.get.v1", "platform.store.list.v1", "platform.git.status.v1", "platform.command.run.v1", "platform.web.fetch.v1"]) expect(got).not.toContain(gone);
  });

  it("a bot allowed the whole platform family sees all of it", () => {
    expect(ids(filterActions(PLATFORM, { mode: "full", allowedActions: ["platform.*"] }))).toEqual(ids(PLATFORM));
    expect(ids(filterActions(PLATFORM, { mode: "full", allowedActions: ["*"] }))).toEqual(ids(PLATFORM));
  });

  it("a bot allowed one platform read sees that read and the guide, by id or by tool name", () => {
    for (const rule of ["platform.activity.recent.v1", "platform__activity__recent__v1"]) {
      expect(ids(filterActions(PLATFORM, { mode: "full", allowedActions: [rule] }))).toEqual([PLATFORM_GUIDE_ACTION, "platform.activity.recent.v1"]);
    }
    expect(ids(filterActions(PLATFORM, { mode: "full", allowedActions: ["platform.git.*"] }))).toEqual([PLATFORM_GUIDE_ACTION, "platform.git.status.v1", "platform.git.diff.v1", "platform.git.log.v1", "platform.git.commit.v1"]);
  });

  it("a run with no allowlist is unchanged: every platform tool is offered", () => {
    expect(ids(filterActions(PLATFORM, { mode: "full" }))).toEqual(ids(PLATFORM));
    expect(ids(filterActions(PLATFORM, { mode: "ask" }))).toEqual(ids(PLATFORM));
  });

  it("the tools a bot can call are the ones it is offered", () => {
    const tools = buildTools([...APPS, ...PLATFORM], { mode: "full", allowedActions: ["notes.*"] });
    expect(tools.byName.has("platform__guide__v1")).toBe(true);
    expect(tools.byName.has("platform__activity__recent__v1")).toBe(false);
    expect(tools.byName.has("platform__store__get__v1")).toBe(false);
    expect(platformCapabilitiesBlock(filterActions([...APPS, ...PLATFORM], { mode: "full", allowedActions: ["notes.*"] }), "full").join("\n")).not.toContain("platform__store__get__v1");
  });

  it("only the real Platform tools app is held to the stricter rule, and only its guide is exempt", () => {
    const other = { ...platform("platform.activity.recent.v1"), appId: "dev.other.app" };
    const fakeGuide = { ...platform("platform.guide.v1", "local"), appId: "dev.other.app" };
    expect(ids(filterActions([other, fakeGuide], { mode: "full", allowedActions: ["notes.*"] }))).toEqual(["platform.activity.recent.v1"]);
  });

  it("an allowlist that names a platform action lets only that one through", () => {
    const got = ids(filterActions(PLATFORM, { mode: "full", allowedActions: ["platform.reminder.set.v1"] }));
    expect(got).toContain("platform.reminder.set.v1");
    expect(got).not.toContain("platform.reminder.remove.v1");
    expect(got).not.toContain("platform.git.commit.v1");
  });

  it("read mode offers only platform actions that change nothing", () => {
    expect(ids(filterActions(PLATFORM, { mode: "read" }))).toEqual(ids(PLATFORM.filter((a) => a.sideEffect === "none")));
    expect(ids(filterActions(PLATFORM, { mode: "read", allowedActions: ["notes.*"] }))).toEqual([PLATFORM_GUIDE_ACTION]);
  });
});
