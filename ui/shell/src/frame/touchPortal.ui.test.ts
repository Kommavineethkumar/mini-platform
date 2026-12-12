// @vitest-environment happy-dom
// What it can touch reaches the Portal app (portal.html#touch; LABS-BUILT.md "What it can touch"): the switch is a core setting the
// Portal cannot read, so the shell tells Portal frames, and only them, `labs.touch {on}` when it changes, and a new Portal
// document once it is ready while the lab is on. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labTouch } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { PORTAL_APP } from "./premendedPortal";
import { BUILDER_APP, TOUCH_COMMAND, wireTouchPortal } from "./touchPortal";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, calls: () => got.filter((m) => m.type === "command" && m.name === TOUCH_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labTouch.value = false; wireTouchPortal(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labTouch.value = false; });

describe("the shell tells the Portal", () => {
  it("on every change, and no other app", () => {
    const portal = recorder(PORTAL_APP);
    const other = recorder("dev.mini.agent");
    expect(portal.calls()).toEqual([]);
    labTouch.value = true;
    expect(portal.calls()).toEqual([{ on: true }]);
    labTouch.value = false;
    expect(portal.calls()).toEqual([{ on: true }, { on: false }]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Portal document (or a reload) only while the lab is on", () => {
    const off = recorder(PORTAL_APP, "p-off");
    expect(off.calls()).toEqual([]);
    labTouch.value = true;
    const late = recorder(PORTAL_APP, "p-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.notes").calls()).toEqual([]);
  });
});

describe("the shell tells Builder too (what you will ask)", () => {
  it("on every change, and a new Builder document while the lab is on", () => {
    const builder = recorder(BUILDER_APP, "b-1");
    labTouch.value = true;
    labTouch.value = false;
    expect(builder.calls()).toEqual([{ on: true }, { on: false }]);
    labTouch.value = true;
    const late = recorder(BUILDER_APP, "b-late");
    expect(late.calls()).toEqual([{ on: true }]);
  });

  it("the id matches Builder's manifest and the shell's Builder hook", async () => {
    const manifest = (await import("../../../../apps/builder/manifest.json")).default as { id: string };
    expect(BUILDER_APP).toBe(manifest.id);
    expect(BUILDER_APP).toBe((await import("../state/builderHook")).BUILDER_APP);
  });
});

describe("one tile table", () => {
  it("the shell's map and the Portal's read the same tiles", async () => {
    const shared = await import("@mini/types/touchAreas");
    const shell = await import("../pages/common/touchMap");
    expect(shell.TOUCH_AREAS).toBe(shared.TOUCH_AREAS);
  });
});
