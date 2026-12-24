// The launcher SDK (CONTRACT § 2 "Launcher commands", § 5 "Launcher screens"). The manifest half runs the cases the host runs
// (contract/launcher.cases.json, mini-contract/src/launcher.rs); the screen half is what the shell draws from.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  LAUNCHER_COMMANDS_MAX, LAUNCHER_INPUT_MAX_BYTES, LAUNCHER_SCREEN, checkLauncherScreen, checkLauncherSearch, launcherActionAllowed, launcherCommandsOf, launcherFoundIn, launcherProblem, launcherSearchOf, readLauncherScreen,
  type LauncherAction, type LauncherAnswer, type LauncherListScreen,
} from "@mini/types/launcher";
import { check } from "./jsonSchema";

const { base, cases } = JSON.parse(readFileSync(new URL("../contract/launcher.cases.json", import.meta.url), "utf8")) as { base: Record<string, unknown>; cases: { name: string; error: string | null; launcher: unknown }[] };
const schema = JSON.parse(readFileSync(new URL("../../types/manifest.schema.json", import.meta.url), "utf8"));
const full = { ...base, launcher: cases[0]!.launcher };

describe("the launcher block", () => {
  it.each(cases)("$name", ({ launcher, error }) => {
    expect(launcherProblem({ ...base, launcher })).toBe(error);
    if (!error) expect(check(schema.properties.launcher, launcher)).toEqual([]);
  });

  it("bounds the number of commands and the size of a fixed input", () => {
    const command = (i: number, input?: unknown) => ({ id: `c${i}`, title: "C", mode: "open", view: "main", ...(input ? { input } : {}) });
    const many = (n: number) => ({ ...base, launcher: { commands: Array.from({ length: n }, (_, i) => command(i)) } });
    expect(launcherProblem(many(LAUNCHER_COMMANDS_MAX))).toBeNull();
    expect(launcherProblem(many(LAUNCHER_COMMANDS_MAX + 1))).toMatch(/at most 20 commands/);
    expect(launcherProblem({ ...base, launcher: { commands: [command(0, { t: "x".repeat(LAUNCHER_INPUT_MAX_BYTES) })] } })).toMatch(/at most 4096 bytes/);
  });

  it("lists the commands of a good manifest, and none of a bad one", () => {
    expect(launcherCommandsOf(full).map((c) => c.id)).toEqual(["find", "add", "open"]);
    expect(launcherCommandsOf(base)).toEqual([]);
    expect(launcherCommandsOf({ ...base, launcher: { commands: [{ id: "x" }] } })).toEqual([]);
    expect(launcherCommandsOf(null)).toEqual([]);
  });
});

const good: LauncherAnswer = {
  screen: "list", title: "Things", placeholder: "Search things", search: "app", next: "2",
  sections: [
    { title: "New", items: [{
      id: "1", title: "One", subtitle: "first", icon: "note", keywords: ["uno"], tags: [{ text: "Late", tone: "warn" }],
      detail: { text: "a\nb", facts: [{ label: "Size", value: "3" }] },
      actions: [
        { do: "open", title: "Open", view: "main", params: { id: 1 } },
        { do: "copy", title: "Copy", text: "one", key: "Mod+Shift+C" },
        { do: "run", title: "Add", action: "launch.add.v1", input: { text: "x" }, after: "refresh", tone: "danger", section: "More" },
        { do: "link", title: "Read about it", url: "https://example.com/a?b=1" },
      ],
    }] },
    { items: [{ id: "2", title: "Two", mark: "🍏", color: "#a1b2c3" }] },
  ],
  empty: { title: "Nothing", text: "Try again" },
};

