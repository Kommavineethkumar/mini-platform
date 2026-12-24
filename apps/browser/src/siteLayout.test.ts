import { describe, expect, it } from "vitest";
import { parseStore } from "@mini/types/layoutEdit";
import { runScript } from "./core/testScript";
import {
  CHANGES_MAX, PAGE_KEYS, SITE_KEY_RE, SITE_STYLE_ID, applyScript, cssForUrl, overridesForUrl, parseApplyReply, parsePageMessage, parsePageReply,
  parseSitesMessage, siteKey, siteOverrides, tabGetsLayout, bootScript,
} from "./siteLayout";

/** Run a page script the way the desktop's eval does (an expression in the page's main world), at `url`. */
function runAt(url: string, script: string): unknown {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
  return runScript(`(\n${script}\n)`);
}

describe("siteKey", () => {
  it("is host plus a non-default port, lower case, http(s) only", () => {
    expect(siteKey("https://Example.COM/a?b#c")).toBe("example.com");
    expect(siteKey("http://example.com:80/")).toBe("example.com");
    expect(siteKey("https://example.com:443/")).toBe("example.com");
    expect(siteKey("https://example.com:8443/")).toBe("example.com:8443");
    expect(siteKey("http://localhost:3000/x")).toBe("localhost:3000");
    expect(siteKey("https://example.com./")).toBe("example.com");
    expect(siteKey("https://user:pw@example.com/")).toBe("example.com");
    expect(siteKey("https://bücher.de/")).toBe("xn--bcher-kva.de");
    expect(siteKey("http://127.0.0.1:8080/")).toBe("127.0.0.1:8080");
  });
  it("has no key for other schemes, IPv6 literals and junk", () => {
    for (const u of ["file:///etc/passwd", "mini://history", "about:blank", "javascript:alert(1)", "data:text/html,x", "http://[::1]:8080/", "", "not a url", null, undefined]) expect(siteKey(u)).toBeNull();
  });
  it("http and https share a key (the frozen key rule has no scheme)", () => {
    expect(siteKey("http://example.com/")).toBe(siteKey("https://example.com/"));
  });
  it("every key it makes is one parseStore keeps", () => {
    for (const u of ["https://a.b.c.example.co.uk:1/", "http://x-y.z/", "https://xn--bcher-kva.de/"]) {
      const k = siteKey(u)!;
      expect(SITE_KEY_RE.test(k)).toBe(true);
      expect(Object.keys(parseStore({ v: 1, sites: { [k]: { "auto:main": { gap: 4 } } } }).sites)).toEqual([k]);
    }
  });
  it("the in-page rule gives the same key as siteKey", () => {
    for (const u of ["https://Example.com/x", "http://localhost:3000/", "https://example.com:8443/a", "http://127.0.0.1/"]) {
      const r = runAt(u, applyScript("nothing-matches", "")) as { key: string };
      expect(r.key).toBe(siteKey(u));
    }
  });
});

