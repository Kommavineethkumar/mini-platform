// Deep links (openLink.ts): what a `mini://open` link may open, and everything it may not.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TAB_LINK_PARAM, TAB_LINK_PATTERN } from "../../../../apps/browser/src/core/outsideTab";
import type { ContextsTree } from "@mini/types";
import { LINK_MAX_LENGTH, LINK_MAX_PARAMS, LINK_MAX_VALUE, LINK_PARAMS, LINK_PLACE, linkContext, looksLikeMiniLink, parseOpenLink, type LinkApp, type LinkRefusal } from "./openLink";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", OFF = "dev.mini.reader", BARE = "dev.mini.worker";
const app = (id: string, name: string, o: Partial<LinkApp> = {}): [string, LinkApp] => [id, {
  id, enabled: true, manifest: { name, views: [{ id: "main" }, { id: "side" }], entry: { ui: "ui/index.html" } }, ...o,
}];
const INSTALLED = new Map<string, LinkApp>([
  app(CANVAS, "Canvas"),
  app(NOTES, "Notes"),
  app(OFF, "Reader", { enabled: false }),
  app(BARE, "Worker", { manifest: { name: "Worker", views: [] } }),
]);
const parse = (text: unknown) => parseOpenLink(text, INSTALLED);
const refused = (text: unknown): LinkRefusal | "opened" => { const r = parse(text); return r.ok ? "opened" : r.code; };
const link = (q: string) => `mini://open?${q}`;

describe("a link clicked outside Mini (CONTRACT § 5, Links from outside Mini)", () => {
  const OPTED = new Map<string, LinkApp>([
    app(CANVAS, "Canvas", { manifest: { name: "Canvas", views: [{ id: "main", outsideLinks: true }, { id: "history" }], entry: { ui: "ui/index.html" } } }),
    app(NOTES, "Notes"),
    app("dev.mini.second", "Second", { manifest: { name: "Second", views: [{ id: "main" }, { id: "share", outsideLinks: true }], entry: { ui: "ui/index.html" } } }),
    // What a manifest must not be able to say yes with: only the boolean `true` opts in.
    app("dev.mini.loose", "Loose", { manifest: { name: "Loose", views: [{ id: "main", outsideLinks: "true" as unknown as boolean }, { id: "one", outsideLinks: 1 as unknown as boolean }], entry: { ui: "ui/index.html" } } }),
  ]);
  const outside = (text: string) => { const r = parseOpenLink(text, OPTED, "outside"); return r.ok ? "opened" : r.code; };

  it("opens a view whose manifest opted in, with the same params a pasted link carries", () => {
    expect(parseOpenLink(link("app=dev.mini.canvas&view=main&go=s1:2"), OPTED, "outside"))
      .toEqual({ ok: true, appId: CANVAS, appName: "Canvas", viewId: "main", params: { go: "s1:2" } });
    expect(outside(link("app=dev.mini.second&view=share"))).toBe("opened");
  });

  it("opens nothing for a view that did not opt in, in an app where another view did", () => {
    expect(outside(link("app=dev.mini.canvas&view=history"))).toBe("not_from_outside");
  });

  it("opens nothing for an app with no opted-in view", () => {
    expect(outside(link("app=dev.mini.notes&view=main"))).toBe("not_from_outside");
    expect(outside(link("app=dev.mini.notes"))).toBe("not_from_outside");
  });

  it("with no view named, asks about the first view and not the one that opted in", () => {
    expect(outside(link("app=dev.mini.canvas&go=s1:2"))).toBe("opened");
    expect(outside(link("app=dev.mini.second"))).toBe("not_from_outside");
  });

  it("takes only the boolean true as a yes", () => {
    expect(outside(link("app=dev.mini.loose&view=main"))).toBe("not_from_outside");
    expect(outside(link("app=dev.mini.loose&view=one"))).toBe("not_from_outside");
  });

  it("keeps every other refusal: the opt-in adds a rule and removes none", () => {
    expect(outside(link("app=dev.mini.canvas&view=main&surfaceShape=s1:2"))).toBe("param_refused");
    expect(outside(link("app=dev.mini.canvas&view=main&go=nope"))).toBe("bad_value");
    expect(outside(link("app=dev.mini.canvas&view=main&go=s1:2&go=s1:3"))).toBe("repeated");
    expect(outside(link("app=dev.mini.canvas&view=main&prj=p1"))).toBe("no_workspace");
    expect(outside(link("app=dev.mini.gone&view=main"))).toBe("unknown_app");
    expect(outside("mini://settings/about?app=dev.mini.canvas")).toBe("not_a_link");
  });

  it("is not what a link pasted inside Mini is held to: the person chose that one", () => {
    expect(parseOpenLink(link("app=dev.mini.canvas&view=history"), OPTED).ok).toBe(true);
    expect(parseOpenLink(link("app=dev.mini.notes&view=main"), OPTED, "inside").ok).toBe(true);
  });

  it("tells the person what to do instead", () => {
    const r = parseOpenLink(link("app=dev.mini.notes&view=main"), OPTED, "outside");
    expect(r).toMatchObject({ ok: false, code: "not_from_outside" });
    expect(!r.ok && r.reason).toContain("Paste the link");
  });
});