describe("reading a screen", () => {
  it("keeps a good list and a good detail as they are", () => {
    expect(readLauncherScreen(good)).toEqual({ screen: good, problems: [] });
    const detail: LauncherAnswer = { screen: "detail", heading: "One", text: "All about it", facts: [{ label: "A", value: "b" }], actions: [{ do: "insert", title: "Type it", text: "x" }] };
    expect(readLauncherScreen(detail)).toEqual({ screen: detail, problems: [] });
    expect(checkLauncherScreen(good)).toBeNull();
  });

  it("takes items without sections", () => {
    const { screen, problems } = readLauncherScreen({ screen: "list", items: [{ id: "a", title: "A" }] });
    expect(problems).toEqual([]);
    expect((screen as LauncherListScreen).sections).toEqual([{ items: [{ id: "a", title: "A" }] }]);
  });

  it("an empty list is a screen", () => {
    expect(readLauncherScreen({ screen: "list", items: [] })).toEqual({ screen: { screen: "list", sections: [] }, problems: [] });
  });

  it.each([null, 3, "list", [], {}, { screen: "form" }])("answers no screen for %j, and says why", (v) => {
    const r = readLauncherScreen(v);
    expect(r.screen).toBeNull();
    expect(r.problems).toHaveLength(1);
  });

  it("leaves out what is malformed, keeps the rest and names each path", () => {
    const { screen, problems } = readLauncherScreen({ screen: "list", items: [
      { id: "a", title: "A", tags: [{ text: "" }, { text: "ok" }], actions: [{ do: "eval", title: "No" }, { do: "copy", title: "Copy", text: "t" }] },
      { title: "no id" }, { id: "a", title: "again" }, { id: "b", title: "two\nlines" }, 7,
    ] });
    expect((screen as LauncherListScreen).sections[0]!.items).toEqual([{ id: "a", title: "A", tags: [{ text: "ok" }], actions: [{ do: "copy", title: "Copy", text: "t" }] }]);
    expect(problems.map((p) => p.split(/[ :]/)[0])).toEqual(["items[0].tags[0].text", "items[0].actions[0].do", "items[1].id", "items[2].id", "items[3].title", "items[4]"]);
  });

  it("drops fields it does not know, so nothing an app adds reaches the drawing code", () => {
    const { screen } = readLauncherScreen({ screen: "list", html: "<b>", items: [{ id: "a", title: "A", onClick: "x", actions: [{ do: "copy", title: "C", text: "t", href: "javascript:1" }] }] });
    expect(JSON.stringify(screen)).not.toMatch(/html|onClick|href/);
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "mini://x", "https://a b", " https://a.b", "https://a.b/\u0000"])("refuses the address %j", (url) => {
    expect(checkLauncherScreen({ screen: "detail", actions: [{ do: "link", title: "Go", url }] })).toMatch(/do link needs an address/);
  });

  it("keeps Mini's own keys, and any malformed one, off an action", () => {
    const keyed = (key: string) => readLauncherScreen({ screen: "detail", actions: [{ do: "copy", title: "C", text: "t", key }] });
    for (const key of ["Mod+K", "Mod+1", "K", "Enter", "Mod+Enter", "Shift+"]) {
      expect(keyed(key).problems, key).toHaveLength(1);
      expect((keyed(key).screen as { actions: LauncherAction[] }).actions[0]!.key).toBeUndefined();
    }
    expect(keyed("Mod+Shift+K").problems).toEqual([]);
  });

  it("bounds items across sections, actions and the whole answer", () => {
    const items = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: String(from + i), title: "T" }));
    const r = readLauncherScreen({ screen: "list", sections: [{ items: items(150) }, { items: items(100, 150) }] });
    expect((r.screen as LauncherListScreen).sections.map((s) => s.items.length)).toEqual([150, LAUNCHER_SCREEN.items - 150]);
    expect(r.problems).toHaveLength(1);
    const action = { do: "copy", title: "C", text: "t" };
    expect(checkLauncherScreen({ screen: "detail", actions: Array(LAUNCHER_SCREEN.actions + 1).fill(action) })).toMatch(/at most 12/);
    expect(readLauncherScreen({ screen: "detail", junk: "x".repeat(LAUNCHER_SCREEN.bytes) }).screen).toBeNull();
  });

  it("never throws on what is not JSON", () => {
    const loop: Record<string, unknown> = { screen: "list" };
    loop.items = [loop];
    expect(readLauncherScreen(loop).screen).toBeNull();
  });
});