describe("what a page gets", () => {
  const msg = { sites: { "example.com": { "auto:main>nav": { hidden: true }, "composer": { gap: 4 }, "auto:header": { padding: { t: 999 } } }, "other.org": { "auto:div": { radius: 3 } } } };
  it("parses the shell's message: auto: regions only, clamped", () => {
    const s = parseSitesMessage(msg, "w1");
    expect(s["example.com"]).toEqual({ "auto:main>nav": { hidden: true }, "auto:header": { padding: { t: 200 } } });
    expect(overridesForUrl(s, "https://example.com/deep/page")).toEqual(s["example.com"]);
    expect(overridesForUrl(s, "https://sub.example.com/")).toEqual({});
    expect(overridesForUrl(s, "https://example.com:444/")).toEqual({});
  });
  it("honours Original and the workspace rule", () => {
    expect(parseSitesMessage({ ...msg, enabled: false }, "w1")).toEqual({});
    expect(parseSitesMessage({ ...msg, workspaces: ["w2"] }, "w1")).toEqual({});
    expect(Object.keys(parseSitesMessage({ ...msg, workspaces: ["w1"] }, "w1"))).toEqual(["example.com", "other.org"]);
    expect(parseSitesMessage({ ...msg, workspaces: ["w1"] }, null)).toEqual({});
  });
  it("drops keys the Browser would never make and junk", () => {
    expect(parseSitesMessage({ sites: { "Example.com": { "auto:a": { gap: 1 } }, "evil.com/": { "auto:a": { gap: 1 } }, "a.com.": { "auto:a": { gap: 1 } } } }, null)).toEqual({});
    expect(parseSitesMessage(null, null)).toEqual({});
    expect(parseSitesMessage({ sites: "x" }, null)).toEqual({});
  });
  it("selector injection through auto: ids never reaches the sheet", () => {
    const o = siteOverrides({
      "auto:main{}body{display:none}": { gap: 1 }, "auto:a;b": { gap: 1 }, "auto:a\\62": { gap: 1 }, "auto:a\"]": { gap: 1 }, "auto:a/*x*/": { gap: 1 },
      "auto:a,body": { hidden: true }, "auto:a@import": { gap: 1 }, "auto:main>div:nth-of-type(2)": { gap: 1 },
    });
    expect(Object.keys(o)).toEqual(["auto:main>div:nth-of-type(2)"]);
    const css = cssForUrl({ "x.com": o }, "https://x.com/");
    expect(css).toBe("html main>div:nth-of-type(2){gap:1px!important}");
  });
  it("a site's root can never be hidden, by a saved edit or a forged one", () => {
    expect(siteOverrides({ "auto:body": { hidden: true }, "auto:html": { hidden: true, gap: 2 }, "auto:body>main": { hidden: true } })).toEqual({ "auto:html": { gap: 2 }, "auto:body>main": { hidden: true } });
    expect(parsePageMessage({ type: "layoutEdit.change", id: "auto:body", patch: { hidden: true } }, "x")).toBeNull();
    expect(parsePageMessage({ type: "layoutEdit.changes", changes: [{ id: "auto:html", patch: { hidden: true } }] }, "x")).toBeNull();
    expect(parsePageMessage({ type: "layoutEdit.change", id: "auto:body", patch: { gap: 3 } }, "x")).not.toBeNull();
  });
  it("only ordinary tabs carry a layout", () => {
    expect(tabGetsLayout({ private: false, agent: false })).toBe(true);
    expect(tabGetsLayout({ private: true, agent: false })).toBe(false);
    expect(tabGetsLayout({ private: false, agent: true })).toBe(false);
    expect(tabGetsLayout(undefined)).toBe(false);
  });
});

describe("applyScript in a page", () => {
  const css = "html main{gap:4px!important}";
  it("adds, updates and removes one style element", () => {
    document.head.innerHTML = "";
    expect(parseApplyReply(runAt("https://example.com/a", applyScript("example.com", css)))).toEqual({ key: "example.com", applied: true, via: "style" });
    const el = document.getElementById(SITE_STYLE_ID)!;
    expect(el.localName).toBe("style");
    expect(el.textContent).toBe(css);
    runAt("https://example.com/b", applyScript("example.com", `${css}\nhtml nav{order:1!important}`));
    expect(document.querySelectorAll(`#${SITE_STYLE_ID}`).length).toBe(1);
    expect(runAt("https://example.com/b", applyScript("example.com", ""))).toEqual({ key: "example.com", applied: false });
    expect(document.getElementById(SITE_STYLE_ID)).toBeNull();
  });
  it("a page that navigated to another site before the call landed is left alone", () => {
    document.head.innerHTML = "";
    expect(runAt("https://evil.example/", applyScript("example.com", css))).toEqual({ key: "evil.example", applied: false });
    expect(document.getElementById(SITE_STYLE_ID)).toBeNull();
  });
  it("CSS text with quotes and line separators stays a literal", () => {
    document.head.innerHTML = "";
    const odd = "html a{gap:1px} `${alert(1)}`\"'</style>";
    runAt("https://example.com/", applyScript("example.com", odd));
    expect(document.getElementById(SITE_STYLE_ID)!.textContent).toBe(odd);
  });
  it("does not reuse a page element of the same id that is not a style", () => {
    document.head.innerHTML = `<div id="${SITE_STYLE_ID}"></div>`;
    runAt("https://example.com/", applyScript("example.com", css));
    expect(document.querySelector(`style#${SITE_STYLE_ID}`)!.textContent).toBe(css);
  });
});

