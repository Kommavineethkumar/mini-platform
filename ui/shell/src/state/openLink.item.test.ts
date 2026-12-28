// Links to shared items, read by the shell (openLink.ts): one opens an item in an app that is here, with the item's key and nothing
// else, and whatever else such a link says is refused. The text itself is sdk/types/itemLink.ts (sdk/js/test/itemLink.test.ts).
import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { itemLink, parseItemLink } from "@mini/types/itemLink";
import { LINK_MAX_LENGTH, itemLinkContext, parseOpenLink, type LinkApp } from "./openLink";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const app = (id: string, name: string, o: Partial<LinkApp> = {}): [string, LinkApp] => [id, {
  id, enabled: true, manifest: { name, views: [{ id: "main" }, { id: "side" }, { id: "save", unlisted: true }], entry: { ui: "ui/index.html" } }, ...o,
}];
const INSTALLED = new Map<string, LinkApp>([
  app(CANVAS, "Canvas"), app(NOTES, "Notes"), app("dev.mini.reader", "Reader", { enabled: false }), app("dev.mini.worker", "Worker", { manifest: { name: "Worker", views: [] } }),
]);
const parse = (text: unknown) => parseOpenLink(text, INSTALLED);
const code = (text: unknown) => { const r = parse(text); return r.ok ? "opened" : r.code; };
const link = (q: string) => `mini://open?${q}`;

describe("a link to an item", () => {
  it("gives the item's key, where it is, and no params", () => {
    expect(parse(link("app=dev.mini.canvas&item=launch"))).toEqual({ ok: true, appId: CANVAS, appName: "Canvas", viewId: "main", params: {}, item: "launch" });
    expect(parse(` ${link("app=dev.mini.notes&view=side&item=Team%2FQ4%20plan.md&ws=ws_1&prj=prj_1")} `))
      .toEqual({ ok: true, appId: NOTES, appName: "Notes", viewId: "side", params: {}, item: "Team/Q4 plan.md", place: { workspace: "ws_1", project: "prj_1" } });
  });

  it("reads back everything that is written, whatever the key holds", () => {
    for (const key of ["a", "k".repeat(120), "a&app=dev.mini.notes&item=b", "100% (new).md", "../../etc/passwd", "<img src=x>", "計画\u200d.md", "a+b c#d"]) {
      expect(parse(itemLink({ app: CANVAS, key, workspace: "acct_1/ws_1", project: "acct_1/prj_1" })), key).toMatchObject({ ok: true, appId: CANVAS, item: key, params: {}, place: { workspace: "ws_1", project: "prj_1" } });
    }
  });

  it.each([
    ["overlong", link(`app=dev.mini.canvas&item=${"%41".repeat(LINK_MAX_LENGTH)}`), "too_long"],
    ["a key past the limit", link(`app=dev.mini.canvas&item=${"k".repeat(121)}`), "bad_value"],
    ["no key", link("app=dev.mini.canvas&item="), "bad_value"],
    ["a key with space at its end", link("app=dev.mini.canvas&item=a%20"), "bad_value"],
    ["a control character", link("app=dev.mini.canvas&item=a%0Ab"), "bad_value"],
    ["a NUL", link("app=dev.mini.canvas&item=a%00"), "bad_value"],
    ["half a character", link("app=dev.mini.canvas&item=a%ED%A0%80"), "bad_value"],
    ["a broken escape", link("app=dev.mini.canvas&item=a%zz"), "malformed"],
    ["an app that is not here", link("app=dev.mini.other&item=a"), "unknown_app"],
    ["a page of Mini", link("app=core&item=a"), "bad_app"],
    ["an app that is off", link("app=dev.mini.reader&item=a"), "app_off"],
    ["an app with nothing to open", link("app=dev.mini.worker&item=a"), "no_ui"],
    ["a view the app has not", link("app=dev.mini.canvas&view=admin&item=a"), "unknown_view"],
    ["a view the app keeps off its list", link("app=dev.mini.canvas&view=save&item=a"), "unknown_view"],
    ["the key twice", link("app=dev.mini.canvas&item=a&item=b"), "repeated"],
    ["the workspace twice", link("app=dev.mini.canvas&item=a&ws=w&ws=x"), "repeated"],
    ["another app twice", link("app=dev.mini.canvas&item=a&app=dev.mini.notes"), "repeated"],
    ["a param the app takes from its own links", link("app=dev.mini.canvas&item=a&go=s1:2"), "param_refused"],
    ["the param the key is handed over as", link("app=dev.mini.canvas&item=a&sharedItem=b"), "param_refused"],
    ["a name from every object", link("app=dev.mini.canvas&item=a&constructor=b"), "param_refused"],
    ["a title", link("app=dev.mini.canvas&item=a&title=Pay%20now"), "param_refused"],
    ["an account's id in the workspace", link("app=dev.mini.canvas&item=a&ws=acct_1/ws_1"), "bad_value"],
    ["a hidden character in the workspace", link("app=dev.mini.canvas&item=a&ws=w%E2%80%8B"), "bad_value"],
    ["a project without its workspace", link("app=dev.mini.canvas&item=a&prj=p"), "no_workspace"],
  ])("is refused with %s", (_what, text, why) => { expect(code(text)).toBe(why); });

  it("is read the same way in a message: what stays text there opens nothing here", () => {
    const parts = ["", "&ws=w", "&ws=w&prj=p", "&prj=p", "&ws=a/w", "&go=s1:2", "&item=b", "&title=x", "&view=side", "&view=../x", "&=x", "&&", "#x", "&ws=w%E2%80%8B", "\u200b"];
    const keys = ["a", "a%20", "%20a", "a%0A", "a%00", "a%", "%zz", "a+b", "%E8%A8%88", "%ff", "k".repeat(120), "k".repeat(121), "a\u200bb", "a%E2%80%8Bb"];
    for (const k of keys) for (const p of parts) for (const head of ["mini://open?", "MINI://open/?", "mini://open/x?", "mini://opened?"]) {
      const text = `${head}app=dev.mini.canvas&item=${k}${p}`, here = parse(text), there = parseItemLink(text);
      expect(here.ok ? { key: here.item, ...here.place } : null, text).toEqual(there ? { key: there.key, ...(there.workspace ? { workspace: there.workspace } : {}), ...(there.project ? { project: there.project } : {}) } : null);
    }
  });

  it("clicked outside Mini, opens only a view that takes such links", () => {
    const text = link("app=dev.mini.canvas&item=a"), r = parseOpenLink(text, INSTALLED, "outside");
    expect(r.ok ? "opened" : r.code).toBe("not_from_outside");
    const opted = new Map([app(CANVAS, "Canvas", { manifest: { name: "Canvas", views: [{ id: "main", outsideLinks: true }, { id: "side" }], entry: { ui: "x" } } })]);
    expect(parseOpenLink(text, opted, "outside")).toMatchObject({ ok: true, item: "a" });
    expect(parseOpenLink(link("app=dev.mini.canvas&view=side&item=a"), opted, "outside")).toMatchObject({ ok: false, code: "not_from_outside" });
  });
});