describe("an app reaches only itself", () => {
  const act = (a: Partial<LauncherAction> & { do: string }) => launcherActionAllowed(full, { title: "T", ...a } as LauncherAction);
  it("its own actions and views, and a screen only from an action that changes nothing", () => {
    expect(act({ do: "run", action: "launch.add.v1" })).toBe(true);
    expect(act({ do: "form", action: "launch.add.v1" })).toBe(true);
    expect(act({ do: "screen", action: "launch.find.v1" })).toBe(true);
    expect(act({ do: "open", view: "main" })).toBe(true);
    expect(act({ do: "copy", text: "x" })).toBe(true);
    expect(act({ do: "screen", action: "launch.add.v1" })).toBe(false);
    expect(act({ do: "run", action: "notes.delete.v1" })).toBe(false);
    expect(act({ do: "open", view: "other" })).toBe(false);
    expect(launcherActionAllowed(null, { do: "run", title: "T", action: "launch.add.v1" })).toBe(false);
  });
});

describe("the launcher's search", () => {
  const app = { ...base, launcher: { search: { action: "launch.find.v1" } } };
  const open = { do: "open", title: "Open", view: "main", params: { thing: "1" } };
  const list = (...items: unknown[]) => ({ screen: "list", items });

  it("is read from a good manifest only", () => {
    expect(launcherSearchOf(app)).toEqual({ action: "launch.find.v1" });
    expect(launcherSearchOf(full)).toBeNull();
    expect(launcherSearchOf({ ...base, launcher: { search: { action: "launch.add.v1" } } })).toBeNull();
    expect(launcherProblem({ ...app, views: [] })).toBe("launcher.search needs a view that opens what it finds");
    for (const search of ["launch.find.v1", {}, []]) expect(launcherProblem({ ...base, launcher: { search } }), JSON.stringify(search)).toBe("launcher.search must be an object with an action");
  });

  it("finds each row's words and the own view its first open action names, and nothing else of it", () => {
    const row = { id: "1", title: "Lamp", subtitle: "Hall", icon: "box", mark: "🔒", keywords: ["ikea"], tags: [{ text: "Notes" }], detail: { text: "long" }, actions: [{ do: "run", title: "Add", action: "launch.add.v1" }, open, { ...open, params: { thing: "2" } }] };
    expect(launcherFoundIn(list(row), app)).toEqual([{ id: "1", title: "Lamp", subtitle: "Hall", keywords: ["ikea"], view: "main", params: { thing: "1" } }]);
    expect(checkLauncherSearch(list(row), app)).toBeNull();
  });

  it("leaves out a private row, one that opens nothing of its own, and one with too much to open it", () => {
    const rows = [{ id: "a", title: "A", private: true, actions: [open] }, { id: "b", title: "B" }, { id: "c", title: "C", actions: [{ ...open, view: "else" }] }, { id: "d", title: "D", actions: [{ ...open, params: { x: "y".repeat(LAUNCHER_INPUT_MAX_BYTES) } }] }];
    expect(launcherFoundIn(list(...rows), app)).toEqual([]);
    for (const v of [null, "x", { screen: "detail", text: "t" }]) expect(launcherFoundIn(v, app)).toEqual([]);
  });

  it("tells an app's test what is wrong, and does not mind a private row", () => {
    expect(checkLauncherSearch(list({ id: "a", title: "A", private: true }), app)).toBeNull();
    expect(checkLauncherSearch(list({ id: "b", title: "B" }), app)).toMatch(/^item `b` needs an action that opens/);
    expect(checkLauncherSearch({ screen: "detail", text: "t" }, app)).toBe("a search must answer with screen list");
    expect(checkLauncherSearch(list({ id: "b" }), app)).toMatch(/title/);
    expect(checkLauncherSearch(list(), base)).toBe("the manifest has no launcher.search");
  });
});
