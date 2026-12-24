// @vitest-environment happy-dom
// Live cards for websites reaches the Browser (labs.sitecards, off by default; docs/design/live-cards.md): the switch
// is a core setting the Browser cannot read, so the shell tells Browser frames, and only them,
// `labs.sitecards {on}` when it changes, and a new Browser document once it is ready while the lab is on. With the lab off
// from the start nothing is sent, so a Browser keeps its own default (read no page). The real shell bridge.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labSiteCards } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP, PORTAL_APP } from "./premendedPortal";
import { SITE_CARDS_COMMAND, wireSiteCardsBrowser } from "./siteCardsBrowser";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === SITE_CARDS_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labSiteCards.value = false; wireSiteCardsBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labSiteCards.value = false; });

describe("the shell tells the Browser whether tabs may have live cards", () => {
  it("says nothing while the lab stays off (the default), so a Browser reads no page", () => {
    const browser = recorder(BROWSER_APP);
    const reload = recorder(BROWSER_APP, "b-new");
    markReady(reload.ctx);
    expect(browser.calls()).toEqual([]);
    expect(reload.calls()).toEqual([]);
  });

  it("on every change, to Browser and Builder frames and no other app", () => {
    const browser = recorder(BROWSER_APP);
    const builder = recorder("dev.mini.builder");
    const portal = recorder(PORTAL_APP);
    const other = recorder("dev.mini.agent");
    labSiteCards.value = true;
    expect(browser.calls()).toEqual([{ on: true }]);
    labSiteCards.value = false;
    expect(browser.calls()).toEqual([{ on: true }, { on: false }]);
    expect(builder.calls()).toEqual([{ on: true }, { on: false }]);
    expect(portal.calls()).toEqual([]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Browser document (or a reload) hears only while the lab is on", () => {
    labSiteCards.value = true;
    const late = recorder(BROWSER_APP, "b-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.notes").calls()).toEqual([]);
    labSiteCards.value = false;
    const after = recorder(BROWSER_APP, "b-after");
    expect(after.calls()).toEqual([]);
  });
});
