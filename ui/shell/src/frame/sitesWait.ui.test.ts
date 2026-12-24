// @vitest-environment happy-dom
// Sites that wait while you focus (labs.siteswait, off by default): the shell tells Focus's and the Browser's frames about the
// switch, and the Browser's when Focus's timer line changes. The real shell bridge.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labSitesWait } from "../state/labSignals";
import { FOCUS_APP } from "../state/labs";
import { applyIsland } from "../state/island";
import { islands } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { FOCUS_CHANGED_COMMAND, SITES_WAIT_COMMAND, wireSitesWait } from "./sitesWait";

const regs: { unregister(): void }[] = [];
function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, said: () => got.filter((m) => m.type === "command" && (m.name === SITES_WAIT_COMMAND || m.name === FOCUS_CHANGED_COMMAND)).map((m) => (m.name === SITES_WAIT_COMMAND ? (m.args as { on: boolean }).on : "changed")) };
}
const say = (state: string, text = "") => { islands.value = applyIsland(islands.peek(), { appId: FOCUS_APP, state, text }); };

beforeEach(() => { labSitesWait.value = false; islands.value = {}; wireSitesWait(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labSitesWait.value = false; islands.value = {}; });

describe("sites that wait: what the shell says", () => {
  it("says nothing while the switch is off, whatever Focus's timer does", () => {
    const browser = recorder(BROWSER_APP), focus = recorder(FOCUS_APP);
    say("working", "Focus · 25m left"); say("done", "Focus block complete");
    expect(browser.said()).toEqual([]);
    expect(focus.said()).toEqual([]);
  });

  it("tells Focus and the Browser, and no other app, when the switch changes and when a document of theirs is new", () => {
    const browser = recorder(BROWSER_APP), focus = recorder(FOCUS_APP), notes = recorder("dev.mini.notes");
    labSitesWait.value = true;
    expect(recorder(BROWSER_APP, "late").said()).toEqual([true]);
    labSitesWait.value = false;
    expect(browser.said()).toEqual([true, false]);
    expect(focus.said()).toEqual([true, false]);
    expect(notes.said()).toEqual([]);
  });

  it("has every Browser frame ask again at each start, pause, change and end of a block", () => {
    const one = recorder(BROWSER_APP), two = recorder(BROWSER_APP, "two"), focus = recorder(FOCUS_APP);
    labSitesWait.value = true;
    say("working", "Focus · 25m left");
    say("working", "Focus · paused");
    say("working", "Focus · 25m left"); // the same words again still say something changed
    say("rest");
    expect(one.said()).toEqual([true, "changed", "changed", "changed", "changed"]);
    expect(two.said()).toEqual(one.said());
    expect(focus.said()).toEqual([true]);
  });

  it("says a finished block once: its line leaving the island later is no news, nor is another app's line", () => {
    const browser = recorder(BROWSER_APP);
    labSitesWait.value = true;
    say("done", "Focus block complete");
    islands.value = {};
    islands.value = applyIsland(islands.peek(), { appId: "dev.mini.agent", state: "working", text: "Reading" });
    expect(browser.said()).toEqual([true, "changed"]);
  });
});