describe("what a page may say", () => {
  const region = { id: "auto:main>nav", label: "Navigation", owner: "evil", path: ["Page", "Navigation"], box: { x: 1, y: 2, w: 3, h: 4 }, padding: { t: 0, r: 0, b: 0, l: 0 }, margin: { t: 0, r: 0, b: 0, l: 0 }, gap: 0, border: 0, radius: 0, bold: false, reorderable: true, auto: true };
  it("accepts the runtime's messages, with the site as the owner", () => {
    expect(parsePageMessage({ type: "layoutEdit.selected", region }, "example.com")).toMatchObject({ region: { id: "auto:main>nav", owner: "example.com" } });
    expect(parsePageMessage({ type: "layoutEdit.selected", region: null }, "x")).toEqual({ type: "layoutEdit.selected", region: null });
    expect(parsePageMessage({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 9999, hidden: false } }, "x")).toEqual({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 200, hidden: null } });
    expect(parsePageMessage({ type: "layoutEdit.changes", changes: [{ id: "auto:a", patch: { order: 2 } }] }, "x")).toEqual({ type: "layoutEdit.changes", changes: [{ id: "auto:a", patch: { order: 2 } }] });
    expect(parsePageMessage({ type: "layoutEdit.regions", count: 12.4 }, "x")).toEqual({ type: "layoutEdit.regions", count: 12 });
    expect(parsePageMessage({ type: "layoutEdit.key", combo: "Escape" }, "x")).toEqual({ type: "layoutEdit.key", combo: "Escape" });
  });
  it("rejects forged and hostile messages", () => {
    const bad: unknown[] = [
      { type: "layoutEdit.key", combo: "Mod+Shift+E" }, // a website must not start Mini's edit mode
      { type: "layoutEdit.key", combo: "Mod+Shift+L" }, // nor toggle the shell's Look panel
      { type: "layoutEdit.ready", supported: true }, // the relay says ready itself
      { type: "layoutEdit.change", id: "shell.sidebar", patch: { hidden: true } },
      { type: "layoutEdit.change", id: "composer", patch: { gap: 1 } },
      { type: "layoutEdit.change", id: "auto:a{}*{display:none}", patch: { gap: 1 } },
      { type: "layoutEdit.change", id: "auto:a", patch: { color: "red" } },
      { type: "layoutEdit.change", id: "auto:a", patch: { gap: "1px; background:url(x)" } },
      { type: "layoutEdit.change", id: "auto:a", patch: { padding: { t: 1, evil: 2 } } },
      { type: "layoutEdit.change", id: "auto:a", patch: {} },
      { type: "layoutEdit.changes", changes: [{ id: "auto:a", patch: { gap: 1 } }, { id: "shell.dock", patch: { hidden: true } }] },
      { type: "layoutEdit.changes", changes: Array.from({ length: CHANGES_MAX + 1 }, () => ({ id: "auto:a", patch: { gap: 1 } })) },
      { type: "layoutEdit.selected", region: { ...region, id: "shell.topband" } },
      { type: "layoutEdit.selected", region: { ...region, label: "x".repeat(121) } },
      { type: "layoutEdit.selected", region: { ...region, box: { x: NaN, y: 0, w: 0, h: 0 } } },
      { type: "layoutEdit.selected", region: { ...region, path: Array(30).fill("a") } },
      { type: "settings.open" }, { type: "occlude", on: true }, { type: "layoutEdit.page", msg: {} },
      null, "layoutEdit.change", [], { type: 1 },
    ];
    for (const m of bad) expect(parsePageMessage(m, "x"), JSON.stringify(m)?.slice(0, 80)).toBeNull();
    expect(PAGE_KEYS).not.toContain("Mod+Shift+E");
  });
  it("replies are bounded", () => {
    const r = parsePageReply({ key: "x", msgs: Array(1000).fill(1) })!;
    expect(r.msgs.length).toBe(64);
    expect(parsePageReply({ key: 5 })).toBeNull();
    expect(parsePageReply({ key: null, gone: true })).toEqual({ key: null, gone: true, msgs: [] });
  });
  it("boot needs a well-formed nonce", () => {
    expect(() => bootScript("short", "x", "")).toThrow();
    expect(() => bootScript("a'];alert(1);//aaaaaaaa", "x", "")).toThrow();
  });
});