describe("a link Mini opens", () => {
  it("reads the link Canvas copies: app, view and the shape to go to", () => {
    expect(parse(link("app=dev.mini.canvas&view=main&go=s1:2"))).toEqual({ ok: true, appId: CANVAS, appName: "Canvas", viewId: "main", params: { go: "s1:2" } });
  });
  it("reads several shapes and a copy board", () => {
    const r = parse(link("app=dev.mini.canvas&view=main&go=s1:2,ab12:40&board=copy-1.a_b"));
    expect(r).toMatchObject({ ok: true, params: { go: "s1:2,ab12:40", board: "copy-1.a_b" } });
  });
  it("reads the longest link Canvas makes (24 shapes)", () => {
    const ids = Array.from({ length: 24 }, (_, i) => `abcdefghijklmnop:${100000000 + i}`).join(",");
    const r = parse(link(`app=dev.mini.canvas&view=main&go=${ids}&board=${"b".repeat(64)}`));
    expect(r).toMatchObject({ ok: true, params: { go: ids } });
  });
  it("reads the escaped spelling too (a mail client that encodes : and ,)", () => {
    expect(parse(link("app=dev.mini.canvas&view=main&go=s1%3A2%2Cs1%3A3"))).toMatchObject({ ok: true, params: { go: "s1:2,s1:3" } });
  });
  it("opens the app's first view when the link names none, and takes the params in any order", () => {
    expect(parse(link("go=s1:2&app=dev.mini.canvas"))).toMatchObject({ ok: true, viewId: "main", params: { go: "s1:2" } });
  });
  it("opens an app that lists no link params when the link carries none", () => {
    expect(parse(link("app=dev.mini.notes&view=side"))).toEqual({ ok: true, appId: NOTES, appName: "Notes", viewId: "side", params: {} });
  });
  it("forgives the space around a pasted link, the scheme's case, and the slash some senders add", () => {
    expect(refused("  \n mini://open?app=dev.mini.canvas&go=s1:2 \n")).toBe("opened");
    expect(refused("MINI://Open?app=dev.mini.canvas&go=s1:2")).toBe("opened");
    expect(refused("mini://open/?app=dev.mini.canvas&go=s1:2")).toBe("opened");
  });
  it("hands on a plain object with only the listed names", () => {
    const r = parse(link("app=dev.mini.canvas&go=s1:2"));
    expect(r.ok && Object.keys(r.params)).toEqual(["go"]);
  });
});

