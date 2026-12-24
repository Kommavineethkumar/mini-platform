// `ai://` links (openLink.ts, D92): a chat in the Agent, opened and never written to. The shell's list of the Agent's link
// params is a copy of the Agent's own (CHAT_LINK_RULES in apps/agent/src/core/chatLink.ts); this ties the two.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAT_LINK_RULES, chatLink } from "../../../../apps/agent/src/core/chatLink";
import { linkRow } from "../frame/palette/linkRow";
import { SETTINGS_NAV } from "../pages/settings/nav";
import { AGENT_LINK_APP, LINK_PARAMS, LINK_PLACE, LINK_SETTINGS_SECTIONS, type LinkApp, looksLikeMiniLink, parseOpenLink } from "./openLink";

const agent = (o: Partial<LinkApp> = {}, outsideLinks = true) => new Map<string, LinkApp>([[AGENT_LINK_APP, {
  id: AGENT_LINK_APP, enabled: true, manifest: { name: "Agent", views: [{ id: "main", outsideLinks }, { id: "panel" }], entry: { ui: "ui/index.html" } }, ...o,
}]]);
const code = (text: string) => { const r = parseOpenLink(text, agent(), "outside"); return r.ok ? "opened" : r.code; };

describe("the shell's list of the Agent's link params", () => {
  it("is the Agent's own, name for name and pattern for pattern", () => {
    const shell = LINK_PARAMS[AGENT_LINK_APP] ?? {}, own: Readonly<Record<string, RegExp>> = CHAT_LINK_RULES;
    expect(Object.keys(shell).sort()).toEqual(Object.keys(own).sort());
    for (const k of Object.keys(own)) expect([k, shell[k]?.source]).toEqual([k, own[k]?.source]);
    expect(LINK_PLACE[AGENT_LINK_APP]).toEqual({ workspace: "ws" });
  });
});

describe("an ai:// link", () => {
  it("opens the chat the Agent copied, in its workspace, from inside and outside Mini", () => {
    const text = chatLink("conv_0a1b", "acct_1/ws_b") as string;
    for (const from of ["inside", "outside"] as const) {
      expect(parseOpenLink(text, agent(), from)).toEqual({
        ok: true, appId: AGENT_LINK_APP, appName: "Agent", viewId: "main",
        params: { conversationId: "conv_0a1b", ws: "acct_1/ws_b" }, place: { workspace: "acct_1/ws_b" },
      });
    }
  });
  it("without a chat opens the Agent as it is", () => {
    for (const t of ["ai://", "ai://chat", "ai://chat/", "AI://Chat"]) expect(parseOpenLink(t, agent()), t).toMatchObject({ ok: true, viewId: "main", params: {} });
  });
  it("never carries words for the message box, a send, a mode or another view", () => {
    for (const p of ["prefill=hi", "prompt=hi", "text=hi", "send=true", "source=palette", "mode=full", "recipe=x", "runId=r", "studio=true", "skills=true", "memory=m"]) {
      expect(code(`ai://chat/conv_1?${p}`), p).toBe("param_refused");
    }
    expect(code("ai://chat/conv_1?view=panel")).toBe("repeated");
    expect(code("ai://chat/conv_1?app=dev.mini.notes")).toBe("repeated");
    expect(code("ai://chat/conv_1?conversationId=conv_2")).toBe("repeated");
  });
  it("is refused when it is any other address", () => {
    for (const t of ["ai://run/conv_1", "ai://chat/conv_1/x", "ai://chat/a%2Fb", "ai://chat/conv 1", "ai://chat@evil.example", "ai://chat?ws=a?b"]) expect(code(t), t).toBe("not_a_link");
  });
  it("from outside opens nothing when the Agent's view did not opt in, and nothing when the Agent is off", () => {
    expect(parseOpenLink("ai://chat/conv_1", agent({}, false), "outside")).toMatchObject({ ok: false, code: "not_from_outside" });
    expect(parseOpenLink("ai://chat/conv_1", agent({ enabled: false }))).toMatchObject({ ok: false, code: "app_off" });
  });
  it("is told from ordinary typing", () => {
    expect(looksLikeMiniLink("ai://chat/conv_1")).toBe(true);
    for (const t of ["ai: sum this up", "ai", "aim://x"]) expect(looksLikeMiniLink(t), t).toBe(false);
  });
  it("reads as a chat in the command bar", () => {
    expect(linkRow("ai://chat/conv_1", agent())).toMatchObject({ title: "Open the linked chat in Agent", data: { url: "ai://chat/conv_1" } });
    expect(linkRow("ai://", agent())?.title).toBe("Open Agent");
  });
});

describe("a mini://settings link", () => {
  it("opens Settings, at a section Settings has", () => {
    expect(parseOpenLink("mini://settings", new Map())).toMatchObject({ ok: true, appId: "core", viewId: "settings", params: {} });
    expect(parseOpenLink("mini://settings/Vault/", new Map(), "outside")).toMatchObject({ ok: true, params: { section: "vault" } });
    expect(parseOpenLink("mini://settings/nope", new Map())).toMatchObject({ ok: false, code: "bad_section" });
    for (const t of ["mini://settings?section=vault", "mini://settings/a/b", "mini://settings/%61bout"]) expect(parseOpenLink(t, new Map()), t).toMatchObject({ ok: false, code: "not_a_link" });
  });
  it("knows every section Settings has, here and in the desktop's own list", () => {
    const nav = SETTINGS_NAV.flatMap((i) => i.tabs.map((t) => t.section)).sort();
    expect([...LINK_SETTINGS_SECTIONS].sort()).toEqual(nav);
    const rust = readFileSync(new URL("../../../../crates/mini-desktop/src/deeplink.rs", import.meta.url), "utf8");
    const list = /SETTINGS_SECTIONS: &\[&str\] = &\[([^\]]*)\]/.exec(rust)?.[1] ?? "";
    expect([...list.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort()).toEqual(nav);
  });
});