describe("where an item's link leads", () => {
  const at = (acct: string) => ({ id: acct, portalUrl: "https://p.example", user: { id: "u", email: "a@example.com", name: "A" }, orgs: [{ id: "org", name: "B", role: "member", workspaces: [{ id: `${acct}/ws_1`, name: "Team", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }] });
  const tree = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [at("acct_1"), at("acct_2")], active: { workspace: "local:ws_1" } } as unknown as ContextsTree;

  it("is the reader's own copy of the place, whatever their Mini calls the account", () => {
    expect(itemLinkContext(tree, tree.active, { workspace: "ws_1" })).toEqual({ account: "acct_1", org: "org", workspace: "acct_1/ws_1" });
    expect(itemLinkContext(tree, tree.active, { workspace: "ws_1", project: "prj_1" })).toEqual({ account: "acct_1", org: "org", workspace: "acct_1/ws_1", project: "prj_1" });
  });
  it("is the account the reader works in when two are in the same place", () => {
    const active = { account: "acct_2", org: "org", workspace: "acct_2/ws_1" };
    expect(itemLinkContext(tree, active, { workspace: "ws_1" })).toBe(active);
    expect(itemLinkContext(tree, { ...active, project: "prj_1" }, { workspace: "ws_1" })?.project).toBeUndefined();
  });
  it("is nowhere for a place that is not theirs, a project they do not see, or a workspace only on this computer", () => {
    for (const place of [{ workspace: "ws_2" }, { workspace: "ws_1", project: "prj_9" }, { workspace: "local:ws_9" }, { workspace: "local:ws_1", project: "prj_1" }, { workspace: "acct_1/ws_1" }]) expect(itemLinkContext(tree, tree.active, place)).toBeNull();
    expect(itemLinkContext(tree, tree.active, { workspace: "local:ws_1" })).toEqual({ workspace: "local:ws_1" }); // the person's own, on this computer
    expect(itemLinkContext({ ...tree, accounts: [] }, tree.active, { workspace: "ws_1" })).toBeNull();
    expect(itemLinkContext(null, null, { workspace: "ws_1" })).toBeNull();
  });
});