describe("a link Mini refuses", () => {
  it.each([
    ["https://example.com/?app=dev.mini.canvas", "not_a_link"],
    ["http://open?app=dev.mini.canvas", "not_a_link"],
    ["javascript:alert(1)//mini://open?app=dev.mini.canvas", "not_a_link"],
    ["mini:open?app=dev.mini.canvas", "not_a_link"],
    ["mini://open", "not_a_link"],
    ["mini://open/extra?app=dev.mini.canvas", "not_a_link"],
    ["mini://open@evil.example?app=dev.mini.canvas", "not_a_link"],
    ["mini://open:80?app=dev.mini.canvas", "not_a_link"],
    ["mini://evil.example/open?app=dev.mini.canvas", "not_a_link"],
    ["mini://open.evil.example?app=dev.mini.canvas", "not_a_link"],
    ["see mini://open?app=dev.mini.canvas&go=s1:2", "not_a_link"],
    ["", "not_a_link"],
  ])("wrong scheme or shape: %s", (text, code) => { expect(refused(text)).toBe(code); });

  it.each([null, undefined, 7, {}, ["mini://open?app=dev.mini.canvas"]])("something that is not text: %s", (v) => { expect(refused(v)).toBe("not_a_link"); });

  it("an app that is not installed, switched off, or has nothing to open", () => {
    expect(refused(link("app=dev.mini.nothere"))).toBe("unknown_app");
    expect(refused(link("app=dev.mini.reader"))).toBe("app_off");
    expect(refused(link("app=dev.mini.worker"))).toBe("no_ui");
  });
  it("an installed app with no UI entry", () => {
    const noUi = new Map([app("dev.mini.headless", "Headless", { manifest: { name: "Headless", views: [{ id: "main" }] } })]);
    expect(parseOpenLink(link("app=dev.mini.headless"), noUi)).toMatchObject({ ok: false, code: "no_ui" });
  });
  it("a link with no app, an empty one, or one that could not be an app id", () => {
    expect(refused(link("view=main&go=s1:2"))).toBe("no_app");
    expect(refused(link("app=&view=main"))).toBe("bad_app");
    expect(refused(link("app=core"))).toBe("bad_app");
    expect(refused(link("app=Dev.Mini.Canvas"))).toBe("bad_app");
    expect(refused(link("app=../dev.mini.canvas"))).toBe("bad_app");
    expect(refused(link("app=__proto__"))).toBe("bad_app");
    expect(refused(link("app=dev.mini.canvas%20"))).toBe("bad_app");
  });
  it("a view the app does not declare, or that could not be a view id", () => {
    expect(refused(link("app=dev.mini.canvas&view=admin"))).toBe("unknown_view");
    expect(refused(link("app=dev.mini.canvas&view=Main"))).toBe("unknown_view");
    expect(refused(link("app=dev.mini.canvas&view="))).toBe("bad_view");
    expect(refused(link("app=dev.mini.canvas&view=main/../side"))).toBe("bad_view");
    expect(refused(link("app=dev.mini.canvas&view=constructor"))).toBe("unknown_view");
  });
  it("a param the app does not take from a link", () => {
    expect(refused(link("app=dev.mini.canvas&go=s1:2&surfaceShape=s1:2"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.canvas&slot=window"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.canvas&context=other"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.canvas&routedTo=x"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.canvas&constructor=x"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.canvas&toString=x"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.notes&note=1"))).toBe("param_refused");
    expect(refused(link("app=dev.mini.notes&url=https://example.com"))).toBe("param_refused");
  });
  it("a value that is not the shape its param has", () => {
    expect(refused(link("app=dev.mini.canvas&go="))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=S1:2"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=s1:2,"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=s1:2;drop"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=<script>"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=s1:2&board=a/b"))).toBe("bad_value");
    expect(refused(link(`app=dev.mini.canvas&go=s1:2&board=${"b".repeat(65)}`))).toBe("bad_value");
    expect(refused(link(`app=dev.mini.canvas&go=${Array.from({ length: 25 }, (_, i) => `s1:${i}`).join(",")}`))).toBe("bad_value");
  });
  it("a name said twice, however it is spelled", () => {
    expect(refused(link("app=dev.mini.canvas&app=dev.mini.notes"))).toBe("repeated");
    expect(refused(link("app=dev.mini.canvas&view=main&view=side"))).toBe("repeated");
    expect(refused(link("app=dev.mini.canvas&go=s1:2&go=s1:3"))).toBe("repeated");
    expect(refused(link("app=dev.mini.canvas&%61pp=dev.mini.notes"))).toBe("repeated");
    expect(refused(link("app=dev.mini.canvas&go=s1:2&%67%6f=s1:3"))).toBe("repeated");
  });
  it("too much: the whole link, one value, or the number of params", () => {
    expect(refused(link(`app=dev.mini.canvas&go=${"s1:2,".repeat(LINK_MAX_LENGTH / 5)}s1:2`))).toBe("too_long");
    expect(refused(`${" ".repeat(LINK_MAX_LENGTH * 2)}${link("app=dev.mini.canvas")}`)).toBe("too_long");
    expect(refused(link(`app=dev.mini.canvas&go=${"1".repeat(LINK_MAX_VALUE + 1)}`))).toBe("bad_value");
    const many = Array.from({ length: LINK_MAX_PARAMS + 1 }, (_, i) => `p${i}=1`).join("&");
    expect(refused(link(`app=dev.mini.canvas&${many}`))).toBe("too_many");
    expect(refused(link(`app=dev.mini.canvas&view=main&${many}&q=1`))).toBe("too_many");
  });
  it("encoded tricks", () => {
    // An encoded & does not start a second param: it stays inside the value, which is then not an app id.
    expect(refused(link("app=dev.mini.canvas%26view=admin"))).toBe("bad_app");
    expect(refused(link("app=dev.mini.canvas&go=s1:2%26board=x"))).toBe("bad_value");
    // Double encoding is not decoded twice.
    expect(refused(link("app=dev.mini.canvas&go=s1%253A2"))).toBe("bad_value");
    // Escapes that are not escapes, and bytes that are not text.
    expect(refused(link("app=dev.mini.canvas&go=s1:2%"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go=%zz"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go=s1:2%00"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=s1:2%0Aapp=dev.mini.notes"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=s1:2%E2%80%AE"))).toBe("bad_value");
    expect(refused(link("app=dev.mini.canvas&go=%FF"))).toBe("bad_value");
    // An encoded name that is not a name.
    expect(refused(link("app=dev.mini.canvas&%5F%5Fproto%5F%5F=x"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go%5B%5D=s1:2"))).toBe("malformed");
    // + is a space in a query, so it is never part of an id.
    expect(refused(link("app=dev.mini.canvas&go=s1:2+s1:3"))).toBe("bad_value");
  });
  it("text hidden in the link: a fragment, inner space, or characters that do not show", () => {
    expect(refused(link("app=dev.mini.canvas&go=s1:2#app=dev.mini.notes"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go=s1:2 and more"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go=s1:2\nmini://open?app=dev.mini.notes"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas&go=s1:2\u202e"))).toBe("malformed");
    expect(refused(link("app=dev.mini.canvas\u0000"))).toBe("malformed");
    expect(refused("mini://open?")).toBe("malformed");
  });
  it("says why in words a person can act on, without repeating hostile text", () => {
    const r = parse(link("app=dev.mini.canvas&%3Cimg%3E=1&%3Cimg%3E=2"));
    // A name that could not be a param name is refused before anything else is said about it.
    expect(r).toMatchObject({ ok: false, code: "malformed" });
    expect(!r.ok && r.reason).not.toContain("<");
    const p = parse(link("app=dev.mini.canvas&go=%3Cimg%3E"));
    expect(p).toMatchObject({ ok: false, code: "bad_value" });
    expect(!p.ok && p.reason).not.toContain("<");
    const u = parse(link("app=dev.mini.nothere"));
    expect(!u.ok && u.reason).toBe("No app here is called dev.mini.nothere. Get it in the Library, then open the link again.");
  });
  it("never throws, whatever it is given", () => {
    for (const t of ["mini://open?%", "mini://open?=", "mini://open?&&&", "mini://open?app", `mini://open?${"a=1&".repeat(5000)}`, "mini://open?app=dev.mini.canvas&go=\ud800"]) {
      expect(() => parse(t)).not.toThrow();
      expect(parse(t).ok).toBe(false);
    }
  });
});

describe("which text is a Mini link at all", () => {
  it("anything that starts with the scheme, so a bad one gets an answer rather than a web search", () => {
    expect(looksLikeMiniLink(" mini://open?app=x")).toBe(true);
    expect(looksLikeMiniLink("MINI://nope")).toBe(true);
    expect(looksLikeMiniLink("mini call notes.new")).toBe(false);
    expect(looksLikeMiniLink("minimal")).toBe(false);
    expect(looksLikeMiniLink("https://example.com/mini://open")).toBe(false);
  });
});

describe("the list of params a link may carry", () => {
  it("names Agent, Browser, Canvas and Creative only, with a pattern for each param", () => {
    expect(Object.keys(LINK_PARAMS).sort()).toEqual(["dev.mini.agent", "dev.mini.browser", CANVAS, "dev.mini.creative"]);
    expect(Object.keys(LINK_PARAMS[CANVAS] ?? {}).sort()).toEqual(["board", "go", "prj", "ws"]);
    expect(Object.keys(LINK_PARAMS["dev.mini.creative"] ?? {}).sort()).toEqual(["prj", "session", "ws"]);
    expect(Object.keys(LINK_PARAMS["dev.mini.browser"] ?? {})).toEqual(["tab"]);
    expect(LINK_PLACE).toEqual({ "dev.mini.agent": { workspace: "ws" }, [CANVAS]: { workspace: "ws", project: "prj" }, "dev.mini.creative": { workspace: "ws", project: "prj" } });
  });
});

describe("the workspace a link names", () => {
  it("is read as the link's place, and stays among the params the app is handed", () => {
    expect(parse(link("app=dev.mini.canvas&go=s1:2&ws=acct_1/ws_b&prj=prj_1"))).toMatchObject({
      ok: true, params: { go: "s1:2", ws: "acct_1/ws_b", prj: "prj_1" }, place: { workspace: "acct_1/ws_b", project: "prj_1" },
    });
    expect(parse(link("app=dev.mini.canvas&go=s1:2&ws=local:ws_home"))).toMatchObject({ ok: true, place: { workspace: "local:ws_home" } });
    expect(parse(link("app=dev.mini.canvas&go=s1:2&ws=acct_1%2Fws_b"))).toMatchObject({ ok: true, place: { workspace: "acct_1/ws_b" } });
  });

  it("is absent from a link that names none, which opens as it always did", () => {
    const got = parse(link("app=dev.mini.canvas&go=s1:2"));
    expect(got).toMatchObject({ ok: true, params: { go: "s1:2" } });
    expect(got.ok && "place" in got).toBe(false);
  });

  it("is refused when it is not the shape of a workspace id, said twice, or a project comes without it", () => {
    for (const ws of ["", "/ws", "ws%20b", "a..%2F..%2Fb?", "w".repeat(97), "ws%00", "acct_1%5Cws"]) expect([ws, refused(link(`app=dev.mini.canvas&ws=${ws}`))]).toEqual([ws, "bad_value"]);
    for (const prj of ["", "local:x", "-p", "p".repeat(65)]) expect([prj, refused(link(`app=dev.mini.canvas&ws=acct_1/ws_b&prj=${prj}`))]).toEqual([prj, "bad_value"]);
    expect(refused(link("app=dev.mini.canvas&ws=acct_1/ws_b&ws=acct_1/ws_c"))).toBe("repeated");
    expect(refused(link("app=dev.mini.canvas&prj=prj_1"))).toBe("no_workspace");
  });

  it("is not taken from an app that lists no place", () => {
    expect(refused(link("app=dev.mini.notes&ws=acct_1/ws_b"))).toBe("param_refused");
  });
});

describe("whether the reader is in the workspace a link names", () => {
  const tree: ContextsTree = {
    local: [{ id: "local:ws_home", name: "Personal" }],
    accounts: [{
      id: "acct_1", portalUrl: "https://portal.example", user: { id: "u_1", email: "a@example.com", name: "A" },
      orgs: [{ id: "org_b", name: "B", role: "member", workspaces: [{ id: "acct_1/ws_b", name: "Team B", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }],
    }],
    active: { workspace: "local:ws_home" },
  };
  const home = { workspace: "local:ws_home" };

  it("finds their own workspace, local or a team's, and a project in it", () => {
    expect(linkContext(tree, home, { workspace: "local:ws_home" })).toEqual(home);
    expect(linkContext(tree, home, { workspace: "acct_1/ws_b" })).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" });
    expect(linkContext(tree, home, { workspace: "acct_1/ws_b", project: "prj_1" })).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" });
  });

  it("finds nothing for a workspace that is not theirs, or one that does not exist: the two look the same", () => {
    expect(linkContext(tree, home, { workspace: "acct_1/ws_other" })).toBeNull();
    expect(linkContext(tree, home, { workspace: "acct_9/ws_other" })).toBeNull();
    expect(linkContext(tree, home, { workspace: "local:ws_gone" })).toBeNull();
  });

  it("does not fall back to the workspace's own board for a project they do not see", () => {
    expect(linkContext(tree, home, { workspace: "acct_1/ws_b", project: "prj_secret" })).toBeNull();
  });

  // Each Mini makes its own id for an account, so the same workspace has another one in front of it on a teammate's computer.
  it("finds their own copy of a workspace a teammate's Mini names, with that Mini's account id in front or none", () => {
    for (const ws of ["acct_9/ws_b", "ws_b"]) expect(linkContext(tree, home, { workspace: ws, project: "prj_1" })).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" });
  });

  it("takes the Portal's id only whole, and never for a personal workspace", () => {
    for (const ws of ["acct_9/ws_", "acct_9/s_b", "acct_9/acct_1/ws_b", "local:x/ws_b", "local:ws_b", "acct_personal/ws_b"]) expect(linkContext(tree, home, { workspace: ws })).toBeNull();
  });

  it("with no list of workspaces, knows only the place the reader is in", () => {
    expect(linkContext(null, home, { workspace: "local:ws_home" })).toEqual(home);
    expect(linkContext(null, home, { workspace: "local:ws_home", project: "prj_1" })).toBeNull();
    expect(linkContext(null, home, { workspace: "acct_1/ws_b" })).toBeNull();
    expect(linkContext(null, null, { workspace: "local:ws_home" })).toBeNull();
    const inProject = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    expect(linkContext(null, inProject, { workspace: "acct_1/ws_b", project: "prj_1" })).toEqual(inProject);
    expect(linkContext(null, inProject, { workspace: "acct_1/ws_b" })).toBeNull();
  });
});

// The Browser brings one open tab forward from a link clicked outside Mini (Raycast, a script): `tab`, and nothing else.
describe("a Browser tab link from outside Mini (apps/browser/src/core/outsideTab.ts)", () => {
  const BROWSER = "dev.mini.browser";
  const manifestFile = fileURLToPath(new URL("../../../../apps/browser/manifest.json", import.meta.url));
  const shipped = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) as LinkApp["manifest"] : undefined;
  const installed = new Map<string, LinkApp>([[BROWSER, { id: BROWSER, enabled: true, manifest: shipped as LinkApp["manifest"] }]]);
  const outside = (q: string) => parseOpenLink(`mini://open?${q}`, installed, "outside");
  const code = (q: string) => { const r = outside(q); return r.ok ? "opened" : r.code; };

  it("the_browsers_link_param_is_the_browsers_own_pattern", () => {
    expect(Object.keys(LINK_PARAMS[BROWSER] ?? {})).toEqual([TAB_LINK_PARAM]);
    expect(LINK_PARAMS[BROWSER]?.[TAB_LINK_PARAM]?.source).toBe(TAB_LINK_PATTERN.source);
    expect(LINK_PARAMS[BROWSER]?.[TAB_LINK_PARAM]?.flags).toBe(TAB_LINK_PATTERN.flags);
  });

  it("a_browser_tab_link_from_outside_opens_the_main_view_with_only_the_tab", () => {
    expect(shipped).toBeDefined();
    expect(outside("app=dev.mini.browser&view=main&tab=t_abc123")).toMatchObject({ ok: true, appId: BROWSER, viewId: "main", params: { tab: "t_abc123" } });
    expect(code("app=dev.mini.browser&view=main")).toBe("opened");
  });

  it("a_browser_link_with_any_other_param_is_refused_from_outside", () => {
    for (const extra of ["url=https%3A%2F%2Fexample.com", "tabId=t_abc", "moveTab=true", "fresh=true"]) {
      expect(code(`app=dev.mini.browser&view=main&tab=t_abc&${extra}`)).toBe("param_refused");
    }
  });

  it("a_browser_link_with_a_bad_or_repeated_tab_is_refused", () => {
    expect(code("app=dev.mini.browser&view=main&tab=a%2Fb")).toBe("bad_value");
    expect(code(`app=dev.mini.browser&view=main&tab=${"a".repeat(65)}`)).toBe("bad_value");
    expect(code("app=dev.mini.browser&view=main&tab=")).toBe("bad_value");
    expect(code("app=dev.mini.browser&view=main&tab=t_a&tab=t_b")).not.toBe("opened");
  });

  it("the_other_browser_view_does_not_open_from_outside", () => {
    expect(code("app=dev.mini.browser&view=packet-send-checks")).toBe("not_from_outside");
  });
});
