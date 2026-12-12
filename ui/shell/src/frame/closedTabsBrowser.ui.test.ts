// @vitest-environment happy-dom
// Closed tabs in the sidebar reaches the Browser (labs.closedtabs, off by default; SHELL-IDEAS-BUILT.md, flows TAB-33 and
// TAB-11): the switch is a core setting the Browser cannot read, so the shell tells Browser frames, and only them,
// `labs.closedtabs {on}` when it changes, and a new Browser document once it is ready while the lab is on. With the lab off
// from the start nothing is sent, so a Browser keeps its own default (publish no closed tab). The real shell bridge.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labClosedTabs } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP, PORTAL_APP } from "./premendedPortal";
import { CLOSED_TABS_COMMAND, wireClosedTabsBrowser } from "./closedTabsBrowser";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === CLOSED_TABS_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labClosedTabs.value = false; wireClosedTabsBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labClosedTabs.value = false; });

describe("the shell tells the Browser whether closed tabs may be published", () => {
  it("says nothing while the lab stays off (the default), so a Browser publishes none", () => {
    const browser = recorder(BROWSER_APP);
    const reload = recorder(BROWSER_APP, "b-new");
    markReady(reload.ctx);
    expect(browser.calls()).toEqual([]);
    expect(reload.calls()).toEqual([]);
  });

  it("on every change, to Browser frames and no other app", () => {
    const browser = recorder(BROWSER_APP);
    const portal = recorder(PORTAL_APP);
    const other = recorder("dev.mini.agent");
    labClosedTabs.value = true;
    expect(browser.calls()).toEqual([{ on: true }]);
    labClosedTabs.value = false;
    expect(browser.calls()).toEqual([{ on: true }, { on: false }]);
    expect(portal.calls()).toEqual([]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Browser document (or a reload) hears only while the lab is on", () => {
    labClosedTabs.value = true;
    const late = recorder(BROWSER_APP, "b-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.notes").calls()).toEqual([]);
    labClosedTabs.value = false;
    const after = recorder(BROWSER_APP, "b-after");
    expect(after.calls()).toEqual([]);
  });
});
