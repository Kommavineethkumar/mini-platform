// @vitest-environment happy-dom
// Make an app from this (labs.makeapp, off): the shell tells Mini's own apps whether to offer it, only while Builder is here to take it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InstalledApp } from "@mini/types";
import { fitting, needsFacts, noAppWords, offered, opensDirectly } from "../state/intents";
import { labMakeApp } from "../state/labSignals";
import { apps } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { MAKE_APP_COMMAND, wireMakeApp } from "./makeApp";

const regs: { unregister(): void }[] = [];
function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return () => got.filter((m) => m.type === "command" && m.name === MAKE_APP_COMMAND).map((m) => (m.args as { on: boolean }).on);
}
const builder = (enabled: boolean) => [{ id: "dev.mini.builder", enabled, manifest: { name: "Builder" } }] as unknown as InstalledApp[];

beforeEach(() => { labMakeApp.value = false; apps.value = builder(true); wireMakeApp(); });
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); labMakeApp.value = false; apps.value = []; });

describe("the shell tells the apps whether they may offer it", () => {
  it("says nothing while the lab is off, and tells every app of Mini's when it changes, late ones too", () => {
    const notes = recorder("dev.mini.notes"), other = recorder("com.acme.crm");
    expect(notes()).toEqual([]);
    labMakeApp.value = true;
    expect([notes(), recorder("dev.mini.tables")(), other()]).toEqual([[true], [true], []]);
    labMakeApp.value = false;
    expect(notes()).toEqual([true, false]);
  });
  it("is off while Builder is turned off or gone, and on again when it is back", () => {
    const notes = recorder("dev.mini.notes");
    labMakeApp.value = true;
    apps.value = builder(false);
    apps.value = builder(true);
    apps.value = [];
    expect(notes()).toEqual([true, false, true, false]);
  });
});

describe("a hand-over to Builder", () => {
  const h = { id: "dev.mini.builder/view:main", intent: "make.app", appId: "dev.mini.builder", appName: "Builder", title: "Make an app from this", kind: "view" as const, icon: "", view: "main" };
  it("opens there at once with the lab on, and is not taken with it off", () => {
    expect(needsFacts([h])).toBe(true);
    expect(needsFacts([h], "phonePaired")).toBe(false);
    expect(offered([h], { phonePaired: "no", makeApp: "no" })).toEqual([]);
    expect(opensDirectly("make.app", offered(fitting([h], {}), { phonePaired: "no", makeApp: "yes" }))).toBe(true);
    expect(noAppWords("make.app", {})).toBe("No app here makes apps yet. Get one in the Library.");
  });
});
