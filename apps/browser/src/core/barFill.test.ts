// The bar knows the pane, filled in from the pane (CONTRACT § 5): with the bar over the Browser, "Add a bookmark" is filled
// with the tab in front's address and title. Never a private tab, an agent's tab or a page that is not on the web.
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import manifestJson from "../../manifest.json";
import { browserFill } from "./barFill";
import { useBarFill } from "../ui/barFill";

const tab = { url: "https://harbour.dev/blog/launch?ref=home", title: "Launch week: what we learned", private: false, agent: false };
const ask = { action: "browser.bookmark.add.v1", fields: ["url", "title", "folder"] };

describe("browserFill", () => {
  it("fills Add a bookmark with the page in front", () => {
    expect(browserFill(ask, tab)).toEqual({
      url: { value: "https://harbour.dev/blog/launch?ref=home", label: "the page in this pane, on harbour.dev" },
      title: { value: "Launch week: what we learned", label: "“Launch week: what we learned”, the title of that page" },
    });
  });
  it("fills only the fields asked, and no title when the page has none", () => {
    expect(browserFill({ ...ask, fields: ["title"] }, tab)).toEqual({ title: { value: "Launch week: what we learned", label: "“Launch week: what we learned”, the title of that page" } });
    expect(browserFill(ask, { ...tab, title: "  " })).toEqual({ url: { value: tab.url, label: "the page in this pane, on harbour.dev" } });
    expect(browserFill({ ...ask, fields: ["folder"] }, tab)).toBeNull();
  });
  it("fills nothing for a private tab, an agent's tab, no tab or a page not on the web", () => {
    expect(browserFill(ask, { ...tab, private: true })).toBeNull();
    expect(browserFill(ask, { ...tab, agent: true })).toBeNull();
    expect(browserFill(ask, null)).toBeNull();
    for (const url of ["about:blank", "mini://newtab", "file:///etc/hosts", "javascript:alert(1)", "not a url", "https://a.example/‮"]) {
      expect(browserFill(ask, { ...tab, url })).toBeNull();
    }
  });
  it("fills nothing for its other actions", () => {
    expect(browserFill({ action: "browser.open.v1", fields: ["url"] }, tab)).toBeNull();
    expect(browserFill({ action: "browser.navigate.v1", fields: ["url"] }, tab)).toBeNull();
  });
});

describe("useBarFill", () => {
  it("answers with the tab in front when the bar asks, and stops when it goes", () => {
    type Ask = { action: string; fields: readonly string[] };
    let handler: ((req: Ask) => unknown) | null = null;
    const off = vi.fn();
    const bar = { onFill: (hd: (req: Ask) => unknown) => { handler = hd; return off; } };
    let front: typeof tab | null = tab;
    function Probe() { useBarFill(() => front, bar as never); return null; }
    const root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(Probe, null), root));
    const run = (): unknown => (handler as unknown as (req: Ask) => unknown)(ask);
    expect(run()).toMatchObject({ url: { value: tab.url } });
    front = null;
    expect(run()).toBeNull();
    act(() => render(null, root));
    expect(off).toHaveBeenCalledTimes(1);
    root.remove();
  });
});

describe("the manifest", () => {
  // The shell asks only for one of the pane's own actions that changes nothing outside the app, and only for a plain empty
  // field with no default (paneFill.ts `paneFillAsk`), so every action this fills must be one the bar would ask about.
  const manifest = manifestJson as unknown as { actions: { id: string; sideEffect: string; input?: { properties?: Record<string, { type?: string; default?: unknown }> } }[] };
  it.each([["browser.bookmark.add.v1", "url"], ["browser.bookmark.add.v1", "title"]])("%s is one the bar asks about, for %s", (id, key) => {
    const a = manifest.actions.find((x) => x.id === id);
    expect(a?.sideEffect === "none" || a?.sideEffect === "local").toBe(true);
    const p = a?.input?.properties?.[key];
    expect(p?.type).toBe("string");
    expect(p?.default).toBeUndefined();
  });
});
