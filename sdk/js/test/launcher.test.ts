// The launcher SDK (CONTRACT § 2 "Launcher commands", § 5 "Launcher screens"). The manifest half runs the cases the host runs
// (contract/launcher.cases.json, mini-contract/src/launcher.rs); the screen half is what the shell draws from.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  LAUNCHER_COMMANDS_MAX, LAUNCHER_INPUT_MAX_BYTES, LAUNCHER_SCREEN, checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherItemLink, launcherProblem, launcherSearchOf, readLauncherScreen,
  type LauncherAction, type LauncherAnswer, type LauncherListScreen,
} from "@mini/types/launcher";
import { itemLink } from "@mini/types/itemLink";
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

  it("says how the package's own things are found, unless the block would not install", () => {
    const search = { action: "launch.find.v1", title: "Things" };
    expect(launcherSearchOf({ ...base, launcher: { search } })).toEqual(search);
    expect(launcherSearchOf(full)).toBeNull();
    expect(launcherSearchOf({ ...base, launcher: { search: { action: "launch.add.v1" } } })).toBeNull();
    expect(launcherSearchOf({ ...base, launcher: { search, commands: [{ id: "x" }] } })).toBeNull();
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

  it("lets a row open a shared item by the link its people send each other", () => {
    for (const l of [{ app: "dev.mini.canvas", key: "board_1" }, { app: "dev.mini.notes", key: "a b/ü(1)&item=2", view: "main", workspace: "acct/w1", project: "acct/p1" }]) {
      const url = itemLink(l)!;
      expect(launcherItemLink(url), url).toBe(true);
      expect(checkLauncherScreen({ screen: "detail", actions: [{ do: "link", title: "Open", url }] })).toBeNull();
    }
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "mini://x", "mini://open", "mini://settings", "ai://chat/1", "mini://open?app=dev.a.b&view=main&prefill=x", "mini://open?app=dev.a.b&item=k&send=1", "mini://open?app=dev.a.b&item=k#x", "MINI://open?app=dev.a.b&item=k&prj=p", "https://a b", " https://a.b", "https://a.b/\u0000"])("refuses the address %j", (url) => {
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

/** A picture as it starts: enough of a PNG to say its size, and padding up to `bytes`. */
const png = (width = 32, height = 32, bytes = 40) => {
  const b = Buffer.alloc(bytes);
  b.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1");
  b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return `data:image/png;base64,${b.toString("base64")}`;
};
const pad = (bytes: number[], type: string) => `data:image/${type};base64,${Buffer.from([...bytes, ...Array(40).fill(0)]).toString("base64")}`;
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe("the parts a screen may add", () => {
  it("keeps formatted text, pictures, a filter, a refresh and a full empty state as they are", () => {
    const list: LauncherAnswer = {
      screen: "list", refreshEvery: 5,
      filter: { title: "Shelf", options: [{ value: "all", title: "All shelves" }, { value: "read", title: "Read" }], value: "read" },
      sections: [{ items: [{ id: "1", title: "Dune", image: png(), detail: { image: png(1024, 1024), alt: "The cover of Dune", text: "Sand", markdown: "# Dune\n\n- **sand**" } }] }],
      empty: { title: "No books yet", text: "Your shelf is empty.", icon: "book", action: { do: "form", title: "Add your first book", action: "launch.add.v1" } },
    };
    expect(readLauncherScreen(list)).toEqual({ screen: list, problems: [] });
    const detail: LauncherAnswer = { screen: "detail", heading: "Dune", markdown: "*Sand*", image: png(), alt: "The cover of Dune", refreshEvery: 300 };
    expect(readLauncherScreen(detail)).toEqual({ screen: detail, problems: [] });
  });

  const base1 = { screen: "list", items: [{ id: "a", title: "A" }] };
  it.each([
    ["a long markdown", { screen: "detail", markdown: "x".repeat(LAUNCHER_SCREEN.text + 1) }, /screen\.markdown must be text of at most 20000/, "markdown"],
    ["markdown that is no text", { screen: "detail", markdown: ["x"] }, /screen\.markdown must be text/, "markdown"],
    ["a refresh too often", { ...base1, refreshEvery: 4 }, /refreshEvery must be 5 to 300 seconds/, "refreshEvery"],
    ["a refresh that is no number", { ...base1, refreshEvery: "5" }, /refreshEvery must be/, "refreshEvery"],
    ["a refresh of a detail too seldom", { screen: "detail", refreshEvery: 301 }, /refreshEvery must be/, "refreshEvery"],
    ["a filter that is no object", { ...base1, filter: "all" }, /^filter must be an object/, "filter"],
    ["a filter without a name", { ...base1, filter: { options: [{ value: "a", title: "A" }], value: "a" } }, /^filter\.title must be/, "filter"],
    ["a filter whose choice is not offered", { ...base1, filter: { title: "Shelf", options: [{ value: "a", title: "A" }], value: "b" } }, /^filter\.value must be the value of one of its options/, "filter"],
    ["an empty state without a title", { ...base1, empty: { icon: "book" } }, /^empty needs a title/, "empty"],
    ["a picture without words for it", { screen: "detail", image: png() }, /screen\.image needs alt/, "image"],
  ])("leaves out %s, and says so", (_name, v, said, key) => {
    const { screen, problems } = readLauncherScreen(v);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(said);
    expect(screen).not.toBeNull();
    expect(screen).not.toHaveProperty(key);
  });

  it("keeps the good choices of a filter, up to 20, and each value once", () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, title: `V ${i}` }));
    const of = (o: unknown[]) => readLauncherScreen({ ...base1, filter: { title: "Shelf", options: o, value: "v0" } });
    expect((of(options(21)).screen as LauncherListScreen).filter!.options).toHaveLength(LAUNCHER_SCREEN.filterOptions);
    expect(of(options(21)).problems).toEqual(["filter.options may have at most 20 entries"]);
    const { screen, problems } = of([...options(2), { value: "v0", title: "Again" }, { value: "x" }, 3]);
    expect((screen as LauncherListScreen).filter!.options.map((o) => o.value)).toEqual(["v0", "v1"]);
    expect(problems.map((p) => p.split(" ")[0])).toEqual(["filter.options[2]", "filter.options[3]", "filter.options[4]"]);
  });

  it("keeps the filter's key for the filter, on a list that has one", () => {
    const keyed = (filter: unknown) => readLauncherScreen({ screen: "list", filter, items: [{ id: "a", title: "A", actions: [{ do: "copy", title: "C", text: "t", key: "Mod+P" }] }] });
    expect(keyed(undefined).problems).toEqual([]);
    const r = keyed({ title: "Shelf", options: [{ value: "a", title: "A" }], value: "a" });
    expect(r.problems).toEqual(["items[0].actions[0].key: Mod+P opens the filter of this list"]);
    expect((r.screen as LauncherListScreen).sections[0]!.items[0]!.actions![0]!.key).toBeUndefined();
  });

  it("leaves a malformed action or icon out of an empty state, and keeps its words", () => {
    const r = readLauncherScreen({ screen: "list", items: [], empty: { title: "Nothing", icon: "<b>", action: { do: "eval", title: "Go" } } });
    expect((r.screen as LauncherListScreen).empty).toEqual({ title: "Nothing" });
    expect(r.problems).toHaveLength(2);
  });

  const row = (image: unknown) => readLauncherScreen({ screen: "list", items: [{ id: "a", title: "A", image }] });
  it.each([
    ["an address", "https://example.com/a.png"], ["an SVG", `data:image/svg+xml;base64,${btoa("<svg/>")}`], ["an SVG said to be a PNG", `data:image/png;base64,${btoa("<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>")}`],
    ["text", "data:image/png,abc"], ["a second address", `${png()} https://example.com`], ["half of one", "data:image/png;base64,AAAA"], ["a heavy one", png(32, 32, LAUNCHER_SCREEN.picture + 3)],
    ["one that unpacks to a wall", png(30_000, 30_000)], ["a wide one", png(1025, 8)], ["an empty one", png(0, 8)], ["a number", 7],
  ])("draws no picture from %s, and keeps the row", (_name, image) => {
    const { screen, problems } = row(image);
    expect((screen as LauncherListScreen).sections[0]!.items).toEqual([{ id: "a", title: "A" }]);
    expect(problems).toEqual(["items[0].image must be a PNG, JPEG, WebP or GIF as data:image/…;base64, of at most 100 KB and 1024 pixels a side"]);
  });

  it("reads the size of every kind of picture it takes", () => {
    const le = (n: number) => [n & 255, n >> 8];
    const webp = (kind: string, rest: number[]) => pad([...ascii("RIFF"), 0, 0, 0, 0, ...ascii(`WEBP${kind}`), 0, 0, 0, 0, ...rest], "webp");
    const jpeg = (w: number) => pad([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 17, 8, 0, 9, w >> 8, w & 255], "jpeg");
    const of = {
      gif: (w: number) => pad([...ascii("GIF89a"), ...le(w), ...le(9)], "gif"), jpeg,
      lossy: (w: number) => webp("VP8 ", [0, 0, 0, 0, 0, 0, ...le(w), ...le(9)]),
      lossless: (w: number) => { const bits = (w - 1) | (8 << 14); return webp("VP8L", [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]); },
      extended: (w: number) => webp("VP8X", [0, 0, 0, 0, ...le(w - 1), 0, 8, 0, 0]),
    };
    for (const [kind, make] of Object.entries(of)) {
      expect(row(make(1024)).problems, kind).toEqual([]);
      expect(row(make(1025)).problems, kind).toHaveLength(1);
    }
    expect(row(png(8, 8, LAUNCHER_SCREEN.picture)).problems).toEqual([]);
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
